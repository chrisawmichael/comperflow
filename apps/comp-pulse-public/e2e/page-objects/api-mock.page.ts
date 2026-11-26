import { BasePage, type InterceptedRequest, type MockResponse } from '@mechris3/glassbox';

const json = (body: unknown, status = 200): MockResponse => ({ status, body: JSON.stringify(body) });

/** Mocks the workers API and GoTrue so journeys need no live Supabase. */
export class ApiMockPage extends BasePage {
  async enableAnonymousMocks() {
    await this.interceptRequests(
      ['*/api/*', 'http://127.0.0.1:54321/auth/v1/*'],
      async (request: InterceptedRequest): Promise<MockResponse | null> => {
        const url = request.url;
        // Cross-origin calls to GoTrue send custom headers, so the browser preflights them.
        if (request.method === 'OPTIONS') {
          return {
            status: 204,
            headers: { 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' },
            body: '',
          };
        }
        if (url.includes('/api/config')) {
          return json({ supabaseUrl: 'http://127.0.0.1:54321', supabaseAnonKey: 'e2e-anon-key' });
        }
        if (url.includes('/api/competitions/list')) {
          return json({
            items: [
              {
                id: '30000000-0000-4000-8000-000000000001',
                title: 'E2E Coffee Hamper',
                description: 'A mocked competition.',
                url: 'https://example.com/e2e',
                canonicalUrl: 'https://example.com/e2e',
                endDate: '2030-01-15',
                labels: [],
                entryFrequency: 'one-off',
                prizeValue: 100,
                prizeDescription: 'Coffee',
                entryQuestion: null,
                entryAnswer: null,
                status: 'live',
                trackingState: 'neutral',
                channelCount: 1,
                firstSeenAt: '2026-01-01T00:00:00.000Z',
                updatedAt: '2026-01-01T00:00:00.000Z',
                publishedAt: '2026-01-01T00:00:00.000Z',
              },
            ],
            total: 1,
            counts: { entered: 0, ignored: 0, neutral: 1 },
            labelFacets: [],
          });
        }
        if (url.includes('/api/me')) {
          return json({ error: { code: 'unauthorized', message: 'Sign in required' } }, 401);
        }
        if (url.includes('/auth/v1/signup')) {
          return json({
            id: '00000000-0000-4000-8000-0000000000aa',
            aud: 'authenticated',
            role: '',
            email: 'new.user@example.com',
            identities: [{ identity_id: 'e2e', provider: 'email' }],
            app_metadata: {},
            user_metadata: {},
            created_at: '2026-01-01T00:00:00.000Z',
          });
        }
        if (url.includes('/auth/v1/')) {
          return json({ message: 'not mocked' }, 400);
        }
        return json({ error: { code: 'not_found', message: 'not mocked' } }, 404);
      },
    );
  }
}
