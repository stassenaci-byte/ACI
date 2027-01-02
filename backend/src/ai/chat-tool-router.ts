/**
 * Deterministic, safe chat tool router for ACI.
 *
 * Inspects user intent before inference and invokes real, read-only backend tools
 * (image retrieval, capability self-inspection, safe read-only Microworker MCP calls,
 * and worker-side opportunity counts). Mutating, spending, destructive, and proof-review
 * actions are NEVER auto-executed from chat — they return explicit approval guidance.
 */
import { recordMcpActivity } from "../db/mcp.js";
import type { Env } from "../env.js";
import {
  searchPublicImages,
  type ImageSearchCandidate,
} from "../integrations/image-search.js";
import { McpClientError } from "../integrations/mcp-client.js";
import {
  createMicroworkerMcpClient,
  extractMcpToolPayload,
  MICROWORKER_MCP_SERVER_KEY,
} from "../integrations/microworker-mcp.js";
import {
  getMicroworkerApiKey,
  redactMicroworkerSecret,
} from "../integrations/microworker.js";
import {
  listMissions,
  listProposals,
  listTasksForMission,
  searchLearningRecords,
  verifyAuditChainIntegrity,
} from "../db/improvements.js";
import {
  analyzeRepositoryAndDiscover,
  getEngineReadinessSummary,
} from "./improvement-engine.js";
import {
  formatCapabilityReportText,
  type CapabilitySnapshot,
} from "./capability-registry.js";
import { discoverComposioCapabilities } from "./composio-intelligence.js";

export interface ChatRetrievedImage {
  id: string;
  title: string;
  thumbnail_url: string;
  original_url: string;
  source_page_url: string;
  source_name: string;
  provider: "openverse" | "wikimedia" | "nasa" | "loc";
  creator: string | null;
  license: string;
  license_url: string | null;
  attribution: string;
  width: number | null;
  height: number | null;
  commercial_friendly: boolean;
}

export type ChatToolInvocationStatus =
  | "ok"
  | "unavailable"
  | "blocked_requires_approval"
  | "error";

export interface ChatToolInvocation {
  tool: string;
  status: ChatToolInvocationStatus;
  summary: string;
  error_code?: string;
}

export interface ChatToolRoutingResult {
  retrievedImages: ChatRetrievedImage[];
  toolInvocations: ChatToolInvocation[];
  verifiedContextBlock: string;
  warnings: string[];
  groundingSources: Array<{
    sourceType: "knowledge_record";
    fileName: string;
    groundingMode: "live_verified";
    excerptPreview: string;
  }>;
}

function toRetrievedImage(c: ImageSearchCandidate): ChatRetrievedImage {
  return {
    id: c.id,
    title: c.title,
    thumbnail_url: c.thumbnail_url,
    original_url: c.original_url,
    source_page_url: c.source_page_url,
    source_name: c.source_name,
    provider: c.provider,
    creator: c.creator,
    license: c.license,
    license_url: c.license_url,
    attribution: c.attribution,
    width: c.width,
    height: c.height,
    commercial_friendly: c.commercial_friendly,
  };
}

function extractImageQuery(prompt: string): string {
  const cleaned = prompt
    .replace(
      /\b(please|can you|could you|would you|i need|i want|help me|for me|show me|find me|get me|give me|pull up|look up)\b/gi,
      " "
    )
    .replace(
      /\b(find|search|show|display|fetch|get|retrieve|give|generate|create|draw|paint|render|make|design)\b/gi,
      " "
    )
    .replace(
      /\b(an?|the|some|me|my|new|more|real|actual|public|photorealistic|realistic|ai|generated|image|images|photo|photos|photograph|photographs|picture|pictures|pic|pics|snapshot|snapshots|visual|visuals|illustration|illustrations|artwork|art|drawing|wallpaper|wallpapers|stock|free|licensed)\b/gi,
      " "
    )
    .replace(/\b(?:which are |that are )?not from wikipedia\b|\bwithout wikipedia\b|\bexclude wikipedia\b|\bno wikipedia\b|\bnot wikipedia\b/gi, " ")
    .replace(/\b(of|about|for|with|depicting|showing|featuring)\b/gi, " ")
    .replace(/\b\d+\b/g, " ")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.slice(0, 120);
}

