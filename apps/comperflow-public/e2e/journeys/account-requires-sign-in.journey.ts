import { Journey } from '@mechris3/glassbox';
import { ApiMockPage } from '../page-objects/api-mock.page';
import { LoginPage } from '../page-objects/login.page';

/** An anonymous visitor who opens /account is sent to the login page. */
export class AccountRequiresSignInJourney extends Journey {
  apiMock = this.page(ApiMockPage);
  login = this.page(LoginPage);

  async execute() {
    await this.apiMock.enableAnonymousMocks();
    await this.login.goto('/account');
    await this.login.verifyOnLoginPage();
  }
}
