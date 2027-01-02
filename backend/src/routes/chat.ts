import {
  prepareDriveGroundingContext,
  saveInferenceOutputToDrive,
  type DriveGroundingInput,
} from "../ai/grounding.js";
import { listProviderDescriptors } from "../ai/provider-registry.js";
import {
  buildRouterSummary,
  classifyPromptTaskType,
  recordProviderFailure,
  recordProviderSuccess,
  selectRouteForTask,
  type RoutingTaskType,
} from "../ai/model-router.js";
import {
  executeRoutedInference,
  prepareRoutedStream,
  RoutedOutageError,
} from "../ai/routed-inference.js";
import { executeCognitiveChatTurn, evaluateCognitiveChatOutput } from "../ai/cognitive-chat.js";
import {
  ProviderError,
  type InferenceMessage,
  type InferencePart,
} from "../ai/provider.js";
import { retrieveRelevantMemoryContext } from "../ai/memory-retrieval.js";
import {
  buildKnowledgeAwareSystemInstruction,
  detectTimeSensitiveQuery,
  FREE_LIVE_SOURCES,
  formatLiveRetrievalContextBlock,
  getTrustedSystemTime,
  retrieveLiveKnowledge,
  shouldRetrieveLiveKnowledgeForChat,
  type LiveRetrievalResult,
} from "../ai/knowledge-freshness.js";
import { logKnowledgeRetrievalAttempts } from "../db/knowledge-freshness.js";
import {
  buildCapabilitySummary,
  buildDynamicAciSystemInstruction,
  buildDynamicCapabilitySnapshot,
  LEGACY_DEFAULT_SYSTEM_INSTRUCTION,
} from "../ai/capability-registry.js";
import { isComposioToolIntent, routeAndExecuteChatTools } from "../ai/chat-tool-router.js";
import { getOwnerComposioTools, type ComposioSdkSession } from "../integrations/composio-sdk.js";
import { executeTaskById } from "../ai/task-executor.js";
import { createTask } from "../db/tasks.js";
import {
  listEvaluationsForConversation,
  recordAndLinkResponseEvaluation,
} from "../ai/self-evaluator.js";
import {
  createChatConversation,
  createCreationRecord,
  deleteChatConversation,
  findTurnPairByClientMessageId,
  getChatConversation,
  insertChatTurn,
  insertChatTurnSources,
  listChatConversations,
  listConversationTurns,
  listSourcesForTurn,
  touchChatConversation,
  updateChatConversationMeta,
} from "../db/chat.js";
import { createCreationWithVersion } from "../db/creations.js";
import { upsertProceduralPolicy } from "../db/knowledge.js";
import { DriveApiError } from "../drive/client.js";
import { DriveAuthExpiredError, OAuthValidationError } from "../drive/oauth.js";
import {
  getAiSpendingSettings,
  getAiUsageSummary,
  recordAiUsageEvent,
  updateAiSpendingSettings,
  type VisionDetailLevel,
} from "../db/ai-usage.js";
import {
  getAllowedGeminiModels,
  getAllowedOpenAiModels,
  getConfiguredGeminiModel,
  getGitHubToken,
  inspectOpenAiConfig,
  inspectSecretStatus,
} from "../env.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody, validateModelName } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";
import {
  buildOwnerR2Key,
  isR2BucketBound,
  putOwnerObject,
  R2AuthorizationError,
  R2ConfigError,
  R2StorageError,
  R2ValidationError,
} from "../storage/r2.js";



// Chat-native work-order detection. Questions remain conversational; explicit directives
// become owner-scoped tasks and are handed to the existing execution pipeline.
function detectChatWorkOrder(prompt: string): {
  title: string;
  taskType: "general" | "research" | "creation";
  template?: "android_compose" | "web_ts" | "cloudflare_worker_api" | "cli_library";
} | null {
  const value = prompt.trim();
  if (value.length < 8 || value.length > 4000) return null;
  const lower = value.toLowerCase();
  if (/^(what|why|when|where|who|which|how|is|are|can|could|would|will|do|does|did|should)\b/.test(lower)) return null;
  if (/\b(explain|tell me|what is|what are|how does|how do i|can you help me understand)\b/.test(lower)) return null;
  const directive = /^(please\s+)?(just\s+)?(build|implement|develop|create|make|write|generate|design|research|investigate|analy[sz]e|find|prepare|produce|fix|repair|update|improve|add|integrate|connect|test|verify|inspect|finish|complete|do|handle)\b/.test(lower)
    || /\b(please|just)\s+(build|implement|develop|create|make|write|generate|research|investigate|analy[sz]e|fix|repair|update|improve|integrate|connect|test|verify|finish|complete|handle)\b/.test(lower)
    || /\b(i want you to|i need you to|your job is to|go ahead and)\s+(build|implement|develop|create|make|write|generate|research|investigate|analy[sz]e|fix|repair|update|improve|integrate|connect|test|verify|finish|complete|handle)\b/.test(lower);
  if (!directive) return null;

  const research = /\b(research|investigate|find|compare|study|analy[sz]e)\b/.test(lower)
    && !/\b(build|implement|develop|create|make|write|generate|fix|repair|update|integrate)\b/.test(lower);
  const software = /\b(app|apk|android|website|web app|api|worker|software|code|feature|capability|integration|tool|module|repository|repo|backend|frontend|function|system)\b/.test(lower)
    && /\b(build|implement|develop|create|make|write|generate|fix|repair|update|improve|add|integrate|connect)\b/.test(lower);
  let template: "android_compose" | "web_ts" | "cloudflare_worker_api" | "cli_library" | undefined;
  if (software) {
    if (/\b(website|web app|frontend)\b/.test(lower)) template = "web_ts";
    else if (/\b(worker|cloudflare|api|backend)\b/.test(lower)) template = "cloudflare_worker_api";
    else if (/\b(cli|command[- ]line|library|package)\b/.test(lower)) template = "cli_library";
    else if (/\b(android|apk|mobile app)\b/.test(lower)) template = "android_compose";
  }
  return {
    title: value.replace(/\s+/g, " ").slice(0, 180),
    taskType: research ? "research" : software ? "creation" : "general",
    ...(template ? { template } : {}),
  };
}

// Dynamic identity is built per turn via buildDynamicAciSystemInstruction(capabilitySnapshot).

