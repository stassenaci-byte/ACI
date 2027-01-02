import assert from "node:assert/strict";
import test from "node:test";
import { assessComposioSessionToolCall } from "../src/ai/composio-session-policy.js";
import { isComposioToolIntent } from "../src/ai/chat-tool-router.js";

const records = new Map([
  ["GMAIL_FETCH_EMAILS", { slug: "GMAIL_FETCH_EMAILS", toolkit_slug: "gmail", risk_level: "read_only" as const }],
  ["GMAIL_SEND_EMAIL", { slug: "GMAIL_SEND_EMAIL", toolkit_slug: "gmail", risk_level: "financial_or_external_send" as const }],
  ["GOOGLESHEETS_GET_SPREADSHEET", { slug: "GOOGLESHEETS_GET_SPREADSHEET", toolkit_slug: "googlesheets", risk_level: "read_only" as const }],
]);

const lookup = async (slug: string) => records.get(slug.toUpperCase()) ?? null;

test("Composio discovery and schema meta-tools are read-only", async () => {
  for (const name of ["COMPOSIO_SEARCH_TOOLS", "COMPOSIO_GET_TOOL_SCHEMAS"]) {
    const result = await assessComposioSessionToolCall(name, {}, lookup);
    assert.equal(result.allowed, true);
    assert.equal(result.riskLevel, "read_only");
  }
});

test("Composio connection management is never auto-executed from chat", async () => {
  const result = await assessComposioSessionToolCall("COMPOSIO_MANAGE_CONNECTIONS", {}, lookup);
  assert.equal(result.allowed, false);
  assert.match(result.reason, /explicit owner action/);
});

test("multi-execution allows only verified read-only actions", async () => {
  const allowed = await assessComposioSessionToolCall("COMPOSIO_MULTI_EXECUTE_TOOL", {
    tools: [{ tool_slug: "GMAIL_FETCH_EMAILS", arguments: { limit: 5 } }, { tool_slug: "GOOGLESHEETS_GET_SPREADSHEET", arguments: {} }],
  }, lookup);
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.actions.length, 2);

  const blocked = await assessComposioSessionToolCall("COMPOSIO_MULTI_EXECUTE_TOOL", {
    tools: [{ tool_slug: "GMAIL_FETCH_EMAILS", arguments: {} }, { tool_slug: "GMAIL_SEND_EMAIL", arguments: {} }],
  }, lookup);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.riskLevel, "financial_or_external_send");
});

test("unknown, malformed, and direct write actions fail closed", async () => {
  const unknown = await assessComposioSessionToolCall("COMPOSIO_MULTI_EXECUTE_TOOL", {
    tools: [{ tool_slug: "UNKNOWN_TOOL", arguments: {} }],
  }, lookup);
  assert.equal(unknown.allowed, false);
  assert.match(unknown.reason, /verified Composio catalogue/);

  const malformed = await assessComposioSessionToolCall("COMPOSIO_MULTI_EXECUTE_TOOL", { tools: [{}] }, lookup);
  assert.equal(malformed.allowed, false);

  const stringifiedTools = await assessComposioSessionToolCall("COMPOSIO_MULTI_EXECUTE_TOOL", {
    tools: JSON.stringify([{ tool_slug: "GMAIL_FETCH_EMAILS", arguments: {} }]),
  }, lookup);
  assert.equal(stringifiedTools.allowed, true);

  const invalidStringTools = await assessComposioSessionToolCall("COMPOSIO_MULTI_EXECUTE_TOOL", {
    tools: "not-json-array",
  }, lookup);
  assert.equal(invalidStringTools.allowed, false);

  const directWrite = await assessComposioSessionToolCall("GMAIL_SEND_EMAIL", { to: "user@example.com" }, lookup);
  assert.equal(directWrite.allowed, false);
});

test("chat routes Google Drive and explicit Gmail requests through Composio", () => {
  assert.equal(isComposioToolIntent("Search Google Drive for invoices"), true);
  assert.equal(isComposioToolIntent("Send email through Gmail"), true);
  assert.equal(isComposioToolIntent("Explain how email works"), false);
});
