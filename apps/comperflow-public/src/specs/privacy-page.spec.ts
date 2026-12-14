import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { LEGAL } from '../app/models/legal';
import { PrivacyPage } from '../app/pages/privacy-page';

describe('PrivacyPage', () => {
  it('names the controller contact and links the account export and deletion page', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(PrivacyPage);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const mail = root.querySelector<HTMLAnchorElement>('[data-testid="contact-email"]');
    expect(mail?.getAttribute('href')).toBe(`mailto:${LEGAL.contactEmail}`);
    expect(root.querySelector('a[href="/account"]')).not.toBeNull();
    expect(root.textContent).toContain('Privacy policy');
  });
});
