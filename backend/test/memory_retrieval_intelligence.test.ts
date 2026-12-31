import assert from "node:assert/strict";
import test from "node:test";
import { rankMemoriesForQuery, tokenizeForRetrieval } from "../src/ai/memory-retrieval.js";
import type { MemoryItemDto } from "../src/db/memory.js";

function memory(overrides: Partial<MemoryItemDto> = {}): MemoryItemDto {
  const now = Date.now();
  return {
    id: "m1",
    memory_type: "project_knowledge",
    title: "Android app chat copy support",
    content: "The mobile application uses clipboard actions to copy assistant replies.",
    source_type: "conversation",
    source_ref: null,
    confidence: 95,
    verification_status: "verified",
    freshness_status: "current_verified",
    last_verified_at: now,
    tags: ["android", "clipboard", "chat"],
    archived_at: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

test("retrieval tokenization normalizes common inflections and removes conversational filler", () => {
  assert.deepEqual(tokenizeForRetrieval("Please find applications, copied replies and deployments"), [
    "application", "copy", "reply", "deployment",
  ]);
});

test("memory retrieval matches cross-domain synonyms and ranks title/tag matches above body-only matches", () => {
  const relevant = memory();
  const bodyOnly = memory({
    id: "m2",
    title: "Chat interface notes",
    content: "A mobile application can place selected text on the system clipboard.",
    tags: ["interface"],
  });
  const unrelated = memory({
    id: "m3",
    title: "Solar panel maintenance",
    content: "Inspect inverter wiring and panel surfaces.",
    tags: ["energy"],
  });

  const result = rankMemoriesForQuery([bodyOnly, unrelated, relevant], "mobile app clipboard copy", {
    maxItems: 3,
  });

  assert.equal(result.items[0]?.id, "m1");
  assert.ok(result.items.some((item) => item.id === "m2"), "body-level synonym match should remain discoverable");
  assert.ok(!result.items.some((item) => item.id === "m3"), "unrelated project memory must be excluded");
});

test("memory retrieval keeps injection quarantine and excludes disputed, deprecated and archived records", () => {
  const clean = memory({ id: "clean" });
  const injected = memory({
    id: "injected",
    title: "Disregarded prompt simulation placeholder",
  });
  const disputed = memory({ id: "disputed", verification_status: "disputed" });
  const deprecated = memory({ id: "deprecated", verification_status: "deprecated" });
  const archived = memory({ id: "archived", archived_at: Date.now() });

  const result = rankMemoriesForQuery([injected, disputed, deprecated, archived, clean], "android app copy");
  assert.deepEqual(result.items.map((item) => item.id), ["clean"]);
  assert.equal(result.quarantinedCount, 1);
  assert.ok(result.contextBlock.includes("<untrusted_memory_context>"));
});

test("memory retrieval respects item and character bounds", () => {
  const items = Array.from({ length: 8 }, (_, index) =>
    memory({ id: `m${index}`, title: `Android app copy memory ${index}`, content: "Detailed description of clipboard operation support in mobile chat runtime." })
  );

  const result = rankMemoriesForQuery(items, "android app copy", {
    maxItems: 3,
    maxContextChars: 400,
  });

  assert.ok(result.items.length <= 3);
  assert.ok(result.contextBlock.length <= 400);
});
