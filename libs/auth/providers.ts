import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { makeEnvironmentProviders, provideAppInitializer, inject, type EnvironmentProviders } from '@angular/core';
import { AuthService } from './auth.service';
import { authInterceptor } from './auth.interceptor';

/** HttpClient with the bearer interceptor, plus a start-up hook that never blocks first render. */
export function provideAuth(): EnvironmentProviders {
  return makeEnvironmentProviders([
    provideHttpClient(withFetch(), withInterceptors([authInterceptor])),
    provideAppInitializer(() => {
      void inject(AuthService).init();
    }),
  ]);
}
