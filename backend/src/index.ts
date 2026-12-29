import type { Env } from "./env.js";
import { jsonError, jsonOk } from "./http/response.js";
import { Router, type RouteHandler } from "./http/router.js";
import {
  handleOwnerBootstrap,
  handleOwnerLogin,
  handleOwnerLogout,
  handleOwnerSessionStatus,
} from "./routes/auth.js";
import {
  handleChatTurn,
  handleDeleteConversation,
  handleGetAiConfig,
  handleGetAiUsage,
  handleGetCapabilities,
  handleGetConversationTurns,
  handleListConversations,
  handleRouteAiTask,
  handleUpdateAiSettings,
  handleUpdateConversation,
} from "./routes/chat.js";
import {
  handleCreateCreation,
  handleDeleteCreation,
  handleDownloadCreationArtifact,
  handleGenerateCreationArtifact,
  handleGetCreationDetail,
  handleListCreations,
  handlePublishCreationToDrive,
} from "./routes/creations.js";
import {
  handleCreateDriveFolder,
  handleDeleteDriveFile,
  handleDisconnectDriveSlot,
  handleDownloadDriveFile,
  handleDriveOAuthCallbackRoute,
  handleGetDriveAccountAbout,
  handleGetDriveFileMetadata,
  handleGetDriveSyncStatus,
  handleIngestDriveFile,
  handleListDriveFiles,
  handleListDriveSlots,
  handleQueryDriveIndex,
  handleRefreshDriveSlot,
  handleStartDriveOAuth,
  handleStartResumableUpload,
  handleTriggerDriveSync,
  handleUpdateDriveFile,
  handleUploadDriveFile,
  handleUploadResumableChunk,
} from "./routes/drive.js";
import {
  handleCleanupExpiredTempFiles,
  handleDeleteFile,
  handleDirectUpload,
  handleDownloadFile,
  handleGetFileMetadata,
  handleListFiles,
  handlePresignUpload,
  handlePutFileUpload,
} from "./routes/files.js";
import { handleHealthCheck } from "./routes/health.js";
import { handleGetJobDetail, handleListJobs } from "./routes/jobs.js";
import {
  handleApproveTask,
  handleCancelTask,
  handleCreateTask,
  handleGetTaskHistory,
  handleListTasks,
  handleRetryTask,
  handleRunDueTasks,
  handleRunTask,
  handleUpdateTask,
} from "./routes/tasks.js";
import {
  handleDiscoverResources,
  handleListIntegrations,
  handleSetIntegrationApproval,
} from "./routes/integrations.js";
import {
  handleAssessIncomeOpportunity,
  handleCreateIncomeOpportunity,
  handleDeleteIncomeOpportunity,
  handleListIncomeOpportunities,
  handleUpdateIncomeOpportunity,
} from "./routes/income.js";
import {
  handleArchiveMemoryItem,
  handleCreateMemoryItem,
  handleCompactMemory,
  handleGetMemoryItemVersions,
  handleKnowledgeFreshnessStatus,
  handleListMemoryItems,
  handleListResponseEvaluations,
  handleLiveRetrieveKnowledge,
  handleMemorySummary,
  handleRefreshOutdatedKnowledge,
  handleRetrieveMemoryContext,
  handleUpdateMemoryItem,
} from "./routes/memory.js";
import {
  handleCheckLatestUpdate,
  handleDownloadUpdateApk,
} from "./routes/updates.js";
import {
  handleQuarantineFile,
  handleRestoreFile,
  handleStorageAudit,
  handleStorageMaintain,
  handleStorageStatus,
} from "./routes/storage.js";
import {
  handleCheckProposalCi,
  handleCreateMission,
  handleCreateProposal,
  handleGenerateCodeChange,
  handleGetAuditTrail,
  handleCancelMission,
  handleComputeImpact,
  handleGetBenchmarks,
  handleGetIntelligence,
  handleGetMetrics,
  handleGetProposalDetail,
  handleGitHubCheck,
  handleAutonomousCycle,
  handleRunProposalPipeline,
  handleImprovementsAnalyze,
  handleImprovementsStatus,
  handleListCapabilities,
  handleListMissions,
  handleListProposals,
  handlePauseMission,
  handlePlanProposal,
  handleProposalDecision,
  handleRepairProposal,
  handleResumeMission,
  handleSearchLearning,
  handleStepMission,
  handleSubmitProposalPr,
  handleVerifyProposal,
} from "./routes/improvements.js";
import { appendAuditEvent, pickNextFairActiveMission } from "./db/improvements.js";
import { runAutonomousAssessmentCycle, runMissionSchedulerStep } from "./ai/improvement-engine.js";
import { compactOwnerMemory } from "./ai/memory-compaction.js";
import { runDueTasksBatch } from "./ai/task-executor.js";
import { handleListKnowledge, handleReadKnowledge, handleWriteKnowledge } from "./routes/knowledge.js";
import {
  handleMicroworkerAnalyzeTask,
  handleMicroworkerMe,
  handleMicroworkerSubmissions,
  handleMicroworkerTasks,
  handleMicroworkerUsage,
  handleMicroworkerWallet,
} from "./routes/microworker.js";
import {
  handleMcpActivity,
  handleMcpAnalyzeProof,
  handleMcpAssistDraft,
  handleMcpCancelConfirmation,
  handleMcpCreateDraftTask,
  handleMcpDiscover,
  handleMcpExecuteAction,
  handleMcpGetAccount,
  handleMcpGetTask,
  handleMcpListProofs,
  handleMcpListTasks,
  handleMcpPrepareAction,
  handleMcpPreviewTask,
  handleMcpStatus,
  handleMcpSuggestPrice,
  handleMcpViewProofPicture,
} from "./routes/microworker-mcp.js";
import {
  handleAnalyzeImage,
  handleAssessImageRequirement,
  handleSearchImages,
} from "./routes/images.js";
import { runOpportunityMonitorCycle } from "./ai/opportunity-monitor.js";
import {
  handleAddOpportunityEvidence,
  handleGetMonitorStatus,
  handleGetOpportunityDetail,
  handleImportOpportunity,
  handleListOpportunities,
  handleListOpportunityNotifications,
  handleListOpportunityPlatforms,
  handleMarkAllOpportunityNotificationsRead,
  handleMarkOpportunityNotificationRead,
  handleOpportunityDashboard,
  handleRunOpportunityMonitorNow,
  handleUpdateMonitorSettings,
  handleUpdateOpportunity,
  handleUpdateOpportunityPlatform,
} from "./routes/opportunities.js";

