import { vi } from 'vitest';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AUTH_CLIENT, AuthStore, authInterceptor } from '@comperflow/auth';
import type { MyDataExport } from '@comperflow/shared-models';
import { AccountPage } from '../../../../libs/auth/account-page';
import { AccountStore } from '../../../../libs/auth/account-store';
import { FakeAuthClient } from './fixtures';

const CONFIG = { supabaseUrl: 'http://127.0.0.1:54321', supabaseAnonKey: 'anon-key' };
const SESSION = { accessToken: 'token-1', userId: 'user-1' };
const EXPORT: MyDataExport = {
  exportedAt: '2026-03-04T10:00:00.000Z',
  profile: { id: 'user-1', email: 'user@example.com', displayName: 'User', createdAt: '2026-01-01T00:00:00.000Z' },
  signIn: { emailConfirmedAt: null, lastSignInAt: null, methods: [] },
  tracking: [],
  comments: [],
  reports: [],
};

describe('account data', () => {
  let client: FakeAuthClient;
  let http: HttpTestingController;
  let store: AuthStore;

  beforeEach(() => {
    client = new FakeAuthClient();
    client.session = SESSION;
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: AUTH_CLIENT, useValue: async () => client },
        AccountStore,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    store = TestBed.inject(AuthStore);
  });

  async function signedIn(isAdmin = false): Promise<void> {
    store.start();
    http.expectOne('/api/config').flush(CONFIG);
    await vi.waitFor(() => http.expectOne('/api/me').flush({ id: 'user-1', email: 'user@example.com', isAdmin }));
  }

  describe('AccountStore', () => {
    let account: InstanceType<typeof AccountStore>;

    beforeEach(() => {
      account = TestBed.inject(AccountStore);
    });

    it('exportData sends the bearer token and names the file after the export date', async () => {
      const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
      const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      await signedIn();
      account.exportData();
      expect(account.busy()).toBe(true);
      const request = http.expectOne('/api/me/export');
      expect(request.request.method).toBe('GET');
      expect(request.request.headers.get('Authorization')).toBe('Bearer token-1');
      request.flush(EXPORT);
      expect(click).toHaveBeenCalledTimes(1);
      expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('comperflow-data-2026-03-04.json');
      expect(account.busy()).toBe(false);
      expect(account.exportError()).toBeNull();
      create.mockRestore();
      revoke.mockRestore();
      click.mockRestore();
    });

    it('exportData reports rate limiting', async () => {
      await signedIn();
      account.exportData();
      http
        .expectOne('/api/me/export')
        .flush(
          { error: { code: 'rate_limited', message: 'Too many requests, try again later' } },
          { status: 429, statusText: 'Too Many Requests' },
        );
      expect(account.exportError()).toMatch(/too many requests/i);
      expect(account.deleteError()).toBeNull();
    });

    it('deleteAccount posts the email, signs out and clears local state', async () => {
      await signedIn();
      account.deleteAccount('user@example.com');
      const request = http.expectOne('/api/me/delete');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({ confirmEmail: 'user@example.com' });
      request.flush({ deleted: true, commentsDeleted: 0, repliesDeleted: 0, trackingDeleted: 0 });
      expect(account.deleted()).toBe(true);
      await vi.waitFor(() => expect(client.calls).toContain('signOut'));
      expect(store.isAuthenticated()).toBe(false);
      expect(store.userId()).toBeNull();
      expect(store.profile()).toBeNull();
      expect(store.accessToken()).toBeNull();
    });

    it('deleteAccount still clears local state when the client sign-out throws', async () => {
      await signedIn();
      client.signOut = async () => {
        throw new Error('user not found');
      };
      account.deleteAccount('user@example.com');
      http.expectOne('/api/me/delete').flush({ deleted: true });
      expect(account.deleted()).toBe(true);
      expect(store.isAuthenticated()).toBe(false);
    });

    it('deleteAccount keeps the session when the server fails', async () => {
      await signedIn();
      account.deleteAccount('user@example.com');
      http.expectOne('/api/me/delete').flush({}, { status: 500, statusText: 'Server Error' });
      expect(account.deleteError()).not.toBeNull();
      expect(account.deleted()).toBe(false);
      expect(client.calls).not.toContain('signOut');
      expect(store.isAuthenticated()).toBe(true);
    });

    it('deleteAccount shows the API message for an admin refusal and keeps the session', async () => {
      await signedIn(true);
      account.deleteAccount('user@example.com');
      http
        .expectOne('/api/me/delete')
        .flush(
          { error: { code: 'conflict', message: 'Administrators cannot delete their own account.' } },
          { status: 409, statusText: 'Conflict' },
        );
      expect(account.deleteError()).toBe('Administrators cannot delete their own account.');
      expect(store.isAuthenticated()).toBe(true);
    });
    it('deleteAccount explains a mismatched email', async () => {
      await signedIn();
      account.deleteAccount('other@example.com');
      http
        .expectOne('/api/me/delete')
        .flush(
          { error: { code: 'invalid_request', message: 'confirmEmail does not match' } },
          { status: 400, statusText: 'Bad Request' },
        );
      expect(account.deleteError()).toMatch(/does not match your account/i);
      expect(store.isAuthenticated()).toBe(true);
    });
  });

  describe('AccountPage', () => {
    async function render(isAdmin = false) {
      await signedIn(isAdmin);
      const fixture = TestBed.createComponent(AccountPage);
      fixture.detectChanges();
      return fixture;
    }
    function query<T extends HTMLElement>(root: HTMLElement, testId: string): T {
      return root.querySelector<T>(`[data-testid="${testId}"]`) as T;
    }
    async function type(fixture: Awaited<ReturnType<typeof render>>, value: string): Promise<void> {
      const input = query<HTMLInputElement>(fixture.nativeElement, 'delete-confirm-email');
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    }

    it('keeps delete disabled until the typed email matches, ignoring case', async () => {
      const fixture = await render();
      const button = query<HTMLButtonElement>(fixture.nativeElement, 'delete-account');
      expect(button.disabled).toBe(true);
      await type(fixture, 'other@example.com');
      expect(button.disabled).toBe(true);
      await type(fixture, 'USER@example.com');
      expect(button.disabled).toBe(false);
    });

    it('keeps delete disabled for an admin even with a matching email', async () => {
      const fixture = await render(true);
      await type(fixture, 'user@example.com');
      expect(query<HTMLButtonElement>(fixture.nativeElement, 'delete-account').disabled).toBe(true);
    });

    it('shows the deleted state after a successful deletion', async () => {
      const fixture = await render();
      await type(fixture, 'user@example.com');
      query<HTMLButtonElement>(fixture.nativeElement, 'delete-account').click();
      http
        .expectOne('/api/me/delete')
        .flush({ deleted: true, commentsDeleted: 0, repliesDeleted: 0, trackingDeleted: 0 });
      await fixture.whenStable();
      fixture.detectChanges();
      expect(query(fixture.nativeElement, 'account-deleted')).not.toBeNull();
      expect(store.isAuthenticated()).toBe(false);
    });

    it('shows an error and stays on the page when deletion fails', async () => {
      const fixture = await render();
      await type(fixture, 'user@example.com');
      query<HTMLButtonElement>(fixture.nativeElement, 'delete-account').click();
      http.expectOne('/api/me/delete').flush({}, { status: 500, statusText: 'Server Error' });
      await fixture.whenStable();
      fixture.detectChanges();
      expect(query(fixture.nativeElement, 'delete-error')).not.toBeNull();
      expect(query(fixture.nativeElement, 'account-deleted')).toBeNull();
    });

    it('downloads the export through a blob link', async () => {
      const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
      const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      const fixture = await render();
      query<HTMLButtonElement>(fixture.nativeElement, 'export-data').click();
      http.expectOne('/api/me/export').flush(EXPORT);
      await vi.waitFor(() => expect(click).toHaveBeenCalled());
      expect(create).toHaveBeenCalledTimes(1);
      expect(revoke).toHaveBeenCalledWith('blob:test');
      create.mockRestore();
      revoke.mockRestore();
      click.mockRestore();
    });
  });
});
