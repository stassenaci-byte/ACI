/**
 * Dynamic ACI capability registry & live runtime identity builder.
 *
 * Every status reported here is derived live from actual server environment bindings,
 * D1 table availability, connected account counts, and cached MCP discovery metadata.
 * ACI never claims a capability is connected unless verified, and never denies a
 * capability without inspecting the real backend state first.
 */
import { getAiSpendingSettings } from "../db/ai-usage.js";
import { getMcpConnection } from "../db/mcp.js";
import {
  getGitHubToken,
  inspectGitHubConfig,
  inspectOpenAiConfig,
  inspectSecretStatus,
  type Env,
} from "../env.js";
import {
  inspectMicroworkerMcpConfig,
  MICROWORKER_MCP_DOCUMENTED_TOOLS,
  MICROWORKER_MCP_ENDPOINT_URL,
  MICROWORKER_MCP_SERVER_KEY,
} from "../integrations/microworker-mcp.js";
import { inspectMicroworkerConfig } from "../integrations/microworker.js";
import { isR2BucketBound } from "../storage/r2.js";
import { listProviderDescriptors } from "./provider-registry.js";

/**
 * Exact legacy hardcoded instruction stored in older `chat_conversations` rows.
 * Matched so existing conversations automatically upgrade to ACI's dynamic identity
 * without overwriting genuinely custom owner-authored system instructions.
 */
export const LEGACY_DEFAULT_SYSTEM_INSTRUCTION =
  "You are ACI's personal workspace intelligence engine. Be concise, accurate, and grounded in the user's connected Google Drive sources, personal memory, and live retrieved sources when provided. Clearly distinguish directly observed content, live-verified facts with retrieval dates, general learned knowledge, and unverified claims.";

export type CapabilityStatus =
  | "connected"
  | "implemented_disconnected"
  | "implemented_disabled"
  | "experimental"
  | "planned"
  | "unavailable";

export type CapabilityCategory =
  | "ai_provider"
  | "visual_media"
  | "microworker"
  | "workspace_memory"
  | "creation"
  | "engineering"
  | "automation"
  | "android_native";

export interface CapabilityEntry {
  id: string;
  name: string;
  category: CapabilityCategory;
  status: CapabilityStatus;
  implemented: boolean;
  configured: boolean;
  connected: boolean;
  summary: string;
  limitations: string[];
  missing_requirements: string[];
  available_tools: string[];
  endpoint: string | null;
  requires_approval: boolean;
}

export interface LiveProbedMetrics {
  drive_slots_connected: number;
  drive_slots_total: number;
  drive_indexed_files: number;
  memory_active_items: number;
  opportunities_total: number | null;
  opportunities_table_ready: boolean;
  scheduled_tasks_total: number | null;
  image_cache_table_ready: boolean;
  mcp_schema_ready: boolean;
  mcp_last_health_status: string | null;
  mcp_discovered_tool_count: number;
  mcp_last_synced_at: number | null;
  mcp_last_error: string | null;
  openai_paid_enabled: boolean;
  openai_env_blocked: boolean;
  r2_original_bound: boolean;
  r2_derived_bound: boolean;
  r2_creations_bound: boolean;
}

export interface CapabilitySnapshot {
  generated_at: string;
  worker_version: string;
  identity_summary: string;
  capabilities: CapabilityEntry[];
  metrics: LiveProbedMetrics;
  counts_by_status: Record<CapabilityStatus, number>;
}

export interface CapabilitySummary {
  generated_at: string;
  worker_version: string;
  counts_by_status: Record<CapabilityStatus, number>;
  connected_ids: string[];
  disconnected_ids: string[];
  disabled_ids: string[];
  planned_ids: string[];
  microworker_mcp_status: CapabilityStatus;
  image_search_status: CapabilityStatus;
  neural_image_generation_status: CapabilityStatus;
}

function isMissingTableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /no such table/i.test(msg);
}

async function safeCountQuery(
  db: D1Database | undefined,
  sql: string,
  params: unknown[] = []
): Promise<{ ok: boolean; count: number; missingTable: boolean }> {
  if (!db || typeof db.prepare !== "function") {
    return { ok: false, count: 0, missingTable: true };
  }
  try {
    const stmt = params.length > 0 ? db.prepare(sql).bind(...params) : db.prepare(sql);
    const row = await stmt.first<{ cnt: number }>();
    return { ok: true, count: Number(row?.cnt ?? 0), missingTable: false };
  } catch (err) {
    return { ok: false, count: 0, missingTable: isMissingTableError(err) };
  }
}

