import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AUTH_PAGE_STYLES } from './auth-page-styles';
import { AuthFormStore } from './auth-form-store';
import { MIN_PASSWORD_LENGTH } from './auth-outcome';
import { AuthStore } from './auth-store';
import { takeReturnUrl } from './return-url';

/** Lets a user who opened a recovery link choose a new password. */
@Component({
  selector: 'cf-reset-password-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  providers: [AuthFormStore],
  template: `
    <section class="card">
      <h1>Choose a new password</h1>
      @if (auth.isAuthenticated()) {
        <form novalidate (submit)="submit($event)">
          <label>
            New password
            <input
              type="password"
              autocomplete="new-password"
              data-testid="password"
              [value]="password()"
              (input)="password.set(value($event))"
            />
          </label>
          @if (form.error(); as message) {
            <p class="error" role="alert" data-testid="error">{{ message }}</p>
          }
          <button type="submit" class="primary" data-testid="submit" [disabled]="form.busy()">Save password</button>
        </form>
      } @else {
        <p class="error" data-testid="error">Open the link from your email to choose a new password.</p>
        <a class="link" routerLink="/login" data-testid="back-to-login">Back to sign in</a>
      }
    </section>
  `,
  styles: AUTH_PAGE_STYLES,
})
export class ResetPasswordPage {
  protected readonly auth = inject(AuthStore);
  protected readonly form = inject(AuthFormStore);
  private readonly router = inject(Router);
  protected readonly password = signal('');

  constructor() {
    effect(() => {
      if (this.form.succeeded()) {
        void this.router.navigateByUrl(takeReturnUrl());
      }
    });
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected submit(event: Event): void {
    event.preventDefault();
    const password = this.password();
    if (password.length < MIN_PASSWORD_LENGTH) {
      this.form.reject(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    this.form.run({ outcome: this.auth.updatePassword(password) });
  }
}
