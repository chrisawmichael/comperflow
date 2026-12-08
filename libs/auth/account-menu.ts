import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from './auth-store';

/**
 * Account control for the masthead. Signed in: an avatar button (the Google picture, else the initial)
 * that opens a dropdown with the name, email, an Account link and Sign out. Anonymous: a Sign in link.
 */
@Component({
  selector: 'cf-account-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  host: {
    '(document:click)': 'onDocumentClick($event)',
    '(document:keydown.escape)': 'closeAndFocus()',
  },
  template: `
    @if (auth.settled()) {
      @if (auth.isAuthenticated()) {
        <span class="account">
          <button
            #trigger
            type="button"
            class="avatar-button"
            data-testid="account-menu-button"
            aria-haspopup="menu"
            [attr.aria-expanded]="open()"
            [attr.aria-label]="'Account menu for ' + (auth.email() ?? 'your account')"
            (click)="toggle()"
          >
            @if (showImage()) {
              <img
                class="avatar"
                data-testid="account-avatar"
                [src]="auth.avatarUrl()"
                alt=""
                width="32"
                height="32"
                referrerpolicy="no-referrer"
                (error)="imageFailed.set(true)"
              />
            } @else {
              <span class="avatar initial" data-testid="account-initial" aria-hidden="true">{{ initial() }}</span>
            }
          </button>
          @if (open()) {
            <div class="panel" role="menu" data-testid="account-panel">
              <div class="identity">
                @if (auth.name(); as name) {
                  <span class="name" data-testid="account-name">{{ name }}</span>
                }
                <span class="email" data-testid="account-email">{{ auth.email() }}</span>
              </div>
              @if (accountLink(); as link) {
                <a class="item" role="menuitem" [routerLink]="link" data-testid="account-link" (click)="close()">
                  Account
                </a>
              }
              <button type="button" class="item" role="menuitem" data-testid="sign-out" (click)="signOut()">
                Sign out
              </button>
            </div>
          }
        </span>
      } @else {
        <a class="action" routerLink="/login" data-testid="sign-in">Sign in</a>
      }
    }
  `,
  styles: `
    :host {
      display: inline-block;
    }
    .account {
      position: relative;
      display: inline-flex;
    }
    .avatar-button {
      display: inline-flex;
      padding: 0;
      border: 2px solid transparent;
      border-radius: 50%;
      background: none;
      cursor: pointer;
    }
    .avatar-button:hover,
    .avatar-button[aria-expanded='true'] {
      border-color: var(--color-accent);
    }
    .avatar-button:focus-visible {
      outline: 2px solid var(--color-accent);
      outline-offset: 2px;
    }
    .avatar {
      width: 2rem;
      height: 2rem;
      border-radius: 50%;
      object-fit: cover;
    }
    .initial {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: var(--color-accent);
      color: #fff;
      font-size: 0.9rem;
      font-weight: 600;
      text-transform: uppercase;
    }
    .panel {
      position: absolute;
      top: calc(100% + 0.4rem);
      right: 0;
      z-index: 100;
      min-width: 14rem;
      max-width: 18rem;
      padding: 0.35rem 0;
      border: 1px solid var(--color-border-strong);
      border-radius: 0.75rem;
      background: var(--color-bg-surface);
      box-shadow: 0 4px 16px rgb(0 0 0 / 0.2);
    }
    .identity {
      display: flex;
      flex-direction: column;
      gap: 0.1rem;
      padding: 0.6rem 1rem;
      border-bottom: 1px solid var(--color-border-strong);
      margin-bottom: 0.35rem;
    }
    .name {
      color: var(--color-text-primary);
      font-size: 0.85rem;
      font-weight: 600;
    }
    .email {
      color: var(--color-text-secondary);
      font-size: 0.78rem;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .item {
      display: block;
      width: 100%;
      padding: 0.5rem 1rem;
      border: 0;
      background: none;
      color: var(--color-text-primary);
      font: inherit;
      font-size: 0.85rem;
      text-align: left;
      text-decoration: none;
      cursor: pointer;
    }
    .item:hover,
    .item:focus-visible {
      background: var(--color-border-strong);
      outline: none;
    }
    /* Same box as the masthead Refresh button: padding, font size and line height match (the global button font: inherit rule gives the button 1.5). */
    .action {
      display: inline-block;
      padding: 0.4rem 0.8rem;
      line-height: 1.5;
      border: 1px solid var(--color-border-strong);
      border-radius: 999px;
      background: var(--color-bg-surface);
      color: var(--color-text-primary);
      font-size: 0.78rem;
      font-weight: 600;
      text-decoration: none;
    }
    .action:hover {
      border-color: var(--color-accent);
    }
  `,
})
export class AccountMenu {
  protected readonly auth = inject(AuthStore);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Where to go after signing out. Stays on the current page when unset. */
  readonly signOutTo = input<string | null>(null);
  /** Adds an Account link to this route when set. */
  readonly accountLink = input<string | null>(null);

  protected readonly open = signal(false);
  /** Set when the picture fails to load, so the initial shows instead of a broken image. */
  protected readonly imageFailed = signal(false);
  protected readonly showImage = computed(() => !!this.auth.avatarUrl() && !this.imageFailed());
  protected readonly initial = computed(() => {
    const source = this.auth.name() ?? this.auth.email() ?? '?';
    return source.trim().charAt(0) || '?';
  });

  protected toggle(): void {
    this.open.update((value) => !value);
  }

  protected close(): void {
    this.open.set(false);
  }

  protected closeAndFocus(): void {
    if (this.open()) {
      this.open.set(false);
      this.host.nativeElement.querySelector<HTMLButtonElement>('.avatar-button')?.focus();
    }
  }

  protected onDocumentClick(event: Event): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) {
      this.open.set(false);
    }
  }

  protected signOut(): void {
    this.open.set(false);
    this.auth.signOut();
    const target = this.signOutTo();
    if (target) {
      void this.router.navigateByUrl(target);
    }
  }
}
