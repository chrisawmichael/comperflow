import { Journey } from '@mechris3/glassbox';
import { ApiMockPage } from '../page-objects/api-mock.page';
import { LoginPage } from '../page-objects/login.page';

/** Email sign-up shows the check-your-email message (GoTrue signup is mocked). */
export class EmailSignUpJourney extends Journey {
  apiMock = this.page(ApiMockPage);
  login = this.page(LoginPage);

  async execute() {
    await this.apiMock.enableAnonymousMocks();
    await this.login.goto('/login');
    await this.login.verifyOnLoginPage();
    await this.login.signUp('new.user@example.com', 'correct-horse-battery');
    await this.login.verifyCheckEmailShown();
  }
}
