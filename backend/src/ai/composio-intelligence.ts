import {
  type ComposioAccountStatus,
  type ComposioRiskLevel,
  type ComposioToolRecord,
  getActiveAccountForToolkit,
  getConnectedAccountForOwner,
  getToolDetail,
  listConnectedAccountsForOwner,
  recordExecutionAudit,
  sanitizeForAudit,
  searchToolkits,
  searchToolsByKeywords,
} from "../db/composio.js";
import { type Env, inspectComposioConfig } from "../env.js";
import {
  ComposioClient,
  ComposioClientError,
  type FetchLike,
  redactComposioSecret,
} from "../integrations/composio-client.js";
import { getOwnerComposioSession, type ComposioSdkFactory } from "../integrations/composio-sdk.js";
import type { CognitiveEngine } from "./cognitive-core.js";

const DOMAIN_SYNONYMS: ReadonlyArray<{ pattern: RegExp; expand: string[] }> = [
  { pattern: /\b(spreadsheet|sheet|sheets|excel|xlsx|csv|table|cell|row|rows|workbook)\b/i, expand: ["sheets", "sheet", "spreadsheet", "excel", "airtable", "notion"] },
  { pattern: /\b(email|mail|inbox|gmail|outlook|send mail|message)\b/i, expand: ["gmail", "email", "outlook", "mail"] },
  { pattern: /\b(calendar|event|meeting|schedule|appointment|invite)\b/i, expand: ["calendar", "event", "schedule", "googlecalendar"] },
  { pattern: /\b(chat|slack|discord|teams|telegram|whatsapp|channel|dm)\b/i, expand: ["slack", "discord", "telegram", "whatsapp", "teams", "message"] },
  { pattern: /\b(repo|repository|github|gitlab|pull request|pr|issue|commit|branch|code)\b/i, expand: ["github", "gitlab", "jira", "linear", "issue"] },
  { pattern: /\b(doc|docs|document|note|notes|wiki|notion|confluence|page)\b/i, expand: ["notion", "docs", "confluence", "document"] },
  { pattern: /\b(task|tasks|todo|project|ticket|board|trello|asana|linear|jira)\b/i, expand: ["jira", "linear", "asana", "trello", "task"] },
  { pattern: /\b(crm|lead|contact|deal|customer|hubspot|salesforce|stripe|invoice|payment)\b/i, expand: ["hubspot", "salesforce", "stripe", "invoice", "contact"] },
  { pattern: /\b(twitter|x|linkedin|post|social|youtube|instagram|reddit)\b/i, expand: ["twitter", "linkedin", "youtube", "reddit", "post"] },
  { pattern: /\b(database|sql|postgres|supabase|airtable|mongodb|record|records)\b/i, expand: ["supabase", "airtable", "postgres", "mongodb"] },
];

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "about", "what", "which",
  "have", "has", "can", "could", "would", "should", "will", "you", "your", "our", "find",
  "use", "using", "need", "want", "please", "help", "app", "apps", "tool", "tools", "action",
  "actions", "connector", "connectors", "integration", "integrations", "composio", "available",
  "connect", "connected", "list", "show", "check", "work", "make", "get", "how", "does",
]);

