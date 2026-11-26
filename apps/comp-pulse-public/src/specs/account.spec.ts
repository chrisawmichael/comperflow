import { vi } from 'vitest';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AUTH_CLIENT, AuthService, AuthSessionStore, authInterceptor } from '@comp-pulse/auth';
import type { MyDataExport } from '@comp-pulse/shared-models';
import { AccountPage } from '../../../../libs/auth/account-page';
import { FakeAuthClient } from './fixtures';

const CONFIG = { supabaseUrl: 'http://127.0.0.1:54321', supabaseAnonKey: 'anon-key' };
const SESSION = { accessToken: 'token-1', userId: 'user-1' };
const EXPORT: MyDataExport = {
  exportedAt: '2026-03-04T10:00:00.000Z',
  profile: { id: 'user-1', email: 'user@example.com', displayName: 'User', createdAt: '2026-01-01T00:00:00.000Z' },
  signIn: { emailConfirmedAt: null, lastSignInAt: null, methods: [] },
  tracking: [],
  comments: [],
};

describe('account data', () => {
  let client: FakeAuthClient;
  let http: HttpTestingController;
  let service: AuthService;

  beforeEach(() => {
    client = new FakeAuthClient();
    client.session = SESSION;
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: AUTH_CLIENT, useValue: async () => client },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(AuthService);
  });

  async function signedIn(isAdmin = false): Promise<void> {
    const started = service.init();
    http.expectOne('/api/config').flush(CONFIG);
    await vi.waitFor(() =>
      http.expectOne('/api/me').flush({ id: 'user-1', email: 'user@example.com', isAdmin }),
    );
    await started;
  }

  describe('AuthService', () => {
    it('exportData sends the bearer token and names the file after the export date', async () => {
      await signedIn();
      const result = service.exportData();
      const request = http.expectOne('/api/me/export');
      expect(request.request.method).toBe('GET');
      expect(request.request.headers.get('Authorization')).toBe('Bearer token-1');
      request.flush(EXPORT);
      expect(await result).toEqual({ ok: true, data: EXPORT, filename: 'comp-pulse-data-2026-03-04.json' });
    });

    it('exportData reports rate limiting', async () => {
      await signedIn();
      const result = service.exportData();
      http.expectOne('/api/me/export').flush({}, { status: 429, statusText: 'Too Many Requests' });
      const outcome = await result;
      expect(outcome.ok).toBe(false);
      expect(outcome.ok === false && outcome.message).toMatch(/too many requests/i);
    });

    it('deleteAccount posts the email, signs out and clears local state', async () => {
      await signedIn();
      const result = service.deleteAccount('user@example.com');
      const request = http.expectOne('/api/me/delete');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({ confirmEmail: 'user@example.com' });
      request.flush({ deleted: true, commentsDeleted: 0, repliesDeleted: 0, trackingDeleted: 0 });
      expect(await result).toEqual({ ok: true });
      expect(client.calls).toContain('signOut');
      expect(service.isAuthenticated()).toBe(false);
      expect(service.userId()).toBeNull();
      expect(service.profile()).toBeNull();
      expect(TestBed.inject(AuthSessionStore).accessToken()).toBeNull();
    });

    it('deleteAccount still clears local state when the client sign-out throws', async () => {
      await signedIn();
      client.signOut = async () => {
        throw new Error('user not found');
      };
      const result = service.deleteAccount('user@example.com');
      http.expectOne('/api/me/delete').flush({ deleted: true });
      expect(await result).toEqual({ ok: true });
      expect(service.isAuthenticated()).toBe(false);
    });

    it('deleteAccount keeps the session when the server fails', async () => {
      await signedIn();
      const result = service.deleteAccount('user@example.com');
      http.expectOne('/api/me/delete').flush({}, { status: 500, statusText: 'Server Error' });
      expect((await result).ok).toBe(false);
      expect(client.calls).not.toContain('signOut');
      expect(service.isAuthenticated()).toBe(true);
    });

    it('deleteAccount shows the API message for an admin refusal and keeps the session', async () => {
      await signedIn(true);
      const result = service.deleteAccount('user@example.com');
      http
        .expectOne('/api/me/delete')
        .flush({ code: 'conflict', message: 'Administrators cannot delete their own account.' }, { status: 409, statusText: 'Conflict' });
      expect(await result).toEqual({ ok: false, message: 'Administrators cannot delete their own account.' });
      expect(service.isAuthenticated()).toBe(true);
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
      http.expectOne('/api/me/delete').flush({ deleted: true, commentsDeleted: 0, repliesDeleted: 0, trackingDeleted: 0 });
      await fixture.whenStable();
      fixture.detectChanges();
      expect(query(fixture.nativeElement, 'account-deleted')).not.toBeNull();
      expect(service.isAuthenticated()).toBe(false);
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