interface ChatTurnBody extends Record<string, unknown> {
  prompt?: string;
  conversation_id?: string | null;
  client_message_id?: string | null;
  auto_retrieve_memory?: boolean;
  auto_live_retrieval?: boolean;
  model?: string | null;
  system_instruction?: string | null;
  temperature?: number | null;
  max_output_tokens?: number | null;
  response_mode?: "text" | "json";
  response_schema?: Record<string, unknown> | null;
  attached_file_names?: string[];
  attached_file_ids?: string[];
  drive_context?: {
    slot_index?: number;
    file_ids?: string[];
    search_query?: string | null;
    max_files?: number;
    include_multimodal?: boolean;
  } | null;
  save_as_creation?: {
    title?: string;
    category?: "document" | "code" | "system" | "media";
  } | null;
  save_to_drive?: {
    slot_index?: number;
    file_name?: string;
    mime_type?: string;
    parent_id?: string | null;
  } | null;
  stream?: boolean;
  auto_route?: boolean;
  task_type?: string | null;
  preferred_provider?: string | null;
  queue_on_outage?: boolean;
}

function mapChatError(err: unknown): Response | null {
  if (err instanceof RoutedOutageError) {
    const headers: Record<string, string> | undefined =
      err.retryAfterSeconds !== undefined
        ? { "Retry-After": String(err.retryAfterSeconds) }
        : undefined;
    return new Response(
      JSON.stringify({
        error: err.code,
        code: err.code,
        message: err.message,
        queued_task_id: err.queuedTaskId,
        routing_decision: err.decision,
        attempted_providers: err.attempted,
      }),
      {
        status: err.httpStatus,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          ...(headers ?? {}),
        },
      }
    );
  }
  if (err instanceof ProviderError) {
    const headers: Record<string, string> | undefined =
      err.options?.retryAfterSeconds !== undefined
        ? { "Retry-After": String(err.options.retryAfterSeconds) }
        : undefined;
    return jsonError(err.httpStatus, err.code, err.message, headers);
  }
  if (err instanceof DriveAuthExpiredError) {
    return jsonError(401, "DRIVE_AUTH_EXPIRED", err.message);
  }
  if (err instanceof DriveApiError) {
    const headers: Record<string, string> | undefined =
      err.options?.retryAfterSeconds !== undefined
        ? { "Retry-After": String(err.options.retryAfterSeconds) }
        : undefined;
    return jsonError(err.httpStatus, err.code, err.message, headers);
  }
  if (err instanceof OAuthValidationError) {
    return jsonError(400, "DRIVE_SLOT_ERROR", err.message);
  }
  if (
    err instanceof R2ConfigError ||
    err instanceof R2ValidationError ||
    err instanceof R2AuthorizationError ||
    err instanceof R2StorageError
  ) {
    return jsonError(err.httpStatus, err.code, err.message);
  }
  return null;
}

export async function handleGetCapabilities(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const snapshot = await buildDynamicCapabilitySnapshot(ctx.env, auth.owner.ownerId);
  return jsonOk(snapshot);
}

export async function handleGetAiConfig(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const clock = getTrustedSystemTime();
  const openAiInfo = inspectOpenAiConfig(ctx.env);
  const usageSummary = await getAiUsageSummary(ctx.env.DB, auth.owner.ownerId, ctx.env, clock.epochMs);
  const capabilitySnapshot = await buildDynamicCapabilitySnapshot(ctx.env, auth.owner.ownerId, {
    nowMs: clock.epochMs,
  });

  return jsonOk({
    provider: "gemini",
    configured: inspectSecretStatus(ctx.env).geminiConfigured,
    default_model: getConfiguredGeminiModel(ctx.env),
    allowed_models: getAllowedGeminiModels(ctx.env),
    streaming_supported: true,
    structured_output_supported: true,
    current_utc_time: clock.isoUtc,
    fixed_cutoff_date: null,
    live_retrieval_enabled: true,
    free_live_sources: FREE_LIVE_SOURCES.map((s) => ({
      id: s.id,
      name: s.name,
      categories: s.categories,
      zero_cost: s.zeroCost,
      requires_key: s.requiresKey,
      reliability_score: s.reliabilityScore,
    })),
    openai: {
      configured: openAiInfo.configured,
      paid_enabled: usageSummary.settings.openai_paid_enabled,
      env_blocked: openAiInfo.paidUsageEnvBlocked,
      default_model: openAiInfo.defaultModel,
      allowed_models: openAiInfo.allowedModels,
      note: openAiInfo.note,
    },
    ai_settings: usageSummary.settings,
    usage_today: usageSummary.today,
    providers: listProviderDescriptors(ctx.env),
    router: buildRouterSummary(ctx.env),
    capabilities_summary: buildCapabilitySummary(capabilitySnapshot),
  });
}

export async function handleGetAiUsage(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const summary = await getAiUsageSummary(ctx.env.DB, auth.owner.ownerId, ctx.env);
  const openAiInfo = inspectOpenAiConfig(ctx.env);
  return jsonOk({
    ...summary,
    openai_configured: openAiInfo.configured,
    openai_allowed_models: openAiInfo.allowedModels,
  });
}

