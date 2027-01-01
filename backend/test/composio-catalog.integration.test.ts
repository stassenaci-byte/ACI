import { describe, it, expect, beforeEach } from 'vitest';
import { handleComposioStatus, handleListComposioToolkits } from '../src/routes/composio-catalog.js';
import type { RouteContext } from '../src/http/router.js';

describe('Composio Catalog Integration', () => {
  it('validates composio status endpoint and db catalog counts', async () => {
    const req = new Request('http://localhost/api/composio/status', {
      headers: { authorization: 'Bearer owner_test_token' },
    });
    const env = {
      DB: {
        prepare: (query: string) => ({
          bind: (...args: any[]) => ({
            first: async () => ({
              owner_id: 'owner_123',
              token: 'owner_test_token',
              role: 'owner',
            }),
            all: async () => ({ results: [] }),
            run: async () => ({ success: true }),
          }),
        }),
      },
      COMPOSIO_API_KEY: 'test_composio_key',
    };
    const ctx: RouteContext = {
      request: req,
      env: env as any,
      params: {},
    };
    const response = await handleComposioStatus(ctx);
    expect(response.status).toBe(200);
    const body = await response.json() as any;
    expect(body).toHaveProperty('configured');
    expect(body).toHaveProperty('counts');
  });
});
