import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from './auth.service';

/** Shows the signed-in email with a sign-out button, or a sign-in link for anonymous visitors. */
@Component({
  selector: 'cp-account-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    @if (auth.ready()) {
      @if (auth.isAuthenticated()) {
        <span class="account">
          <span class="email" data-testid="account-email">{{ auth.email() }}</span>
          @if (accountLink(); as link) {
            <a class="action" [routerLink]="link" data-testid="account-link">Account</a>
          }
          <button type="button" class="action" data-testid="sign-out" (click)="signOut()">Sign out</button>
        </span>
      } @else {
        <a class="action" routerLink="/login" data-testid="sign-in">Sign in</a>
      }
    }
  `,
  styles: `
    .account {
      display: inline-flex;
      align-items: center;
      gap: 0.5rem;
    }
    .email {
      color: var(--color-text-secondary);
      font-size: 0.78rem;
      max-width: 14rem;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .action {
      padding: 0.25rem 0.65rem;
      border: 1px solid var(--color-border-strong);
      border-radius: 999px;
      background: var(--color-bg-surface);
      color: var(--color-text-primary);
      font-size: 0.74rem;
      font-weight: 600;
      text-decoration: none;
    }
    .action:hover {
      border-color: var(--color-accent);
    }
  `,
})
export class AccountMenu {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  /** Where to go after signing out. Stays on the current page when unset. */
  readonly signOutTo = input<string | null>(null);
  /** Adds an Account link to this route when set. */
  readonly accountLink = input<string | null>(null);

  protected async signOut(): Promise<void> {
    await this.auth.signOut();
    const target = this.signOutTo();
    if (target) {
      await this.router.navigateByUrl(target);
    }
  }
}