function withDatabase(handler: RouteHandler): RouteHandler {
  return async (ctx) => {
    if (!ctx.env.DB || typeof ctx.env.DB.prepare !== "function") {
      return jsonError(
        503,
        "D1_NOT_CONFIGURED",
        "D1 database binding (DB) is not attached yet. Create aci-core-db and enable bindings in wrangler.storage.toml."
      );
    }
    return handler(ctx);
  };
}

export function createWorkerRouter(): Router {
  const router = new Router();

  // Root discovery & public health probe
  router.get("/", async (ctx) =>
    jsonOk({
      service: "aci",
      version: ctx.env.ACI_VERSION ?? "0.1.0",
      health_endpoint: "/v1/health",
    })
  );
  router.get("/v1/health", handleHealthCheck);

  // Single-owner account bootstrap & session auth
  router.post("/v1/owner/bootstrap", withDatabase(handleOwnerBootstrap));
  router.post("/v1/owner/login", withDatabase(handleOwnerLogin));
  router.get("/v1/owner/session", withDatabase(handleOwnerSessionStatus));
  router.post("/v1/owner/logout", withDatabase(handleOwnerLogout));

  // Five-slot Google Drive OAuth & account lifecycle
  router.get("/v1/drive/slots", withDatabase(handleListDriveSlots));
  router.post("/v1/drive/slots/:slotIndex/oauth/start", withDatabase(handleStartDriveOAuth));
  router.get("/v1/drive/oauth/callback", withDatabase(handleDriveOAuthCallbackRoute));
  router.post("/v1/drive/slots/:slotIndex/refresh", withDatabase(handleRefreshDriveSlot));
  router.post("/v1/drive/slots/:slotIndex/disconnect", withDatabase(handleDisconnectDriveSlot));
  router.get("/v1/drive/slots/:slotIndex/account", withDatabase(handleGetDriveAccountAbout));

  // Google Drive files, folders, uploads, ingestion & synchronization
  // Note: static routes (/files/folders, /files/upload) MUST precede parameterized /files/:fileId
  router.get("/v1/drive/slots/:slotIndex/files", withDatabase(handleListDriveFiles));
  router.post("/v1/drive/slots/:slotIndex/files/folders", withDatabase(handleCreateDriveFolder));
  router.post("/v1/drive/slots/:slotIndex/files/upload", withDatabase(handleUploadDriveFile));
  router.post(
    "/v1/drive/slots/:slotIndex/files/upload/resumable/start",
    withDatabase(handleStartResumableUpload)
  );
  router.put(
    "/v1/drive/slots/:slotIndex/files/upload/resumable/:sessionId",
    withDatabase(handleUploadResumableChunk)
  );
  router.get("/v1/drive/slots/:slotIndex/files/:fileId", withDatabase(handleGetDriveFileMetadata));
  router.get(
    "/v1/drive/slots/:slotIndex/files/:fileId/download",
    withDatabase(handleDownloadDriveFile)
  );
  router.patch("/v1/drive/slots/:slotIndex/files/:fileId", withDatabase(handleUpdateDriveFile));
  router.delete("/v1/drive/slots/:slotIndex/files/:fileId", withDatabase(handleDeleteDriveFile));
  router.post(
    "/v1/drive/slots/:slotIndex/files/:fileId/ingest",
    withDatabase(handleIngestDriveFile)
  );
  router.post("/v1/drive/slots/:slotIndex/sync", withDatabase(handleTriggerDriveSync));
  router.get("/v1/drive/slots/:slotIndex/sync", withDatabase(handleGetDriveSyncStatus));
  router.get("/v1/drive/slots/:slotIndex/index", withDatabase(handleQueryDriveIndex));

  // Live dynamic capability registry & server-side AI configuration / grounded chat runtime
  router.get("/v1/capabilities", withDatabase(handleGetCapabilities));
  router.get("/v1/ai/config", withDatabase(handleGetAiConfig));
  router.get("/v1/ai/usage", withDatabase(handleGetAiUsage));
  router.patch("/v1/ai/settings", withDatabase(handleUpdateAiSettings));
  router.post("/v1/ai/route", withDatabase(handleRouteAiTask));

  // Fast licensed image retrieval, Microworker requirement check & on-demand vision analysis
  router.get("/v1/images/search", withDatabase(handleSearchImages));
  router.post("/v1/images/assess-requirement", withDatabase(handleAssessImageRequirement));
  router.post("/v1/images/analyze", withDatabase(handleAnalyzeImage));
  router.get("/v1/chat/conversations", withDatabase(handleListConversations));
  router.patch("/v1/chat/conversations/:conversationId", withDatabase(handleUpdateConversation));
  router.delete("/v1/chat/conversations/:conversationId", withDatabase(handleDeleteConversation));
  router.get(
    "/v1/chat/conversations/:conversationId/turns",
    withDatabase(handleGetConversationTurns)
  );
  router.post("/v1/chat/turns", withDatabase(handleChatTurn));

  // Files, Jobs, Creations & Knowledge Memory
  // Static file paths (/presign, /upload, /cleanup-temp) precede parameterized /:fileId
  router.get("/v1/files", withDatabase(handleListFiles));
  router.post("/v1/files/presign", withDatabase(handlePresignUpload));
  router.post("/v1/files/upload", withDatabase(handleDirectUpload));
  router.post("/v1/files/cleanup-temp", withDatabase(handleCleanupExpiredTempFiles));
  router.put("/v1/files/:fileId/upload", withDatabase(handlePutFileUpload));
  router.get("/v1/files/:fileId", withDatabase(handleGetFileMetadata));
  router.get("/v1/files/:fileId/download", withDatabase(handleDownloadFile));
  router.delete("/v1/files/:fileId", withDatabase(handleDeleteFile));
  router.get("/v1/jobs", withDatabase(handleListJobs));
  router.get("/v1/jobs/:jobId", withDatabase(handleGetJobDetail));
  router.get("/v1/tasks", withDatabase(handleListTasks));
  router.post("/v1/tasks", withDatabase(handleCreateTask));
  router.post("/v1/tasks/run-due", withDatabase(handleRunDueTasks));
  router.patch("/v1/tasks/:taskId", withDatabase(handleUpdateTask));
  router.post("/v1/tasks/:taskId/approve", withDatabase(handleApproveTask));
  router.post("/v1/tasks/:taskId/cancel", withDatabase(handleCancelTask));
  router.post("/v1/tasks/:taskId/retry", withDatabase(handleRetryTask));
  router.post("/v1/tasks/:taskId/run", withDatabase(handleRunTask));
  router.get("/v1/tasks/:taskId/history", withDatabase(handleGetTaskHistory));
  router.get("/v1/knowledge", withDatabase(handleListKnowledge));
  router.get("/v1/knowledge/read", withDatabase(handleReadKnowledge));
  router.put("/v1/knowledge", withDatabase(handleWriteKnowledge));
  router.get("/v1/updates/latest", withDatabase(handleCheckLatestUpdate));
  router.get("/v1/updates/download/:tag", withDatabase(handleDownloadUpdateApk));
  router.get("/v1/integrations", withDatabase(handleListIntegrations));
  router.get("/v1/integrations/discover", withDatabase(handleDiscoverResources));
  router.post("/v1/integrations/:providerKey/approval", withDatabase(handleSetIntegrationApproval));
  router.get("/v1/income/opportunities", withDatabase(handleListIncomeOpportunities));
  router.post("/v1/income/opportunities", withDatabase(handleCreateIncomeOpportunity));
  router.patch("/v1/income/opportunities/:opportunityId", withDatabase(handleUpdateIncomeOpportunity));
  router.delete("/v1/income/opportunities/:opportunityId", withDatabase(handleDeleteIncomeOpportunity));
  router.post("/v1/income/assess", withDatabase(handleAssessIncomeOpportunity));

  // Microworker.app safe GET-only connector & local worker-assistance analyzer
  router.get("/v1/microworker/me", withDatabase(handleMicroworkerMe));
  router.get("/v1/microworker/wallet", withDatabase(handleMicroworkerWallet));
  router.get("/v1/microworker/tasks", withDatabase(handleMicroworkerTasks));
  router.get("/v1/microworker/submissions", withDatabase(handleMicroworkerSubmissions));
  router.get("/v1/microworker/usage", withDatabase(handleMicroworkerUsage));
  router.post("/v1/microworker/analyze-task", withDatabase(handleMicroworkerAnalyzeTask));

  // Official Microworker MCP integration (employer-side only; Streamable HTTP)
  // Static paths precede parameterized /:taskId and /:confirmationId
  router.get("/v1/mcp/microworker/status", withDatabase(handleMcpStatus));
  router.post("/v1/mcp/microworker/discover", withDatabase(handleMcpDiscover));
  router.get("/v1/mcp/microworker/account", withDatabase(handleMcpGetAccount));
  router.post("/v1/mcp/microworker/suggest-price", withDatabase(handleMcpSuggestPrice));
  router.post("/v1/mcp/microworker/assist-draft", withDatabase(handleMcpAssistDraft));
  router.post("/v1/mcp/microworker/tasks/preview", withDatabase(handleMcpPreviewTask));
  router.post("/v1/mcp/microworker/tasks/draft", withDatabase(handleMcpCreateDraftTask));
  router.get("/v1/mcp/microworker/tasks", withDatabase(handleMcpListTasks));
  router.get("/v1/mcp/microworker/tasks/:taskId", withDatabase(handleMcpGetTask));
  router.get("/v1/mcp/microworker/proofs", withDatabase(handleMcpListProofs));
  router.post("/v1/mcp/microworker/proofs/picture", withDatabase(handleMcpViewProofPicture));
  router.post("/v1/mcp/microworker/proofs/analyze", withDatabase(handleMcpAnalyzeProof));
  router.post("/v1/mcp/microworker/actions/prepare", withDatabase(handleMcpPrepareAction));
  router.post("/v1/mcp/microworker/actions/execute", withDatabase(handleMcpExecuteAction));
  router.post("/v1/mcp/microworker/actions/:confirmationId/cancel", withDatabase(handleMcpCancelConfirmation));
  router.get("/v1/mcp/microworker/activity", withDatabase(handleMcpActivity));

  // Multi-platform opportunity discovery, monitoring, ranking, earnings dashboard & alerts
  // Static paths MUST precede parameterized /v1/opportunities/:id
  router.get("/v1/opportunities/platforms", withDatabase(handleListOpportunityPlatforms));
  router.patch("/v1/opportunities/platforms/:platformKey", withDatabase(handleUpdateOpportunityPlatform));
  router.get("/v1/opportunities/dashboard", withDatabase(handleOpportunityDashboard));
  router.get("/v1/opportunities/monitor/status", withDatabase(handleGetMonitorStatus));
  router.patch("/v1/opportunities/monitor/settings", withDatabase(handleUpdateMonitorSettings));
  router.post("/v1/opportunities/monitor/run", withDatabase(handleRunOpportunityMonitorNow));
  router.get("/v1/opportunities/notifications", withDatabase(handleListOpportunityNotifications));
  router.post("/v1/opportunities/notifications/read-all", withDatabase(handleMarkAllOpportunityNotificationsRead));
  router.post("/v1/opportunities/notifications/:id/read", withDatabase(handleMarkOpportunityNotificationRead));
  router.post("/v1/opportunities/import", withDatabase(handleImportOpportunity));
  router.get("/v1/opportunities", withDatabase(handleListOpportunities));
  router.get("/v1/opportunities/:id", withDatabase(handleGetOpportunityDetail));
  router.patch("/v1/opportunities/:id", withDatabase(handleUpdateOpportunity));
  router.post("/v1/opportunities/:id/evidence", withDatabase(handleAddOpportunityEvidence));
  router.get("/v1/creations", withDatabase(handleListCreations));
  router.post("/v1/creations", withDatabase(handleCreateCreation));
  router.get("/v1/creations/:creationId", withDatabase(handleGetCreationDetail));
  router.post("/v1/creations/:creationId/generate", withDatabase(handleGenerateCreationArtifact));
  router.get("/v1/creations/:creationId/download", withDatabase(handleDownloadCreationArtifact));
  router.post("/v1/creations/:creationId/publish-drive", withDatabase(handlePublishCreationToDrive));
  router.delete("/v1/creations/:creationId", withDatabase(handleDeleteCreation));
  router.get("/v1/memory/summary", withDatabase(handleMemorySummary));
  router.get("/v1/memory/freshness/status", withDatabase(handleKnowledgeFreshnessStatus));
  router.post("/v1/memory/freshness/retrieve", withDatabase(handleLiveRetrieveKnowledge));
  router.post("/v1/memory/freshness/refresh", withDatabase(handleRefreshOutdatedKnowledge));
  router.get("/v1/memory/items", withDatabase(handleListMemoryItems));
  router.post("/v1/memory/items", withDatabase(handleCreateMemoryItem));
  router.get("/v1/memory/items/:itemId/versions", withDatabase(handleGetMemoryItemVersions));
  router.patch("/v1/memory/items/:itemId", withDatabase(handleUpdateMemoryItem));
  router.delete("/v1/memory/items/:itemId", withDatabase(handleArchiveMemoryItem));
  router.post("/v1/memory/compact", withDatabase(handleCompactMemory));
  router.post("/v1/memory/retrieve", withDatabase(handleRetrieveMemoryContext));
  router.get("/v1/memory/evaluations", withDatabase(handleListResponseEvaluations));

  // Autonomous Storage Manager & Resilience
  router.get("/v1/storage/status", withDatabase(handleStorageStatus));
  router.post("/v1/storage/maintain", withDatabase(handleStorageMaintain));
  router.get("/v1/storage/audit", withDatabase(handleStorageAudit));
  router.post("/v1/storage/files/:fileId/quarantine", withDatabase(handleQuarantineFile));
  router.post("/v1/storage/files/:fileId/restore", withDatabase(handleRestoreFile));

  // Autonomous Self-Improvement Engine (owner-authenticated)
  router.get("/v1/improvements/status", withDatabase(handleImprovementsStatus));
  router.post("/v1/improvements/analyze", withDatabase(handleImprovementsAnalyze));
  router.post("/v1/improvements/cycle", withDatabase(handleAutonomousCycle));
  router.get("/v1/improvements/capabilities", withDatabase(handleListCapabilities));
  router.get("/v1/improvements/proposals", withDatabase(handleListProposals));
  router.post("/v1/improvements/proposals", withDatabase(handleCreateProposal));
  router.get("/v1/improvements/proposals/:proposalId", withDatabase(handleGetProposalDetail));
  router.post("/v1/improvements/proposals/:proposalId/plan", withDatabase(handlePlanProposal));
  router.post("/v1/improvements/proposals/:proposalId/generate", withDatabase(handleGenerateCodeChange));
  router.post("/v1/improvements/proposals/:proposalId/submit-pr", withDatabase(handleSubmitProposalPr));
  router.post("/v1/improvements/proposals/:proposalId/check-ci", withDatabase(handleCheckProposalCi));
  router.post("/v1/improvements/proposals/:proposalId/verify", withDatabase(handleVerifyProposal));
  router.post("/v1/improvements/proposals/:proposalId/repair", withDatabase(handleRepairProposal));
  router.post("/v1/improvements/proposals/:proposalId/decision", withDatabase(handleProposalDecision));
  router.get("/v1/improvements/missions", withDatabase(handleListMissions));
  router.post("/v1/improvements/missions", withDatabase(handleCreateMission));
  router.post("/v1/improvements/missions/:missionId/pause", withDatabase(handlePauseMission));
  router.post("/v1/improvements/missions/:missionId/resume", withDatabase(handleResumeMission));
  router.post("/v1/improvements/missions/:missionId/cancel", withDatabase(handleCancelMission));
  router.post("/v1/improvements/missions/:missionId/step", withDatabase(handleStepMission));
  router.get("/v1/improvements/metrics", withDatabase(handleGetMetrics));
  router.get("/v1/improvements/benchmarks", withDatabase(handleGetBenchmarks));
  router.get("/v1/improvements/intelligence", withDatabase(handleGetIntelligence));
  router.post("/v1/improvements/impact", withDatabase(handleComputeImpact));
  router.post("/v1/improvements/proposals/:proposalId/pipeline", withDatabase(handleRunProposalPipeline));
  router.get("/v1/improvements/learning", withDatabase(handleSearchLearning));
  router.get("/v1/improvements/audit", withDatabase(handleGetAuditTrail));
  router.post("/v1/improvements/github/check", withDatabase(handleGitHubCheck));

  return router;
}

