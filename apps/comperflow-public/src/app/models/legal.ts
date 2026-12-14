/**
 * Who the privacy policy names as the data controller. Confirm every value before the site goes
 * public: the policy page and the footer read them from here and nowhere else.
 */
export const LEGAL = {
  /** The individual who runs the site and decides how personal data is used. Use your own name. */
  controllerName: 'Your Name',
  /** Address that receives privacy requests. Must be a mailbox someone reads. */
  contactEmail: 'privacy@comperflow.example',
  /** Date the policy text last changed, ISO 8601. Update it whenever privacy-page.ts changes. */
  lastUpdated: '2026-05-01',
} as const;
