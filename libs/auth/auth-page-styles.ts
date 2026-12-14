/** Card layout shared by the auth pages. Semantic tokens only. */
export const AUTH_PAGE_STYLES = `
  :host {
    display: grid;
    place-items: start center;
    padding: 3rem 1rem;
  }
  .card {
    width: min(100%, 24rem);
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
    padding: 1.5rem;
    border: 1px solid var(--color-border-subtle);
    border-radius: 14px;
    background: var(--color-bg-surface);
    color: var(--color-text-primary);
  }
  h1 {
    margin: 0;
    font-size: 1.3rem;
    letter-spacing: -0.02em;
  }
  p {
    margin: 0;
    color: var(--color-text-secondary);
    font-size: 0.88rem;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--color-text-secondary);
  }
  input {
    padding: 0.5rem 0.65rem;
    border: 1px solid var(--color-border-strong);
    border-radius: 8px;
    background: var(--color-bg-inset);
    color: var(--color-text-primary);
    font-size: 0.9rem;
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .primary {
    padding: 0.55rem 0.8rem;
    border: 0;
    border-radius: 8px;
    background: var(--color-accent);
    color: var(--color-on-accent);
    font-weight: 700;
  }
  .secondary {
    padding: 0.5rem 0.8rem;
    border: 1px solid var(--color-border-strong);
    border-radius: 8px;
    background: var(--color-bg-raised);
    color: var(--color-text-primary);
    font-weight: 600;
  }
  .provider {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.55rem;
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-accent);
    font-size: 0.82rem;
    text-align: left;
    text-decoration: underline;
  }
  /* The way out of the auth pages, above the heading so it is the first thing offered. */
  .legal a {
    color: var(--color-accent);
  }
  .back {
    align-self: flex-start;
    font-weight: 600;
    text-decoration: none;
  }
  .back:hover {
    text-decoration: underline;
  }
  button:disabled {
    opacity: 0.6;
  }
  .error {
    color: var(--color-danger-text);
    background: color-mix(in srgb, var(--color-danger) 14%, transparent);
    padding: 0.5rem 0.65rem;
    border-radius: 8px;
    font-size: 0.84rem;
  }
  .notice {
    color: var(--color-text-primary);
    background: var(--color-bg-raised);
    padding: 0.5rem 0.65rem;
    border-radius: 8px;
    font-size: 0.84rem;
  }
  .divider {
    text-align: center;
    color: var(--color-text-tertiary);
    font-size: 0.75rem;
  }
`;
