import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LEGAL } from '../models/legal';
import { PageMetaService, privacyMeta } from '../services/page-meta.service';

/** The privacy policy (UK GDPR / Data Protection Act 2018, PECR). Reachable without signing in. */
@Component({
  selector: 'cf-privacy',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    <article class="policy" data-testid="privacy-page">
      <a class="back" routerLink="/" data-testid="back-to-directory">← All competitions</a>
      <h1>Privacy policy</h1>
      <p class="meta">
        Last updated <time [attr.datetime]="legal.lastUpdated">{{ legal.lastUpdated }}</time>
      </p>

      <p>
        This policy explains what personal data ComperFlow collects, why, who sees it, how long it is kept and what
        you can do about it. You can browse the directory without an account and without giving us any personal
        data.
      </p>

      <h2 id="who">Who we are</h2>
      <p>
        ComperFlow is run by {{ legal.controllerName }}, an individual, who is the controller of your personal
        data under the UK GDPR. In this policy "we" means {{ legal.controllerName }}. Contact me about anything in
        this policy at
        <a [href]="'mailto:' + legal.contactEmail" data-testid="contact-email">{{ legal.contactEmail }}</a>.
      </p>

      <h2 id="collect">What we collect</h2>
      <h3>If you only browse</h3>
      <p>
        We do not ask for or store anything about you. Our hosting provider receives your IP address and browser
        details in its server logs when it delivers the site, as every web host does.
      </p>
      <h3>If you create an account</h3>
      <ul>
        <li>Your email address, and for email sign-ups a password, which is stored only as a hash.</li>
        <li>For Google sign-in, your Google account identifier, email address and the name on the account.</li>
        <li>Your display name.</li>
        <li>When you signed up and last signed in, and the session tokens that keep you signed in.</li>
        <li>Your tracking choices: which competitions you marked as entered or ignored, and when.</li>
        <li>
          Comments and replies you post. These are public: your display name, the text and the time are shown to
          every visitor.
        </li>
        <li>Reports you send about a listing: the reason, your optional note and the time. Only we see these.</li>
      </ul>
      <p>
        Please do not put sensitive personal data (for example health, religion or politics) in a comment or a
        report. We do not ask for it.
      </p>

      <h2 id="why">Why we use it, and our legal basis</h2>
      <table>
        <thead>
          <tr><th>Purpose</th><th>Data</th><th>Legal basis</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Creating and running your account, signing you in, keeping you signed in</td>
            <td>Email, password hash, Google identifier, session tokens, display name</td>
            <td>Contract: you asked for an account</td>
          </tr>
          <tr>
            <td>Remembering which competitions you entered or ignored</td>
            <td>Tracking choices</td>
            <td>Contract: this is the feature you asked for</td>
          </tr>
          <tr>
            <td>Showing your comments to others</td>
            <td>Display name, comment text, time</td>
            <td>Contract: you chose to post</td>
          </tr>
          <tr>
            <td>Sending the confirmation and password-reset emails you request</td>
            <td>Email address</td>
            <td>Contract</td>
          </tr>
          <tr>
            <td>Moderating comments, handling reports, keeping the service secure and limiting abuse</td>
            <td>Comments, reports, account identifiers, request counts</td>
            <td>Legitimate interests: keeping the directory accurate and safe</td>
          </tr>
        </tbody>
      </table>
      <p>
        We do not sell your data, do not use it for advertising and do not use it for automated decisions that affect
        you. We do not send marketing email.
      </p>

      <h2 id="storage">Cookies and browser storage</h2>
      <p>
        ComperFlow sets no cookies and has no advertising or analytics trackers. It stores a few items in your
        browser. All are needed to run the site or keep a setting you chose, so no consent banner is required.
      </p>
      <table>
        <thead>
          <tr><th>Item</th><th>Purpose</th><th>Lasts</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Sign-in session (local storage, set by our sign-in provider)</td>
            <td>Keeps you signed in</td>
            <td>Until you sign out or the session expires</td>
          </tr>
          <tr>
            <td><code>cf-theme</code></td>
            <td>Your light or dark theme choice</td>
            <td>Until you clear it</td>
          </tr>
          <tr>
            <td><code>comperflow:view-mode</code></td>
            <td>Table or tile view</td>
            <td>Until you clear it</td>
          </tr>
          <tr>
            <td><code>cf-chip-hint-dismissed</code></td>
            <td>Remembers you closed a tip</td>
            <td>Until you clear it</td>
          </tr>
          <tr>
            <td>Return address (session storage)</td>
            <td>Brings you back to the right page after signing in</td>
            <td>Until you close the tab</td>
          </tr>
        </tbody>
      </table>

      <h2 id="sharing">Who we share it with</h2>
      <p>These providers process data for us, under their own data-protection terms:</p>
      <ul>
        <li>Supabase: our database and sign-in service. It holds everything listed under "If you create an account".</li>
        <li>Our web host: delivers the site and keeps standard server logs.</li>
        <li>Google: only if you choose "Continue with Google". Google's own privacy policy applies to that sign-in.</li>
        <li>Our email service: sends the confirmation and password-reset emails you request.</li>
      </ul>
      <p>
        Some of these providers may process data outside the UK. Where they do, the transfer relies on the UK
        adequacy regulations, the UK International Data Transfer Agreement or Addendum, or another safeguard that
        UK law allows. We disclose data to others only when the law requires it.
      </p>

      <h2 id="retention">How long we keep it</h2>
      <ul>
        <li>Account, profile, tracking choices, comments and reports: until you delete your account.</li>
        <li>
          Deleting your account removes them at once, along with replies other people wrote beneath your comments.
        </li>
        <li>
          Copies in database backups and provider logs expire on the provider's own schedule and are not used
          for anything else.
        </li>
        <li>Reports we have resolved are kept only while the account exists.</li>
      </ul>

      <h2 id="rights">Your rights</h2>
      <p>You have the right to:</p>
      <ul>
        <li>
          <strong>Access and portability.</strong> Signed in, open
          <a routerLink="/account">Your account</a> and choose "Download my data" for a JSON file of your profile,
          sign-in details, tracking choices, comments and reports.
        </li>
        <li>
          <strong>Erasure.</strong> On the same page, choose "Delete my account". Everything above is removed.
        </li>
        <li><strong>Rectification.</strong> Email us and we will correct your display name or email address.</li>
        <li>
          <strong>Restriction and objection.</strong> Email us to restrict processing, or to object to processing
          based on legitimate interests.
        </li>
        <li>
          <strong>Withdraw consent.</strong> Where we rely on your consent, you can withdraw it at any time. Signing
          out of Google does not delete your ComperFlow account.
        </li>
      </ul>
      <p>
        We reply within one month. We may ask you to prove who you are before we release or delete data. There is no
        fee.
      </p>

      <h2 id="complaints">Complaints</h2>
      <p>
        Please tell us first so we can put it right. You can also complain to the Information Commissioner's Office:
        <a href="https://ico.org.uk/make-a-complaint/" rel="noopener noreferrer" target="_blank">ico.org.uk</a>,
        0303 123 1113.
      </p>

      <h2 id="children">Children</h2>
      <p>ComperFlow is not meant for children under 13, and we do not knowingly create accounts for them.</p>

      <h2 id="security">Security</h2>
      <p>
        Traffic uses HTTPS. Passwords are hashed and never readable by us. Database access is limited to the service
        accounts that need it. No system is perfectly secure; if a breach puts your rights at risk we will tell you
        and the ICO as the law requires.
      </p>

      <h2 id="changes">Changes</h2>
      <p>
        When this policy changes we update the date at the top. For a material change we will also tell account
        holders by email.
      </p>
    </article>
  `,
  styles: `
    :host {
      display: block;
      padding: 2rem clamp(0.9rem, 3vw, 2rem) 3rem;
    }
    .policy {
      width: min(100%, 46rem);
      margin: 0 auto;
      color: var(--color-text-primary);
      line-height: 1.55;
      font-size: 0.95rem;
    }
    .back {
      display: inline-block;
      margin-bottom: 1rem;
      color: var(--color-accent);
      font-weight: 600;
      text-decoration: none;
    }
    .back:hover {
      text-decoration: underline;
    }
    h1 {
      margin: 0 0 0.25rem;
      font-size: 1.6rem;
      letter-spacing: -0.02em;
    }
    h2 {
      margin: 2rem 0 0.5rem;
      font-size: 1.15rem;
    }
    h3 {
      margin: 1rem 0 0.35rem;
      font-size: 0.95rem;
    }
    p,
    ul {
      margin: 0.5rem 0;
      color: var(--color-text-secondary);
    }
    ul {
      padding-left: 1.2rem;
    }
    li {
      margin: 0.3rem 0;
    }
    .meta {
      font-size: 0.82rem;
      color: var(--color-text-tertiary);
    }
    a {
      color: var(--color-accent);
    }
    table {
      width: 100%;
      margin: 0.75rem 0;
      border-collapse: collapse;
      font-size: 0.85rem;
    }
    th,
    td {
      padding: 0.5rem 0.6rem;
      border: 1px solid var(--color-border-subtle);
      text-align: left;
      vertical-align: top;
      color: var(--color-text-secondary);
    }
    th {
      background: var(--color-bg-surface);
      color: var(--color-text-primary);
    }
    code {
      font-size: 0.82rem;
    }
    @media (max-width: 620px) {
      table {
        display: block;
        overflow-x: auto;
      }
    }
  `,
})
export class PrivacyPage implements OnInit {
  private readonly pageMeta = inject(PageMetaService);
  protected readonly legal = LEGAL;

  ngOnInit(): void {
    this.pageMeta.set(privacyMeta());
  }
}
