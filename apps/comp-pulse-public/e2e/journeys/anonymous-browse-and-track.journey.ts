import { Journey } from '@mechris3/glassbox';
import { ApiMockPage } from '../page-objects/api-mock.page';
import { DirectoryPage } from '../page-objects/directory.page';
import { LoginPage } from '../page-objects/login.page';

/** An anonymous visitor can browse; tracking sends them to the login page. */
export class AnonymousBrowseAndTrackJourney extends Journey {
  apiMock = this.page(ApiMockPage);
  directory = this.page(DirectoryPage);
  login = this.page(LoginPage);

  async execute() {
    await this.apiMock.enableAnonymousMocks();
    await this.directory.open();
    await this.directory.verifyCompetitionCount(1);
    await this.directory.clickFirstTrackingToggle();
    await this.login.verifyOnLoginPage();
  }
}
