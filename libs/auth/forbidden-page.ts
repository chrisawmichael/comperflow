import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { AUTH_PAGE_STYLES } from './auth-page-styles';
import { AuthStore } from './auth-store';

/** Shown to a signed-in user who is not allowed into an admin area. */
@Component({
  selector: 'cp-forbidden-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card">
      <h1>No access</h1>
      <p data-testid="forbidden-message">
        @if (auth.email()) {
          {{ auth.email() }} is not an admin account.
        } @else {
          This account is not an admin account.
        }
      </p>
      <button type="button" class="secondary" data-testid="sign-out" (click)="signOut()">Sign out</button>
    </section>
  `,
  styles: AUTH_PAGE_STYLES,
})
export class ForbiddenPage {
  protected readonly auth = inject(AuthStore);
  private readonly router = inject(Router);

  protected signOut(): void {
    this.auth.signOut();
    void this.router.navigateByUrl('/login');
  }
}
