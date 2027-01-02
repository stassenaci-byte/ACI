import { describe, it, expect, beforeEach } from 'vitest';
import { handleExecuteCognitiveGoal } from './cognitive.js';
import type { RouteContext } from '../http/router.js';

describe('Cognitive Route Rate Limiting Integration', () => {
  it('enforces the 30-request ceiling and returns 429 with Retry-After header', async () => {
    let requestCount = 0;
    const mockEnv = {
      DB: {
        prepare: () => ({
          bind: () => ({
            first: async () => {
              requestCount++;
              return { request_count: requestCount };
            }
          })
        })
      }
    };

    const ctx = {
      request: new Request('https://example.com/api/cognitive/execute', { method: 'POST' }),
      env: mockEnv as any,
    };

    // Simulate 30 successful requests
    for (let i = 0; i < 30; i++) {
      const res = await handleExecuteCognitiveGoal(ctx);
      expect(res.status).not.toBe(429);
    }

    // 31st request should hit the ceiling
    const resExceeded = await handleExecuteCognitiveGoal(ctx);
    expect(resExceeded.status).toBe(429);
    expect(resExceeded.headers.get('Retry-After')).toBe('60');
  });
});
