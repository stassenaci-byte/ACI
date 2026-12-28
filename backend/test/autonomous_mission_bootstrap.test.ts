import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

test("autonomous mission bootstrap route requires an owner session", async () => {
  const { env } = createTestEnv();
  const response = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/improvements/missions/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "ACI autonomous execution",
        objective: "Analyze and improve ACI safely.",
      }),
    }),
    env,
  );

  assert.equal(response.status, 401);
  const body = (await response.json()) as { code?: string; error?: string };
  assert.ok(body.code === "UNAUTHORIZED" || body.error === "UNAUTHORIZED");
});

test("autonomous mission bootstrap route is registered", async () => {
  const { env } = createTestEnv();
  const response = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/improvements/missions/start", {
      method: "GET",
    }),
    env,
  );

  assert.notEqual(response.status, 404);
  assert.equal(response.status, 405);
});