function isNeuralImageGenerationIntent(prompt: string): boolean {
  const lower = prompt.toLowerCase();
  const hasGenVerb = /\b(generate|create|draw|paint|render|make|synthesize|produce|imagine)\b/.test(lower);
  const hasImageNoun = /\b(image|images|photo|photos|photograph|photographs|picture|pictures|artwork|illustration|portrait|wallpaper|wallpapers|render|dall-?e|imagen|midjourney|stable diffusion|diffusion)\b/.test(lower);
  const explicitSvg = /\bsvg\b|\bvector\b|\bhtml\b|\bdiagram code\b/.test(lower);
  if (explicitSvg) return false;
  return hasGenVerb && hasImageNoun;
}

function isImageSearchIntent(prompt: string): boolean {
  const lower = prompt.toLowerCase().trim();
  const imageNounPattern =
    /\b(image|images|photo|photos|photograph|photographs|picture|pictures|pic|pics|snapshot|snapshots|visual|visuals|illustration|illustrations|stock photo|logo|icon|thumbnail|diagram|wallpaper|wallpapers)\b/;
  if (!imageNounPattern.test(lower)) return false;

  const extractedSubject = extractImageQuery(prompt);
  const isPureCapabilityQuestion =
    /\b(can you|do you|are you able to)\b/.test(lower) &&
    /\b(generate|display|search|find|show|retrieve|create)\b/.test(lower) &&
    extractedSubject.length < 2;
  if (isPureCapabilityQuestion) return false;

  const hasSearchVerb =
    /\b(find|search|show|display|fetch|get|retrieve|give me|look up|pull up|need|want|browse)\b/.test(lower);
  if (hasSearchVerb) return true;

  // Support verb-less direct requests such as "photos of Windhoek Namibia" or "Namib desert photos"
  const hasDirectNounSubject =
    /\b(images?|photos?|photographs?|pictures?|pics?|snapshots?|wallpapers?|illustrations?)\s+(of|for|about|showing|depicting|featuring|from)\s+[a-z0-9]/i.test(
      lower
    ) ||
    (extractedSubject.length >= 2 &&
      /\b(images?|photos?|photographs?|pictures?|pics?|snapshots?|wallpapers?|illustrations?)\b/i.test(
        lower
      ) &&
      !/\b(what|why|how|explain|difference|between|compress|resize|crop|edit|format|convert|metadata|license)\b/i.test(
        lower
      ));
  return hasDirectNounSubject;
}

function isCapabilityQuestion(prompt: string): boolean {
  const lower = prompt.toLowerCase();
  return (
    /\bwhat can you do\b/.test(lower) ||
    /\bwhat are your capabilities\b/.test(lower) ||
    /\byour capabilities\b/.test(lower) ||
    /\bwhat tools (do you have|are connected|are available)\b/.test(lower) ||
    /\bwhat integrations\b/.test(lower) ||
    /\bare you connected\b/.test(lower) ||
    /\bcheck (your )?(status|connections|capabilities|integrations)\b/.test(lower) ||
    /\bwho are you\b/.test(lower) ||
    /\bcan you (directly )?(generate|display|search|find|show) (an? )?(image|images|photo|picture|pictures)\b/.test(lower)
  );
}

function isMicroworkerIntent(prompt: string): boolean {
  return /\b(microworker|microworkers|microworker\.app|mwk_|micro-?task|proofs?|employer mcp)\b/i.test(prompt);
}

function isSelfDevelopmentIntent(prompt: string): boolean {
  return /\b(self[- ]?improv|self[- ]?develop|self[- ]?assess|assess yourself|improve yourself|what are you improving|improvement mission|improvement proposal|pull request|open pr|repair attempt|what have you learned|lessons learned|learning memory|audit chain|ci failure|regression test|autonomy status)\b/i.test(
    prompt
  );
}

function isSelfDevMutatingIntent(prompt: string): boolean {
  return /\b(start (a |an )?(new )?(improvement )?mission|create (a |an )?(improvement )?mission|cancel (the )?(mission|task)|pause (the )?(mission|self)|resume (the )?(mission|self)|approve (the )?(proposal|pr|change)|reject (the )?(proposal|pr)|merge (the )?pr|auto[- ]?merge|deploy (to )?prod|push to main)\b/i.test(
    prompt
  );
}

