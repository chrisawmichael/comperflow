import type { HttpInterceptorFn } from '@angular/common/http';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { Injectable, computed, makeEnvironmentProviders, signal, inject, type EnvironmentProviders } from '@angular/core';
import { finalize } from 'rxjs';

/**
 * Counts the HTTP requests in flight so the shell can show one loading lightbox for all of them.
 * Every request that starts must finish, even on error or unsubscribe, which `finalize` guarantees.
 */
@Injectable({ providedIn: 'root' })
export class NetworkActivity {
  private readonly pending = signal(0);
  /** True while at least one request is running. */
  readonly busy = computed(() => this.pending() > 0);

  start(): void {
    this.pending.update((count) => count + 1);
  }

  finish(): void {
    this.pending.update((count) => Math.max(0, count - 1));
  }
}

/** Tracks every request through HttpClient, so no caller has to remember to toggle a flag. */
export const networkActivityInterceptor: HttpInterceptorFn = (request, next) => {
  const activity = inject(NetworkActivity);
  activity.start();
  return next(request).pipe(finalize(() => activity.finish()));
};

/** HttpClient with the network-activity interceptor. Add alongside `provideAuth()`. */
export function provideNetworkActivity(): EnvironmentProviders {
  return makeEnvironmentProviders([
    provideHttpClient(withFetch(), withInterceptors([networkActivityInterceptor])),
  ]);
}
