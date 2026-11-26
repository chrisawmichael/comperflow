import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AUTH_PAGE_STYLES } from './auth-page-styles';
import { AuthService, MIN_PASSWORD_LENGTH } from './auth.service';

/** Lets a user who opened a recovery link choose a new password. */
@Component({
  selector: 'cp-reset-password-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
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
          @if (error()) {
            <p class="error" role="alert" data-testid="error">{{ error() }}</p>
          }
          <button type="submit" class="primary" data-testid="submit" [disabled]="busy()">Save password</button>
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
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly password = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.password().length < MIN_PASSWORD_LENGTH) {
      this.error.set(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    this.busy.set(true);
    try {
      const outcome = await this.auth.updatePassword(this.password());
      if (outcome.ok) {
        await this.router.navigateByUrl(this.auth.takeReturnUrl());
      } else {
        this.error.set(outcome.message ?? 'Something went wrong. Try again.');
      }
    } finally {
      this.busy.set(false);
    }
  }
}
