import { routeName } from './sibling-routes';

describe('routeName', () => {
  it('names an email entry route "Email"', () => {
    expect(routeName({ competitionTypeName: null, url: 'mailto:win@example.com?subject=WEEK%2049' })).toBe('Email');
  });

  it('falls back to the host of a web entry page', () => {
    expect(routeName({ competitionTypeName: null, url: 'https://www.example.com/win' })).toBe('example.com');
  });
});
