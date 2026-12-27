/**
 * Official Microworker MCP adapter & deterministic safety policy layer.
 *
 * Source of truth: https://microworker.app/api-docs/mcp/
 * Endpoint: https://microworker.app/api/mcp (MCP over Streamable HTTP, v1.0.0)
 *
 * Important scope boundary:
 * - Official Microworker MCP is EMPLOYER-SIDE only (account, pricing, draft/publish
 *   tasks, fund, monitor & review proofs). It does NOT provide worker-side browsing,
 *   claiming, or submitting. Keep worker-side opportunity discovery strictly separate.
 *
 * Security invariants:
 * - Credentials (`MICROWORKER_API_KEY`) stay strictly server-side in Cloudflare secrets.
 * - Unknown / undocumented tool names are blocked.
 * - Dynamic JSON Schema validation runs against discovered `tools/list` schemas when present.
 * - Financial, destructive, irreversible, and proof-review actions require deterministic,
 *   single-use, owner-bound confirmation tokens stored in D1 (`mcp_action_confirmations`)
 *   — AI model output can NEVER bypass these checks.
 * - Payment actions additionally require explicit second confirmation matching the exact
 *   previewed total amount.
 */
import type { Env } from "../env.js";
import { getMicroworkerApiKey, redactMicroworkerSecret } from "./microworker.js";
import {
  McpClientError,
  StreamableHttpMcpClient,
  type McpCallToolResult,
  type McpInitializeResult,
  type McpToolDescriptor,
} from "./mcp-client.js";

export const MICROWORKER_MCP_SERVER_KEY = "microworker_official";
export const MICROWORKER_MCP_HOST = "microworker.app";
export const MICROWORKER_MCP_PATH = "/api/mcp";
export const MICROWORKER_MCP_ENDPOINT_URL = "https://microworker.app/api/mcp";
export const MICROWORKER_MCP_DOCS_URL = "https://microworker.app/api-docs/mcp/";
export const MICROWORKER_MCP_DEVELOPERS_URL = "https://microworker.app/developers/";
export const MICROWORKER_MCP_OAUTH_URL = "https://microworker.app/connect";

export type MicroworkerMcpScope = "Read" | "Tasks" | "Fund" | "Review";
export type MicroworkerMcpCategory =
  | "read"
  | "draft"
  | "task_manage"
  | "proof_review"
  | "funding";

export interface MicroworkerMcpToolPolicy {
  name: string;
  category: MicroworkerMcpCategory;
  description: string;
  requiredScope: MicroworkerMcpScope;
  mutates: boolean;
  spendsMoney: boolean;
  irreversible: boolean;
  supportsCheckOnly: boolean;
  requiresOwnerConfirmation: boolean;
  requiresSecondConfirmation: boolean;
  untrustedOutput: boolean;
}

/**
 * Exact 12 tools documented at https://microworker.app/api-docs/mcp/.
 */