export async function handleUpdateAiSettings(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<{
    openai_paid_enabled?: boolean;
    daily_request_limit?: number;
    daily_token_limit?: number;
    daily_cost_limit_usd?: number;
    monthly_cost_limit_usd?: number;
    vision_default_detail?: VisionDetailLevel;
    preferred_provider?: string;
    preferred_openai_model?: string;
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  try {
    const settings = await updateAiSpendingSettings(ctx.env.DB, auth.owner.ownerId, ctx.env, parsed.data);
    const usage = await getAiUsageSummary(ctx.env.DB, auth.owner.ownerId, ctx.env);
    return jsonOk({ settings, usage });
  } catch (err) {
    const mapped = mapChatError(err);
    if (mapped) return mapped;
    throw err;
  }
}

const VALID_ROUTING_TASKS = new Set<RoutingTaskType>([
  "fast_qa",
  "reasoning",
  "coding",
  "creative",
  "document",
  "multimodal",
]);

export async function handleRouteAiTask(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<{
    prompt?: string;
    task_type?: string;
    requires_multimodal?: boolean;
    requires_json?: boolean;
    prefer_low_cost?: boolean;
    preferred_provider?: string | null;
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const rawTaskType = parsed.data.task_type?.trim().toLowerCase();
  let taskType: RoutingTaskType;
  if (rawTaskType && VALID_ROUTING_TASKS.has(rawTaskType as RoutingTaskType)) {
    taskType = rawTaskType as RoutingTaskType;
  } else if (rawTaskType) {
    return jsonError(400, "INVALID_TASK_TYPE", "Unsupported task_type for model routing.");
  } else {
    taskType = classifyPromptTaskType(parsed.data.prompt?.trim() ?? "", {
      hasBinaryMedia: Boolean(parsed.data.requires_multimodal),
    });
  }

  const decision = selectRouteForTask({
    taskType,
    requiresMultimodal: parsed.data.requires_multimodal,
    requiresJson: parsed.data.requires_json,
    preferLowCost: parsed.data.prefer_low_cost,
    preferredProviderId: parsed.data.preferred_provider,
    availableProviders: listProviderDescriptors(ctx.env),
  });

  return jsonOk({ decision });
}

export async function handleListConversations(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const url = new URL(ctx.request.url);
  const query = url.searchParams.get("q")?.trim() || undefined;
  const includeArchived = url.searchParams.get("include_archived") === "true";
  const limit = Number(url.searchParams.get("limit") ?? 40);

  const conversations = await listChatConversations(ctx.env.DB, auth.owner.ownerId, {
    query,
    includeArchived,
    limit: Number.isFinite(limit) ? limit : 40,
  });
  return jsonOk({
    conversations: conversations.map((c) => ({
      id: c.id,
      title: c.title,
      default_model: c.default_model,
      turn_count: c.turn_count,
      last_message_preview: c.last_message_preview,
      archived_at: c.archived_at,
      created_at: c.created_at,
      updated_at: c.updated_at,
    })),
  });
}

export async function handleUpdateConversation(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const convId = ctx.params.conversationId?.trim();
  if (!convId) {
    return jsonError(400, "INVALID_CONVERSATION_ID", "conversationId is required.");
  }

  const parsed = await readJsonBody<{ title?: string; archived?: boolean }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const updated = await updateChatConversationMeta(ctx.env.DB, auth.owner.ownerId, convId, {
    title: typeof parsed.data.title === "string" ? parsed.data.title : undefined,
    archived: typeof parsed.data.archived === "boolean" ? parsed.data.archived : undefined,
  });
  if (!updated) {
    return jsonError(404, "CONVERSATION_NOT_FOUND", "Conversation not found.");
  }

  return jsonOk({
    conversation: {
      id: updated.id,
      title: updated.title,
      default_model: updated.default_model,
      archived_at: updated.archived_at,
      created_at: updated.created_at,
      updated_at: updated.updated_at,
    },
  });
}

export async function handleDeleteConversation(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const convId = ctx.params.conversationId?.trim();
  if (!convId) {
    return jsonError(400, "INVALID_CONVERSATION_ID", "conversationId is required.");
  }

  const deleted = await deleteChatConversation(ctx.env.DB, auth.owner.ownerId, convId);
  if (!deleted) {
    return jsonError(404, "CONVERSATION_NOT_FOUND", "Conversation not found.");
  }
  return jsonOk({ deleted: true, id: convId });
}

export async function handleGetConversationTurns(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const convId = ctx.params.conversationId?.trim();
  if (!convId) {
    return jsonError(400, "INVALID_CONVERSATION_ID", "conversationId is required.");
  }

  const conversation = await getChatConversation(ctx.env.DB, auth.owner.ownerId, convId);
  if (!conversation) {
    return jsonError(404, "CONVERSATION_NOT_FOUND", "Conversation not found.");
  }

  const [turns, evalMap] = await Promise.all([
    listConversationTurns(ctx.env.DB, auth.owner.ownerId, convId, 100),
    listEvaluationsForConversation(ctx.env.DB, auth.owner.ownerId, convId),
  ]);
  const enrichedTurns = await Promise.all(
    turns.map(async (turn) => {
      const sources = await listSourcesForTurn(ctx.env.DB, auth.owner.ownerId, turn.id);
      const evaluation = evalMap.get(turn.id) ?? null;
      return {
        id: turn.id,
        client_message_id: turn.client_message_id,
        role: turn.role,
        content: turn.content,
        provider: turn.provider,
        model: turn.model,
        finish_reason: turn.finish_reason,
        usage: turn.total_tokens !== null
          ? {
              prompt_tokens: turn.prompt_tokens ?? 0,
              candidates_tokens: turn.candidates_tokens ?? 0,
              total_tokens: turn.total_tokens ?? 0,
            }
          : null,
        latency_ms: turn.latency_ms,
        created_at: turn.created_at,
        self_evaluation: evaluation,
        sources: sources.map((s) => ({
          source_type: s.source_type,
          drive_slot_index: s.drive_slot_index,
          drive_file_id: s.drive_file_id,
          file_name: s.file_name,
          mime_type: s.mime_type,
          grounding_mode: s.grounding_mode,
          excerpt_preview: s.excerpt_preview,
        })),
      };
    })
  );

  return jsonOk({
    conversation: {
      id: conversation.id,
      title: conversation.title,
      default_model: conversation.default_model,
      archived_at: conversation.archived_at,
      created_at: conversation.created_at,
      updated_at: conversation.updated_at,
    },
    turns: enrichedTurns,
  });
}

export async function handleChatTurn(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<ChatTurnBody>(ctx.request);
  if (!parsed.ok) {
    return jsonError(400, "INVALID_REQUEST", parsed.error);
  }

  const body = parsed.data;
  const prompt = body.prompt?.trim() ?? "";
  if (!prompt || prompt.length > 32_000) {
    return jsonError(400, "INVALID_PROMPT", "prompt must be a non-empty string up to 32,000 chars.");
  }

  if (body.model !== undefined && body.model !== null) {
    if (!validateModelName(body.model)) {
      return jsonError(400, "INVALID_MODEL", "Invalid model identifier.");
    }
  }

  let driveContext: DriveGroundingInput | null = null;
  if (body.drive_context) {
    const slot = Number(body.drive_context.slot_index);
    if (!Number.isInteger(slot) || slot < 1 || slot > 5) {
      return jsonError(400, "INVALID_SLOT", "drive_context.slot_index must be between 1 and 5.");
    }
    driveContext = {
      slotIndex: slot,
      fileIds: Array.isArray(body.drive_context.file_ids)
        ? body.drive_context.file_ids.map(String)
        : undefined,
      searchQuery: body.drive_context.search_query ?? null,
      maxFiles: body.drive_context.max_files,
      includeMultimodal: body.drive_context.include_multimodal,
    };
  }

  if (body.save_to_drive) {
    const saveSlot = Number(body.save_to_drive.slot_index);
    if (!Number.isInteger(saveSlot) || saveSlot < 1 || saveSlot > 5) {
      return jsonError(400, "INVALID_SLOT", "save_to_drive.slot_index must be between 1 and 5.");
    }
  }

  const preferredProvider = body.preferred_provider?.trim().toLowerCase() || null;
  const aiSettings = await getAiSpendingSettings(ctx.env.DB, auth.owner.ownerId, ctx.env);
  const requestedModel =
    body.model?.trim() ||
    (preferredProvider === "openai"
      ? aiSettings.preferred_openai_model
      : getConfiguredGeminiModel(ctx.env));
  const allowedGeminiModels = getAllowedGeminiModels(ctx.env);
  const allowedOpenAiModels = getAllowedOpenAiModels(ctx.env);
  const shouldValidateGeminiModel = !preferredProvider || preferredProvider === "gemini";
  if (shouldValidateGeminiModel && !allowedGeminiModels.includes(requestedModel)) {
    return jsonError(
      400,
      "AI_MODEL_NOT_ALLOWED",
      `Model "${requestedModel}" is not allowed. Allowed models: ${allowedGeminiModels.join(", ")}.`
    );
  }
  if (preferredProvider === "openai" && !allowedOpenAiModels.includes(requestedModel)) {
    return jsonError(
      400,
      "AI_MODEL_NOT_ALLOWED",
      `OpenAI model "${requestedModel}" is not allowed. Allowed models: ${allowedOpenAiModels.join(", ")}.`
    );
  }
  const rawTaskType = body.task_type?.trim().toLowerCase() ?? "";
  const validatedTaskType = VALID_ROUTING_TASKS.has(rawTaskType as RoutingTaskType)
    ? (rawTaskType as RoutingTaskType)
    : undefined;

  try {
    const clientMessageId = body.client_message_id?.trim().slice(0, 128) || null;
    if (clientMessageId) {
      const existingPair = await findTurnPairByClientMessageId(
        ctx.env.DB,
        auth.owner.ownerId,
        clientMessageId,
        body.conversation_id?.trim() || null
      );
      if (existingPair?.assistantTurn) {
        const [sources, evalMap] = await Promise.all([
          listSourcesForTurn(ctx.env.DB, auth.owner.ownerId, existingPair.assistantTurn.id),
          listEvaluationsForConversation(
            ctx.env.DB,
            auth.owner.ownerId,
            existingPair.assistantTurn.conversation_id
          ),
        ]);
        return jsonOk({
          turn_id: existingPair.assistantTurn.id,
          conversation_id: existingPair.assistantTurn.conversation_id,
          client_message_id: clientMessageId,
          deduplicated: true,
          provider: existingPair.assistantTurn.provider,
          model: existingPair.assistantTurn.model,
          reply: existingPair.assistantTurn.content,
          structured_output: null,
          finish_reason: existingPair.assistantTurn.finish_reason,
          usage: {
            prompt_tokens: existingPair.assistantTurn.prompt_tokens ?? 0,
            candidates_tokens: existingPair.assistantTurn.candidates_tokens ?? 0,
            total_tokens: existingPair.assistantTurn.total_tokens ?? 0,
          },
          latency_ms: existingPair.assistantTurn.latency_ms,
          sources: sources.map((s) => ({
            source_type: s.source_type,
            drive_slot_index: s.drive_slot_index,
            drive_file_id: s.drive_file_id,
            file_name: s.file_name,
            mime_type: s.mime_type,
            grounding_mode: s.grounding_mode,
            excerpt_preview: s.excerpt_preview,
          })),
          warnings: [],
          saved_creation: null,
          saved_drive_file: null,
          self_evaluation: evalMap.get(existingPair.assistantTurn.id) ?? null,
          retrieved_memory_count: 0,
          retrieved_memory_ids: [],
          quarantined_memory_count: 0,
        });
      }
    }

    // 1. Resolve or create conversation
    const now = Date.now();
    let conversation = body.conversation_id?.trim()
      ? await getChatConversation(ctx.env.DB, auth.owner.ownerId, body.conversation_id.trim())
      : null;

    if (body.conversation_id && !conversation) {
      return jsonError(404, "CONVERSATION_NOT_FOUND", "Referenced conversation_id does not exist.");
    }

    // Probe live capabilities before building system instruction so ACI always reflects actual state.
    const capabilitySnapshot = await buildDynamicCapabilitySnapshot(ctx.env, auth.owner.ownerId, {
      nowMs: now,
    });
    const capabilitySummary = buildCapabilitySummary(capabilitySnapshot);

    const requestedCustomInstruction = body.system_instruction?.trim() || null;
    const storedCustomInstruction =
      conversation?.system_instruction?.trim() &&
      conversation.system_instruction.trim() !== LEGACY_DEFAULT_SYSTEM_INSTRUCTION
        ? conversation.system_instruction.trim()
        : null;
    const effectiveSystemInstruction = buildDynamicAciSystemInstruction(capabilitySnapshot, {
      customInstruction: requestedCustomInstruction ?? storedCustomInstruction,
    });

    if (!conversation) {
      conversation = await createChatConversation(ctx.env.DB, {
        id: crypto.randomUUID(),
        ownerId: auth.owner.ownerId,
        title: prompt.slice(0, 80),
        systemInstruction: requestedCustomInstruction,
        defaultModel: requestedModel,
        now,
      });
    } else {
      await touchChatConversation(
        ctx.env.DB,
        auth.owner.ownerId,
        conversation.id,
        {
          systemInstruction: requestedCustomInstruction,
          defaultModel: requestedModel,
        },
        now
      );
    }

    // 2. Load prior conversation history
    const priorTurns = await listConversationTurns(ctx.env.DB, auth.owner.ownerId, conversation.id, 20);
    const messages: InferenceMessage[] = priorTurns.map((t) => ({
      role: t.role,
      parts: [{ type: "text", text: t.content }],
    }));

    // 3. Prepare Drive + local attachment grounding context & bounded cross-session memory retrieval
    const grounding = await prepareDriveGroundingContext(ctx.env, auth.owner.ownerId, {
      driveContext,
      attachedFileNames: Array.isArray(body.attached_file_names) ? body.attached_file_names : [],
      uploadedFileIds: Array.isArray(body.attached_file_ids)
        ? body.attached_file_ids.filter((id): id is string => typeof id === "string").slice(0, 5)
        : [],
      fetchImpl: ctx.fetchImpl,
    });

    const autoRetrieve = body.auto_retrieve_memory !== false;
    const extraSecretList = [
      ctx.env.GEMINI_API_KEY,
      ctx.env.OPENAI_API_KEY,
      getGitHubToken(ctx.env),
      ctx.env.TOKEN_ENCRYPTION_KEY,
      ctx.env.GOOGLE_OAUTH_CLIENT_SECRET,
      ctx.env.ACI_BOOTSTRAP_SECRET,
    ].filter((v): v is string => typeof v === "string" && v.trim().length > 0);
    const retrievedMemory = autoRetrieve
      ? await retrieveRelevantMemoryContext(ctx.env.DB, auth.owner.ownerId, prompt, {
          maxItems: 6,
          maxChars: 1800,
          extraSecrets: extraSecretList,
        })
      : { items: [], quarantinedCount: 0, contextBlock: "", charCount: 0 };

    // 3b. Dynamic UTC clock & bounded zero-cost live retrieval for time-sensitive and explicit factual/research queries
    const clock = getTrustedSystemTime(now);
    const queryIsTimeSensitive = detectTimeSensitiveQuery(prompt);
    const shouldRetrieveLive = body.auto_live_retrieval !== false && shouldRetrieveLiveKnowledgeForChat(prompt);
    let liveRetrieval: LiveRetrievalResult | null = null;
    if (shouldRetrieveLive) {
      liveRetrieval = await retrieveLiveKnowledge(prompt, {
        fetchImpl: ctx.fetchImpl,
        nowMs: clock.epochMs,
        maxItems: 4,
        extraSecrets: extraSecretList,
      });
      await logKnowledgeRetrievalAttempts(
        ctx.env.DB,
        auth.owner.ownerId,
        prompt,
        liveRetrieval.attempts,
        extraSecretList
      );
      for (const item of liveRetrieval.items) {
        grounding.sources.push({
          sourceType: "knowledge_record",
          fileName: `${item.sourceName}: ${item.title}`.slice(0, 140),
          groundingMode: "live_verified",
          excerptPreview: `${item.summary.slice(0, 180)} | url=${item.sourceUrl} | retrieved=${clock.isoUtc}`.slice(0, 320),
        });
      }
      if (liveRetrieval.items.length === 0) {
        grounding.warnings.push(`Live retrieval unavailable/empty: ${liveRetrieval.disclosure}`);
      }
    }

    // 3c. Deterministic read-only tool routing (image search, neural image-gen honesty,
    // Microworker employer MCP vs worker-side boundary, capability self-inspection).
    const toolRouting = await routeAndExecuteChatTools({
      env: ctx.env,
      ownerId: auth.owner.ownerId,
      prompt,
      snapshot: capabilitySnapshot,
      fetchImpl: ctx.fetchImpl,
      nowMs: clock.epochMs,
    });
    for (const src of toolRouting.groundingSources) {
      grounding.sources.push(src);
    }
    for (const w of toolRouting.warnings) {
      grounding.warnings.push(w);
    }

    // The SDK session is created only for explicit connector/app intent. Its ID is
    // owner-scoped in D1, and the tool loop is restricted to read-only app actions.
    let composioSession: ComposioSdkSession | undefined;
    let composioFunctionDeclarations: Array<{ name: string; description: string; parametersJsonSchema: Record<string, unknown> }> | undefined;
    if (isComposioToolIntent(prompt)) {
      try {
        const sessionTools = await getOwnerComposioTools(ctx.env, auth.owner.ownerId);
        composioSession = sessionTools.session;
        composioFunctionDeclarations = sessionTools.tools;
      } catch (err) {
        const message = err instanceof Error ? err.message : "Composio session is unavailable.";
        grounding.warnings.push(`Composio session tools are unavailable for this turn: ${message.slice(0, 240)}`);
      }
    }

    // 3d. Convert clear user directives into executable work orders. Ordinary questions
    // stay in chat. The existing executor owns leases, retries, and approval enforcement.
    const workOrder = detectChatWorkOrder(prompt);
    let workOrderContext = "";
    if (workOrder) {
      try {
        const task = await createTask(ctx.env.DB, {
          ownerId: auth.owner.ownerId,
          title: workOrder.title,
          description: prompt,
          taskType: workOrder.taskType,
          priority: 85,
          maxRetries: 3,
          metadata: workOrder.template ? { template: workOrder.template } : {},
        });
        const execution = await executeTaskById(ctx.env, auth.owner.ownerId, task.id, {
          leaseOwner: "chat-work-order",
          fetchImpl: ctx.fetchImpl,
          now: clock.epochMs,
        });
        workOrderContext = [
          "ACI CHAT WORK ORDER — real execution record:",
          `Task ID: ${task.id}`,
          `Task type: ${task.task_type}`,
          `Execution status: ${execution.status}`,
          `Execution result: ${execution.reason}`,
          execution.verification_evidence ? `Evidence: ${execution.verification_evidence.slice(0, 1200)}` : "Evidence: not available yet.",
          "Report only the recorded status. Do not claim the requested outcome is complete unless execution status is completed and its evidence supports that claim. If execution is pending, retry_scheduled, skipped, or failed, explain the actual next state and continue through the task system where possible.",
        ].join("\n");
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown work-order execution error";
        workOrderContext = `ACI CHAT WORK ORDER — task handoff failed: ${message.slice(0, 500)}. Do not claim the instruction was executed.`;
        grounding.warnings.push("Chat work-order handoff failed; the instruction was not confirmed as executed.");
      }
    }

    const knowledgeAwareInstruction = buildKnowledgeAwareSystemInstruction({
      baseInstruction: effectiveSystemInstruction,
      nowMs: clock.epochMs,
      liveRetrieval,
      memoryCount: retrievedMemory.items.length,
      driveSourceCount: grounding.sources.filter((s) => s.sourceType === "google_drive").length,
    });

    const userParts: InferencePart[] = [...grounding.contextParts];
    if (workOrderContext) userParts.push({ type: "text", text: workOrderContext });
    if (toolRouting.verifiedContextBlock) {
      userParts.push({ type: "text", text: toolRouting.verifiedContextBlock });
    }
    if (liveRetrieval) {
      const liveBlock = formatLiveRetrievalContextBlock(liveRetrieval);
      if (liveBlock) {
        userParts.push({ type: "text", text: liveBlock });
      }
    }
    if (retrievedMemory.contextBlock) {
      userParts.push({ type: "text", text: retrievedMemory.contextBlock });
    }
    userParts.push({ type: "text", text: prompt });
    messages.push({ role: "user", parts: userParts });

    const knowledgeAttribution = {
      current_utc_time: clock.isoUtc,
      fixed_cutoff_date: null,
      used_live_sources: Boolean(liveRetrieval && liveRetrieval.items.length > 0),
      live_source_count: liveRetrieval?.items.length ?? 0,
      live_retrieval_attempted: Boolean(liveRetrieval),
      live_retrieval_trigger: body.auto_live_retrieval === false && shouldRetrieveLiveKnowledgeForChat(prompt) ? "disabled_by_request" : queryIsTimeSensitive ? "time_sensitive" : shouldRetrieveLive ? "explicit_factual_or_research" : "not_needed",
      live_retrieval_disclosure: liveRetrieval?.disclosure ?? null,
      used_personal_memory: retrievedMemory.items.length > 0,
      personal_memory_count: retrievedMemory.items.length,
      includes_general_model_knowledge: true,
      unverified_warning:
        queryIsTimeSensitive && (!liveRetrieval || liveRetrieval.items.length === 0)
          ? "No live source could be verified for this time-sensitive query; treat general model knowledge as potentially outdated."
          : null,
    };

    const inferenceReq = {
      model: composioSession ? getConfiguredGeminiModel(ctx.env) : requestedModel,
      systemInstruction: knowledgeAwareInstruction,
      messages,
      temperature: body.temperature ?? undefined,
      maxOutputTokens: body.max_output_tokens ?? undefined,
      responseMimeType: composioSession
        ? ("text/plain" as const)
        : body.response_mode === "json" ? ("application/json" as const) : ("text/plain" as const),
      responseSchema: composioSession ? undefined : body.response_schema ?? undefined,
      tools: composioFunctionDeclarations?.length
        ? [{ functionDeclarations: composioFunctionDeclarations }]
        : undefined,
    };

    // 4a. Streaming SSE response mode
    if (body.stream === true) {
      const prepared = composioSession
        ? await (async () => {
            const routed = await executeCognitiveChatTurn(ctx.env, inferenceReq, {
              ownerId: auth.owner.ownerId,
              promptText: prompt,
              taskType: validatedTaskType,
              allowPaidProviders: false,
              preferredProviderId: "gemini",
              queueOnOutage: Boolean(body.queue_on_outage),
              fetchImpl: ctx.fetchImpl,
              signal: ctx.request.signal,
              sourceCount: grounding.sources.length,
              retrievedMemoryCount: retrievedMemory.items.length,
              composioSession,
            });
            const stream = (async function* () {
              if (routed.response.text) {
                yield {
                  type: "delta" as const,
                  text: routed.response.text,
                  usage: routed.response.usage,
                  finishReason: routed.response.finishReason,
                };
              }
              yield { type: "done" as const, response: routed.response };
            })();
            return {
              providerId: routed.response.provider,
              model: routed.response.model,
              routing: routed.routing,
              stream,
            };
          })()
        : await prepareRoutedStream(ctx.env, inferenceReq, {
            ownerId: auth.owner.ownerId,
            promptText: prompt,
            taskType: validatedTaskType,
            allowPaidProviders: aiSettings.openai_paid_enabled,
            preferredProviderId: preferredProvider,
            queueOnOutage: Boolean(body.queue_on_outage),
            fetchImpl: ctx.fetchImpl,
            signal: ctx.request.signal,
          });

      const userTurnId = crypto.randomUUID();
      await insertChatTurn(ctx.env.DB, {
        id: userTurnId,
        conversationId: conversation.id,
        ownerId: auth.owner.ownerId,
        role: "user",
        content: prompt,
        clientMessageId,
        now,
      });
      if (grounding.sources.length > 0) {
        await insertChatTurnSources(ctx.env.DB, {
          turnId: userTurnId,
          ownerId: auth.owner.ownerId,
          sources: grounding.sources,
          now,
        });
      }

      const encoder = new TextEncoder();
      const conversationId = conversation.id;
      const streamGenerator = prepared.stream;

      const sseBody = new ReadableStream<Uint8Array>({
        async start(controller) {
          const sendEvent = (eventName: string, payload: unknown) => {
            controller.enqueue(
              encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`)
            );
          };

          sendEvent("meta", {
            conversation_id: conversationId,
            provider: prepared.providerId,
            model: prepared.model,
            routing_decision: prepared.routing,
            sources: grounding.sources.map((s) => ({
              source_type: s.sourceType,
              drive_slot_index: s.driveSlotIndex ?? null,
              drive_file_id: s.driveFileId ?? null,
              file_name: s.fileName,
              mime_type: s.mimeType ?? null,
              grounding_mode: s.groundingMode,
              excerpt_preview: s.excerptPreview ?? null,
            })),
            warnings: grounding.warnings,
            stream_quality_gate: "buffered_until_safety_check",
            retrieved_images: toolRouting.retrievedImages,
            tool_invocations: toolRouting.toolInvocations,
            capabilities_summary: capabilitySummary,
          });

          // Buffer generated text until the same deterministic pre-delivery quality gate
          // used by non-streaming chat has checked the complete response.
          const bufferedDeltas: string[] = [];
          try {
            for await (const evt of streamGenerator) {
              if (evt.type === "delta") {
                bufferedDeltas.push(evt.text);
              } else if (evt.type === "done") {
                const preflight = evaluateCognitiveChatOutput({
                  prompt,
                  reply: evt.response.text,
                  finishReason: evt.response.finishReason,
                  sourceCount: grounding.sources.length,
                  retrievedMemoryCount: retrievedMemory.items.length,
                });
                if (preflight.flags.includes("possible_secret_echo")) {
                  recordProviderSuccess(evt.response.provider);
                  await recordAiUsageEvent(ctx.env.DB, {
                    ownerId: auth.owner.ownerId,
                    provider: evt.response.provider,
                    model: evt.response.model,
                    operation: "chat",
                    promptTokens: evt.response.usage.promptTokens,
                    completionTokens: evt.response.usage.candidatesTokens,
                    totalTokens: evt.response.usage.totalTokens,
                    status: "error",
                    errorCode: "AI_RESPONSE_SAFETY_BLOCKED",
                    latencyMs: evt.response.latencyMs,
                  }).catch(() => undefined);
                  sendEvent("error", {
                    code: "AI_RESPONSE_SAFETY_BLOCKED",
                    message: "The generated response matched a credential-like secret pattern and was blocked before delivery.",
                  });
                  return;
                }
                for (const delta of bufferedDeltas) {
                  sendEvent("delta", { text: delta });
                }
                recordProviderSuccess(evt.response.provider);
                await recordAiUsageEvent(ctx.env.DB, {
                  ownerId: auth.owner.ownerId,
                  provider: evt.response.provider,
                  model: evt.response.model,
                  operation: "chat",
                  promptTokens: evt.response.usage.promptTokens,
                  completionTokens: evt.response.usage.candidatesTokens,
                  totalTokens: evt.response.usage.totalTokens,
                  status: "ok",
                  latencyMs: evt.response.latencyMs,
                }).catch(() => undefined);
                const assistantTurnId = crypto.randomUUID();
                const doneAt = Math.max(Date.now(), now + 1);
                await insertChatTurn(ctx.env.DB, {
                  id: assistantTurnId,
                  conversationId,
                  ownerId: auth.owner.ownerId,
                  role: "model",
                  content: evt.response.text,
                  provider: evt.response.provider,
                  model: evt.response.model,
                  finishReason: evt.response.finishReason,
                  promptTokens: evt.response.usage.promptTokens,
                  candidatesTokens: evt.response.usage.candidatesTokens,
                  totalTokens: evt.response.usage.totalTokens,
                  latencyMs: evt.response.latencyMs,
                  now: doneAt,
                });
                if (grounding.sources.length > 0) {
                  await insertChatTurnSources(ctx.env.DB, {
                    turnId: assistantTurnId,
                    ownerId: auth.owner.ownerId,
                    sources: grounding.sources,
                    now: doneAt,
                  });
                }
                const evaluation = await recordAndLinkResponseEvaluation(ctx.env.DB, {
                  ownerId: auth.owner.ownerId,
                  conversationId,
                  turnId: assistantTurnId,
                  prompt,
                  reply: evt.response.text,
                  finishReason: evt.response.finishReason,
                  sourceCount: grounding.sources.length,
                  retrievedMemoryCount: retrievedMemory.items.length,
                  now: doneAt,
                });
                sendEvent("done", {
                  turn_id: assistantTurnId,
                  conversation_id: conversationId,
                  client_message_id: clientMessageId,
                  provider: evt.response.provider,
                  model: evt.response.model,
                  reply: evt.response.text,
                  finish_reason: evt.response.finishReason,
                  usage: {
                    prompt_tokens: evt.response.usage.promptTokens,
                    candidates_tokens: evt.response.usage.candidatesTokens,
                    total_tokens: evt.response.usage.totalTokens,
                  },
                  latency_ms: evt.response.latencyMs,
                  cognitive_quality_preflight: preflight,
                  self_evaluation: evaluation,
                  retrieved_memory_count: retrievedMemory.items.length,
                  routing_decision: prepared.routing,
                  current_utc_time: clock.isoUtc,
                  knowledge_attribution: knowledgeAttribution,
                  retrieved_images: toolRouting.retrievedImages,
                  tool_invocations: toolRouting.toolInvocations,
                  capabilities_summary: capabilitySummary,
                });
              }
            }
          } catch (err) {
            if (err instanceof ProviderError) {
              recordProviderFailure(prepared.providerId, err.code, {
                retryAfterSeconds: err.options?.retryAfterSeconds,
              });
            }
            const code = err instanceof ProviderError ? err.code : "AI_STREAM_ERROR";
            await recordAiUsageEvent(ctx.env.DB, {
              ownerId: auth.owner.ownerId,
              provider: prepared.providerId,
              model: prepared.model,
              operation: "chat",
              promptTokens: 0,
              completionTokens: 0,
              totalTokens: 0,
              status: "error",
              errorCode: code,
              latencyMs: 0,
            }).catch(() => undefined);
            const message = err instanceof Error ? err.message : "Streaming error";
            sendEvent("error", { code, message });
          } finally {
            controller.close();
          }
        },
      });

      return new Response(sseBody, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    // 4b. Standard non-streaming request-response mode (routed with automatic failover)
    const routed = await executeCognitiveChatTurn(ctx.env, inferenceReq, {
      ownerId: auth.owner.ownerId,
      promptText: prompt,
      taskType: validatedTaskType,
      allowPaidProviders: composioSession ? false : aiSettings.openai_paid_enabled,
      preferredProviderId: composioSession ? "gemini" : preferredProvider,
      queueOnOutage: Boolean(body.queue_on_outage),
      fetchImpl: ctx.fetchImpl,
      signal: ctx.request.signal,
      sourceCount: grounding.sources.length,
      retrievedMemoryCount: retrievedMemory.items.length,
      composioSession,
      requireFunctionCalling: Boolean(composioSession),
    });
    if (routed.qualityEvaluation.flags.includes("possible_secret_echo")) {
      return jsonError(
        502,
        "AI_RESPONSE_SAFETY_BLOCKED",
        "The generated response matched a credential-like secret pattern and was blocked before delivery."
      );
    }
    const result = routed.response;

    const completedAt = Math.max(Date.now(), now + 1);
    const userTurnId = crypto.randomUUID();
    const assistantTurnId = crypto.randomUUID();

    await insertChatTurn(ctx.env.DB, {
      id: userTurnId,
      conversationId: conversation.id,
      ownerId: auth.owner.ownerId,
      role: "user",
      content: prompt,
      clientMessageId,
      now,
    });
    await insertChatTurn(ctx.env.DB, {
      id: assistantTurnId,
      conversationId: conversation.id,
      ownerId: auth.owner.ownerId,
      role: "model",
      content: result.text,
      provider: result.provider,
      model: result.model,
      finishReason: result.finishReason,
      promptTokens: result.usage.promptTokens,
      candidatesTokens: result.usage.candidatesTokens,
      totalTokens: result.usage.totalTokens,
      latencyMs: result.latencyMs,
      now: completedAt,
    });

    if (grounding.sources.length > 0) {
      await insertChatTurnSources(ctx.env.DB, {
        turnId: assistantTurnId,
        ownerId: auth.owner.ownerId,
        sources: grounding.sources,
        now: completedAt,
      });
    }

    const selfEvaluation = await recordAndLinkResponseEvaluation(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      conversationId: conversation.id,
      turnId: assistantTurnId,
      prompt,
      reply: result.text,
      finishReason: result.finishReason,
      sourceCount: grounding.sources.length,
      retrievedMemoryCount: retrievedMemory.items.length,
      now: completedAt,
    });

    await touchChatConversation(ctx.env.DB, auth.owner.ownerId, conversation.id, {}, completedAt);

    // 5. Optional artifact persistence (Creation in R2 + D1 and/or Save to connected Google Drive)
    let savedCreation: {
      id: string;
      title: string;
      category: string;
      r2_bucket: string | null;
      r2_key: string | null;
    } | null = null;
    if (body.save_as_creation) {
      const cat = body.save_as_creation.category;
      const validCategory =
        cat === "code" || cat === "system" || cat === "media" ? cat : "document";
      const creationTitle = body.save_as_creation.title?.trim() || prompt.slice(0, 60);
      const creationId = crypto.randomUUID();
      const extension =
        validCategory === "code" ? "txt" : body.response_mode === "json" ? "json" : "md";

      if (isR2BucketBound(ctx.env, "CREATIONS_BUCKET")) {
        const safeBaseTitle = creationTitle
          .toLowerCase()
          .replace(/[^a-z0-9._-]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 64) || "creation";
        const r2Key = buildOwnerR2Key({
          ownerId: auth.owner.ownerId,
          category: "creations",
          objectId: creationId,
          version: 1,
          filename: `${safeBaseTitle}.${extension}`,
        });
        const contentType =
          body.response_mode === "json"
            ? "application/json; charset=utf-8"
            : validCategory === "document"
              ? "text/markdown; charset=utf-8"
              : "text/plain; charset=utf-8";

        let r2Stored: Awaited<ReturnType<typeof putOwnerObject>> | null = null;
        try {
          r2Stored = await putOwnerObject(ctx.env, {
            bucketName: "CREATIONS_BUCKET",
            ownerId: auth.owner.ownerId,
            r2Key,
            body: result.text,
            contentType,
            customMetadata: {
              creation_id: creationId,
              category: validCategory,
              version: "1",
            },
          });
        } catch (r2Err) {
          if (r2Err instanceof R2StorageError || r2Err instanceof R2ConfigError) {
            grounding.warnings.push(
              `R2 CREATIONS_BUCKET unavailable (${r2Err.code}); saved creation metadata safely in D1.`
            );
            await upsertProceduralPolicy(ctx.env.DB, {
              ownerId: auth.owner.ownerId,
              title: "Storage Policy: R2 Creation Fallback During Bucket Outage",
              contentSummary:
                "CREATIONS_BUCKET write failed during chat generation; preserved creation metadata in D1 without interrupting Gemini or Drive.",
              now: completedAt,
            });
          } else {
            throw r2Err;
          }
        }

        if (r2Stored) {
          const created = await createCreationWithVersion(ctx.env.DB, {
            id: creationId,
            ownerId: auth.owner.ownerId,
            title: creationTitle,
            category: validCategory,
            summary: result.text.slice(0, 1000),
            r2Bucket: "CREATIONS_BUCKET",
            r2Key: r2Stored.r2Key,
            checksumSha256: r2Stored.sha256Hex,
            changeNote: "Generated via ACI Gemini chat turn",
            now: completedAt,
          });
          savedCreation = {
            id: created.id,
            title: created.title,
            category: created.category,
            r2_bucket: created.r2_bucket,
            r2_key: created.r2_key,
          };
        } else {
          const created = await createCreationRecord(ctx.env.DB, {
            ownerId: auth.owner.ownerId,
            title: creationTitle,
            category: validCategory,
            summary: result.text.slice(0, 1000),
            now: completedAt,
          });
          savedCreation = {
            id: created.id,
            title: created.title,
            category: created.category,
            r2_bucket: null,
            r2_key: null,
          };
        }
      } else {
        grounding.warnings.push(
          "Optional R2 CREATIONS_BUCKET is not bound; saved creation metadata safely in D1."
        );
        const created = await createCreationRecord(ctx.env.DB, {
          ownerId: auth.owner.ownerId,
          title: creationTitle,
          category: validCategory,
          summary: result.text.slice(0, 1000),
          now: completedAt,
        });
        savedCreation = {
          id: created.id,
          title: created.title,
          category: created.category,
          r2_bucket: null,
          r2_key: null,
        };
      }
    }

    let savedDriveFile: {
      slot_index: number;
      file_id: string;
      name: string;
      web_view_link: string | null;
    } | null = null;
    if (body.save_to_drive && body.save_to_drive.file_name?.trim()) {
      const slotIndex = Number(body.save_to_drive.slot_index);
      const uploaded = await saveInferenceOutputToDrive(
        ctx.env,
        auth.owner.ownerId,
        {
          slotIndex,
          fileName: body.save_to_drive.file_name.trim(),
          content: result.text,
          mimeType: body.save_to_drive.mime_type?.trim() || "text/markdown",
          parentId: body.save_to_drive.parent_id ?? null,
        },
        ctx.fetchImpl
      );
      savedDriveFile = {
        slot_index: slotIndex,
        file_id: uploaded.id,
        name: uploaded.name,
        web_view_link: uploaded.webViewLink,
      };
    }

    return jsonOk({
      turn_id: assistantTurnId,
      conversation_id: conversation.id,
      client_message_id: clientMessageId,
      deduplicated: false,
      provider: result.provider,
      model: result.model,
      reply: result.text,
      structured_output: result.parsedJson ?? null,
      finish_reason: result.finishReason,
      usage: {
        prompt_tokens: result.usage.promptTokens,
        candidates_tokens: result.usage.candidatesTokens,
        total_tokens: result.usage.totalTokens,
      },
      latency_ms: result.latencyMs,
      sources: grounding.sources.map((s) => ({
        source_type: s.sourceType,
        drive_slot_index: s.driveSlotIndex ?? null,
        drive_file_id: s.driveFileId ?? null,
        file_name: s.fileName,
        mime_type: s.mimeType ?? null,
        grounding_mode: s.groundingMode,
        excerpt_preview: s.excerptPreview ?? null,
      })),
      warnings: grounding.warnings,
      saved_creation: savedCreation,
      saved_drive_file: savedDriveFile,
      self_evaluation: selfEvaluation,
      cognitive_quality_preflight: routed.qualityEvaluation,
      retrieved_memory_count: retrievedMemory.items.length,
      retrieved_memory_ids: retrievedMemory.items.map((m) => m.id),
      quarantined_memory_count: retrievedMemory.quarantinedCount,
      current_utc_time: clock.isoUtc,
      knowledge_attribution: knowledgeAttribution,
      routing_decision: routed.routing,
      retrieved_images: toolRouting.retrievedImages,
      tool_invocations: toolRouting.toolInvocations,
      capabilities_summary: capabilitySummary,
    });
  } catch (err) {
    const mapped = mapChatError(err);
    if (mapped) return mapped;
    throw err;
  }
}