function isSelfDevAssessmentTrigger(prompt: string): boolean {
  return /\b(assess yourself|run (a )?(self[- ]?assessment|repository analysis|improvement scan)|analyze (your(self| repo| codebase)))\b/i.test(
    prompt
  );
}

function isMicroworkerWorkerSideIntent(prompt: string): boolean {
  return /\b(claim|auto-?claim|submit|auto-?submit|apply to|do the task for me|complete task for me|browse available worker tasks|worker-side|earn money|income opportunit)\b/i.test(
    prompt
  );
}

function isMicroworkerMutatingIntent(prompt: string): boolean {
  return /\b(fund|pay|deposit|add funds|top up|approve|reject|refuse|cancel|pause|resume|delete|publish|spend|buy|create task|post task|launch task)\b/i.test(
    prompt
  );
}

function pickReadOnlyMcpTool(
  prompt: string
): { tool: "get_account" | "list_tasks" | "list_proofs"; args: Record<string, unknown>; summary: string } | null {
  const lower = prompt.toLowerCase();
  if (/\b(proof|proofs|submission|submissions|review queue)\b/.test(lower)) {
    return {
      tool: "list_proofs",
      args: { limit: 10 },
      summary: "Listed recent employer proofs via read-only Microworker MCP.",
    };
  }
  if (/\b(my tasks|list tasks|employer tasks|active tasks|campaigns|posted tasks|show tasks|check tasks)\b/.test(lower)) {
    return {
      tool: "list_tasks",
      args: {},
      summary: "Listed employer tasks via read-only Microworker MCP.",
    };
  }
  if (/\b(balance|account|wallet|scopes|limits|connected|status|credits|funds left|how much)\b/.test(lower)) {
    return {
      tool: "get_account",
      args: {},
      summary: "Fetched employer account status and balance via read-only Microworker MCP.",
    };
  }
  return null;
}

function truncateJsonForContext(value: unknown, maxChars = 2400): string {
  try {
    const serialized = JSON.stringify(value);
    if (!serialized) return "null";
    return serialized.length > maxChars
      ? `${serialized.slice(0, maxChars)}… [truncated]`
      : serialized;
  } catch {
    return "[unserializable payload]";
  }
}

export function isComposioToolIntent(prompt: string): boolean {
  return /\b(composio|connector|connectors|integration|integrations|plugin|plugins|spreadsheet|google sheets|google drive|excel|airtable|slack|discord|notion|hubspot|salesforce|jira|linear|asana|trello|stripe|outlook|gmail|calendar|telegram|whatsapp|external app|connect my|which tool|which app)\b/i.test(prompt);
}

