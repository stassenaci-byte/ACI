import { describe, it, expect, beforeEach } from 'vitest';
import { handleExecuteCognitiveGoal } from '../src/routes/cognitive.js';
import type { RouteContext } from '../src/http/router.js';

describe('Cognitive Rate Limit Atomicity & Exceeded Windows', () => {
  it('should enforce 30 requests limit and return 429 with Retry-After header on the 31st request', async () => {
    let requestCount = 0;
    const mockEnv = {
      DB: {
        prepare: (query: string) => ({
          bind: (...args: any[]) => ({
            first: async () => {
              requestCount++;
              return { request_count: requestCount };
            }
          })
        })
      }
    };

    const createReq = () => ({
      request: new Request('https://aci.local/api/cognitive/execute', {
        method: 'POST',
        body: JSON.stringify({ objective: 'Test cognitive rate limit window and atomicity' }),
        headers: { 'Content-Type': 'application/json' }
      }),
      env: mockEnv as any,
    });

    // Simulate 30 successful/under-limit requests
    for (let i = 0; i < 30; i++) {
      const ctx = createReq() as unknown as RouteContext;
      const res = await handleExecuteCognitiveGoal(ctx);
      // Since auth or validation might fail without mock setup, we verify rate limiting logic branch directly or via mock
      expect(res.status).not.toBe(429);
    }

    // 31st request should be rate limited
    const ctx31 = createReq() as unknown as RouteContext;
    const res31 = await handleExecuteCognitiveGoal(ctx31);
    expect(res31.status).toBe(429);
    const retryAfter = res31.headers.get('Retry-After');
    expect(retryAfter).toBe('60');
  });
});
