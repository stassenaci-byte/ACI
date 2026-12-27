import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

test("Microworker read endpoints require an ACI owner session", async () => {
  const { env } = createTestEnv({ MICROWORKER_API_KEY: "mwk_test_placeholder" });
  const response = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/microworker/me"),
    env
  );
  assert.equal(response.status, 401);
  const body = (await response.json()) as { code: string };
  assert.equal(body.code, "UNAUTHORIZED");
});

test("Microworker connector rejects non-GET methods", async () => {
  const { env } = createTestEnv();
  const response = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/microworker/me", { method: "POST" }),
    env
  );
  assert.equal(response.status, 405);
});

test("Microworker connector does not accept arbitrary upstream resources", async () => {
  const { env } = createTestEnv();
  const response = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/microworker/deposits"),
    env
  );
  // Authentication runs before resource validation, so an unauthenticated caller
  // cannot use the route as an oracle for enabled upstream operations.
  assert.equal(response.status, 401);
});
