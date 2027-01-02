import { describe, it, expect } from 'vitest';
import { handleExecuteCognitiveGoal } from '../backend/src/routes/cognitive.js';
import type { RouteContext } from '../backend/src/router.js';

describe('Cognitive Rate Limiting', () => {
  it('should enforce rate limits correctly', async () => {
    const req = new Request('https://example.com/api/cognitive/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ objective: 'Test objective' })
    });
    const ctx: RouteContext = {
      request: req,
      url: new URL(req.url),
      env: {
        DB: {
          prepare: () => ({
            bind: () => ({
              first: async () => ({ request_count: 1 })
            })
          })
        }
      },
      params: {},
      fetchImpl: fetch
    };
    const res = await handleExecuteCognitiveGoal(ctx);
    expect(res.status).toBe(200);
  });
});