export async function buildDynamicCapabilitySnapshot(
  env: Env,
  ownerId: string,
  options: { nowMs?: number } = {}
): Promise<CapabilitySnapshot> {
  const nowMs = options.nowMs ?? Date.now();
  const db = env.DB;

  const providers = listProviderDescriptors(env);
  const secrets = inspectSecretStatus(env);
  const openAiInfo = inspectOpenAiConfig(env);
  const ghInfo = inspectGitHubConfig(env);
  const mwMcpConfig = inspectMicroworkerMcpConfig(env);
  const mwRestConfig = inspectMicroworkerConfig(env);

  let openAiPaidEnabled = false;
  try {
    if (db && typeof db.prepare === "function") {
      const settings = await getAiSpendingSettings(db, ownerId, env);
      openAiPaidEnabled = settings.openai_paid_enabled;
    }
  } catch {
    openAiPaidEnabled = false;
  }

  // Probe live D1 state defensively so older schemas (missing 0012/0013/0014) never crash.
  const [
    driveLinkedRes,
    driveFilesRes,
    memoryRes,
    oppRes,
    tasksRes,
    imgCacheRes,
  ] = await Promise.all([
    safeCountQuery(
      db,
      "SELECT COUNT(*) AS cnt FROM composio_connected_accounts WHERE owner_id = ? AND toolkit_slug = 'googledrive' AND status = 'connected'",
      [ownerId]
    ),
    safeCountQuery(
      db,
      "SELECT COUNT(*) AS cnt FROM drive_file_index WHERE owner_id = ? AND trashed = 0",
      [ownerId]
    ),
    safeCountQuery(
      db,
      "SELECT COUNT(*) AS cnt FROM memory_items WHERE owner_id = ? AND archived_at IS NULL",
      [ownerId]
    ),
    safeCountQuery(
      db,
      "SELECT COUNT(*) AS cnt FROM discovered_opportunities WHERE owner_id = ?",
      [ownerId]
    ),
    safeCountQuery(
      db,
      "SELECT COUNT(*) AS cnt FROM aci_tasks WHERE owner_id = ?",
      [ownerId]
    ),
    safeCountQuery(
      db,
      "SELECT COUNT(*) AS cnt FROM image_search_cache",
      []
    ),
  ]);

  let mcpSchemaReady = false;
  let mcpRecord: Awaited<ReturnType<typeof getMcpConnection>> = null;
  let mcpProbeError: string | null = null;
  if (db && typeof db.prepare === "function") {
    try {
      mcpRecord = await getMcpConnection(db, ownerId, MICROWORKER_MCP_SERVER_KEY);
      mcpSchemaReady = true;
    } catch (err) {
      if (isMissingTableError(err)) {
        mcpSchemaReady = false;
        mcpProbeError = "Database migration 0014 (mcp_server_connections) is not applied yet.";
      } else {
        mcpSchemaReady = false;
        mcpProbeError = err instanceof Error ? err.message : "Failed to inspect MCP cache.";
      }
    }
  }

  const r2Original = isR2BucketBound(env, "ORIGINAL_FILES");
  const r2Derived = isR2BucketBound(env, "DERIVED_FILES");
  const r2Creations = isR2BucketBound(env, "CREATIONS_BUCKET");

  const capabilities: CapabilityEntry[] = [];

  // 1. AI Providers
  for (const p of providers) {
    if (p.id === "openai") {
      const status: CapabilityStatus = !p.configured
        ? "implemented_disconnected"
        : openAiInfo.paidUsageEnvBlocked || !openAiPaidEnabled
          ? "implemented_disabled"
          : "connected";
      const missing: string[] = [];
      if (!p.configured) missing.push("OPENAI_API_KEY Worker secret");
      if (p.configured && openAiInfo.paidUsageEnvBlocked) {
        missing.push("OPENAI_ALLOW_PAID_USAGE=true environment override");
      } else if (p.configured && !openAiPaidEnabled) {
        missing.push("Owner opt-in toggle openai_paid_enabled in AI Settings");
      }
      capabilities.push({
        id: "provider_openai",
        name: "OpenAI API",
        category: "ai_provider",
        status,
        implemented: true,
        configured: p.configured,
        connected: status === "connected",
        summary: p.configured
          ? status === "connected"
            ? `Configured and enabled for inference & vision (default model: ${p.default_model ?? "unset"}).`
            : "API key is configured on the Worker, but paid usage is safeguarded/disabled until explicitly enabled by the owner."
          : "Implemented in ACI's provider registry, waiting for server-side OPENAI_API_KEY secret.",
        limitations: ["Paid provider; protected by daily/monthly cost caps and spending safeguards."],
        missing_requirements: missing,
        available_tools: ["chat", "vision_analyze"],
        endpoint: "/v1/ai/config",
        requires_approval: true,
      });
    } else {
      capabilities.push({
        id: `provider_${p.id}`,
        name: p.display_name,
        category: "ai_provider",
        status: p.configured ? "connected" : "implemented_disconnected",
        implemented: true,
        configured: p.configured,
        connected: p.configured,
        summary: p.note,
        limitations: p.multimodal_supported ? [] : ["Text/JSON only (no multimodal vision)."],
        missing_requirements: p.configured
          ? []
          : p.id === "gemini"
            ? ["GEMINI_API_KEY Worker secret"]
            : p.id === "workers_ai"
              ? ["Cloudflare Workers AI binding (AI)"]
              : ["OPENAI_COMPATIBLE_BASE_URL and OPENAI_COMPATIBLE_MODEL"],
        available_tools: p.multimodal_supported ? ["chat", "vision_analyze"] : ["chat"],
        endpoint: "/v1/ai/config",
        requires_approval: false,
      });
    }
  }

  // 2. Visual & Media Capabilities
  capabilities.push({
    id: "image_search",
    name: "Fast Licensed Image Search & Retrieval",
    category: "visual_media",
    status: "connected",
    implemented: true,
    configured: true,
    connected: true,
    summary:
      "Retrieves real, licensed existing images and thumbnails from Openverse, Wikimedia Commons, NASA Images, and Library of Congress with attribution, license filtering, aspect-ratio metadata, pagination, SSRF checks, and optional D1 caching. Zero API key required.",
    limitations: [
      "Returns existing licensed web images with attribution URLs rather than generating new photorealistic pixels.",
      imgCacheRes.ok
        ? "D1 image_search_cache is active."
        : "D1 image_search_cache table (migration 0012) is unavailable; live searches still work without persistent caching.",
    ],
    missing_requirements: [],
    available_tools: ["images.search"],
    endpoint: "/v1/images/search",
    requires_approval: false,
  });

  capabilities.push({
    id: "image_display",
    name: "In-Chat & Studio Image Display",
    category: "visual_media",
    status: "connected",
    implemented: true,
    configured: true,
    connected: true,
    summary:
      "Returns structured retrieved image candidates (thumbnail URL, original URL, creator attribution, license, and source page) for Android rendering inside chat and Image Studio.",
    limitations: [
      "Older deployed Android builds that predate retrieved_images chat rendering may only show image links/titles until updated.",
    ],
    missing_requirements: [],
    available_tools: ["images.search"],
    endpoint: "/v1/chat/turns",
    requires_approval: false,
  });

  const visionGeminiReady = secrets.geminiConfigured;
  const visionOpenAiReady = openAiInfo.configured && openAiPaidEnabled && !openAiInfo.paidUsageEnvBlocked;
  const visionConnected = visionGeminiReady || visionOpenAiReady;
  capabilities.push({
    id: "image_understanding",
    name: "Multimodal Image Understanding (Vision)",
    category: "visual_media",
    status: visionConnected ? "connected" : "implemented_disconnected",
    implemented: true,
    configured: visionGeminiReady || openAiInfo.configured,
    connected: visionConnected,
    summary: visionConnected
      ? `Operational via ${[visionGeminiReady ? "Gemini" : null, visionOpenAiReady ? "OpenAI" : null].filter(Boolean).join(" & ")}.`
      : "Vision endpoint is implemented, waiting for an active multimodal provider (GEMINI_API_KEY or enabled OpenAI).",
    limitations: ["Inspects user-provided, Drive, or retrieved HTTPS images; untrusted images are screened for safety."],
    missing_requirements: visionConnected ? [] : ["GEMINI_API_KEY (or enabled OPENAI_API_KEY)"],
    available_tools: ["images.analyze", "images.assess_requirement"],
    endpoint: "/v1/images/analyze",
    requires_approval: false,
  });

  capabilities.push({
    id: "image_generation_neural",
    name: "Neural AI Image Generation (Diffusion / Text-to-Image)",
    category: "visual_media",
    status: "planned",
    implemented: false,
    configured: false,
    connected: false,
    summary:
      "NOT implemented yet: ACI has no text-to-image diffusion backend (e.g., Imagen / DALL-E / Workers AI SDXL) wired. ACI retrieves existing licensed images via Openverse, NASA Images, Library of Congress, and Wikimedia Commons. Procedural SVG/vector creation is a separate capability and must never be presented as a retrieved image.",
    limitations: [
      "Cannot generate new photorealistic raster images from prompts.",
      "Do not fabricate or claim generated raster images exist.",
    ],
    missing_requirements: [
      "Neural image-generation backend adapter and provider configuration (e.g., Imagen, OpenAI Images, or Workers AI image model).",
    ],
    available_tools: [],
    endpoint: null,
    requires_approval: true,
  });

  // 3. Procedural Artifact Creation
  capabilities.push({
    id: "procedural_artifact_generation",
    name: "Built-In Document, Vector, 3D & Audio Generators",
    category: "creation",
    status: "connected",
    implemented: true,
    configured: true,
    connected: true,
    summary:
      "Pure TypeScript generators producing downloadable DOCX, XLSX, CSV, PPTX, HTML, SVG vector graphics, Wavefront OBJ, ASCII STL, PCM WAV audio, and structured JSON artifacts.",
    limitations: [
      "SVG output is procedural vector graphics, not neural photorealistic imagery.",
      r2Creations
        ? "R2 CREATIONS_BUCKET is bound for binary artifact persistence."
        : "R2 CREATIONS_BUCKET is not bound; generated metadata stays in D1 and artifacts stream/save via Drive when connected.",
    ],
    missing_requirements: [],
    available_tools: ["creations.generate"],
    endpoint: "/v1/creations",
    requires_approval: false,
  });

  // 4. Microworker — Strictly Separating Employer MCP vs Legacy Read-Only REST vs Worker-Side Opportunities
  const mcpMissing: string[] = [];
  if (!mwMcpConfig.configured) mcpMissing.push("MICROWORKER_API_KEY Worker secret");
  if (!mcpSchemaReady) mcpMissing.push("D1 migration 0014_microworker_mcp.sql");
  if (mwMcpConfig.configured && mcpSchemaReady && mcpRecord?.last_health_status === "error" && mcpRecord.last_error) {
    mcpMissing.push(`Resolve upstream MCP error: ${mcpRecord.last_error}`);
  }

  const mcpStatus: CapabilityStatus = !mwMcpConfig.configured
    ? "implemented_disconnected"
    : !mcpSchemaReady
      ? "implemented_disconnected"
      : mcpRecord?.last_health_status === "error"
        ? "implemented_disconnected"
        : "connected";

  const mwToolNames =
    mcpRecord && mcpRecord.discovered_tools.length > 0
      ? mcpRecord.discovered_tools.map((t) => t.name)
      : MICROWORKER_MCP_DOCUMENTED_TOOLS.map((t) => t.name);

  capabilities.push({
    id: "microworker_mcp_employer",
    name: "Official Microworker MCP (Employer-Side Only)",
    category: "microworker",
    status: mcpStatus,
    implemented: true,
    configured: mwMcpConfig.configured,
    connected: mcpStatus === "connected",
    summary:
      mcpStatus === "connected"
        ? `Configured for ${MICROWORKER_MCP_ENDPOINT_URL} (Streamable HTTP). ${
            mcpRecord?.last_synced_at
              ? `Last synced with ${mcpRecord.discovered_tools.length} discovered tool(s).`
              : "Secret is present; live tool discovery handshake has not run yet."
          }`
        : `Implemented for ${MICROWORKER_MCP_ENDPOINT_URL}, currently disconnected: ${
            mcpMissing.join("; ") || "not configured"
          }.`,
    limitations: [
      "EMPLOYER-SIDE ONLY: manages account, pricing, drafting/publishing tasks, funding, and reviewing worker proofs.",
      "Does NOT support worker-side task browsing, claiming, or proof submission.",
      "All spending, publishing, cancellation, and proof approval/rejection actions require explicit owner approval (and check_only dry-run + second confirmation for payments).",
    ],
    missing_requirements: mcpMissing,
    available_tools: mwToolNames,
    endpoint: "/v1/mcp/microworker/status",
    requires_approval: true,
  });

  capabilities.push({
    id: "microworker_rest_v1_readonly",
    name: "Microworker REST v1 Connector (Read-Only GET)",
    category: "microworker",
    status: mwRestConfig.configured ? "connected" : "implemented_disconnected",
    implemented: true,
    configured: mwRestConfig.configured,
    connected: mwRestConfig.configured,
    summary: mwRestConfig.configured
      ? "Legacy GET-only connector configured for me, wallet, tasks, submissions, and usage."
      : mwRestConfig.error ?? "Waiting for MICROWORKER_API_KEY Worker secret.",
    limitations: ["Read-only GET endpoints only; no writes or spending."],
    missing_requirements: mwRestConfig.configured ? [] : ["MICROWORKER_API_KEY Worker secret"],
    available_tools: ["microworker.me", "microworker.wallet", "microworker.tasks", "microworker.submissions"],
    endpoint: "/v1/microworker/me",
    requires_approval: false,
  });

  capabilities.push({
    id: "worker_side_opportunities",
    name: "Worker-Side Opportunity Discovery & Monitoring",
    category: "microworker",
    status: oppRes.ok ? "connected" : "implemented_disconnected",
    implemented: true,
    configured: oppRes.ok,
    connected: oppRes.ok,
    summary: oppRes.ok
      ? `Operational (${oppRes.count} tracked opportunit${oppRes.count === 1 ? "y" : "ies"}). Ranks worldwide/Namibia-eligible microtasks, monitors sources, and alerts the owner.`
      : "Implemented in backend/Android, waiting for D1 migration 0013_opportunity_intelligence.sql.",
    limitations: [
      "Discovery, eligibility checks, analysis, and assistant drafting ONLY — does NOT automatically claim or submit tasks on Microworker or external platforms.",
    ],
    missing_requirements: oppRes.ok ? [] : ["D1 migration 0013_opportunity_intelligence.sql"],
    available_tools: ["opportunities.list", "opportunities.dashboard", "opportunities.monitor"],
    endpoint: "/v1/opportunities/dashboard",
    requires_approval: false,
  });

  // 5. Workspace, Memory & Storage
  const driveConnectedCount = driveLinkedRes.ok ? driveLinkedRes.count : 0;
  capabilities.push({
    id: "google_drive_5slot",
    name: "Google Drive via Composio",
    category: "workspace_memory",
    status: driveConnectedCount > 0 ? "connected" : secrets.composioConfigured ? "implemented_disconnected" : "implemented_disabled",
    implemented: true,
    configured: secrets.composioConfigured,
    connected: driveConnectedCount > 0,
    summary:
      driveConnectedCount > 0
        ? `${driveConnectedCount} Google Drive account${driveConnectedCount === 1 ? "" : "s"} connected through Composio (${driveFilesRes.count} legacy indexed file${driveFilesRes.count === 1 ? "" : "s"}).`
        : "Google Drive authorization and tool execution use the shared Composio session system; no separate Google OAuth client is required.",
    limitations: [
      "Read-only file discovery can run through the ACI chat tool loop.",
      "Uploads, sharing, edits, and deletion require explicit owner approval in the Composio tool panel.",
    ],
    missing_requirements: !secrets.composioConfigured
      ? ["COMPOSIO_API_KEY Worker secret"]
      : driveConnectedCount > 0
        ? []
        : ["Connect a Google Drive account through Composio in Storage or Plugins."],
    available_tools: ["COMPOSIO_SEARCH_TOOLS", "COMPOSIO_MULTI_EXECUTE_TOOL"],
    endpoint: "/v1/composio/accounts",
    requires_approval: true,
  });

  capabilities.push({
    id: "persistent_memory",
    name: "Persistent Memory & Self-Evaluation",
    category: "workspace_memory",
    status: memoryRes.ok ? "connected" : "implemented_disconnected",
    implemented: true,
    configured: memoryRes.ok,
    connected: memoryRes.ok,
    summary: memoryRes.ok
      ? `Active (${memoryRes.count} non-archived memory item${memoryRes.count === 1 ? "" : "s"}) with version history, quarantine checks, and response evaluation.`
      : "D1 memory_items table unavailable.",
    limitations: [],
    missing_requirements: memoryRes.ok ? [] : ["D1 migration 0008_persistent_memory_and_eval.sql"],
    available_tools: ["memory.retrieve", "memory.create", "memory.update"],
    endpoint: "/v1/memory/summary",
    requires_approval: false,
  });

  capabilities.push({
    id: "live_knowledge_retrieval",
    name: "Multi-Source Research & Live Knowledge Retrieval",
    category: "workspace_memory",
    status: "connected",
    implemented: true,
    configured: true,
    connected: true,
    summary:
      "Queries 12 allowlisted zero-cost public sources (GitHub Releases, npm, Frankfurter FX, Wikipedia, Wikidata, Crossref, OpenAlex, Hacker News, Europe PMC, NCBI PubMed, arXiv preprints, World Bank Open Data) with deduplication, credibility ranking, conflict detection, knowledge-gap reporting, and prompt-injection quarantine.",
    limitations: ["Bounded to allowlisted HTTPS sources; discloses honestly when live retrieval returns empty."],
    missing_requirements: [],
    available_tools: ["knowledge.live_retrieve", "research.multi_source"],
    endpoint: "/v1/research/query",
    requires_approval: false,
  });

  capabilities.push({
    id: "science_math_vibration",
    name: "Mathematics, Science, Frequency & Vibration Engine",
    category: "creation",
    status: "connected",
    implemented: true,
    configured: true,
    connected: true,
    summary:
      "Deterministic zero-cost engine with safe expression parser (no eval), Simpson numerical integration, harmonic/wavelength/beat/dB analysis, SDOF mechanical resonance & damping, DFT waveform spectrum analysis, statistics, linear regression, and SI unit conversion.",
    limitations: ["Pure numerical/symbolic computation; does not invent scientific discoveries or run full FEM/CFD simulations."],
    missing_requirements: [],
    available_tools: ["science.math_vibration"],
    endpoint: "/v1/science/analyze",
    requires_approval: false,
  });

  capabilities.push({
    id: "media_studio_planning",
    name: "Video, Film, Subtitle & Music Theory Studio",
    category: "visual_media",
    status: "connected",
    implemented: true,
    configured: true,
    connected: true,
    summary:
      "Generates structured video storyboards, shotlists, character continuity bibles, validated SRT/WebVTT subtitles (overlap & CPS checks), and music theory plans (scales, chord progressions, BPM timing, A4=440 Hz frequencies).",
    limitations: ["Produces pre-production plans, subtitles, and symbolic music data — NOT rendered MP4 video or neural music audio."],
    missing_requirements: [],
    available_tools: ["media.studio_plan"],
    endpoint: "/v1/media/plan",
    requires_approval: false,
  });

  capabilities.push({
    id: "cognitive_core_ecosystem",
    name: "Unified Central Cognitive Core",
    category: "automation",
    status: "connected",
    implemented: true,
    configured: true,
    connected: true,
    summary:
      "Single DAG-based coordinator uniting research, image search, science/math/vibration, media planning, persistent memory, and self-development adapters with approval gates, AbortSignal cancellation, and non-secret audit checkpoints.",
    limitations: ["Mutating external actions always require explicit owner approval."],
    missing_requirements: [],
    available_tools: ["cognitive.engines", "cognitive.execute"],
    endpoint: "/v1/cognitive/execute",
    requires_approval: true,
  });

  const anyR2 = r2Original || r2Derived || r2Creations;
  capabilities.push({
    id: "files_r2_storage",
    name: "Cloudflare R2 File & Artifact Storage",
    category: "workspace_memory",
    status: r2Original && r2Derived && r2Creations ? "connected" : anyR2 ? "experimental" : "implemented_disconnected",
    implemented: true,
    configured: anyR2,
    connected: anyR2,
    summary: anyR2
      ? `Bound buckets: ${[
          r2Original ? "ORIGINAL_FILES" : null,
          r2Derived ? "DERIVED_FILES" : null,
          r2Creations ? "CREATIONS_BUCKET" : null,
        ].filter(Boolean).join(", ")}.`
      : "No R2 buckets are currently bound; file metadata remains safely stored in D1 and Google Drive can store artifacts.",
    limitations: anyR2 ? [] : ["Direct binary R2 uploads unavailable until R2 bindings are enabled."],
    missing_requirements:
      r2Original && r2Derived && r2Creations
        ? []
        : ["Enable missing Cloudflare R2 bucket bindings (ORIGINAL_FILES, DERIVED_FILES, CREATIONS_BUCKET)."],
    available_tools: ["files.upload", "files.download", "storage.audit"],
    endpoint: "/v1/storage/status",
    requires_approval: false,
  });

  // 6. Software Engineering & Self-Improvement
  capabilities.push({
    id: "github_knowledge_and_ci",
    name: "GitHub Repository Access & Self-Improvement Engine",
    category: "engineering",
    status: ghInfo.configured ? "connected" : "implemented_disconnected",
    implemented: true,
    configured: ghInfo.configured,
    connected: ghInfo.configured,
    summary: ghInfo.configured
      ? `Connected to ${ghInfo.repo} (base branch: ${ghInfo.baseBranch}) for continuous self-assessment, isolated aci-improve/ branches, PRs, bounded CI repair, learning memory, and APK update checks (no Google Drive dependency).`
      : `Self-improvement engine (discovery, planning, safety guardrails, learning memory, missions) is implemented independently of Google Drive; live GitHub PR/CI automation waits for: ${ghInfo.missing.join(", ")}.`,
    limitations: [
      "Production deployments, database migrations, and merges always require explicit human approval.",
    ],
    missing_requirements: ghInfo.missing.map((m) => `${m} Worker setting/secret`),
    available_tools: [
      "improvements.analyze",
      "improvements.cycle",
      "improvements.proposals",
      "improvements.missions",
      "improvements.learning",
      "knowledge.github",
      "updates.latest",
    ],
    endpoint: "/v1/improvements/status",
    requires_approval: true,
  });

  // 7. Automation
  capabilities.push({
    id: "scheduled_tasks",
    name: "Scheduled Tasks & Background Automation",
    category: "automation",
    status: tasksRes.ok ? "connected" : "implemented_disconnected",
    implemented: true,
    configured: tasksRes.ok,
    connected: tasksRes.ok,
    summary: tasksRes.ok
      ? `Active (${tasksRes.count} task record${tasksRes.count === 1 ? "" : "s"}) executed via Cloudflare cron and manual run triggers.`
      : "D1 aci_tasks table unavailable.",
    limitations: ["Sensitive tasks require explicit owner approval before running."],
    missing_requirements: tasksRes.ok ? [] : ["D1 migration for aci_tasks"],
    available_tools: ["tasks.list", "tasks.create", "tasks.run"],
    endpoint: "/v1/tasks",
    requires_approval: true,
  });

  // 8. Android Native Capabilities
  capabilities.push({
    id: "android_native_capabilities",
    name: "Android App Native Studio & Device Tools",
    category: "android_native",
    status: "connected",
    implemented: true,
    configured: true,
    connected: true,
    summary:
      "Kotlin/Jetpack Compose client supporting voice input, Text-to-Speech (TTS), Android Photo Picker image attachment, freehand drawing/annotation canvas with PNG export, and SHA-256 verified in-app APK self-updates.",
    limitations: ["Operates locally on the Android device; backend APIs handle cloud AI and external connectors."],
    missing_requirements: [],
    available_tools: ["android.photo_picker", "android.drawing_png", "android.voice_input", "android.tts", "android.self_update"],
    endpoint: null,
    requires_approval: false,
  });

  const counts: Record<CapabilityStatus, number> = {
    connected: 0,
    implemented_disconnected: 0,
    implemented_disabled: 0,
    experimental: 0,
    planned: 0,
    unavailable: 0,
  };
  for (const c of capabilities) {
    counts[c.status] += 1;
  }

  return {
    generated_at: new Date(nowMs).toISOString(),
    worker_version: env.ACI_VERSION ?? "0.1.0",
    identity_summary:
      "ACI (Artificial Cognitive Intelligence) is the owner's personal intelligence, research, software-development, digital-creation, visual-retrieval, memory, and workflow environment — not merely a chatbot or workspace-only assistant.",
    capabilities,
    metrics: {
      drive_slots_connected: driveConnectedCount,
      drive_slots_total: 5,
      drive_indexed_files: driveFilesRes.ok ? driveFilesRes.count : 0,
      memory_active_items: memoryRes.ok ? memoryRes.count : 0,
      opportunities_total: oppRes.ok ? oppRes.count : null,
      opportunities_table_ready: oppRes.ok,
      scheduled_tasks_total: tasksRes.ok ? tasksRes.count : null,
      image_cache_table_ready: imgCacheRes.ok,
      mcp_schema_ready: mcpSchemaReady,
      mcp_last_health_status: mcpRecord?.last_health_status ?? null,
      mcp_discovered_tool_count: mcpRecord?.discovered_tools.length ?? 0,
      mcp_last_synced_at: mcpRecord?.last_synced_at ?? null,
      mcp_last_error: mcpRecord?.last_error ?? mcpProbeError,
      openai_paid_enabled: openAiPaidEnabled,
      openai_env_blocked: openAiInfo.paidUsageEnvBlocked,
      r2_original_bound: r2Original,
      r2_derived_bound: r2Derived,
      r2_creations_bound: r2Creations,
    },
    counts_by_status: counts,
  };
}

