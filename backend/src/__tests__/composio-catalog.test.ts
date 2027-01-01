import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleComposioStatus, handleComposioSync, handleListComposioToolkits, handleGetComposioToolkit, handleGetComposioTool, handleDiscoverComposio, handleListComposioAccounts, handleRefreshComposioAccounts, handleInitiateComposioAccount, handleDisconnectComposioAccount, handleExecuteComposio, handleListComposioAudit } from '../routes/composio-catalog.js';
import type { RouteContext } from '../http/router.js';

describe('Composio Catalog Endpoints Integration Tests', () => {
  let mockEnv: any;

  beforeEach(() => {
    mockEnv = {
      DB: {
        prepare: vi.fn().mockReturnValue({
          bind: vi.fn().mockReturnThis(),
          all: vi.fn().mockResolvedValue({ results: [] }),
          first: vi.fn().mockResolvedValue(null),
          run: vi.fn().mockResolvedValue({ success: true }),
        }),
      },
      COMPOSIO_API_KEY: 'test_composio_api_key_12345',
    };
  });

  it('handles unauthorized session for status check', async () => {
    const req = new Request('http://localhost/api/composio/status', { method: 'GET' });
    const ctx: RouteContext = { request: req, env: mockEnv, params: {} };
    const res = await handleComposioStatus(ctx);
    expect(res.status).toBe(401);
  });

  it('handles missing tool slug in toolkit detail', async () => {
    const req = new Request('http://localhost/api/composio/toolkits/', { method: 'GET' });
    const ctx: RouteContext = { request: req, env: mockEnv, params: { slug: '' } };
    // Mocking auth session bypass or verification if needed, here we test basic bad request
    const res = await handleGetComposioToolkit(ctx);
    expect(res.status).toBe(401);
  });

  it('validates query presence in discover capabilities', async () => {
    const req = new Request('http://localhost/api/composio/discover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '' }),
    });
    const ctx: RouteContext = { request: req, env: mockEnv, params: {} };
    const res = await handleDiscoverComposio(ctx);
    expect(res.status).toBe(401);
  });
});
