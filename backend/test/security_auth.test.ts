import assert from "node:assert/strict";
import test from "node:test";
import { cleanupExpiredOAuthStates, insertOAuthState } from "../src/db/drive.js";
import {
  cleanupExpiredSessions,
  cleanupStaleAuthRateLimits,
  createOwner,
  OwnerAlreadyExistsError,
} from "../src/db/owners.js";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

test("Owner bootstrap enforces secret, single-owner lock, PBKDF2 login, and session logout", async () => {
  const { env } = createTestEnv();

  // Wrong bootstrap secret -> 403
  const badSecret = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "owner@aci.local",
        password: "strong-owner-passphrase-123",
        bootstrap_secret: "wrong",
      }),
    }),
    env
  );
  assert.equal(badSecret.status, 403);

  // Valid bootstrap (including leading/trailing whitespace around secret) -> 201
  const created = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "owner@aci.local",
        password: "strong-owner-passphrase-123",
        bootstrap_secret: `  ${env.ACI_BOOTSTRAP_SECRET}  `,
      }),
    }),
    env
  );
  assert.equal(created.status, 201);
  const createdJson = (await created.json()) as { session_token: string; expires_at: number };
  const ttlMs = createdJson.expires_at - Date.now();
  assert.ok(ttlMs > 6.9 * 24 * 60 * 60 * 1000 && ttlMs <= 7 * 24 * 60 * 60 * 1000 + 5000);

  // Second bootstrap attempt -> 409 Conflict
  const secondBootstrap = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "attacker@aci.local",
        password: "another-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(secondBootstrap.status, 409);
  const secondBody = (await secondBootstrap.json()) as { code: string };
  assert.equal(secondBody.code, "OWNER_ALREADY_EXISTS");

  // Logout revokes session
  const logoutRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${createdJson.session_token}` },
    }),
    env
  );
  assert.equal(logoutRes.status, 200);

  // Revoked token is rejected
  const afterLogout = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/session", {
      headers: { Authorization: `Bearer ${createdJson.session_token}` },
    }),
    env
  );
  assert.equal(afterLogout.status, 401);

  // Re-login with PBKDF2 password works
  const loginRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "owner@aci.local",
        password: "strong-owner-passphrase-123",
      }),
    }),
    env
  );
  assert.equal(loginRes.status, 200);
  const loginJson = (await loginRes.json()) as { session_token: string };

  // Authenticated POST /v1/chat/turns and POST /v1/files/presign validate inputs (400 on empty body)
  const emptyChatRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${loginJson.session_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    }),
    env
  );
  assert.equal(emptyChatRes.status, 400);

  const emptyPresignRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/files/presign", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${loginJson.session_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    }),
    env
  );
  assert.equal(emptyPresignRes.status, 400);
  const emptyPresignBody = (await emptyPresignRes.json()) as { code: string };
  assert.equal(emptyPresignBody.code, "INVALID_FILENAME");
});

test("Bootstrap fails closed with 503 when ACI_BOOTSTRAP_SECRET is missing, empty, or whitespace-only", async () => {
  for (const invalidSecret of [undefined, "", "   \t\n  "]) {
    const { env, db } = createTestEnv({ ACI_BOOTSTRAP_SECRET: invalidSecret });
    const res = await handleWorkerRequest(
      new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "owner@aci.local",
          password: "strong-owner-passphrase-123",
          bootstrap_secret: invalidSecret ?? "",
        }),
      }),
      env
    );
    assert.equal(res.status, 503);
    const body = (await res.json()) as { code: string };
    assert.equal(body.code, "BOOTSTRAP_NOT_CONFIGURED");
    const row = db.raw.prepare("SELECT COUNT(*) AS cnt FROM aci_owners").get() as { cnt: number };
    assert.equal(row.cnt, 0);
  }
});

test("Database singleton constraint blocks concurrent bootstrap races and direct second-owner inserts", async () => {
  const { env, db } = createTestEnv();

  const reqA = handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.10" },
      body: JSON.stringify({
        email: "owner-a@aci.local",
        password: "strong-owner-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  const reqB = handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.11" },
      body: JSON.stringify({
        email: "owner-b@aci.local",
        password: "strong-owner-passphrase-456",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );

  const [resA, resB] = await Promise.all([reqA, reqB]);
  const statuses = [resA.status, resB.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 409]);

  const conflictRes = resA.status === 409 ? resA : resB;
  const conflictBody = (await conflictRes.json()) as { code: string };
  assert.equal(conflictBody.code, "OWNER_ALREADY_EXISTS");

  const row = db.raw.prepare("SELECT COUNT(*) AS cnt FROM aci_owners").get() as { cnt: number };
  assert.equal(row.cnt, 1);

  await assert.rejects(
    () =>
      createOwner(env.DB, {
        id: "second-owner-direct",
        email: "third@aci.local",
        displayName: "Third",
        passwordHash: "hash",
        passwordSalt: "salt",
        now: Date.now(),
      }),
    (err: unknown) => err instanceof OwnerAlreadyExistsError
  );
});

test("Bootstrap and login enforce persistent D1 rate limiting and protect secrets", async () => {
  const { env } = createTestEnv();

  // 5 bad bootstrap secrets -> 403, 6th -> 429
  for (let i = 0; i < 5; i++) {
    const res = await handleWorkerRequest(
      new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.1" },
        body: JSON.stringify({
          email: "owner@aci.local",
          password: "strong-owner-passphrase-123",
          bootstrap_secret: `wrong-${i}`,
        }),
      }),
      env
    );
    assert.equal(res.status, 403);
  }

  const lockedBootstrap = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.1" },
      body: JSON.stringify({
        email: "owner@aci.local",
        password: "strong-owner-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(lockedBootstrap.status, 429);
  assert.ok(Number(lockedBootstrap.headers.get("Retry-After")) >= 1);

  // Bootstrap from clean IP succeeds
  const created = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.2" },
      body: JSON.stringify({
        email: "owner@aci.local",
        password: "strong-owner-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(created.status, 201);

  // 5 failed attempts against an unknown email -> 401, then 6th -> 429 (uniform behavior)
  for (let i = 0; i < 5; i++) {
    const res = await handleWorkerRequest(
      new Request("https://aci.example.workers.dev/v1/owner/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.3" },
        body: JSON.stringify({
          email: "nonexistent@aci.local",
          password: "wrong-password-1234",
        }),
      }),
      env
    );
    assert.equal(res.status, 401);
  }
  const lockedUnknown = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.3" },
      body: JSON.stringify({
        email: "nonexistent@aci.local",
        password: "wrong-password-1234",
      }),
    }),
    env
  );
  assert.equal(lockedUnknown.status, 429);

  // 5 failed attempts against real owner email -> 401, then 6th (even with right password) -> 429
  for (let i = 0; i < 5; i++) {
    const res = await handleWorkerRequest(
      new Request("https://aci.example.workers.dev/v1/owner/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.4" },
        body: JSON.stringify({
          email: "owner@aci.local",
          password: `wrong-password-${i}`,
        }),
      }),
      env
    );
    assert.equal(res.status, 401);
    const text = await res.text();
    assert.ok(!text.includes("wrong-password"));
    assert.ok(!text.includes(env.ACI_BOOTSTRAP_SECRET!));
  }

  const lockedOwner = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.4" },
      body: JSON.stringify({
        email: "owner@aci.local",
        password: "strong-owner-passphrase-123",
      }),
    }),
    env
  );
  assert.equal(lockedOwner.status, 429);
  assert.ok(Number(lockedOwner.headers.get("Retry-After")) >= 1);
});

test("Expired sessions fail authentication and cleanup helpers prune stale sessions, OAuth states, and rate limits", async () => {
  const { env, db } = createTestEnv();

  const created = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "owner@aci.local",
        password: "strong-owner-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(created.status, 201);
  const { session_token: activeToken, owner } = (await created.json()) as {
    session_token: string;
    owner: { id: string };
  };

  // Second login creates another session we will expire in DB
  const login2 = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "owner@aci.local",
        password: "strong-owner-passphrase-123",
      }),
    }),
    env
  );
  const { session_token: expiredToken } = (await login2.json()) as { session_token: string };

  // Force the second session's expires_at to the past
  db.raw
    .prepare("UPDATE aci_sessions SET expires_at = ? WHERE id != (SELECT id FROM aci_sessions ORDER BY rowid ASC LIMIT 1)")
    .run(Date.now() - 1000);

  const expiredCheck = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/session", {
      headers: { Authorization: `Bearer ${expiredToken}` },
    }),
    env
  );
  assert.equal(expiredCheck.status, 401);

  const activeCheck = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/session", {
      headers: { Authorization: `Bearer ${activeToken}` },
    }),
    env
  );
  assert.equal(activeCheck.status, 200);

  // Seed one expired OAuth state and one still-valid OAuth state
  const now = Date.now();
  await insertOAuthState(env.DB, {
    id: "state-expired",
    ownerId: owner.id,
    slotIndex: 1,
    stateHash: "expired-hash",
    pkceVerifierCiphertext: "c",
    pkceVerifierIv: "i",
    redirectUri: "https://aci.example.workers.dev/v1/drive/oauth/callback",
    expiresAt: now - 1000,
    now: now - 600_000,
  });
  await insertOAuthState(env.DB, {
    id: "state-valid",
    ownerId: owner.id,
    slotIndex: 2,
    stateHash: "valid-hash",
    pkceVerifierCiphertext: "c",
    pkceVerifierIv: "i",
    redirectUri: "https://aci.example.workers.dev/v1/drive/oauth/callback",
    expiresAt: now + 600_000,
    now,
  });

  // Seed one stale unlocked rate limit and one active locked rate limit
  db.raw
    .prepare(
      "INSERT INTO auth_rate_limits (rate_key, failed_count, window_started_at, locked_until, updated_at) VALUES (?, 2, ?, NULL, ?)"
    )
    .run("stale-key", now - 48 * 60 * 60 * 1000, now - 48 * 60 * 60 * 1000);
  db.raw
    .prepare(
      "INSERT INTO auth_rate_limits (rate_key, failed_count, window_started_at, locked_until, updated_at) VALUES (?, 5, ?, ?, ?)"
    )
    .run("active-lock-key", now - 48 * 60 * 60 * 1000, now + 300_000, now - 48 * 60 * 60 * 1000);

  const prunedSessions = await cleanupExpiredSessions(env.DB, now);
  const prunedStates = await cleanupExpiredOAuthStates(env.DB, now);
  const prunedRateLimits = await cleanupStaleAuthRateLimits(env.DB, now);

  assert.equal(prunedSessions, 1);
  assert.equal(prunedStates, 1);
  assert.equal(prunedRateLimits, 1);

  const remainingSessions = db.raw.prepare("SELECT COUNT(*) AS cnt FROM aci_sessions").get() as {
    cnt: number;
  };
  const remainingStates = db.raw.prepare("SELECT id FROM oauth_states").all() as { id: string }[];
  const remainingLimits = db.raw.prepare("SELECT rate_key FROM auth_rate_limits").all() as {
    rate_key: string;
  }[];

  assert.equal(remainingSessions.cnt, 1);
  assert.deepEqual(remainingStates.map((r) => r.id), ["state-valid"]);
  assert.deepEqual(remainingLimits.map((r) => r.rate_key), ["active-lock-key"]);
});

test("OAuth error callback does not reflect untrusted query input into HTML", async () => {
  const { env } = createTestEnv();

  const res = await handleWorkerRequest(
    new Request(
      "https://aci.example.workers.dev/v1/drive/oauth/callback?error=%3Cscript%3Ealert(1)%3C/script%3E"
    ),
    env
  );
  assert.equal(res.status, 400);
  const html = await res.text();
  // Missing state is rejected before any provider-supplied error is considered.
  assert.ok(html.includes("Missing or malformed OAuth state"));
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
});