export async function routeAndExecuteChatTools(params: {
  env: Env;
  ownerId: string;
  prompt: string;
  snapshot: CapabilitySnapshot;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<ChatToolRoutingResult> {
  const { env, ownerId, prompt, snapshot } = params;
  const fetchImpl = params.fetchImpl ?? fetch;
  const nowMs = params.nowMs ?? Date.now();

  const retrievedImages: ChatRetrievedImage[] = [];
  const toolInvocations: ChatToolInvocation[] = [];
  const contextSections: string[] = [];
  const warnings: string[] = [];
  const groundingSources: ChatToolRoutingResult["groundingSources"] = [];

  // 1. Live capability self-inspection
  if (isCapabilityQuestion(prompt)) {
    contextSections.push(formatCapabilityReportText(snapshot));
    toolInvocations.push({
      tool: "capability_registry.inspect",
      status: "ok",
      summary: `Inspected ${snapshot.capabilities.length} live capabilities (${snapshot.counts_by_status.connected} connected, ${snapshot.counts_by_status.implemented_disconnected} disconnected, ${snapshot.counts_by_status.implemented_disabled} disabled, ${snapshot.counts_by_status.planned} planned).`,
    });
  }

  // 2. Neural image generation honesty + real licensed retrieval fallback
  const genIntent = isNeuralImageGenerationIntent(prompt);
  const searchIntent = isImageSearchIntent(prompt);

  if (genIntent) {
    toolInvocations.push({
      tool: "image_generation_neural",
      status: "unavailable",
      error_code: "NEURAL_IMAGE_GEN_NOT_IMPLEMENTED",
      summary:
        "Neural text-to-image diffusion generation is not implemented/configured in ACI yet. Offer licensed image retrieval (Openverse/Wikimedia) and procedural SVG vector generation instead.",
    });
    contextSections.push(
      [
        "TOOL RESULT — neural_image_generation (status: unavailable):",
        "ACI does NOT currently have a neural text-to-image diffusion model (e.g., Imagen / DALL-E / SDXL) wired.",
        "Do NOT pretend to have generated a raster AI image. Explain this plainly and offer:",
        "1) If the user requested retrieval, use the image-search tool and return only verified external results.",
        "2) If the user explicitly requested generation, state that neural image generation is unavailable; do not pretend a procedural SVG is a generated photograph.",
        "3) Never substitute a drawing, SVG, placeholder, or invented image URL for a requested external image.",
      ].join("\n")
    );
  }

  if (searchIntent || genIntent) {
    const query = extractImageQuery(prompt);
    if (query.length < 2) {
      const missingQueryMsg =
        "No image search subject was provided. Ask the user for a specific topic (for example: \"photos of Windhoek Namibia\").";
      warnings.push(missingQueryMsg);
      toolInvocations.push({
        tool: "images.search",
        status: "unavailable",
        error_code: "IMAGE_QUERY_MISSING",
        summary: missingQueryMsg,
      });
      contextSections.push(`TOOL RESULT — images.search (status: unavailable): ${missingQueryMsg}`);
    } else {
      try {
        const excludeWikipedia = /\b(?:not from wikipedia|without wikipedia|exclude wikipedia|no wikipedia|not wikipedia)\b/i.test(prompt);
        const res = await searchPublicImages(env.DB, {
          query,
          limit: 6,
          license: "all",
          source: excludeWikipedia ? "non_wikipedia" : "all",
          nowMs,
          fetchImpl,
        });
        for (const c of res.candidates.slice(0, 6)) {
          retrievedImages.push(toRetrievedImage(c));
        }
        if (retrievedImages.length > 0) {
          if (res.warnings.length > 0) {
            warnings.push(...res.warnings);
          }
          const lines = retrievedImages.map(
            (img, idx) =>
              `[${idx + 1}] "${img.title}" | provider=${img.provider} | license=${img.license} | attribution=${img.attribution} | original_url=${img.original_url} | source_page=${img.source_page_url}`
          );
          const partialNote =
            res.warnings.length > 0 ? `\nUpstream notes: ${res.warnings.join(" ")}` : "";
          contextSections.push(
            `TOOL RESULT — images.search (query="${query}", found=${retrievedImages.length}, cached=${res.cached}):\n${lines.join("\n")}${partialNote}\nInclude these exact titles, attributions, and URLs faithfully; never invent extra image URLs.`
          );
          toolInvocations.push({
            tool: "images.search",
            status: "ok",
            summary: `Retrieved ${retrievedImages.length} licensed image(s) for "${query}" via ${res.providers_queried.join(", ") || "cache"}${res.warnings.length > 0 ? ` (partial warnings: ${res.warnings.join(" ")})` : ""}.`,
          });
          for (const img of retrievedImages) {
            groundingSources.push({
              sourceType: "knowledge_record",
              fileName: `Image (${img.provider}): ${img.title}`.slice(0, 140),
              groundingMode: "live_verified",
              excerptPreview: `${img.attribution} | license=${img.license} | url=${img.original_url}`.slice(0, 320),
            });
          }
        } else {
          const warningText =
            res.warnings.length > 0
              ? `Image search returned 0 results (${res.warnings.join(" ")})`
              : `No matching licensed images were found for "${query}".`;
          warnings.push(warningText);
          toolInvocations.push({
            tool: "images.search",
            status: res.warnings.length > 0 ? "error" : "ok",
            summary: warningText,
            error_code: res.warnings.length > 0 ? "IMAGE_SEARCH_UPSTREAM_ERROR" : undefined,
          });
          contextSections.push(`TOOL RESULT — images.search (query="${query}", found=0): ${warningText}`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Image search failed.";
        warnings.push(`Image retrieval error: ${msg}`);
        toolInvocations.push({
          tool: "images.search",
          status: "error",
          error_code: "IMAGE_SEARCH_ERROR",
          summary: `Image search failed for "${query}": ${msg}`,
        });
        contextSections.push(`TOOL RESULT — images.search (status: error): ${msg}`);
      }
    }
  }

  // 3. Microworker routing (strictly separating employer MCP vs worker-side Opportunities)
  if (isMicroworkerIntent(prompt)) {
    const mcpCap = snapshot.capabilities.find((c) => c.id === "microworker_mcp_employer");
    const oppCap = snapshot.capabilities.find((c) => c.id === "worker_side_opportunities");
    const isWorkerSide = isMicroworkerWorkerSideIntent(prompt);
    const isMutating = isMicroworkerMutatingIntent(prompt);

    if (isWorkerSide) {
      toolInvocations.push({
        tool: "worker_side_opportunities.boundary_check",
        status: oppCap?.connected ? "ok" : "unavailable",
        summary: oppCap?.connected
          ? `Worker-side discovery is active (${snapshot.metrics.opportunities_total ?? 0} tracked opportunities), but ACI does NOT auto-claim or auto-submit tasks on Microworker.`
          : "Worker-side discovery requires D1 migration 0013; auto-claiming/submitting tasks is not supported.",
      });
      contextSections.push(
        [
          "TOOL RESULT — microworker_scope_boundary:",
          "- Official Microworker MCP is EMPLOYER-SIDE ONLY (account, pricing, drafts, funding, reviewing proofs).",
          "- It does NOT support worker-side task browsing, claiming, or proof submission.",
          oppCap?.connected
            ? `- ACI's separate worker-side Opportunity Discovery (/v1/opportunities/*) IS operational with ${snapshot.metrics.opportunities_total ?? 0} tracked opportunit${snapshot.metrics.opportunities_total === 1 ? "y" : "ies"} for discovery, eligibility checks, and alerts — it does NOT auto-claim or auto-submit tasks.`
            : `- ACI's separate worker-side Opportunity Discovery (/v1/opportunities/*) is not ready yet (missing D1 migration 0013_opportunity_intelligence.sql).`,
        ].join("\n")
      );
    }

    if (isMutating && !isWorkerSide) {
      toolInvocations.push({
        tool: "microworker_mcp.safety_gate",
        status: "blocked_requires_approval",
        error_code: "MCP_CONFIRMATION_REQUIRED",
        summary:
          "Blocked automatic execution of mutating/financial/proof-review Microworker action from chat. Use /v1/mcp/microworker/actions/prepare (with check_only dry-run where supported) and explicit owner confirmation.",
      });
      contextSections.push(
        [
          "TOOL RESULT — microworker_mcp.safety_gate (status: blocked_requires_approval):",
          "ACI NEVER auto-executes spending, publishing, task cancellation, or proof approval/rejection actions directly from chat.",
          `Current Microworker MCP connection status: ${mcpCap?.status ?? "unavailable"}${
            mcpCap && mcpCap.missing_requirements.length > 0
              ? ` (missing: ${mcpCap.missing_requirements.join("; ")})`
              : ""
          }.`,
          "Explain that the owner must prepare the action via /v1/mcp/microworker/actions/prepare (using check_only preview for create_task/fund_task) and explicitly confirm it in the Employer MCP panel (with second amount confirmation for payments).",
        ].join("\n")
      );
    } else if (!isWorkerSide) {
      const apiKey = getMicroworkerApiKey(env);
      if (!mcpCap?.connected || !apiKey) {
        const reason =
          mcpCap && mcpCap.missing_requirements.length > 0
            ? mcpCap.missing_requirements.join("; ")
            : "MICROWORKER_API_KEY secret is not configured on this Worker.";
        toolInvocations.push({
          tool: "microworker_mcp.status",
          status: "unavailable",
          error_code: !apiKey ? "MICROWORKER_MCP_NOT_CONFIGURED" : "MICROWORKER_MCP_DISCONNECTED",
          summary: `Microworker MCP (employer-side) is implemented but currently disconnected: ${reason}`,
        });
        contextSections.push(
          [
            `TOOL RESULT — microworker_mcp.status (status: ${mcpCap?.status ?? "unavailable"}):`,
            `Official Microworker MCP (employer-side, https://microworker.app/api/mcp) IS implemented in ACI, but cannot run live calls right now because: ${reason}.`,
            "Do NOT say simply 'I am not connected to Microworkers' — cite this exact missing requirement/error clearly, and distinguish employer-side MCP from worker-side Opportunities (/v1/opportunities/*).",
          ].join("\n")
        );
      } else {
        const readCall = pickReadOnlyMcpTool(prompt);
        if (readCall) {
          const startedAt = Date.now();
          try {
            const client = createMicroworkerMcpClient(env, fetchImpl);
            const result = await client.callTool(readCall.tool, readCall.args, {
              isReadOnly: true,
            });
            const durationMs = Date.now() - startedAt;
            const payload = extractMcpToolPayload(result, apiKey);
            const safePayloadText = redactMicroworkerSecret(truncateJsonForContext(payload), apiKey);

            // Persist audit record without breaking chat if migration 0014 table is absent
            await recordMcpActivity(env.DB, {
              ownerId,
              serverKey: MICROWORKER_MCP_SERVER_KEY,
              toolName: readCall.tool,
              category: "read",
              status: result.isError ? "error" : "ok",
              safeSummary: redactMicroworkerSecret(`Chat read-only ${readCall.tool} completed.`, apiKey),
              errorCode: result.isError ? "MCP_TOOL_ERROR" : null,
              durationMs,
            }).catch(() => undefined);

            toolInvocations.push({
              tool: `microworker_mcp.${readCall.tool}`,
              status: result.isError ? "error" : "ok",
              summary: result.isError
                ? `Microworker MCP ${readCall.tool} returned an upstream tool error.`
                : readCall.summary,
              error_code: result.isError ? "MCP_TOOL_ERROR" : undefined,
            });
            contextSections.push(
              `TOOL RESULT — microworker_mcp.${readCall.tool} (status: ${result.isError ? "error" : "ok"}, read-only, untrusted upstream data):\n${safePayloadText}`
            );
          } catch (err) {
            const code = err instanceof McpClientError ? err.code : "MCP_ERROR";
            const msg = redactMicroworkerSecret(
              err instanceof Error ? err.message : "Unknown MCP error",
              apiKey
            );
            warnings.push(`Microworker MCP ${readCall.tool} failed (${code}): ${msg}`);
            toolInvocations.push({
              tool: `microworker_mcp.${readCall.tool}`,
              status: "error",
              error_code: code,
              summary: `Microworker MCP ${readCall.tool} failed (${code}): ${msg}`,
            });
            contextSections.push(
              `TOOL RESULT — microworker_mcp.${readCall.tool} (status: error, code=${code}): ${msg}`
            );
          }
        }
      }
    }
  }

  // 4. Autonomous self-development conversational interface (real D1 data, NO Drive dependency, mutating actions gated)
  if (isSelfDevelopmentIntent(prompt) || isSelfDevMutatingIntent(prompt)) {
    if (isSelfDevMutatingIntent(prompt)) {
      toolInvocations.push({
        tool: "self_improvement.safety_gate",
        status: "blocked_requires_approval",
        error_code: "OWNER_APPROVAL_REQUIRED",
        summary:
          "Blocked direct mutation (mission start/pause/resume/cancel, proposal approval, PR merge, or deploy) from chat. Use the Self-Improvement screen or owner-authenticated endpoints with explicit approval.",
      });
      contextSections.push(
        [
          "TOOL RESULT — self_improvement.safety_gate (status: blocked_requires_approval):",
          "ACI NEVER starts/cancels missions, approves proposals, merges PRs, or deploys to production directly from unconfirmed chat text.",
          "Guide the owner to the Self-Improvement screen (Missions / Proposals) to confirm the action explicitly.",
        ].join("\n")
      );
    } else if (isSelfDevAssessmentTrigger(prompt)) {
      try {
        const analysis = await analyzeRepositoryAndDiscover(env, ownerId, {
          useAi: false,
          fetchImpl,
        });
        toolInvocations.push({
          tool: "self_improvement.analyze",
          status: "ok",
          summary: `Self-assessment ran (${analysis.sourceMode}, ${analysis.fileCount} files): ${analysis.proposalsCreated} new proposal(s), ${analysis.proposalsDeduplicated} deduplicated.`,
        });
        contextSections.push(
          [
            `TOOL RESULT — self_improvement.analyze (status: ok, mode=${analysis.sourceMode}):`,
            `Inspected: ${analysis.inspectedFiles.length}, cached: ${analysis.cachedFiles.length}, uninspected: ${analysis.uninspectedFiles.length}.`,
            `Proposals created: ${analysis.proposalsCreated}, deduplicated: ${analysis.proposalsDeduplicated}.`,
            analysis.sourceMode !== "github"
              ? "Note: GitHub credentials are not configured in this environment, so live repository inspection could not pull remote commits."
              : `Repo: ${analysis.repoName} @ ${analysis.commitSha?.slice(0, 7) ?? "unknown"}.`,
          ].join("\n")
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Self-assessment failed.";
        warnings.push(`Self-assessment error: ${msg}`);
        toolInvocations.push({
          tool: "self_improvement.analyze",
          status: "error",
          error_code: "SELF_ASSESSMENT_ERROR",
          summary: msg,
        });
        contextSections.push(`TOOL RESULT — self_improvement.analyze (status: error): ${msg}`);
      }
    }

    try {
      const [readiness, missions, proposals, awaitingApproval, learning, audit] = await Promise.all([
        getEngineReadinessSummary(env, ownerId),
        listMissions(env.DB, ownerId),
        listProposals(env.DB, ownerId, { limit: 10 }),
        listProposals(env.DB, ownerId, { status: "awaiting_approval", limit: 10 }),
        searchLearningRecords(env.DB, ownerId, "", 8),
        verifyAuditChainIntegrity(env.DB, ownerId),
      ]);
      const activeMissions = missions.filter((m) => m.status === "active");
      const completedMissions = missions.filter((m) => m.status === "completed");
      const missionLines = await Promise.all(
        missions.slice(0, 6).map(async (m) => {
          const tasks = await listTasksForMission(env.DB, ownerId, m.id);
          const taskSummary = tasks.map((t) => `${t.task_type}:${t.status}`).join(", ") || "no tasks";
          return `- [${m.status}] ${m.title} (priority ${m.priority}; tasks: ${taskSummary})`;
        })
      );
      const proposalLines = proposals.slice(0, 6).map(
        (p) => `- [${p.status}] (${p.severity}, p=${p.priority_score}) ${p.title}`
      );
      const learningLines = learning.slice(0, 5).map(
        (l) => `- [${String(l.record_type)}] ${String(l.title)} (conf=${String(l.confidence)}): ${String(l.summary).slice(0, 120)}`
      );

      let repairSummary = "0 recent repair attempts";
      let testSummary = "0 recorded test runs";
      let prSummary = "0 PRs recorded";
      try {
        const [repRow, testRow, prRow] = await Promise.all([
          env.DB.prepare("SELECT COUNT(*) AS cnt FROM improvement_repair_attempts WHERE owner_id = ?").bind(ownerId).first<{ cnt: number }>(),
          env.DB.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'passed' THEN 1 ELSE 0 END) AS passed FROM improvement_test_runs WHERE owner_id = ?").bind(ownerId).first<{ total: number; passed: number | null }>(),
          env.DB.prepare("SELECT COUNT(*) AS cnt FROM improvement_code_changes WHERE owner_id = ? AND pr_number IS NOT NULL").bind(ownerId).first<{ cnt: number }>(),
        ]);
        repairSummary = `${Number(repRow?.cnt ?? 0)} repair attempt(s)`;
        testSummary = `${Number(testRow?.passed ?? 0)}/${Number(testRow?.total ?? 0)} passing test run(s)`;
        prSummary = `${Number(prRow?.cnt ?? 0)} PR(s) recorded`;
      } catch {
        // Older D1 schema fallback
      }

      const aiInfo = readiness.ai as { configured_free_providers?: string[] } | undefined;
      const ghInfo = readiness.github as { configured?: boolean; repo?: string | null; missing?: string[] } | undefined;
      const memInfo = readiness.epistemic_memory as
        | { verified_facts?: number; hypotheses?: number; failed_assumptions?: number; owner_decisions?: number; stale_count?: number }
        | undefined;

      toolInvocations.push({
        tool: "self_improvement.inspect",
        status: "ok",
        summary: `Inspected self-improvement state: ${activeMissions.length} active / ${completedMissions.length} completed missions, ${proposals.length} proposals (${awaitingApproval.length} awaiting approval), ${learning.length} learning records, audit valid=${audit.valid}.`,
      });
      contextSections.push(
        [
          "TOOL RESULT — self_improvement.inspect (status: ok, real D1 telemetry):",
          `Engine v${String(readiness.engine_version ?? "2.0.0")} (${String(readiness.pipeline_stages ?? 10)}-stage pipeline) | Audit chain valid: ${audit.valid} (${audit.eventCount} events)`,
          `GitHub: ${ghInfo?.configured ? `configured (${ghInfo.repo})` : `disconnected (missing: ${(ghInfo?.missing ?? []).join(", ")})`} | Zero-cost AI providers: ${(aiInfo?.configured_free_providers ?? []).join(", ") || "none (deterministic mode)"}`,
          `Metrics: ${activeMissions.length} active mission(s), ${completedMissions.length} completed, ${proposals.length} recent proposal(s), ${awaitingApproval.length} awaiting approval, ${prSummary}, ${testSummary}, ${repairSummary}.`,
          memInfo
            ? `Engineering Memory: ${Number(memInfo.verified_facts ?? 0)} verified fact(s), ${Number(memInfo.hypotheses ?? 0)} hypothesis(es), ${Number(memInfo.failed_assumptions ?? 0)} failed assumption(s), ${Number(memInfo.owner_decisions ?? 0)} owner decision(s), ${Number(memInfo.stale_count ?? 0)} stale.`
            : "Engineering Memory: summary unavailable.",
          missionLines.length > 0 ? `Missions:\n${missionLines.join("\n")}` : "Missions: none recorded yet.",
          proposalLines.length > 0 ? `Top Proposals:\n${proposalLines.join("\n")}` : "Proposals: none discovered yet.",
          learningLines.length > 0 ? `Recent Learning:\n${learningLines.join("\n")}` : "Learning: no records yet.",
          "Cite these exact real counts and statuses honestly. Do NOT claim PRs/CI ran if GitHub is disconnected.",
        ].join("\n")
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not read self-improvement telemetry.";
      warnings.push(`Self-improvement telemetry unavailable: ${msg}`);
      toolInvocations.push({
        tool: "self_improvement.inspect",
        status: "error",
        error_code: "SELF_IMPROVEMENT_DB_ERROR",
        summary: msg,
      });
      contextSections.push(`TOOL RESULT — self_improvement.inspect (status: error): ${msg}`);
    }
  }

  const isComposioDiscoveryIntent = isComposioToolIntent(prompt);

  // 5. Read-only Composio connector & action capability discovery.
  // Google Drive is included: its new connection path is Composio-managed.
  const isComposioDiscoveryIntent = isComposioToolIntent(prompt);

  if (isComposioDiscoveryIntent) {
    try {
      const discovery = await discoverComposioCapabilities(env.DB, ownerId, prompt, { limit: 6 });
      const actionLines = discovery.matching_actions.map(
        (a) =>
          `- ${a.slug} (${a.toolkit_slug}, risk=${a.risk_level}, auth=${a.account_status}, approval_required=${a.approval_required}): required=[${a.required_params.join(", ")}] — ${a.description.slice(0, 120)}`
      );
      const toolkitLines = discovery.matching_toolkits.map(
        (tk) => `- ${tk.slug} (${tk.name}, ${tk.tools_count} actions, status=${tk.account_status})`
      );
      toolInvocations.push({
        tool: "composio.discover",
        status: "ok",
        summary: `Discovered ${discovery.matching_toolkits.length} toolkit(s) and ${discovery.matching_actions.length} action(s) from the indexed Composio catalogue (read-only).`,
      });
      contextSections.push(
        [
          "TOOL RESULT — composio.discover (status: ok, indexed D1 catalogue):",
          toolkitLines.length > 0
            ? `Matching Toolkits:\n${toolkitLines.join("\n")}`
            : "Matching Toolkits: none indexed for this query yet.",
          actionLines.length > 0
            ? `Matching Actions:\n${actionLines.join("\n")}`
            : "Matching Actions: none indexed for this query yet.",
          "Safety: NEVER claim an external account is connected unless status=connected above. NEVER auto-connect accounts or execute mutating actions without explicit owner approval via /v1/composio/execute.",
        ].join("\n")
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Composio discovery unavailable.";
      toolInvocations.push({
        tool: "composio.discover",
        status: "unavailable",
        error_code: "COMPOSIO_CATALOG_UNAVAILABLE",
        summary: msg,
      });
    }
  }

  const verifiedContextBlock =
    contextSections.length > 0
      ? `<verified_tool_results>\n${contextSections.join("\n\n")}\n</verified_tool_results>`
      : "";

  return {
    retrievedImages,
    toolInvocations,
    verifiedContextBlock,
    warnings,
    groundingSources,
  };
}
