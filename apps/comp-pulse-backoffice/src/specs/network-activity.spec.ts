import type { HttpInterceptorFn } from '@angular/common/http';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { NetworkActivity, provideNetworkActivity } from '@comp-pulse/loading';

const probe: HttpInterceptorFn = (request, next) => next(request.clone({ setHeaders: { 'X-Probe': 'yes' } }));

beforeEach(() => {
  TestBed.configureTestingModule({
    providers: [
      // `provideAuth()` makes the same call with the bearer interceptor; both must apply.
      provideNetworkActivity(),
      provideHttpClient(withInterceptors([probe])),
      provideHttpClientTesting(),
    ],
  });
});

describe('provideNetworkActivity', () => {
  it('keeps the interceptors from the other provideHttpClient call and counts the request', () => {
    const http = TestBed.inject(HttpClient);
    const activity = TestBed.inject(NetworkActivity);
    const backend = TestBed.inject(HttpTestingController);
    let completed = false;

    http.get('/api/probe', { responseType: 'text' }).subscribe({ complete: () => (completed = true) });
    const request = backend.expectOne('/api/probe');

    expect(activity.busy()).toBe(true);
    expect(request.request.headers.get('X-Probe')).toBe('yes');

    request.flush('ok');
    expect(completed).toBe(true);
    expect(activity.busy()).toBe(false);
  });
});
