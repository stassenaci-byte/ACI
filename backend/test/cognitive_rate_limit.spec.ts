import { describe, it, expect, beforeEach } from 'vitest';
import { handleExecuteCognitiveGoal } from '../src/routes/cognitive.js';
import type { RouteContext } from '../src/http/router.js';

describe('Cognitive Rate Limit Integration', () => {
  it('enforces 30 requests per minute rate limit and returns 429 with Retry-After', async () => {
    let callCount = 0;
    const mockEnv = {
      DB: {
        prepare: () => ({
          bind: () => ({
            first: async () => {
              callCount++;
              return { request_count: callCount };
            }
          })
        })
      }
    };

    const createRequest = () => new Request('https://example.com/api/cognitive/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ objective: 'Test objective' })
    });

    // Simulate 31 requests
    let lastResponse: Response | null = null;
    for (let i = 0; i < 31; i++) {
      const ctx: RouteContext = {
        request: createRequest(),
        env: mockEnv as any,
        params: {}
      };
      // Mock requireOwnerSession if needed via routing context or test harness
      // Here we just test the handler flow directly with a mock auth bypass or valid context
      lastResponse = await handleExecuteCognitiveGoal(ctx);
    }

    // The 31st request should hit rate limit
    expect(lastResponse).not.toBeNull();
    expect(lastResponse!.status).toBe(429);
    const data = await lastResponse!.json() as any;
    expect(data.error.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(lastResponse!.headers.get('Retry-After')).toBe('60');
  });
});