export async function handleWorkerRequest(
  request: Request,
  env: Env,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  try {
    const router = createWorkerRouter();
    return await router.handle(request, env, fetchImpl);
  } catch (err) {
    console.error("Unhandled ACI Worker error:", err instanceof Error ? err.message : "unknown");
    return jsonError(500, "INTERNAL_ERROR", "An internal server error occurred.");
  }
}

export type SchedulerPhaseOutcome = "completed" | "idle" | "attention" | "failed";

/**
 * Classify returned phase reports so retries, exhausted work, and recovered
 * leases are visible as attention/errors rather than being mislabeled success.
 */
export function classifySchedulerPhaseOutcome(result: unknown): SchedulerPhaseOutcome {
  if (!result || typeof result !== "object") return "completed";
  const report = result as {
    status?: unknown;
    failed_count?: unknown;
    recovered_stale_leases?: unknown;
    retry_scheduled_count?: unknown;
  };
  if (report.status === "idle") return "idle";
  if (report.status === "failed" || report.status === "failed_exhausted") return "failed";
  if (
    report.status === "awaiting_approval" ||
    report.status === "deferred_conflict" ||
    report.status === "retry_scheduled"
  ) return "attention";
  if (typeof report.failed_count === "number" && report.failed_count > 0) return "failed";
  if (
    (typeof report.recovered_stale_leases === "number" && report.recovered_stale_leases > 0) ||
    (typeof report.retry_scheduled_count === "number" && report.retry_scheduled_count > 0)
  ) return "attention";
  return "completed";
}

