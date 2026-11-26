const RETURN_URL_KEY = 'cp-auth-return-url';

/** Accepts same-site paths only, so a crafted returnUrl cannot send the user to another site. */
export function safeReturnUrl(value: string | null | undefined): string {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\') ? value : '/';
}

/** Kept in sessionStorage so it survives the OAuth redirect to the provider and back. */
export function rememberReturnUrl(url: string): void {
  try {
    globalThis.sessionStorage?.setItem(RETURN_URL_KEY, safeReturnUrl(url));
  } catch {
    // Storage can be blocked. The user then lands on the home page after signing in.
  }
}

export function takeReturnUrl(): string {
  try {
    const stored = globalThis.sessionStorage?.getItem(RETURN_URL_KEY);
    globalThis.sessionStorage?.removeItem(RETURN_URL_KEY);
    return safeReturnUrl(stored);
  } catch {
    return '/';
  }
}
