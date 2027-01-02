import { describe, it, expect, beforeEach, vi } from 'vitest';
import { handleExecuteCognitiveGoal } from '../src/routes/cognitive.js';
import type { RouteContext } from '../src/http/router.js';

describe('Cognitive Rate Limiting Integration', () => {
  it('should enforce 30 RPM limit and return HTTP 429 when exceeded', async () => {
    let requestCount = 0;
    const mockDb = {
      prepare: () => ({
        bind: () => ({
          first: async () => {
            requestCount++;
            return { request_count: requestCount };
          },
        }),
      }),
    };

    const mockEnv = {
      DB: mockDb,
    };

    const makeRequest = () => new Request('https://example.com/api/cognitive/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ objective: 'Test objective for rate limiting validation' }),
    });

    vi.mock('../src/security/auth.js', () => ({
      requireOwnerSession: async () => ({
        ok: true,
        owner: { ownerId: 'owner_test_123' },
      }),
    }));

    for (let i = 0; i < 30; i++) {
      const ctx: RouteContext = {
        request: makeRequest(),
        env: mockEnv as any,
        params: {},
      };
      const res = await handleExecuteCognitiveGoal(ctx);
      expect(res.status).not.toBe(429);
    }

    const limitedCtx: RouteContext = {
      request: makeRequest(),
      env: mockEnv as any,
      params: {},
    };
    const limitedRes = await handleExecuteCognitiveGoal(limitedCtx);
    expect(limitedRes.status).toBe(429);
    const json = await limitedRes.json() as any;
    expect(json.error.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(limitedRes.headers.get('Retry-After')).toBe('60');
  });
});