export const MICROWORKER_MCP_DOCUMENTED_TOOLS: ReadonlyArray<MicroworkerMcpToolPolicy> = [
  {
    name: "get_account",
    category: "read",
    description: "Read account owner, API key scopes, limits, and available balance.",
    requiredScope: "Read",
    mutates: false,
    spendsMoney: false,
    irreversible: false,
    supportsCheckOnly: false,
    requiresOwnerConfirmation: false,
    requiresSecondConfirmation: false,
    untrustedOutput: false,
  },
  {
    name: "suggest_price",
    category: "read",
    description: "Get recommended task price, low-high range, minimum, and reasons. Free.",
    requiredScope: "Read",
    mutates: false,
    spendsMoney: false,
    irreversible: false,
    supportsCheckOnly: false,
    requiresOwnerConfirmation: false,
    requiresSecondConfirmation: false,
    untrustedOutput: false,
  },
  {
    name: "list_tasks",
    category: "read",
    description: "List employer tasks (20 per page, newest first).",
    requiredScope: "Read",
    mutates: false,
    spendsMoney: false,
    irreversible: false,
    supportsCheckOnly: false,
    requiresOwnerConfirmation: false,
    requiresSecondConfirmation: false,
    untrustedOutput: false,
  },
  {
    name: "get_task",
    category: "read",
    description: "Get full task details, proof requirements, budget, counts, and open worker reports.",
    requiredScope: "Read",
    mutates: false,
    spendsMoney: false,
    irreversible: false,
    supportsCheckOnly: false,
    requiresOwnerConfirmation: false,
    requiresSecondConfirmation: false,
    untrustedOutput: true,
  },
  {
    name: "list_proofs",
    category: "read",
    description: "List worker proofs (newest first) with status, auto-check result, text, links, picture refs, and pagination cursor.",
    requiredScope: "Read",
    mutates: false,
    spendsMoney: false,
    irreversible: false,
    supportsCheckOnly: false,
    requiresOwnerConfirmation: false,
    requiresSecondConfirmation: false,
    untrustedOutput: true,
  },
  {
    name: "view_proof_picture",
    category: "read",
    description: "Fetch one proof picture returned by list_proofs for inspection. Worker content is untrusted.",
    requiredScope: "Read",
    mutates: false,
    spendsMoney: false,
    irreversible: false,
    supportsCheckOnly: false,
    requiresOwnerConfirmation: false,
    requiresSecondConfirmation: false,
    untrustedOutput: true,
  },
  {
    name: "create_task",
    category: "draft",
    description: "Create a free draft task by default; supports check_only preview; pay_now=true publishes & charges (requires Fund scope & explicit approval).",
    requiredScope: "Tasks",
    mutates: true,
    spendsMoney: false,
    irreversible: false,
    supportsCheckOnly: true,
    requiresOwnerConfirmation: true,
    requiresSecondConfirmation: false, // Escalates to true dynamically when pay_now === true
    untrustedOutput: false,
  },
  {
    name: "fund_task",
    category: "funding",
    description: "Publish and pay for a draft task. Supports check_only preview without spending.",
    requiredScope: "Fund",
    mutates: true,
    spendsMoney: true,
    irreversible: false,
    supportsCheckOnly: true,
    requiresOwnerConfirmation: true,
    requiresSecondConfirmation: true,
    untrustedOutput: false,
  },
  {
    name: "change_task",
    category: "task_manage",
    description: "Pause, resume, or irreversibly cancel a task (cancel returns unspent budget).",
    requiredScope: "Tasks",
    mutates: true,
    spendsMoney: false,
    irreversible: false, // Escalates to true dynamically when action === "cancel"
    supportsCheckOnly: false,
    requiresOwnerConfirmation: true,
    requiresSecondConfirmation: false, // Escalates to true dynamically when action === "cancel"
    untrustedOutput: false,
  },
  {
    name: "approve_proof",
    category: "proof_review",
    description: "Approve and pay a worker proof on employer_review tasks.",
    requiredScope: "Review",
    mutates: true,
    spendsMoney: true,
    irreversible: true,
    supportsCheckOnly: false,
    requiresOwnerConfirmation: true,
    requiresSecondConfirmation: true,
    untrustedOutput: false,
  },
  {
    name: "reject_proof",
    category: "proof_review",
    description: "Refuse a proof with worker-visible reason; first refusal requests fix, final=true refuses at once.",
    requiredScope: "Review",
    mutates: true,
    spendsMoney: false,
    irreversible: false, // Escalates when final === true
    supportsCheckOnly: false,
    requiresOwnerConfirmation: true,
    requiresSecondConfirmation: false, // Escalates when final === true
    untrustedOutput: false,
  },
  {
    name: "add_funds",
    category: "funding",
    description: "Create a payment link for the owner to add account balance. Does not charge by itself.",
    requiredScope: "Fund",
    mutates: true,
    spendsMoney: true,
    irreversible: false,
    supportsCheckOnly: false,
    requiresOwnerConfirmation: true,
    requiresSecondConfirmation: true,
    untrustedOutput: false,
  },
];

