import { BasePage } from '@mechris3/glassbox';

export class DirectoryPage extends BasePage {
  private selectors = {
    row: '[data-testid="competition-row"]',
    toggle: '[data-testid^="tracking-toggle-"]',
  };

  async open() {
    await this.goto('/');
    await this.waitForSelector(this.selectors.row);
  }

  async verifyCompetitionCount(expected: number) {
    const count = await this.countElements(this.selectors.row);
    if (count !== expected) throw new Error(`Expected ${expected} competitions, got ${count}`);
  }

  async clickFirstTrackingToggle() {
    await this.click(this.selectors.toggle);
  }
}