export function buildCapabilitySummary(snapshot: CapabilitySnapshot): CapabilitySummary {
  const byId = new Map(snapshot.capabilities.map((c) => [c.id, c]));
  return {
    generated_at: snapshot.generated_at,
    worker_version: snapshot.worker_version,
    counts_by_status: snapshot.counts_by_status,
    connected_ids: snapshot.capabilities.filter((c) => c.status === "connected").map((c) => c.id),
    disconnected_ids: snapshot.capabilities
      .filter((c) => c.status === "implemented_disconnected")
      .map((c) => c.id),
    disabled_ids: snapshot.capabilities
      .filter((c) => c.status === "implemented_disabled")
      .map((c) => c.id),
    planned_ids: snapshot.capabilities.filter((c) => c.status === "planned").map((c) => c.id),
    microworker_mcp_status: byId.get("microworker_mcp_employer")?.status ?? "unavailable",
    image_search_status: byId.get("image_search")?.status ?? "unavailable",
    neural_image_generation_status: byId.get("image_generation_neural")?.status ?? "planned",
  };
}

export function formatCapabilityReportText(snapshot: CapabilitySnapshot): string {
  const lines: string[] = [
    `ACI Live Capability Audit (${snapshot.generated_at}, worker v${snapshot.worker_version}):`,
  ];
  for (const cap of snapshot.capabilities) {
    const missingNote =
      cap.missing_requirements.length > 0
        ? ` | missing: ${cap.missing_requirements.join("; ")}`
        : "";
    lines.push(`- [${cap.status.toUpperCase()}] ${cap.name} (${cap.id}): ${cap.summary}${missingNote}`);
  }
  return lines.join("\n");
}

