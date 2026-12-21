import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { createChatConversation, insertChatTurn } from "../src/db/chat.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

async function bootstrapOwner(env: ReturnType<typeof createTestEnv>["env"]): Promise<string> {
  const response = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "search-owner@aci.local",
        password: "strong-owner-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(response.status, 201);
  return ((await response.json()) as { session_token: string }).session_token;
}

test("chat search finds message content case-insensitively and returns reopenable conversation IDs", async () => {
  const { env, db } = createTestEnv();
  const token = await bootstrapOwner(env);
  const owner = await db.raw
    .prepare("SELECT id FROM aci_owners LIMIT 1")
    .get() as { id: string };

  await createChatConversation(db as unknown as D1Database, {
    id: "conversation-search-1",
    ownerId: owner.id,
    title: "ACI Reliability Plan",
    now: 100,
  });
  await insertChatTurn(db as unknown as D1Database, {
    id: "turn-search-1",
    conversationId: "conversation-search-1",
    ownerId: owner.id,
    role: "user",
    content: "We need a reliable autonomous intelligence system.",
    now: 110,
  });
  await insertChatTurn(db as unknown as D1Database, {
    id: "turn-search-2",
    conversationId: "conversation-search-1",
    ownerId: owner.id,
    role: "model",
    content: "Every operation should be verified and recoverable.",
    now: 120,
  });

  const response = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/search?q=RELIABLE&limit=10", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(response.status, 200);
  const body = await response.json() as {
    query: string;
    result_count: number;
    results: Array<{ conversation_id: string; turn_id: string; role: string; match_type: string }>;
  };
  assert.equal(body.query, "RELIABLE");
  assert.equal(body.result_count, 1);
  assert.equal(body.results[0]?.conversation_id, "conversation-search-1");
  assert.equal(body.results[0]?.turn_id, "turn-search-1");
  assert.equal(body.results[0]?.role, "user");
  assert.equal(body.results[0]?.match_type, "message");
});

test("chat search rejects short queries and invalid limits", async () => {
  const { env } = createTestEnv();
  const token = await bootstrapOwner(env);
  const shortQuery = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/search?q=a", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(shortQuery.status, 400);

  const invalidLimit = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/search?q=memory&limit=1000", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(invalidLimit.status, 400);
});

test("chat search requires an authenticated owner session", async () => {
  const { env } = createTestEnv();
  const response = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/search?q=memory"),
    env
  );
  assert.equal(response.status, 401);
});