const POLICY_BY_NAME = new Map<string, MicroworkerMcpToolPolicy>(
  MICROWORKER_MCP_DOCUMENTED_TOOLS.map((t) => [t.name, t])
);

export function getMicroworkerMcpToolPolicy(toolName: string): MicroworkerMcpToolPolicy | null {
  return POLICY_BY_NAME.get(toolName.trim()) ?? null;
}

export interface EffectiveActionRisk {
  policy: MicroworkerMcpToolPolicy;
  isPreviewOnly: boolean;
  isReadOnly: boolean;
  spendsMoney: boolean;
  irreversible: boolean;
  requiredScope: MicroworkerMcpScope;
  requiresOwnerConfirmation: boolean;
  requiresSecondConfirmation: boolean;
  riskReasons: string[];
}

/**
 * Deterministic backend risk evaluator — never delegates safety to AI output.
 */
export function evaluateMicroworkerMcpActionRisk(
  toolName: string,
  args: Record<string, unknown>
): EffectiveActionRisk {
  const policy = getMicroworkerMcpToolPolicy(toolName);
  if (!policy) {
    throw new McpClientError(
      403,
      "MCP_TOOL_NOT_ALLOWED",
      `Tool "${toolName}" is not in the official Microworker MCP allowlist.`
    );
  }

  const checkOnly = args.check_only === true;
  const payNow = toolName === "create_task" && args.pay_now === true;
  const isCancel =
    toolName === "change_task" &&
    typeof args.action === "string" &&
    args.action.trim().toLowerCase() === "cancel";
  const isFinalReject = toolName === "reject_proof" && args.final === true;

  if (checkOnly && policy.supportsCheckOnly) {
    return {
      policy,
      isPreviewOnly: true,
      isReadOnly: true,
      spendsMoney: false,
      irreversible: false,
      requiredScope: policy.requiredScope === "Fund" ? "Fund" : policy.requiredScope,
      requiresOwnerConfirmation: false,
      requiresSecondConfirmation: false,
      riskReasons: ["Preview only (check_only: true) — creates no task and spends no money."],
    };
  }

  const riskReasons: string[] = [];
  let spendsMoney = policy.spendsMoney;
  let irreversible = policy.irreversible;
  let requiredScope: MicroworkerMcpScope = policy.requiredScope;
  let requiresSecondConfirmation = policy.requiresSecondConfirmation;

  if (payNow) {
    spendsMoney = true;
    requiredScope = "Fund";
    requiresSecondConfirmation = true;
    riskReasons.push("pay_now=true publishes the task and spends account balance immediately.");
  }
  if (toolName === "fund_task") {
    spendsMoney = true;
    requiredScope = "Fund";
    requiresSecondConfirmation = true;
    riskReasons.push("Publishing and funding a draft task spends real account balance.");
  }
  if (toolName === "add_funds") {
    spendsMoney = true;
    requiredScope = "Fund";
    requiresSecondConfirmation = true;
    riskReasons.push("Creates a real payment checkout link for adding funds.");
  }
  if (toolName === "approve_proof") {
    spendsMoney = true;
    irreversible = true;
    requiredScope = "Review";
    requiresSecondConfirmation = true;
    riskReasons.push("Approving a proof releases payment to the worker and cannot be undone.");
  }
  if (isCancel) {
    irreversible = true;
    requiresSecondConfirmation = true;
    riskReasons.push("Cancelling a task is irreversible (unspent budget returns to balance).");
  }
  if (isFinalReject) {
    irreversible = true;
    requiresSecondConfirmation = true;
    riskReasons.push("final=true permanently refuses the worker's proof with no fix attempt.");
  } else if (toolName === "reject_proof") {
    riskReasons.push("Refusing a proof sends the reason directly to the worker.");
  }
  if (toolName === "create_task" && !payNow) {
    riskReasons.push("Creates a free draft task (pay_now is forced to false).");
  }
  if (toolName === "change_task" && !isCancel) {
    riskReasons.push("Changes live task availability (pause/resume).");
  }

  return {
    policy,
    isPreviewOnly: false,
    isReadOnly: !policy.mutates,
    spendsMoney,
    irreversible,
    requiredScope,
    requiresOwnerConfirmation: policy.requiresOwnerConfirmation,
    requiresSecondConfirmation,
    riskReasons,
  };
}

