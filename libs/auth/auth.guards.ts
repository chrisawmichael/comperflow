import { inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { Router, type CanActivateFn } from '@angular/router';
import { Observable, filter, map, of, take } from 'rxjs';
import { AuthStore } from './auth-store';

/** Emits once start-up and the profile lookup are done. Skips the signal bridge when that already happened. */
function whenSettled(auth: AuthStore): Observable<void> {
  return auth.settled()
    ? of(undefined)
    : toObservable(auth.settled).pipe(
        filter(Boolean),
        take(1),
        map(() => undefined),
      );
}

/** Signed-in users only. Anonymous visitors go to the login page and come back afterwards. */
export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthStore);
  const router = inject(Router);
  return whenSettled(auth).pipe(
    map(() => auth.isAuthenticated() || router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } })),
  );
};

/**
 * Admins only. The decision comes from GET /api/me, so a failed lookup denies access.
 * The API checks every admin call again, so this guard only decides what the UI shows.
 */
export const adminGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthStore);
  const router = inject(Router);
  return whenSettled(auth).pipe(
    map(() => {
      if (!auth.isAuthenticated()) {
        return router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
      }
      return auth.isAdmin() || router.createUrlTree(['/forbidden']);
    }),
  );
};