export function tokenizeCapabilityQuery(query: string): string[] {
  const tokens = new Set<string>();
  const words = query
    .toLowerCase()
    .replace(/[^a-z0-9_\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
  for (const w of words) {
    tokens.add(w);
  }
  for (const entry of DOMAIN_SYNONYMS) {
    if (entry.pattern.test(query)) {
      for (const extra of entry.expand) {
        tokens.add(extra);
      }
    }
  }
  return Array.from(tokens).slice(0, 12);
}

export interface DiscoveredComposioAction {
  slug: string;
  toolkit_slug: string;
  name: string;
  description: string;
  risk_level: ComposioRiskLevel;
  auth_required: boolean;
  account_status: ComposioAccountStatus;
  connected_account_id: string | null;
  authorization_required: boolean;
  approval_required: boolean;
  required_params: string[];
  optional_params: string[];
  input_schema: Record<string, unknown>;
  match_score: number;
  request_template: {
    tool_slug: string;
    arguments: Record<string, string>;
    owner_approved: boolean;
  };
}

export interface ComposioDiscoveryResult {
  query: string;
  tokens: string[];
  matching_toolkits: Array<{
    slug: string;
    name: string;
    description: string;
    tools_count: number;
    account_status: ComposioAccountStatus;
    connected_account_id: string | null;
  }>;
  matching_actions: DiscoveredComposioAction[];
  note: string;
}

function scoreToolMatch(tool: ComposioToolRecord, tokens: string[], rawLower: string): number {
  let score = 0;
  const slugLower = tool.slug.toLowerCase();
  const toolkitLower = tool.toolkit_slug.toLowerCase();
  const nameLower = tool.name.toLowerCase();
  const descLower = tool.description.toLowerCase();

  for (const token of tokens) {
    if (toolkitLower === token) score += 10;
    else if (toolkitLower.includes(token)) score += 6;
    if (slugLower.includes(token)) score += 5;
    if (nameLower.includes(token)) score += 4;
    if (descLower.includes(token)) score += 2;
  }
  if (rawLower.includes("read") || rawLower.includes("list") || rawLower.includes("get") || rawLower.includes("search")) {
    if (tool.risk_level === "read_only") score += 2;
  }
  if (rawLower.includes("create") || rawLower.includes("add") || rawLower.includes("update") || rawLower.includes("append")) {
    if (tool.risk_level === "write") score += 2;
  }
  return score;
}

export async function discoverComposioCapabilities(
  db: D1Database,
  ownerId: string,
  query: string,
  options?: { limit?: number }
): Promise<ComposioDiscoveryResult> {
  const cleanQuery = query.trim();
  const limit = Math.min(25, Math.max(1, options?.limit ?? 10));
  const tokens = tokenizeCapabilityQuery(cleanQuery);

  if (tokens.length === 0) {
    return {
      query: cleanQuery,
      tokens: [],
      matching_toolkits: [],
      matching_actions: [],
      note: "Provide keywords describing the app or task you want to perform.",
    };
  }

  const [candidateTools, ownerAccounts] = await Promise.all([
    searchToolsByKeywords(db, tokens, 40),
    listConnectedAccountsForOwner(db, ownerId),
  ]);

  const toolkitSearchPrimary = tokens[0] ?? cleanQuery;
  const toolkitHits = await searchToolkits(db, { search: toolkitSearchPrimary, limit: 8 });

  const bestAccountByToolkit = new Map<
    string,
    { status: ComposioAccountStatus; id: string | null }
  >();
  for (const acc of ownerAccounts) {
    const existing = bestAccountByToolkit.get(acc.toolkit_slug);
    if (!existing || acc.status === "connected") {
      bestAccountByToolkit.set(acc.toolkit_slug, {
        status: acc.status,
        id: acc.status === "connected" ? acc.id : existing?.id ?? null,
      });
    }
  }

  const rawLower = cleanQuery.toLowerCase();
  const rankedActions = candidateTools
    .map((tool) => ({ tool, score: scoreToolMatch(tool, tokens, rawLower) }))
    .sort((a, b) => b.score - a.score || a.tool.slug.localeCompare(b.tool.slug))
    .slice(0, limit)
    .map(({ tool, score }): DiscoveredComposioAction => {
      const accountState = bestAccountByToolkit.get(tool.toolkit_slug);
      const accountStatus: ComposioAccountStatus = accountState?.status ?? "not_connected";
      const authorizationRequired = tool.auth_required && accountStatus !== "connected";
      const approvalRequired = tool.risk_level !== "read_only";
      const argTemplate: Record<string, string> = {};
      for (const req of tool.required_params) {
        argTemplate[req] = `<required:${req}>`;
      }
      return {
        slug: tool.slug,
        toolkit_slug: tool.toolkit_slug,
        name: tool.name,
        description: tool.description,
        risk_level: tool.risk_level,
        auth_required: tool.auth_required,
        account_status: accountStatus,
        connected_account_id: accountState?.id ?? null,
        authorization_required: authorizationRequired,
        approval_required: approvalRequired,
        required_params: tool.required_params,
        optional_params: tool.optional_params,
        input_schema: tool.input_schema,
        match_score: score,
        request_template: {
          tool_slug: tool.slug,
          arguments: argTemplate,
          owner_approved: false,
        },
      };
    });

  const matchingToolkits = toolkitHits.items.map((tk) => {
    const accountState = bestAccountByToolkit.get(tk.slug);
    return {
      slug: tk.slug,
      name: tk.name,
      description: tk.description,
      tools_count: tk.tools_count,
      account_status: accountState?.status ?? ("not_connected" as ComposioAccountStatus),
      connected_account_id: accountState?.id ?? null,
    };
  });

  const note =
    rankedActions.length === 0 && matchingToolkits.length === 0
      ? "No indexed Composio connectors matched this request yet. Sync the catalogue first if you have not indexed it."
      : "Discovery never connects accounts or executes mutating actions automatically. Side-effecting actions require explicit owner approval.";

  return {
    query: cleanQuery,
    tokens,
    matching_toolkits: matchingToolkits,
    matching_actions: rankedActions,
    note,
  };
}

export interface SchemaValidationResult {
  valid: boolean;
  errors: string[];
}

function matchesJsonType(value: unknown, expectedType: string): boolean {
  switch (expectedType) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "array":
      return Array.isArray(value);
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
    case "null":
      return value === null;
    default:
      return true;
  }
}

export function validateToolArguments(
  inputSchema: Record<string, unknown>,
  requiredParams: string[],
  args: unknown
): SchemaValidationResult {
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return { valid: false, errors: ["arguments must be a JSON object."] };
  }
  const argObj = args as Record<string, unknown>;
  const errors: string[] = [];

  for (const key of requiredParams) {
    const value = argObj[key];
    if (value === undefined || value === null || (typeof value === "string" && value.trim().length === 0)) {
      errors.push(`Missing required parameter: '${key}'.`);
    }
  }

  const properties =
    typeof inputSchema.properties === "object" &&
    inputSchema.properties !== null &&
    !Array.isArray(inputSchema.properties)
      ? (inputSchema.properties as Record<string, unknown>)
      : null;

  if (properties) {
    for (const [key, value] of Object.entries(argObj)) {
      if (value === undefined) continue;
      const propSchema = properties[key];
      if (!propSchema || typeof propSchema !== "object" || Array.isArray(propSchema)) continue;
      const schemaType = (propSchema as Record<string, unknown>).type;
      if (typeof schemaType === "string") {
        if (!matchesJsonType(value, schemaType)) {
          errors.push(`Parameter '${key}' must be of type '${schemaType}'.`);
        }
      } else if (Array.isArray(schemaType)) {
        const typeStrings = schemaType.filter((t): t is string => typeof t === "string");
        if (typeStrings.length > 0 && !typeStrings.some((t) => matchesJsonType(value, t))) {
          errors.push(`Parameter '${key}' must match one of types: ${typeStrings.join(", ")}.`);
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

export interface ExecuteComposioActionInput {
  toolSlug: string;
  arguments: Record<string, unknown>;
  connectedAccountId?: string | null;
  ownerApproved?: boolean;
  fetchImpl?: FetchLike;
  sessionMode?: boolean;
  sessionFactory?: ComposioSdkFactory;
}

export interface ExecuteComposioActionOutcome {
  ok: boolean;
  httpStatus: number;
  code:
    | "OK"
    | "NOT_CONFIGURED"
    | "TOOL_NOT_FOUND"
    | "VALIDATION_ERROR"
    | "OWNERSHIP_DENIED"
    | "AUTH_REQUIRED"
    | "APPROVAL_REQUIRED"
    | "EXECUTION_FAILED";
  message: string;
  auditId: string | null;
  riskLevel?: ComposioRiskLevel;
  approvalRequired?: boolean;
  accountStatus?: ComposioAccountStatus;
  validationErrors?: string[];
  preview?: {
    tool_slug: string;
    toolkit_slug: string;
    risk_level: ComposioRiskLevel;
    arguments: Record<string, unknown>;
  };
  data?: unknown;
  logId?: string | null;
}

export async function executeComposioAction(
  env: Env,
  ownerId: string,
  input: ExecuteComposioActionInput
): Promise<ExecuteComposioActionOutcome> {
  const startedAt = Date.now();
  const cleanSlug = input.toolSlug.trim().toUpperCase();
  const config = inspectComposioConfig(env);

  if (!config.configured) {
    return {
      ok: false,
      httpStatus: 503,
      code: "NOT_CONFIGURED",
      message: "COMPOSIO_API_KEY is not configured on this Worker.",
      auditId: null,
    };
  }

  const tool = await getToolDetail(env.DB, cleanSlug);
  if (!tool) {
    return {
      ok: false,
      httpStatus: 404,
      code: "TOOL_NOT_FOUND",
      message: `Indexed Composio action '${cleanSlug}' was not found. Sync the catalogue first.`,
      auditId: null,
    };
  }

  const validation = validateToolArguments(tool.input_schema, tool.required_params, input.arguments);
  if (!validation.valid) {
    const auditId = await recordExecutionAudit(env.DB, {
      ownerId,
      toolSlug: tool.slug,
      toolkitSlug: tool.toolkit_slug,
      connectedAccountId: input.connectedAccountId ?? null,
      riskLevel: tool.risk_level,
      approvalRequired: tool.risk_level !== "read_only",
      approvalGranted: Boolean(input.ownerApproved),
      status: "validation_error",
      requestSummary: { arguments: input.arguments },
      errorCode: "VALIDATION_ERROR",
      errorMessage: validation.errors.join(" "),
      durationMs: Date.now() - startedAt,
      apiKeyForRedaction: env.COMPOSIO_API_KEY,
    });
    return {
      ok: false,
      httpStatus: 400,
      code: "VALIDATION_ERROR",
      message: `Invalid action arguments: ${validation.errors.join(" ")}`,
      validationErrors: validation.errors,
      auditId,
      riskLevel: tool.risk_level,
    };
  }

  // Verify connected account ownership strictly before any remote execution.
  let resolvedComposioAccountId: string | null = null;
  let resolvedLocalAccountId: string | null = null;

  if (tool.auth_required || input.connectedAccountId) {
    if (input.connectedAccountId) {
      const requested = await getConnectedAccountForOwner(env.DB, ownerId, input.connectedAccountId);
      if (!requested) {
        const auditId = await recordExecutionAudit(env.DB, {
          ownerId,
          toolSlug: tool.slug,
          toolkitSlug: tool.toolkit_slug,
          connectedAccountId: input.connectedAccountId,
          riskLevel: tool.risk_level,
          approvalRequired: tool.risk_level !== "read_only",
          approvalGranted: Boolean(input.ownerApproved),
          status: "blocked_ownership",
          requestSummary: { arguments: input.arguments },
          errorCode: "OWNERSHIP_DENIED",
          errorMessage: "Connected account does not exist or does not belong to the authenticated owner.",
          durationMs: Date.now() - startedAt,
          apiKeyForRedaction: env.COMPOSIO_API_KEY,
        });
        return {
          ok: false,
          httpStatus: 403,
          code: "OWNERSHIP_DENIED",
          message: "Connected account is not owned by the authenticated session.",
          auditId,
          riskLevel: tool.risk_level,
        };
      }
      if (requested.toolkit_slug !== tool.toolkit_slug) {
        const auditId = await recordExecutionAudit(env.DB, {
          ownerId,
          toolSlug: tool.slug,
          toolkitSlug: tool.toolkit_slug,
          connectedAccountId: requested.id,
          riskLevel: tool.risk_level,
          approvalRequired: tool.risk_level !== "read_only",
          approvalGranted: Boolean(input.ownerApproved),
          status: "blocked_auth",
          requestSummary: { arguments: input.arguments },
          errorCode: "TOOLKIT_MISMATCH",
          errorMessage: `Account belongs to '${requested.toolkit_slug}', not '${tool.toolkit_slug}'.`,
          durationMs: Date.now() - startedAt,
          apiKeyForRedaction: env.COMPOSIO_API_KEY,
        });
        return {
          ok: false,
          httpStatus: 403,
          code: "AUTH_REQUIRED",
          message: `Connected account is for '${requested.toolkit_slug}', not '${tool.toolkit_slug}'.`,
          auditId,
          riskLevel: tool.risk_level,
          accountStatus: requested.status,
        };
      }
      if (requested.status !== "connected") {
        const auditId = await recordExecutionAudit(env.DB, {
          ownerId,
          toolSlug: tool.slug,
          toolkitSlug: tool.toolkit_slug,
          connectedAccountId: requested.id,
          riskLevel: tool.risk_level,
          approvalRequired: tool.risk_level !== "read_only",
          approvalGranted: Boolean(input.ownerApproved),
          status: "blocked_auth",
          requestSummary: { arguments: input.arguments },
          errorCode: "AUTH_REQUIRED",
          errorMessage: `Connected account status is '${requested.status}'.`,
          durationMs: Date.now() - startedAt,
          apiKeyForRedaction: env.COMPOSIO_API_KEY,
        });
        return {
          ok: false,
          httpStatus: 403,
          code: "AUTH_REQUIRED",
          message: `Connected account status is '${requested.status}'. Re-authorize before executing.`,
          auditId,
          riskLevel: tool.risk_level,
          accountStatus: requested.status,
        };
      }
      resolvedLocalAccountId = requested.id;
      resolvedComposioAccountId = requested.composio_account_id;
    } else {
      const active = await getActiveAccountForToolkit(env.DB, ownerId, tool.toolkit_slug);
      if (!active) {
        const ownerToolkitAccounts = await listConnectedAccountsForOwner(
          env.DB,
          ownerId,
          tool.toolkit_slug
        );
        const latestStatus: ComposioAccountStatus = ownerToolkitAccounts[0]?.status ?? "not_connected";
        const auditId = await recordExecutionAudit(env.DB, {
          ownerId,
          toolSlug: tool.slug,
          toolkitSlug: tool.toolkit_slug,
          connectedAccountId: null,
          riskLevel: tool.risk_level,
          approvalRequired: tool.risk_level !== "read_only",
          approvalGranted: Boolean(input.ownerApproved),
          status: "blocked_auth",
          requestSummary: { arguments: input.arguments },
          errorCode: "AUTH_REQUIRED",
          errorMessage: `No connected account for '${tool.toolkit_slug}' (status=${latestStatus}).`,
          durationMs: Date.now() - startedAt,
          apiKeyForRedaction: env.COMPOSIO_API_KEY,
        });
        return {
          ok: false,
          httpStatus: 403,
          code: "AUTH_REQUIRED",
          message: `Authorization required: connect a '${tool.toolkit_slug}' account explicitly before executing '${tool.slug}'.`,
          auditId,
          riskLevel: tool.risk_level,
          accountStatus: latestStatus,
        };
      }
      resolvedLocalAccountId = active.id;
      resolvedComposioAccountId = active.composio_account_id;
    }
  }

  // Side-effect approval gate: mutating, destructive, financial, or external-send actions require explicit approval.
  const approvalRequired = tool.risk_level !== "read_only";
  if (approvalRequired && !input.ownerApproved) {
    const safeArgs = sanitizeForAudit(input.arguments, env.COMPOSIO_API_KEY) as Record<string, unknown>;
    const auditId = await recordExecutionAudit(env.DB, {
      ownerId,
      toolSlug: tool.slug,
      toolkitSlug: tool.toolkit_slug,
      connectedAccountId: resolvedLocalAccountId,
      riskLevel: tool.risk_level,
      approvalRequired: true,
      approvalGranted: false,
      status: "blocked_approval",
      requestSummary: { arguments: safeArgs },
      errorCode: "APPROVAL_REQUIRED",
      errorMessage: `Explicit owner approval required for '${tool.risk_level}' action '${tool.slug}'.`,
      durationMs: Date.now() - startedAt,
      apiKeyForRedaction: env.COMPOSIO_API_KEY,
    });
    return {
      ok: false,
      httpStatus: 403,
      code: "APPROVAL_REQUIRED",
      message: `Owner approval is required before executing '${tool.slug}' (risk: ${tool.risk_level}).`,
      auditId,
      riskLevel: tool.risk_level,
      approvalRequired: true,
      preview: {
        tool_slug: tool.slug,
        toolkit_slug: tool.toolkit_slug,
        risk_level: tool.risk_level,
        arguments: safeArgs,
      },
    };
  }

  try {
    let execResult: {
      successful: boolean;
      data?: unknown;
      logId?: string | null;
      error?: string | null;
    };
    if (input.sessionMode) {
      const { session } = await getOwnerComposioSession(env, ownerId, input.sessionFactory);
      if (resolvedComposioAccountId) {
        const existing = session.config?.connected_accounts ?? session.config?.connectedAccounts ?? {};
        await session.update({
          connectedAccounts: {
            ...existing,
            [tool.toolkit_slug]: [resolvedComposioAccountId],
          },
        });
      }
      const sessionResult = await session.execute(tool.slug, input.arguments);
      execResult = {
        successful: sessionResult.resultType === "completed",
        data: sessionResult.data,
        logId: sessionResult.logId ?? null,
        error: sessionResult.error ?? null,
      };
    } else {
      const client = ComposioClient.fromEnv(env, { fetchImpl: input.fetchImpl });
      execResult = await client.executeTool({
        toolSlug: tool.slug,
        connectedAccountId: resolvedComposioAccountId,
        userId: ownerId,
        arguments: input.arguments,
      });
    }

    if (!execResult.successful) {
      const errorMsg = redactComposioSecret(
        execResult.error ?? "Composio action returned unsuccessful status.",
        env.COMPOSIO_API_KEY
      );
      const auditId = await recordExecutionAudit(env.DB, {
        ownerId,
        toolSlug: tool.slug,
        toolkitSlug: tool.toolkit_slug,
        connectedAccountId: resolvedLocalAccountId,
        riskLevel: tool.risk_level,
        approvalRequired,
        approvalGranted: Boolean(input.ownerApproved),
        status: "error",
        requestSummary: { arguments: input.arguments },
        responseSummary: { log_id: execResult.logId, successful: false },
        errorCode: "EXECUTION_FAILED",
        errorMessage: errorMsg,
        durationMs: Date.now() - startedAt,
        apiKeyForRedaction: env.COMPOSIO_API_KEY,
      });
      return {
        ok: false,
        httpStatus: 502,
        code: "EXECUTION_FAILED",
        message: errorMsg,
        auditId,
        riskLevel: tool.risk_level,
        logId: execResult.logId,
      };
    }

    const auditId = await recordExecutionAudit(env.DB, {
      ownerId,
      toolSlug: tool.slug,
      toolkitSlug: tool.toolkit_slug,
      connectedAccountId: resolvedLocalAccountId,
      riskLevel: tool.risk_level,
      approvalRequired,
      approvalGranted: Boolean(input.ownerApproved),
      status: "ok",
      requestSummary: { arguments: input.arguments },
      responseSummary: {
        successful: true,
        log_id: execResult.logId,
        preview: sanitizeForAudit(execResult.data, env.COMPOSIO_API_KEY),
      },
      durationMs: Date.now() - startedAt,
      apiKeyForRedaction: env.COMPOSIO_API_KEY,
    });

    return {
      ok: true,
      httpStatus: 200,
      code: "OK",
      message: `Executed '${tool.slug}' successfully.`,
      auditId,
      riskLevel: tool.risk_level,
      approvalRequired,
      data: execResult.data,
      logId: execResult.logId,
    };
  } catch (err) {
    const code = err instanceof ComposioClientError ? err.code : "EXECUTION_FAILED";
    const status = err instanceof ComposioClientError ? err.status : 502;
    const message = redactComposioSecret(
      err instanceof Error ? err.message : String(err),
      env.COMPOSIO_API_KEY
    );
    const auditId = await recordExecutionAudit(env.DB, {
      ownerId,
      toolSlug: tool.slug,
      toolkitSlug: tool.toolkit_slug,
      connectedAccountId: resolvedLocalAccountId,
      riskLevel: tool.risk_level,
      approvalRequired,
      approvalGranted: Boolean(input.ownerApproved),
      status: "error",
      requestSummary: { arguments: input.arguments },
      errorCode: code,
      errorMessage: message,
      durationMs: Date.now() - startedAt,
      apiKeyForRedaction: env.COMPOSIO_API_KEY,
    });
    return {
      ok: false,
      httpStatus: status >= 400 && status <= 599 ? status : 502,
      code: "EXECUTION_FAILED",
      message,
      auditId,
      riskLevel: tool.risk_level,
    };
  }
}

export function createComposioDiscoveryCognitiveEngine(env: Env): CognitiveEngine {
  return {
    descriptor: {
      id: "composio.discover",
      version: "1.0.0",
      capabilities: [
        "connector_discovery",
        "action_schema_lookup",
        "authorization_status",
        "risk_classification",
      ],
      status: inspectComposioConfig(env).configured ? "ready" : "disabled",
    },
    async execute(input, context) {
      const query = String(input.query ?? context.goal.objective).trim();
      const limit = typeof input.limit === "number" ? input.limit : 8;
      return discoverComposioCapabilities(env.DB, context.ownerId, query, { limit });
    },
  };
}

export function createComposioExecuteCognitiveEngine(
  env: Env,
  options: { fetchImpl?: FetchLike } = {}
): CognitiveEngine {
  return {
    descriptor: {
      id: "composio.execute",
      version: "1.0.0",
      capabilities: [
        "connector_execution",
        "schema_validation",
        "approval_gate",
        "ownership_verification",
        "audit_logging",
      ],
      status: inspectComposioConfig(env).configured ? "ready" : "disabled",
    },
    async execute(input, context) {
      const toolSlug = String(input.toolSlug ?? input.tool_slug ?? "").trim();
      if (!toolSlug) {
        throw new Error("tool_slug is required for composio.execute.");
      }
      const args =
        typeof input.arguments === "object" && input.arguments !== null && !Array.isArray(input.arguments)
          ? (input.arguments as Record<string, unknown>)
          : {};
      const connectedAccountId =
        typeof input.connectedAccountId === "string"
          ? input.connectedAccountId
          : typeof input.connected_account_id === "string"
            ? input.connected_account_id
            : null;
      const ownerApproved = Boolean(input.ownerApproved ?? input.owner_approved ?? false);
      const outcome = await executeComposioAction(env, context.ownerId, {
        toolSlug,
        arguments: args,
        connectedAccountId,
        ownerApproved,
        fetchImpl: options.fetchImpl,
        sessionMode: true,
      });
      if (!outcome.ok) {
        throw new Error(`[${outcome.code}] ${outcome.message}`);
      }
      return outcome;
    },
  };
}
