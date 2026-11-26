import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AUTH_PAGE_STYLES } from './auth-page-styles';
import { AuthService } from './auth.service';

/** Landing page for email links and the OAuth redirect. The auth client finishes the exchange on start-up. */
@Component({
  selector: 'cp-callback-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    <section class="card">
      @if (failed()) {
        <h1>That link did not work</h1>
        <p class="error" data-testid="error">The link has expired or was already used.</p>
        <a class="link" routerLink="/login" data-testid="back-to-login">Back to sign in</a>
      } @else {
        <h1>Signing you in…</h1>
      }
    </section>
  `,
  styles: AUTH_PAGE_STYLES,
})
export class CallbackPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly failed = signal(false);

  constructor() {
    void this.finish();
  }

  private async finish(): Promise<void> {
    await this.auth.whenReady();
    if (this.auth.recovery()) {
      return; // The service already routed to the reset-password page.
    }
    if (this.auth.isAuthenticated()) {
      await this.router.navigateByUrl(this.auth.takeReturnUrl());
    } else {
      this.failed.set(true);
    }
  }
}
