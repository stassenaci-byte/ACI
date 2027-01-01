import { describe, it, expect, beforeEach } from 'vitest';
import { handleExecuteCognitiveGoal } from '../src/routes/cognitive.js';
import type { RouteContext } from '../src/http/router.js';

describe('Cognitive Endpoint Rate Limiting and Validation', () => {
  it('enforces rate limit boundaries and returns 429 when max requests exceeded', async () => {
    const mockDb = {
      prepare: () => ({
        bind: () => ({
          first: async () => ({ request_count: 31 })
        })
      })
    };

    const ctx = {
      request: new Request('http://localhost/api/cognitive/goal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ objective: 'Test objective for rate limit check' })
      }),
      env: { DB: mockDb },
      params: {}
    } as unknown as RouteContext;

    const response = await handleExecuteCognitiveGoal(ctx);
    expect(response.status).toBe(429);
    const body = await response.json() as any;
    expect(body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });

  it('rejects invalid JSON payloads with 400 status', async () => {
    const mockDb = {
      prepare: () => ({
        bind: () => ({
          first: async () => ({ request_count: 1 })
        })
      })
    };

    const ctx = {
      request: new Request('http://localhost/api/cognitive/goal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'invalid-json-structure'
      }),
      env: { DB: mockDb },
      params: {}
    } as unknown as RouteContext;

    const response = await handleExecuteCognitiveGoal(ctx);
    expect(response.status).toBe(400);
    const body = await response.json() as any;
    expect(body.error.code).toBe('INVALID_REQUEST');
  });
});
