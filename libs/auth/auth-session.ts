import { Injectable, signal } from '@angular/core';

/** Holds the current access token and user id. Signals only, so the interceptor can read it without a cycle. */
@Injectable({ providedIn: 'root' })
export class AuthSessionStore {
  readonly accessToken = signal<string | null>(null);
  readonly userId = signal<string | null>(null);
}
