import { describe, it, expect } from 'vitest';
import { handleListCognitiveEngines, handleExecuteCognitiveGoal } from '../src/routes/cognitive.js';
import type { RouteContext } from '../src/http/router.js';

describe('Cognitive Routes Integration', () => {
  it('lists cognitive engines with valid owner session', async () => {
    const req = new Request('http://localhost/api/cognitive/engines', {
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
          }),
        }),
      },
    };
    const ctx: RouteContext = {
      request: req,
      env: env as any,
      params: {},
    };
    const response = await handleListCognitiveEngines(ctx);
    expect(response.status).toBe(200);
    const body = await response.json() as any;
    expect(body).toHaveProperty('total_engines');
    expect(Array.isArray(body.engines)).toBe(true);
  });

  it('enforces rate limiting and input validation on goal execution', async () => {
    const req = new Request('http://localhost/api/cognitive/goals', {
      method: 'POST',
      headers: {
        authorization: 'Bearer owner_test_token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ objective: 'short' }),
    });
    let callCount = 0;
    const env = {
      DB: {
        prepare: (query: string) => ({
          bind: (...args: any[]) => ({
            first: async () => {
              callCount++;
              if (query.includes('aci_cognitive_rate_limits')) {
                return { request_count: 1 };
              }
              return {
                owner_id: 'owner_123',
                token: 'owner_test_token',
                role: 'owner',
              };
            },
          }),
        }),
      },
    };
    const ctx: RouteContext = {
      request: req,
      env: env as any,
      params: {},
    };
    const response = await handleExecuteCognitiveGoal(ctx);
    expect(response.status).toBeGreaterThanOrEqual(400);
  });
});