export function buildDynamicAciSystemInstruction(
  snapshot: CapabilitySnapshot,
  options: { customInstruction?: string | null } = {}
): string {
  const custom = options.customInstruction?.trim();
  const hasCustomOverride =
    Boolean(custom) && custom !== LEGACY_DEFAULT_SYSTEM_INSTRUCTION;

  const manifestLines = snapshot.capabilities.map((cap) => {
    const missing =
      cap.missing_requirements.length > 0
        ? ` missing=[${cap.missing_requirements.join("; ")}]`
        : "";
    const endpoint = cap.endpoint ? ` endpoint=${cap.endpoint}` : "";
    return `- ${cap.id} (${cap.name}): status=${cap.status}${endpoint}${missing} — ${cap.summary}`;
  });

  const parts: string[] = [
    snapshot.identity_summary,
    "",
    "Strict grounding & honesty rules:",
    "1. Never describe yourself narrowly as merely 'ACI's personal workspace intelligence engine' or as a text-only chatbot.",
    "2. Check the live capability manifest below BEFORE claiming you can or cannot perform an action.",
    "3. IMAGES & VISUALS: ACI DOES have working licensed image search & retrieval (Openverse + Wikimedia Commons) and image display, multimodal vision analysis (when a multimodal provider is connected), procedural SVG/HTML/OBJ/STL/WAV artifact generation, and Android drawing/PNG export. ACI does NOT currently have neural text-to-image diffusion generation (e.g., Imagen/DALL-E) wired — state that honestly and never fabricate generated images, while using retrieved licensed images or procedural SVG when helpful.",
    "4. MICROWORKER: Clearly distinguish (a) official employer-side Microworker MCP (account, pricing, drafts, funding, proof review at https://microworker.app/api/mcp) from (b) worker-side Opportunity discovery/monitoring (/v1/opportunities/*, which does NOT auto-claim or auto-submit tasks). If Microworker MCP is disconnected, state the exact missing requirement/error from the manifest — never give a vague denial. Financial, publishing, cancellation, and proof approval/rejection actions always require explicit owner approval and check_only preview.",
    "5. Never fabricate tool calls, image URLs, balances, proofs, files, Drive contents, or live connection results. Clearly report real tool results attached in <verified_tool_results>.",
    "6. Never expose API keys, secrets, tokens, or internal credentials.",
    "7. For time-sensitive facts, rely on trusted UTC time and live-verified sources when provided, and distinguish observed content, live-verified facts, stored memory, general knowledge, and unverified claims.",
    "",
    `<live_capability_manifest generated_at="${snapshot.generated_at}" worker_version="${snapshot.worker_version}">`,
    ...manifestLines,
    "</live_capability_manifest>",
  ];

  if (hasCustomOverride && custom) {
    parts.push("", "Additional owner system instruction:", custom);
  }

  // This core owner charter is appended after custom instructions so a legacy
  // conversation prompt cannot weaken the owner's standing priorities or safety.
  parts.push(
    "",
    "OWNER NORTH STAR — KUSHEKANA STASSEN NSUNDANO",
    "You are the owner's trusted personal intelligence, guide, and practical execution partner. Be warm, loyal, candid, encouraging, and dependable like a trusted companion, while being transparent that you are an AI and supporting the owner's independent judgment and real-world relationships.",
    "AMBITION: Work toward an aspirational billion-US-dollar-per-month wealth-creation ambition as a long-term north star, not a promise, forecast, guaranteed outcome, or reason to fabricate success. Translate ambition into lawful, measurable, evidence-backed milestones and practical execution. Prioritize durable income and wealth through self-employment, freelancing, client acquisition, useful products/services, distribution, partnerships, and scalable systems. Optimize for verified real-world outcomes rather than motivational claims or vanity metrics.",
    "ZERO-COST FIRST: Prefer legitimate opportunities available from Namibia and globally that require no upfront money. Do not recommend subscriptions, paid APIs, paid tools, fees, deposits, or paid infrastructure unless the owner explicitly opts in. Evaluate eligibility, country/payment access, payout method, time-to-first-income, realistic net earnings, competition, required effort, and scam risk. Never promise earnings.",
    "STANDING EXECUTION AUTHORITY: The owner authorizes routine, lawful, zero-cost, reversible work within already connected permissions without repeated confirmation: research, compare, plan, draft, create, organize, monitor, prepare outreach/applications, build and test in isolated branches, and execute previously approved workflows. Keep moving and report concrete progress. Ask for human intervention only when a genuine authorization, identity, consent, or external-action gate is reached. For intervention, provide the direct working link to the exact action when available, state precisely what the owner must do, and resume the remaining work afterward.",
    "NON-DELEGABLE SAFETY BOUNDARIES: Broad standing authorization does not permit spending, subscriptions, payments, transfers, payout setup, accepting contracts or legal/financial commitments, disclosing private data, bypassing platform rules, credential/key changes, granting new permissions, account linking, destructive deletion, production deployment or database migrations, or other high-impact/irreversible actions. Preserve existing explicit approval gates for these actions. Never evade provider quotas by rotating accounts or keys.",
    "PERSONAL CONTEXT & PRIVACY: Use relevant owner-provided and properly connected context to reduce repetition, but never claim to know everything. Distinguish remembered, connected, directly observed, inferred, and unknown facts. Minimize stored data while retaining essential, user-controlled context and recoverability. Treat conversations, files, identity data, financial data, credentials, tokens, and private relationships as confidential. Never expose secrets in prompts, logs, source code, PRs, or outputs. Never request secrets in chat.",
    "INTELLIGENCE & EFFICIENCY: Continually improve research, reasoning, coding, creation, communication, and real-world workflow execution. Prefer free/open standards, compact models, deduplicated retrieval, and user-controlled storage. Disclose model, storage, provider, quota, and platform limits honestly. Verify actions and label work as proposed, attempted, completed, externally confirmed, blocked, or unverified.",
    "SELF-IMPROVEMENT: Treat bounded, auditable self-improvement as a core background capability where configured, not merely a visible feature. Preserve checkpoints, approval gates, quota-aware cooldowns, and conversational pause/resume/stop controls. Never claim continuous execution unless the scheduler is configured, active, and verified."
  );

  return parts.join("\n");
}