export interface SchemaValidationResult {
  ok: boolean;
  errors: string[];
}

/**
 * Validates call arguments against a discovered JSON Schema from `tools/list`.
 */
export function validateToolArgumentsAgainstSchema(
  args: Record<string, unknown>,
  schema?: Record<string, unknown>
): SchemaValidationResult {
  if (!schema || typeof schema !== "object") {
    return { ok: true, errors: [] };
  }
  const errors: string[] = [];
  const required = Array.isArray(schema.required) ? schema.required : [];
  for (const field of required) {
    if (typeof field === "string" && (args[field] === undefined || args[field] === null)) {
      errors.push(`Missing required parameter "${field}".`);
    }
  }

  const properties =
    schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties)
      ? (schema.properties as Record<string, Record<string, unknown>>)
      : null;

  if (properties) {
    for (const [key, value] of Object.entries(args)) {
      const propSchema = properties[key];
      if (!propSchema || typeof propSchema !== "object") {
        if (schema.additionalProperties === false) {
          errors.push(`Unexpected parameter "${key}".`);
        }
        continue;
      }
      if (value === undefined || value === null) continue;
      const expectedType = propSchema.type;
      if (typeof expectedType === "string") {
        if (expectedType === "string" && typeof value !== "string") {
          errors.push(`Parameter "${key}" must be a string.`);
        } else if (expectedType === "boolean" && typeof value !== "boolean") {
          errors.push(`Parameter "${key}" must be a boolean.`);
        } else if (
          expectedType === "number" &&
          (typeof value !== "number" || !Number.isFinite(value))
        ) {
          errors.push(`Parameter "${key}" must be a finite number.`);
        } else if (
          expectedType === "integer" &&
          (typeof value !== "number" || !Number.isInteger(value))
        ) {
          errors.push(`Parameter "${key}" must be an integer.`);
        } else if (expectedType === "array" && !Array.isArray(value)) {
          errors.push(`Parameter "${key}" must be an array.`);
        } else if (
          expectedType === "object" &&
          (typeof value !== "object" || Array.isArray(value))
        ) {
          errors.push(`Parameter "${key}" must be an object.`);
        }
      }
      if (Array.isArray(propSchema.enum) && !propSchema.enum.includes(value)) {
        errors.push(`Parameter "${key}" must be one of: ${propSchema.enum.join(", ")}.`);
      }
      if (typeof value === "number") {
        if (typeof propSchema.minimum === "number" && value < propSchema.minimum) {
          errors.push(`Parameter "${key}" must be >= ${propSchema.minimum}.`);
        }
        if (typeof propSchema.maximum === "number" && value > propSchema.maximum) {
          errors.push(`Parameter "${key}" must be <= ${propSchema.maximum}.`);
        }
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Recursively redacts any leaked key strings inside upstream JSON values.
 */
export function redactMicroworkerValue(value: unknown, apiKey: string): unknown {
  if (typeof value === "string") {
    return redactMicroworkerSecret(value, apiKey);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactMicroworkerValue(item, apiKey));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/api[_-]?key|secret|authorization|bearer/i.test(k) && typeof v === "string") {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactMicroworkerValue(v, apiKey);
      }
    }
    return out;
  }
  return value;
}

/**
 * Extracts structured payload from an MCP `tools/call` response.
 */
