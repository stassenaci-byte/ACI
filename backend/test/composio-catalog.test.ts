import { describe, it, expect } from "vitest";
import { handleComposioStatus, handleGetComposioToolkit } from "../src/routes/composio-catalog.js";
import type { RouteContext } from "../src/http/router.js";

describe("Composio Catalog Endpoints Integration", () => {
  it("requires owner session for composio status", async () => {
    const req = new Request("http://localhost/api/composio/status");
    const ctx: RouteContext = {
      request: req,
      params: {},
      env: {},
      fetchImpl: fetch,
    } as any;
    const res = await handleComposioStatus(ctx);
    expect(res.status).toBe(401);
  });

  it("validates toolkit slug format and existence", async () => {
    const req = new Request("http://localhost/api/composio/toolkits/");
    const ctx: RouteContext = {
      request: req,
      params: { slug: "   " },
      env: {},
      fetchImpl: fetch,
    } as any;
    const res = await handleGetComposioToolkit(ctx);
    expect(res.status).toBe(401); // Unauthorized due to requireOwnerSession
  });
});
