import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AUTH_PAGE_STYLES } from './auth-page-styles';
import { AuthService } from './auth.service';
import { downloadJson } from './download';

/** Lets a signed-in user download their data or delete their account. */
@Component({
  selector: 'cp-account-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    <section class="card" data-testid="account-page">
      @if (deleted()) {
        <h1>Account deleted</h1>
        <p data-testid="account-deleted">Your account and its data have been deleted.</p>
        <a class="link" routerLink="/">Back to the directory</a>
      } @else {
        <h1>Your account</h1>
        <p data-testid="account-email">{{ auth.email() }}</p>

        <h2>Your data</h2>
        <p>Download a JSON file with your profile, sign-in details, tracking choices and comments.</p>
        <button type="button" class="secondary" data-testid="export-data" [disabled]="busy()" (click)="exportData()">
          Download my data
        </button>
        @if (exportError()) {
          <p class="error" role="alert" data-testid="export-error">{{ exportError() }}</p>
        }

        <h2>Delete account</h2>
        <p>
          This permanently removes your login, profile, tracking choices and all your comments. Replies other people wrote
          under your comments are deleted too. This cannot be undone.
        </p>
        @if (auth.isAdmin()) {
          <p class="notice" data-testid="delete-admin-note">
            Administrators cannot delete their own account. Remove your address from ADMIN_EMAILS and restart the API
            first.
          </p>
        }
        <label>
          Type your email address to confirm
          <input
            type="email"
            autocomplete="off"
            data-testid="delete-confirm-email"
            [value]="typedEmail()"
            (input)="typedEmail.set($any($event.target).value)"
          />
        </label>
        <button type="button" class="primary" data-testid="delete-account" [disabled]="!canDelete()" (click)="deleteAccount()">
          Delete my account
        </button>
        @if (deleteError()) {
          <p class="error" role="alert" data-testid="delete-error">{{ deleteError() }}</p>
        }
      }
    </section>
  `,
  styles: AUTH_PAGE_STYLES,
})
export class AccountPage {
  protected readonly auth = inject(AuthService);
  protected readonly typedEmail = signal('');
  protected readonly busy = signal(false);
  protected readonly deleted = signal(false);
  protected readonly exportError = signal<string | null>(null);
  protected readonly deleteError = signal<string | null>(null);
  protected readonly canDelete = computed(() => {
    const email = this.auth.email();
    return (
      !this.busy() &&
      !this.auth.isAdmin() &&
      email !== null &&
      this.typedEmail().trim().toLowerCase() === email.trim().toLowerCase()
    );
  });

  protected async exportData(): Promise<void> {
    this.busy.set(true);
    this.exportError.set(null);
    const result = await this.auth.exportData();
    this.busy.set(false);
    if (result.ok) {
      downloadJson(result.filename, result.data);
    } else {
      this.exportError.set(result.message);
    }
  }

  protected async deleteAccount(): Promise<void> {
    if (!this.canDelete()) {
      return;
    }
    this.busy.set(true);
    this.deleteError.set(null);
    const result = await this.auth.deleteAccount(this.typedEmail().trim());
    this.busy.set(false);
    if (result.ok) {
      this.deleted.set(true);
    } else {
      this.deleteError.set(result.message ?? 'Could not delete your account.');
    }
  }
}