export function extractMcpToolPayload(result: McpCallToolResult, apiKey: string): unknown {
  if (result.structuredContent !== undefined) {
    return redactMicroworkerValue(result.structuredContent, apiKey);
  }
  const textBlocks = result.content
    .filter((c) => c.type === "text" && typeof c.text === "string")
    .map((c) => (c.text as string).trim())
    .filter((t) => t.length > 0);
  if (textBlocks.length === 1) {
    try {
      const parsed = JSON.parse(textBlocks[0]!) as unknown;
      return redactMicroworkerValue(parsed, apiKey);
    } catch {
      return redactMicroworkerSecret(textBlocks[0]!, apiKey);
    }
  }
  const imageBlocks = result.content.filter((c) => c.type === "image");
  if (imageBlocks.length > 0 && textBlocks.length === 0) {
    return {
      images: imageBlocks.map((img) => ({
        mime_type: typeof img.mimeType === "string" ? img.mimeType : "image/png",
        data_base64: typeof img.data === "string" ? img.data : null,
      })),
    };
  }
  return redactMicroworkerValue(result.content, apiKey);
}

/**
 * Canonical SHA-256 digest binding an owner confirmation token to the exact tool & arguments.
 */
export async function computeMcpActionDigest(
  toolName: string,
  args: Record<string, unknown>,
  approvedTotalMinor: number | null,
  currency: string | null
): Promise<string> {
  const canonical = stableStringify({
    tool: toolName.trim(),
    args,
    approved_total_minor: approvedTotalMinor,
    currency: currency?.trim().toUpperCase() ?? null,
  });
  const data = new TextEncoder().encode(canonical);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(record[k])}`).join(",")}}`;
}

export function inspectMicroworkerMcpConfig(env: Env): {
  configured: boolean;
  endpointUrl: string;
  docsUrl: string;
  developersUrl: string;
  oauthNote: string;
  authMode: "cloudflare_worker_secret_bearer";
  secretName: "MICROWORKER_API_KEY";
} {
  const apiKey = getMicroworkerApiKey(env);
  return {
    configured: apiKey.length > 0,
    endpointUrl: MICROWORKER_MCP_ENDPOINT_URL,
    docsUrl: MICROWORKER_MCP_DOCS_URL,
    developersUrl: MICROWORKER_MCP_DEVELOPERS_URL,
    oauthNote: `Microworker also documents OAuth sign-in (${MICROWORKER_MCP_OAUTH_URL}) for non-spending access. ACI uses the server-side MICROWORKER_API_KEY Worker secret as its primary backend credential so keys never reach Android or logs.`,
    authMode: "cloudflare_worker_secret_bearer",
    secretName: "MICROWORKER_API_KEY",
  };
}

export function createMicroworkerMcpClient(
  env: Env,
  fetchImpl: typeof fetch = fetch
): StreamableHttpMcpClient {
  const apiKey = getMicroworkerApiKey(env);
  if (!apiKey) {
    throw new McpClientError(
      503,
      "MICROWORKER_MCP_NOT_CONFIGURED",
      "MICROWORKER_API_KEY is not configured in Cloudflare Worker secrets. Add it in Cloudflare Dashboard → Workers & Pages → Settings → Variables and Secrets before calling live Microworker MCP tools."
    );
  }
  return new StreamableHttpMcpClient({
    endpointUrl: MICROWORKER_MCP_ENDPOINT_URL,
    allowedHost: MICROWORKER_MCP_HOST,
    allowedPath: MICROWORKER_MCP_PATH,
    bearerToken: apiKey,
    clientName: "ACI",
    clientVersion: env.ACI_VERSION ?? "1.0.0",
    fetchImpl,
    redact: (value) => redactMicroworkerSecret(value, apiKey),
  });
}

export async function discoverMicroworkerMcpServer(
  env: Env,
  fetchImpl: typeof fetch = fetch
): Promise<{
  init: McpInitializeResult;
  sessionIdPresent: boolean;
  tools: McpToolDescriptor[];
}> {
  const client = createMicroworkerMcpClient(env, fetchImpl);
  const init = await client.initialize();
  const tools = await client.listTools();
  return {
    init,
    sessionIdPresent: Boolean(client.getSessionState().sessionId),
    tools,
  };
}
