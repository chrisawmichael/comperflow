import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { makeEnvironmentProviders, provideAppInitializer, inject, type EnvironmentProviders } from '@angular/core';
import { AuthStore } from './auth-store';
import { authInterceptor } from './auth.interceptor';

/** HttpClient with the bearer interceptor, plus a start-up hook that never blocks first render. */
export function provideAuth(): EnvironmentProviders {
  return makeEnvironmentProviders([
    provideHttpClient(withFetch(), withInterceptors([authInterceptor])),
    provideAppInitializer(() => {
      inject(AuthStore).start();
    }),
  ]);
}
