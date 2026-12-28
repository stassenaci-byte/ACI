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
  handleGetBenchmarks,
  handleGetMetrics,
  handleGetProposalDetail,
  handleGitHubCheck,
  handleImprovementsAnalyze,
  handleStartAutonomousMission,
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
import { listMissions } from "./db/improvements.js";
import { runMissionSchedulerStep } from "./ai/improvement-engine.js";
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

export function selectActiveMissionsForScheduledTick(
  missions: Awaited<ReturnType<typeof listMissions>>,
  maxMissions = 5,
): Awaited<ReturnType<typeof listMissions>> {
  const limit = Math.max(1, Math.min(10, Math.floor(maxMissions)));
  return missions
    .filter((mission) => mission.status === "active")
    .sort((a, b) => a.updated_at - b.updated_at || b.priority - a.priority)
    .slice(0, limit);
}

export function selectOwnersForScheduledTick(
  ownerIds: string[],
  maxOwners = 25,
  startOffset = 0,
): string[] {
  const unique = [...new Set(ownerIds.map((id) => id.trim()).filter(Boolean))];
  const limit = Math.max(1, Math.min(100, Math.floor(maxOwners)));
  if (unique.length === 0) return [];
  const offset = ((Math.floor(startOffset) % unique.length) + unique.length) % unique.length;
  return [...unique.slice(offset), ...unique.slice(0, offset)].slice(0, limit);
}

export function calculateOwnerPageOffset(
  ownerCount: number,
  scheduledAt = Date.now(),
  intervalMs = 30 * 60 * 1000,
  pageSize = 25,
): number {
  const count = Math.max(0, Math.floor(ownerCount));
  const page = Math.max(1, Math.ceil(Math.max(1, pageSize)));
  if (count <= page) return 0;
  const interval = Math.max(1, Math.floor(intervalMs));
  const tick = Math.max(0, Math.floor(scheduledAt / interval));
  return (tick * page) % count;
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
  router.post("/v1/improvements/missions/start", withDatabase(handleStartAutonomousMission));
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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handleWorkerRequest(request, env);
  },
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    if (!env.DB || typeof env.DB.prepare !== "function") return;
    try {
      const ownerCountRow = await env.DB
        .prepare("SELECT COUNT(*) AS count FROM aci_owners")
        .first<{ count: number }>();
      const ownerCount = Number(ownerCountRow?.count ?? 0);
      const ownerOffset = calculateOwnerPageOffset(ownerCount, Date.now(), 30 * 60 * 1000, 25);
      const firstPage = await env.DB
        .prepare("SELECT id FROM aci_owners ORDER BY created_at ASC, id ASC LIMIT 25 OFFSET ?")
        .bind(ownerOffset)
        .all<{ id: string }>();
      let ownerIds = firstPage.results.map((row) => row.id);
      if (ownerIds.length < Math.min(25, ownerCount) && ownerOffset > 0) {
        const remaining = Math.min(25, ownerCount) - ownerIds.length;
        const wrappedPage = await env.DB
          .prepare("SELECT id FROM aci_owners ORDER BY created_at ASC, id ASC LIMIT ? OFFSET 0")
          .bind(remaining)
          .all<{ id: string }>();
        ownerIds = [...ownerIds, ...wrappedPage.results.map((row) => row.id)];
      }
      ownerIds = selectOwnersForScheduledTick(ownerIds, 25);
      for (const ownerId of ownerIds) {
        try {
          const missions = await listMissions(env.DB, ownerId);
          const activeMissions = selectActiveMissionsForScheduledTick(missions, 5);
          for (const mission of activeMissions) {
            try {
              await runMissionSchedulerStep(env, ownerId, mission.id, {
                leaseOwner: "cloudflare-cron",
              });
            } catch (missionError) {
              // Isolate mission failures so one damaged/stalled mission cannot block others.
              console.error(
                "Scheduled mission step failed:",
                mission.id,
                missionError instanceof Error ? missionError.message : "unknown",
              );
            }
          }
          await runDueTasksBatch(env, ownerId, {
            maxConcurrency: 3,
            maxTasks: 6,
            leaseOwner: "cloudflare-cron",
          });
          try {
            await runOpportunityMonitorCycle(env, ownerId, {
              triggerSource: "cron",
              force: false,
            });
          } catch (monError) {
            console.error(
              "Scheduled opportunity monitor tick failed:",
              monError instanceof Error ? monError.message : "unknown",
            );
          }
        } catch (ownerError) {
          console.error(
            "Scheduled owner cycle failed:",
            ownerId,
            ownerError instanceof Error ? ownerError.message : "unknown",
          );
        }
      }
    } catch (err) {
      console.error(
        "Scheduled ACI cron tick failed:",
        err instanceof Error ? err.message : "unknown"
      );
    }
  },
};
