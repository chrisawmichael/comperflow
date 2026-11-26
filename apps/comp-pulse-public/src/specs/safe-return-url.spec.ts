// Spec for safeReturnUrl in libs/auth/auth.service.ts. Lives here because the libs have no test target.
import { safeReturnUrl } from '@comp-pulse/auth';

describe('safeReturnUrl', () => {
  it('keeps same-site paths, including query and fragment', () => {
    expect(safeReturnUrl('/')).toBe('/');
    expect(safeReturnUrl('/competitions?sort=title#top')).toBe('/competitions?sort=title#top');
  });

  it.each([null, undefined, '', 'competitions', 'https://evil.example', '//evil.example', '/\\evil.example', '/a\\b'])(
    'falls back to the home page for %s',
    (value) => {
      expect(safeReturnUrl(value)).toBe('/');
    },
  );
});
