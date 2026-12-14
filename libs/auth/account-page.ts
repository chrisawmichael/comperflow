import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AUTH_PAGE_STYLES } from './auth-page-styles';
import { AccountStore } from './account-store';
import { AuthStore } from './auth-store';

/** Lets a signed-in user download their data or delete their account. */
@Component({
  selector: 'cf-account-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  providers: [AccountStore],
  template: `
    <section class="card" data-testid="account-page">
      <a class="link back" routerLink="/" data-testid="back-to-directory">← All competitions</a>
      @if (store.deleted()) {
        <h1>Account deleted</h1>
        <p data-testid="account-deleted">Your account and its data have been deleted.</p>
      } @else {
        <h1>Your account</h1>
        <p data-testid="account-email">{{ auth.email() }}</p>

        <h2>Your data</h2>
        <p>Download a JSON file with your profile, sign-in details, tracking choices, comments and reports.</p>
        <button type="button" class="secondary" data-testid="export-data" [disabled]="store.busy()" (click)="store.exportData()">
          Download my data
        </button>
        @if (store.exportError(); as message) {
          <p class="error" role="alert" data-testid="export-error">{{ message }}</p>
        }

        <h2>Delete account</h2>
        <p>
          This permanently removes your login, profile, tracking choices and all your comments. Replies other people wrote
          under your comments are deleted too. This cannot be undone.
        </p>
        <p>
          <a class="link" routerLink="/privacy" data-testid="privacy-link">Read the privacy policy</a>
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
            #confirm
            type="email"
            autocomplete="off"
            data-testid="delete-confirm-email"
            [value]="typedEmail()"
            (input)="typedEmail.set(confirm.value)"
          />
        </label>
        <button type="button" class="primary" data-testid="delete-account" [disabled]="!canDelete()" (click)="deleteAccount()">
          Delete my account
        </button>
        @if (store.deleteError(); as message) {
          <p class="error" role="alert" data-testid="delete-error">{{ message }}</p>
        }
      }
    </section>
  `,
  styles: AUTH_PAGE_STYLES,
})
export class AccountPage {
  protected readonly auth = inject(AuthStore);
  protected readonly store = inject(AccountStore);
  protected readonly typedEmail = signal('');
  protected readonly canDelete = computed(() => {
    const email = this.auth.email();
    return (
      !this.store.busy() &&
      !this.auth.isAdmin() &&
      email !== null &&
      this.typedEmail().trim().toLowerCase() === email.trim().toLowerCase()
    );
  });

  protected deleteAccount(): void {
    if (this.canDelete()) {
      this.store.deleteAccount(this.typedEmail().trim());
    }
  }
}
