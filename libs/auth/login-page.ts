import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AUTH_PROVIDERS, type AuthProviderId } from './auth-client';
import { AUTH_PAGE_STYLES } from './auth-page-styles';
import { AuthService, MIN_PASSWORD_LENGTH, safeReturnUrl, type AuthOutcome } from './auth.service';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Sign in or create an account with email and password, or continue with an identity provider. */
@Component({
  selector: 'cp-login-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card" aria-labelledby="login-title">
      @if (checkEmail()) {
        <h1 id="login-title">Check your email</h1>
        <p class="notice" data-testid="check-email">{{ checkEmailText() }}</p>
        <button type="button" class="link" data-testid="resend-confirmation" [disabled]="busy()" (click)="resend()">
          Send it again
        </button>
        <button type="button" class="link" data-testid="back-to-login" (click)="checkEmail.set(false)">Back</button>
      } @else {
        <h1 id="login-title">{{ mode() === 'sign-in' ? 'Sign in' : 'Create your account' }}</h1>
        @if (auth.unavailable()) {
          <p class="error" data-testid="unavailable">
            Sign-in is unavailable right now. Check that the API is running, then reload.
          </p>
        }
        @for (provider of providers; track provider.id) {
          <button
            type="button"
            class="secondary"
            [attr.data-testid]="'provider-' + provider.id"
            [disabled]="busy()"
            (click)="useProvider(provider.id)"
          >
            {{ provider.label }}
          </button>
        }
        <p class="divider">or use your email</p>
        <form novalidate (submit)="submit($event)">
          <label>
            Email
            <input
              type="email"
              autocomplete="email"
              data-testid="email"
              [value]="email()"
              (input)="email.set(value($event))"
            />
          </label>
          <label>
            Password
            <input
              type="password"
              data-testid="password"
              [attr.autocomplete]="mode() === 'sign-in' ? 'current-password' : 'new-password'"
              [value]="password()"
              (input)="password.set(value($event))"
            />
          </label>
          @if (error()) {
            <p class="error" role="alert" data-testid="error">{{ error() }}</p>
          }
          <button type="submit" class="primary" data-testid="submit" [disabled]="busy()">
            {{ mode() === 'sign-in' ? 'Sign in' : 'Create account' }}
          </button>
        </form>
        @if (canResend()) {
          <button type="button" class="link" data-testid="resend-confirmation" [disabled]="busy()" (click)="resend()">
            Send the confirmation email again
          </button>
        }
        @if (mode() === 'sign-in') {
          <button type="button" class="link" data-testid="forgot-password" [disabled]="busy()" (click)="forgotPassword()">
            Forgot your password?
          </button>
        }
        <button type="button" class="link" data-testid="toggle-mode" (click)="toggleMode()">
          {{ mode() === 'sign-in' ? 'New here? Create an account' : 'Already registered? Sign in' }}
        </button>
      }
    </section>
  `,
  styles: AUTH_PAGE_STYLES,
})
export class LoginPage {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly returnUrl = safeReturnUrl(inject(ActivatedRoute).snapshot.queryParamMap.get('returnUrl'));
  protected readonly providers = AUTH_PROVIDERS;
  protected readonly mode = signal<'sign-in' | 'sign-up'>('sign-in');
  protected readonly email = signal('');
  protected readonly password = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly canResend = signal(false);
  protected readonly checkEmail = signal(false);
  protected readonly checkEmailText = signal('');

  constructor() {
    // Kept in sessionStorage so it survives the OAuth redirect to the provider and back.
    this.auth.rememberReturnUrl(this.returnUrl);
    effect(() => {
      if (this.auth.ready() && this.auth.isAuthenticated() && !this.auth.recovery()) {
        void this.router.navigateByUrl(this.auth.takeReturnUrl());
      }
    });
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected toggleMode(): void {
    this.mode.update((mode) => (mode === 'sign-in' ? 'sign-up' : 'sign-in'));
    this.error.set(null);
    this.canResend.set(false);
  }

  private validEmail(): string | null {
    const email = this.email().trim();
    if (!EMAIL_PATTERN.test(email)) {
      this.error.set('Enter a valid email address.');
      return null;
    }
    return email;
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    this.error.set(null);
    this.canResend.set(false);
    const email = this.validEmail();
    if (!email) {
      return;
    }
    const password = this.password();
    const signingUp = this.mode() === 'sign-up';
    // Only new passwords must meet the minimum, so an older, shorter password can still sign in.
    if (signingUp && password.length < MIN_PASSWORD_LENGTH) {
      this.error.set(`Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`);
      return;
    }
    if (!password) {
      this.error.set('Enter your password.');
      return;
    }
    await this.run(
      () => (signingUp ? this.auth.signUp(email, password) : this.auth.signIn(email, password)),
      'We sent a link to confirm your email address. Open it to finish creating your account.',
    );
  }

  protected useProvider(id: AuthProviderId): Promise<void> {
    this.error.set(null);
    return this.run(() => this.auth.signInWithProvider(id), '');
  }

  protected resend(): Promise<void> {
    this.error.set(null);
    const email = this.validEmail();
    return email
      ? this.run(() => this.auth.resendConfirmation(email), 'We sent the confirmation link again.')
      : Promise.resolve();
  }

  protected forgotPassword(): Promise<void> {
    this.error.set(null);
    const email = this.validEmail();
    return email
      ? this.run(
          () => this.auth.requestPasswordReset(email),
          'If that address has an account, we sent a link to choose a new password.',
        )
      : Promise.resolve();
  }

  private async run(action: () => Promise<AuthOutcome>, checkEmailText: string): Promise<void> {
    this.busy.set(true);
    try {
      const outcome = await action();
      if (!outcome.ok) {
        this.error.set(outcome.message ?? 'Something went wrong. Try again.');
        this.canResend.set(outcome.canResend === true);
      } else if (outcome.checkEmail) {
        this.checkEmailText.set(checkEmailText);
        this.checkEmail.set(true);
      }
    } finally {
      this.busy.set(false);
    }
  }
}
