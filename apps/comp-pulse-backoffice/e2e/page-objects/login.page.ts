import { BasePage } from '@mechris3/glassbox';

export class LoginPage extends BasePage {
  private selectors = {
    email: '[data-testid="email"]',
    password: '[data-testid="password"]',
    submit: '[data-testid="submit"]',
    toggleMode: '[data-testid="toggle-mode"]',
    checkEmail: '[data-testid="check-email"]',
  };

  async verifyOnLoginPage() {
    await this.waitForSelector(this.selectors.email);
    const url = await this.getCurrentUrl();
    if (!url.includes('/login')) throw new Error(`Expected the login page, got ${url}`);
  }

  async signUp(email: string, password: string) {
    await this.click(this.selectors.toggleMode);
    await this.fill(this.selectors.email, email);
    await this.fill(this.selectors.password, password);
    await this.click(this.selectors.submit);
  }

  async verifyCheckEmailShown() {
    await this.waitForSelector(this.selectors.checkEmail);
  }
}
