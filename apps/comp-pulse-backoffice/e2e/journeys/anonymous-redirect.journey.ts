import { Journey } from '@mechris3/glassbox';
import { ApiMockPage } from '../page-objects/api-mock.page';
import { LoginPage } from '../page-objects/login.page';

/** An anonymous visit to the backoffice lands on the login page. */
export class AnonymousRedirectJourney extends Journey {
  apiMock = this.page(ApiMockPage);
  login = this.page(LoginPage);

  async execute() {
    await this.apiMock.enableAnonymousMocks();
    await this.login.goto('/');
    await this.login.verifyOnLoginPage();
  }
}
