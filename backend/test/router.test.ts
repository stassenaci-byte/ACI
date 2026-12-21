import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

test("Router returns 404 for unknown paths and 405 for wrong HTTP method", async () => {
  const { env } = createTestEnv();

  const notFound = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/does-not-exist"),
    env
  );
  assert.equal(notFound.status, 404);
  const nfBody = (await notFound.json()) as { code: string };
  assert.equal(nfBody.code, "NOT_FOUND");

  const methodNotAllowed = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/health", { method: "POST" }),
    env
  );
  assert.equal(methodNotAllowed.status, 405);
  const mnaBody = (await methodNotAllowed.json()) as { code: string };
  assert.equal(mnaBody.code, "METHOD_NOT_ALLOWED");
});

test("Router rejects malformed percent-encoding in path parameters without throwing", async () => {
  const { env } = createTestEnv();
  const response = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/memory/records/%E0%A4%A"),
    env
  );
  assert.equal(response.status, 400);
  const body = (await response.json()) as { code: string };
  assert.equal(body.code, "INVALID_PATH_ENCODING");
});

test("Router exposes all Android contract endpoints with security headers", async () => {
  const { env } = createTestEnv();

  const health = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/health"),
    env
  );
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(health.headers.get("X-Frame-Options"), "DENY");
  assert.equal(health.headers.get("Cache-Control"), "no-store");

  // Protected Android contract routes exist and enforce auth (401 rather than 404)
  const protectedRoutes: Array<[string, string]> = [
    ["POST", "/v1/chat/turns"],
    ["GET", "/v1/creations"],
    ["GET", "/v1/memory/summary"],
    ["GET", "/v1/memory/records"],
    ["POST", "/v1/memory/records"],
    ["POST", "/v1/files/presign"],
    ["GET", "/v1/drive/slots"],
    ["POST", "/v1/drive/slots/1/oauth/start"],
  ];

  for (const [method, path] of protectedRoutes) {
    const res = await handleWorkerRequest(
      new Request(`https://aci.example.workers.dev${path}`, { method }),
      env
    );
    assert.equal(res.status, 401, `Expected 401 for unauthenticated ${method} ${path}`);
  }
});
