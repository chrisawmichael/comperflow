import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { Observable } from 'rxjs';
import { AUTH_PROVIDERS, type AuthProviderId } from './auth-client';
import { AUTH_PAGE_STYLES } from './auth-page-styles';
import { AuthFormStore } from './auth-form-store';
import { MIN_PASSWORD_LENGTH, type AuthOutcome } from './auth-outcome';
import { AuthStore } from './auth-store';
import { ProviderIcon } from './provider-icon';
import { rememberReturnUrl, safeReturnUrl, takeReturnUrl } from './return-url';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Sign in or create an account with email and password, or continue with an identity provider. */
@Component({
  selector: 'cf-login-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ProviderIcon, RouterLink],
  providers: [AuthFormStore],
  template: `
    <section class="card" aria-labelledby="login-title">
      @if (form.checkEmail(); as checkEmailText) {
        <h1 id="login-title">Check your email</h1>
        <p class="notice" data-testid="check-email">{{ checkEmailText }}</p>
        <button
          type="button"
          class="link"
          data-testid="resend-confirmation"
          [disabled]="form.busy()"
          (click)="resend()"
        >
          Send it again
        </button>
        <button type="button" class="link" data-testid="back-to-login" (click)="form.dismissCheckEmail()">Back</button>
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
            class="secondary provider"
            [attr.data-testid]="'provider-' + provider.id"
            [disabled]="form.busy()"
            (click)="useProvider(provider.id)"
          >
            <cf-provider-icon [provider]="provider.id" />
            <span>{{ provider.label }}</span>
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
          @if (form.error(); as message) {
            <p class="error" role="alert" data-testid="error">{{ message }}</p>
          }
          <button type="submit" class="primary" data-testid="submit" [disabled]="form.busy()">
            {{ mode() === 'sign-in' ? 'Sign in' : 'Create account' }}
          </button>
        </form>
        @if (mode() === 'sign-up') {
          <p class="legal" data-testid="privacy-notice">
            See how we use your details in our
            <a routerLink="/privacy" target="_blank" data-testid="privacy-notice-link">privacy policy</a>.
          </p>
        }
        @if (form.canResend()) {
          <button
            type="button"
            class="link"
            data-testid="resend-confirmation"
            [disabled]="form.busy()"
            (click)="resend()"
          >
            Send the confirmation email again
          </button>
        }
        @if (mode() === 'sign-in') {
          <button
            type="button"
            class="link"
            data-testid="forgot-password"
            [disabled]="form.busy()"
            (click)="forgotPassword()"
          >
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
  protected readonly auth = inject(AuthStore);
  protected readonly form = inject(AuthFormStore);
  private readonly router = inject(Router);
  private readonly returnUrl = safeReturnUrl(inject(ActivatedRoute).snapshot.queryParamMap.get('returnUrl'));
  protected readonly providers = AUTH_PROVIDERS;
  protected readonly mode = signal<'sign-in' | 'sign-up'>('sign-in');
  protected readonly email = signal('');
  protected readonly password = signal('');

  constructor() {
    // Kept in sessionStorage so it survives the OAuth redirect to the provider and back.
    rememberReturnUrl(this.returnUrl);
    effect(() => {
      if (this.auth.settled() && this.auth.isAuthenticated() && !this.auth.recovery()) {
        void this.router.navigateByUrl(takeReturnUrl());
      }
    });
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected toggleMode(): void {
    this.mode.update((mode) => (mode === 'sign-in' ? 'sign-up' : 'sign-in'));
    this.form.reset();
  }

  private emailProblem(email: string): string | null {
    return EMAIL_PATTERN.test(email) ? null : 'Enter a valid email address.';
  }

  private validate(email: string, password: string, signingUp: boolean): string | null {
    const emailProblem = this.emailProblem(email);
    if (emailProblem) {
      return emailProblem;
    }
    // Only new passwords must meet the minimum, so an older, shorter password can still sign in.
    if (signingUp && password.length < MIN_PASSWORD_LENGTH) {
      return `Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`;
    }
    return password ? null : 'Enter your password.';
  }

  protected submit(event: Event): void {
    event.preventDefault();
    const email = this.email().trim();
    const password = this.password();
    const signingUp = this.mode() === 'sign-up';
    const problem = this.validate(email, password, signingUp);
    if (problem) {
      this.form.reject(problem);
      return;
    }
    this.form.run({
      outcome: signingUp ? this.auth.signUp(email, password) : this.auth.signIn(email, password),
    });
  }

  protected useProvider(id: AuthProviderId): void {
    this.form.run({ outcome: this.auth.signInWithProvider(id) });
  }

  protected resend(): void {
    this.sendEmail((email) => this.auth.resendConfirmation(email));
  }

  protected forgotPassword(): void {
    this.sendEmail((email) => this.auth.requestPasswordReset(email));
  }

  private sendEmail(action: (email: string) => Observable<AuthOutcome>): void {
    const email = this.email().trim();
    const problem = this.emailProblem(email);
    if (problem) {
      this.form.reject(problem);
    } else {
      this.form.run({ outcome: action(email) });
    }
  }
}
