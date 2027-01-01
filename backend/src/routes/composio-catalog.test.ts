import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleComposioStatus, handleComposioSync } from './composio-catalog.js';
import type { RouteContext } from '../http/router.js';

vi.mock('../security/auth.js', () => ({
  requireOwnerSession: vi.fn(),
}));

vi.mock('../ai/composio-catalog-sync.js', () => ({
  syncComposioCatalog: vi.fn(),
}));

vi.mock('../env.js', () => ({
  inspectComposioConfig: vi.fn(() => ({ configured: true, apiVersion: 'v1', baseUrl: 'https://example.com', defaultSyncMaxPages: 10, note: '' })),
}));

vi.mock('../db/composio.js', () => ({
  getCatalogCounts: vi.fn(async () => ({ toolkits: 5, tools: 50 })),
  getLatestSyncRun: vi.fn(async () => null),
  listSyncRuns: vi.fn(async () => []),
}));

import { requireOwnerSession } from '../security/auth.js';
import { syncComposioCatalog } from '../ai/composio-catalog-sync.js';

describe('composio-catalog routes integration tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('handleComposioStatus', () => {
    it('returns 401/error response when owner session is invalid', async () => {
      vi.mocked(requireOwnerSession).mockResolvedValueOnce({
        ok: false,
        response: new Response(JSON.stringify({ error: 'UNAUTHORIZED' }), { status: 401 }),
      });

      const ctx = {
        request: new Request('https://api.test/composio/status'),
        env: {} as any,
        params: {},
      } as unknown as RouteContext;

      const res = await handleComposioStatus(ctx);
      expect(res.status).toBe(401);
    });

    it('returns catalog status when owner session is valid', async () => {
      vi.mocked(requireOwnerSession).mockResolvedValueOnce({
        ok: true,
        owner: { ownerId: 'owner_123' },
      } as any);

      const ctx = {
        request: new Request('https://api.test/composio/status'),
        env: { DB: {} } as any,
        params: {},
      } as unknown as RouteContext;

      const res = await handleComposioStatus(ctx);
      expect(res.status).toBe(200);
      const json = await res.json() as any;
      expect(json.configured).toBe(true);
      expect(json.counts.toolkits).toBe(5);
    });
  });

  describe('handleComposioSync', () => {
    it('returns error when owner session is invalid', async () => {
      vi.mocked(requireOwnerSession).mockResolvedValueOnce({
        ok: false,
        response: new Response(JSON.stringify({ error: 'UNAUTHORIZED' }), { status: 401 }),
      });

      const ctx = {
        request: new Request('https://api.test/composio/sync', { method: 'POST', body: '{}' }),
        env: {} as any,
        params: {},
      } as unknown as RouteContext;

      const res = await handleComposioSync(ctx);
      expect(res.status).toBe(401);
    });

    it('triggers sync successfully with valid session and parameters', async () => {
      vi.mocked(requireOwnerSession).mockResolvedValueOnce({
        ok: true,
        owner: { ownerId: 'owner_123' },
      } as any);

      vi.mocked(syncComposioCatalog).mockResolvedValueOnce({
        status: 'completed',
        toolkitsSynced: 2,
        toolsSynced: 10,
      } as any);

      const ctx = {
        request: new Request('https://api.test/composio/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scope: 'full', include_tools: true }),
        }),
        env: { DB: {} } as any,
        params: {},
      } as unknown as RouteContext;

      const res = await handleComposioSync(ctx);
      expect(res.status).toBe(200);
      const json = await res.json() as any;
      expect(json.status).toBe('completed');
    });
  });
});