/**
 * Runs each scheduled subsystem independently and persists a durable heartbeat.
 * A failure in one subsystem must not prevent the remaining scheduled work.
 */
export async function runScheduledTick(
  env: Env,
  trigger: { scheduledTime?: number; cron?: string } = {}
): Promise<void> {
  if (!env.DB || typeof env.DB.prepare !== "function") return;
  let ownerId: string;
  try {
    const ownerRow = await env.DB
      .prepare("SELECT id FROM aci_owners LIMIT 1")
      .first<{ id: string }>();
    if (!ownerRow?.id) {
      console.warn("Scheduled ACI tick skipped: no owner is configured.");
      return;
    }
    ownerId = ownerRow.id;
  } catch (err) {
    console.error("Scheduled ACI owner lookup failed:", err instanceof Error ? err.message : "unknown");
    return;
  }

  const tickId = crypto.randomUUID();
  const startedAt = Date.now();
  const outcomes: Record<string, SchedulerPhaseOutcome> = {};
  const audit = async (
    eventType: string,
    summary: string,
    severity: "info" | "warning" | "error" = "info",
    metadata: Record<string, unknown> = {}
  ): Promise<void> => {
    try {
      await appendAuditEvent(env.DB, {
        ownerId,
        eventType,
        actor: "scheduler",
        entityType: "scheduler_tick",
        entityId: tickId,
        severity,
        summary,
        metadata: {
          tick_id: tickId,
          scheduled_time: trigger.scheduledTime ?? null,
          cron: trigger.cron ?? null,
          ...metadata,
        },
      });
    } catch (err) {
      console.error("Could not persist ACI scheduler audit event:", err instanceof Error ? err.message : "unknown");
    }
  };

  await audit("scheduler_tick_started", "ACI scheduled cycle started.", "info", {
    started_at: startedAt,
  });

  // A later tick can detect a gap in the previous schedule. This is a delayed
  // watchdog: it reports missed intervals when Cron resumes, not while it is offline.
  try {
    const previous = await env.DB
      .prepare(
        `SELECT created_at FROM improvement_audit_events
         WHERE owner_id = ? AND actor = 'scheduler' AND event_type = 'scheduler_tick_completed'
         ORDER BY created_at DESC, rowid DESC LIMIT 1`
      )
      .bind(ownerId)
      .first<{ created_at: number }>();
    const expectedAt = trigger.scheduledTime ?? startedAt;
    const gapMs = previous ? expectedAt - previous.created_at : 0;
    if (previous && gapMs > 15 * 60_000) {
      await audit(
        "scheduler_gap_detected",
        "ACI detected a gap longer than three expected five-minute scheduler intervals.",
        "warning",
        { previous_completed_at: previous.created_at, detected_at: expectedAt, gap_ms: gapMs }
      );
    }
  } catch (err) {
    console.error("ACI scheduler watchdog could not inspect the previous heartbeat:", err instanceof Error ? err.name : "UnknownError");
  }

  const runPhase = async (
    name: string,
    action: () => Promise<unknown>
  ): Promise<void> => {
    try {
      const result = await action();
      outcomes[name] = classifySchedulerPhaseOutcome(result);
      if (outcomes[name] === "failed") {
        await audit(
          "scheduler_phase_completed_with_errors",
          `ACI scheduler phase '${name}' completed but reported failed work.`,
          "error",
          {
            phase: name,
            outcome: "failed",
            result_status:
              result && typeof result === "object" && "status" in result
                ? String((result as { status: unknown }).status).slice(0, 80)
                : null,
          }
        );
      } else if (outcomes[name] === "attention") {
        await audit(
          "scheduler_phase_completed_with_attention",
          `ACI scheduler phase '${name}' completed but requires attention.`,
          "warning",
          {
            phase: name,
            outcome: "attention",
            result_status:
              result && typeof result === "object" && "status" in result
                ? String((result as { status: unknown }).status).slice(0, 80)
                : null,
          }
        );
      } else {
        await audit("scheduler_phase_completed", `ACI scheduler phase '${name}' completed.`, "info", {
          phase: name,
          outcome: outcomes[name],
        });
      }
    } catch (err) {
      outcomes[name] = "failed";
      const errorName = err instanceof Error ? err.name : "UnknownError";
      console.error(`Scheduled ACI phase '${name}' failed:`, errorName);
      await audit("scheduler_phase_failed", `ACI scheduler phase '${name}' failed.`, "error", {
        phase: name,
        error_name: errorName,
      });
    }
  };

  await runPhase("mission", async () => {
    const active = await pickNextFairActiveMission(env.DB, ownerId);
    if (!active) {
      outcomes.mission = "idle";
      await audit("scheduler_mission_step_report", "No active improvement mission was ready for execution.", "info", {
        status: "idle",
        reason: "no_due_active_mission",
      });
      return { status: "idle", reason: "no_due_active_mission" };
    }
    const result = await runMissionSchedulerStep(env, ownerId, active.id, {
      leaseOwner: "cloudflare-cron",
    });
    const needsAttention = ["awaiting_approval", "failed_exhausted", "deferred_conflict"].includes(result.status);
    await audit(
      "scheduler_mission_step_report",
      needsAttention
        ? `Improvement mission step needs attention: ${result.status}.`
        : `Improvement mission step result: ${result.status}.`,
      result.status === "failed_exhausted" ? "error" : needsAttention ? "warning" : "info",
      {
        mission_id: active.id,
        status: result.status,
        task_id: result.taskId,
        proposal_id: result.proposalId,
        conflict_files: result.conflictFiles,
      }
    );
    return result;
  });

  await runPhase("assessment", async () =>
    runAutonomousAssessmentCycle(env, ownerId, { force: false })
  );

  await runPhase("tasks", async () => {
    const report = await runDueTasksBatch(env, ownerId, {
      maxConcurrency: 3,
      maxTasks: 6,
      leaseOwner: "cloudflare-cron",
    });
    const needsAttention = report.failed_count > 0 || report.recovered_stale_leases > 0;
    await audit(
      "scheduler_task_batch_report",
      needsAttention
        ? "ACI task batch recovered stale work or encountered failed tasks."
        : "ACI task batch completed with no failed tasks or stale leases.",
      needsAttention ? "warning" : "info",
      {
        selected_count: report.selected_count,
        completed_count: report.completed_count,
        failed_count: report.failed_count,
        retry_scheduled_count: report.retry_scheduled_count,
        skipped_count: report.skipped_count,
        recovered_stale_leases: report.recovered_stale_leases,
      }
    );
    return report;
  });

  await runPhase("knowledge_compaction", async () =>
    compactOwnerMemory(env.DB, ownerId, {
      extraSecrets: [
        env.GEMINI_API_KEY,
        env.TOKEN_ENCRYPTION_KEY,
        env.ACI_BOOTSTRAP_SECRET,
      ].filter((v): v is string => typeof v === "string" && v.trim().length > 0),
    })
  );

  await runPhase("opportunities", async () =>
    runOpportunityMonitorCycle(env, ownerId, {
      triggerSource: "cron",
      force: false,
    })
  );

  const failed = Object.values(outcomes).filter((status) => status === "failed").length;
  const attention = Object.values(outcomes).filter((status) => status === "attention").length;
  const eventType = failed > 0
    ? "scheduler_tick_completed_with_errors"
    : attention > 0
      ? "scheduler_tick_completed_with_attention"
      : "scheduler_tick_completed";
  await audit(
    eventType,
    failed > 0
      ? `ACI scheduled cycle finished with ${failed} failed phase(s) and ${attention} phase(s) needing attention.`
      : attention > 0
        ? `ACI scheduled cycle completed with ${attention} phase(s) needing attention.`
        : "ACI scheduled cycle completed all phases.",
    failed > 0 ? "error" : attention > 0 ? "warning" : "info",
    {
      started_at: startedAt,
      completed_at: Date.now(),
      duration_ms: Date.now() - startedAt,
      outcomes,
      failed_phase_count: failed,
      attention_phase_count: attention,
    }
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handleWorkerRequest(request, env);
  },
  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    await runScheduledTick(env, {
      scheduledTime: event.scheduledTime,
      cron: event.cron,
    });
  },
};
