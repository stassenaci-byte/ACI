import { describe, it, expect } from 'vitest';
import { handleExecuteCognitiveGoal } from '../src/routes/cognitive.js';
import type { RouteContext } from '../src/http/router.js';

describe('Cognitive Rate Limit Atomicity Integration', () => {
  it('enforces rate limit of 30 requests and returns 429 with Retry-After header', async () => {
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

    const requests = Array.from({ length: 35 }, () => {
      const req = new Request('https://example.com/api/cognitive/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ objective: 'Test goal execution rate limit' })
      });
      return handleExecuteCognitiveGoal({
        request: req,
        env: mockEnv,
        params: {}
      } as unknown as RouteContext);
    });

    const responses = await Promise.all(requests);
    const rateLimitedResponses = responses.filter(r => r.status === 429);
    expect(rateLimitedResponses.length).toBeGreaterThan(0);
    
    for (const res of rateLimitedResponses) {
      expect(res.headers.get('Retry-After')).toBe('60');
    }
  });
});
