import { getSchedulerWorkLimits, type Env } from "./env.js";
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
  handleScaffoldProject,
  handleGetGeneratedAndroidBuildStatus,
  handleDownloadGeneratedAndroidBuildArtifact,
  handleDownloadLatestVerifiedAciRelease,
} from "./routes/creations.js";
import {
  handleCreateDriveFolder,
  handleDeleteDriveFile,
  handleDisconnectDriveSlot,
  handleDownloadDriveFile,
  handleDriveOAuthCallbackRoute,
  handleFindDriveDuplicates,
  handleGetDriveAccountAbout,
  handleGetDriveFileMetadata,
  handleGetDriveSyncStatus,
  handleIngestDriveFile,
  handleListDriveAccountsRegistry,
  handleListDriveFiles,
  handleListDriveSlots,
  handleQueryDriveIndex,
  handleRefreshDriveSlot,
  handleSearchDriveAcrossAccounts,
  handleStartDriveOAuth,
  handleStartResumableUpload,
  handleTriggerDriveSync,
  handleUpdateDriveFile,
  handleUploadDriveFile,
  handleUploadResumableChunk,
} from "./routes/drive.js";
import { monitorAndRefreshDriveTokens } from "./drive/oauth.js";
import { resumePendingDriveSyncs } from "./drive/sync.js";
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
  handleRunCognitiveImprovement,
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
  handleListEngineeringSpecialists,
  handleRunEngineeringSpecialists,
  handleAnalyzeArchitectureQuality,
  handleSubmitProposalPr,
  handleVerifyProposal,
} from "./routes/improvements.js";
import { appendAuditEvent, pickFairActiveMissions } from "./db/improvements.js";
import { runAutonomousAssessmentCycle, runMissionSchedulerStep } from "./ai/improvement-engine.js";
import { sanitizeSecretText } from "./ai/improvement-safety.js";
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
import {
  handleConductResearch,
  handleListResearchSources,
  handleSynthesizeKnowledge,
} from "./routes/research.js";
import { handleReasoningAnalyze } from "./routes/reasoning.js";
import { handleScienceAnalyze } from "./routes/science.js";
import { handleCompileSubtitles, handleMediaPlan } from "./routes/media.js";
import { handleAnalyzeMovieFrames, handleUnderstandMovie } from "./routes/movie-understanding.js";
import { handleExecuteCognitiveGoal, handleListCognitiveEngines } from "./routes/cognitive.js";
import {
  handleComposioStatus,
  handleComposioSync,
  handleDisconnectComposioAccount,
  handleDiscoverComposio,
  handleExecuteComposio,
  handleUploadComposioFile,
  handleGetComposioTool,
  handleGetComposioToolkit,
  handleInitiateComposioAccount,
  handleListComposioAccounts,
  handleListComposioAudit,
  handleListComposioToolkits,
  handleRefreshComposioAccounts,
} from "./routes/composio-catalog.js";
import { acquireSchedulerLease, releaseSchedulerLease } from "./ai/scheduler-lease.js";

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

  // Multi-account Google Drive OAuth, scalable registry, cross-account search & duplicate detection
  router.get("/v1/drive/slots", withDatabase(handleListDriveSlots));
  router.get("/v1/drive/accounts", withDatabase(handleListDriveAccountsRegistry));
  router.get("/v1/drive/search", withDatabase(handleSearchDriveAcrossAccounts));
  router.get("/v1/drive/duplicates", withDatabase(handleFindDriveDuplicates));
  router.post("/v1/drive/slots/:slotIndex/oauth/start", withDatabase(handleStartDriveOAuth));
  // Backward-compatible alias for older installed Android builds that still call the legacy Composio path.
  // Both routes use the same owner-authenticated Google OAuth broker; no Composio credentials are exposed.
  router.post(
    "/v1/integrations/composio/drive/slots/:slotIndex/link",
    withDatabase(handleStartDriveOAuth)
  );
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

  // Composio connector catalogue, incremental sync, controlled account auth & approval-gated execution
  // Static routes (/accounts/refresh, /accounts/initiate) precede parameterized /accounts/:id/disconnect.
  router.get("/v1/composio/status", withDatabase(handleComposioStatus));
  router.post("/v1/composio/sync", withDatabase(handleComposioSync));
  router.get("/v1/composio/toolkits", withDatabase(handleListComposioToolkits));
  router.get("/v1/composio/toolkits/:slug", withDatabase(handleGetComposioToolkit));
  router.get("/v1/composio/tools/:slug", withDatabase(handleGetComposioTool));
  router.post("/v1/composio/discover", withDatabase(handleDiscoverComposio));
  router.get("/v1/composio/accounts", withDatabase(handleListComposioAccounts));
  router.post("/v1/composio/accounts/refresh", withDatabase(handleRefreshComposioAccounts));
  router.post("/v1/composio/accounts/initiate", withDatabase(handleInitiateComposioAccount));
  router.post("/v1/composio/accounts/:id/disconnect", withDatabase(handleDisconnectComposioAccount));
  router.post("/v1/composio/files/upload", withDatabase(handleUploadComposioFile));
  router.post("/v1/composio/execute", withDatabase(handleExecuteComposio));
  router.get("/v1/composio/audit", withDatabase(handleListComposioAudit));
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
  router.post("/v1/creations/scaffold", withDatabase(handleScaffoldProject));
  router.get("/v1/creations/:creationId/build-status", withDatabase(handleGetGeneratedAndroidBuildStatus));
  router.get("/v1/creations/:creationId/download-apk", withDatabase(handleDownloadGeneratedAndroidBuildArtifact));
  router.get("/v1/app/releases/latest/download", withDatabase(handleDownloadLatestVerifiedAciRelease));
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
  router.post("/v1/improvements/proposals/:proposalId/cognitive-run", withDatabase(handleRunCognitiveImprovement));
  router.get("/v1/improvements/learning", withDatabase(handleSearchLearning));
  router.get("/v1/improvements/audit", withDatabase(handleGetAuditTrail));
  router.get("/v1/improvements/specialists", withDatabase(handleListEngineeringSpecialists));
  router.post("/v1/improvements/specialists", withDatabase(handleRunEngineeringSpecialists));
  router.post("/v1/improvements/architecture", withDatabase(handleAnalyzeArchitectureQuality));
  router.post("/v1/improvements/github/check", withDatabase(handleGitHubCheck));

  // Unified Intelligence Ecosystem Specialist Endpoints (all owner-authenticated, zero-cost)
  router.get("/v1/research/sources", withDatabase(handleListResearchSources));
  router.post("/v1/research/query", withDatabase(handleConductResearch));
  router.post("/v1/research/synthesize", withDatabase(handleSynthesizeKnowledge));
  router.post("/v1/reasoning/analyze", withDatabase(handleReasoningAnalyze));
  router.post("/v1/science/analyze", withDatabase(handleScienceAnalyze));
  router.post("/v1/media/plan", withDatabase(handleMediaPlan));
  router.post("/v1/media/movie/analyze-frames", withDatabase(handleAnalyzeMovieFrames));
  router.post("/v1/media/movie/understand", withDatabase(handleUnderstandMovie));
  router.post("/v1/media/subtitles/compile", withDatabase(handleCompileSubtitles));
  router.get("/v1/cognitive/engines", withDatabase(handleListCognitiveEngines));
  router.post("/v1/cognitive/execute", withDatabase(handleExecuteCognitiveGoal));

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
  const workLimits = getSchedulerWorkLimits(env);
  const deadlineAt = startedAt + workLimits.budgetMs;
  const canStartMoreWork = (): boolean => Date.now() + workLimits.reserveMs < deadlineAt;
  const outcomes: Record<string, "completed" | "idle" | "failed"> = {};
  const phaseReports: Record<string, unknown> = {};
  const deferredPhases: string[] = [];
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

  const runPhase = async (
    name: string,
    action: () => Promise<unknown>
  ): Promise<void> => {
    if (!canStartMoreWork()) {
      outcomes[name] = "idle";
      deferredPhases.push(name);
      await audit("scheduler_phase_deferred", `ACI scheduler phase '${name}' deferred to the next checkpoint to preserve execution headroom.`, "info", {
        phase: name,
        remaining_budget_ms: Math.max(0, deadlineAt - Date.now()),
      });
      return;
    }
    try {
      const result = await action();
      if (result && typeof result === "object") {
        const report = result as Record<string, unknown>;
        const summary: Record<string, unknown> = {};
        for (const key of [
          "status",
          "steps",
          "selected_count",
          "completed_count",
          "failed_count",
          "retry_scheduled_count",
          "skipped_count",
          "budget_deferred_count",
          "ranAnalysis",
          "skippedReason",
          "proposalsCreated",
          "missionCreatedId",
          "missionProposalId",
          "recovered_stale_leases",
          "checked",
          "refreshed",
          "healthy",
          "temporaryFailures",
          "expired",
          "resumed",
          "completed",
          "stillPartial",
          "failed",
          "policyMode",
        ]) {
          const value = report[key];
          if (typeof value === "string" || typeof value === "number" || typeof value === "boolean" || Array.isArray(value)) {
            summary[key] = value;
          }
        }
        phaseReports[name] = summary;
        if (typeof report.budget_deferred_count === "number" && report.budget_deferred_count > 0) {
          deferredPhases.push(name);
        }
      } else {
        phaseReports[name] = null;
      }
      if (outcomes[name] !== "idle") outcomes[name] = "completed";
      await audit("scheduler_phase_completed", `ACI scheduler phase '${name}' completed.`, "info", {
        phase: name,
        outcome: outcomes[name],
      });
    } catch (err) {
      outcomes[name] = "failed";
      const errorName = err instanceof Error ? err.name : "UnknownError";
      const rawErrorMessage = err instanceof Error ? err.message : String(err);
      const errorMessage = sanitizeSecretText(
        rawErrorMessage,
        Object.values(env).filter((value): value is string => typeof value === "string")
      ).slice(0, 500);
      console.error(`Scheduled ACI phase '${name}' failed:`, errorName, errorMessage);
      await audit("scheduler_phase_failed", `ACI scheduler phase '${name}' failed.`, "error", {
        phase: name,
        error_name: errorName,
        error_message: errorMessage,
      });
    }
  };

  await runPhase("mission", async () => {
    // Give each due mission one durable stage per tick instead of spending the
    // entire mission budget on the first mission. The selector orders by
    // least-recently-run, so independent missions make progress fairly while
    // the existing task phase still executes independent background tasks in parallel.
    const activeMissions = await pickFairActiveMissions(
      env.DB,
      ownerId,
      workLimits.maxMissionSteps
    );
    const steps: Array<{
      missionId: string;
      status: string;
      taskId: string | null;
      proposalId: string | null;
    }> = [];
    if (activeMissions.length === 0) {
      outcomes.mission = "idle";
      return { status: "idle", reason: "no_due_active_mission", steps };
    }
    for (const active of activeMissions) {
      if (!canStartMoreWork()) {
        deferredPhases.push("mission");
        break;
      }
      const result = await runMissionSchedulerStep(env, ownerId, active.id, {
        leaseOwner: "cloudflare-cron",
      });
      steps.push({
        missionId: active.id,
        status: result.status,
        taskId: result.taskId,
        proposalId: result.proposalId,
      });
      // A blocked, conflicting, or retrying mission must not prevent other
      // independent missions from using this tick's remaining budget.
    }
    return { status: steps[steps.length - 1]?.status ?? "idle", steps };
  });

  await runPhase("assessment", async () =>
    runAutonomousAssessmentCycle(env, ownerId, { force: false })
  );

  await runPhase("tasks", async () =>
    runDueTasksBatch(env, ownerId, {
      maxConcurrency: workLimits.maxConcurrency,
      maxTasks: workLimits.maxTasks,
      leaseOwner: "cloudflare-cron",
      shouldContinue: canStartMoreWork,
    })
  );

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

  await runPhase("drive_token_health", async () =>
    monitorAndRefreshDriveTokens(env, ownerId, {
      shouldContinue: canStartMoreWork,
    })
  );

  await runPhase("drive_sync_resume", async () =>
    resumePendingDriveSyncs(env, ownerId, {
      maxPagesPerRun: 5,
      shouldContinue: canStartMoreWork,
    })
  );

  const failed = Object.values(outcomes).filter((status) => status === "failed").length;
  const deferred = Array.from(new Set(deferredPhases));
  await audit(
    failed > 0
      ? "scheduler_tick_completed_with_errors"
      : deferred.length > 0
        ? "scheduler_tick_completed_with_deferred_work"
        : "scheduler_tick_completed",
    failed > 0
      ? `ACI scheduled cycle finished with ${failed} failed phase(s).`
      : deferred.length > 0
        ? `ACI scheduled cycle saved its progress and deferred ${deferred.length} phase(s) to the next checkpoint.`
        : "ACI scheduled cycle completed all phases.",
    failed > 0 ? "warning" : "info",
    {
      started_at: startedAt,
      completed_at: Date.now(),
      duration_ms: Date.now() - startedAt,
      outcomes,
      phase_reports: phaseReports,
      failed_phase_count: failed,
      budget_ms: workLimits.budgetMs,
      remaining_budget_ms: Math.max(0, deadlineAt - Date.now()),
      deferred_phases: deferred,
    }
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handleWorkerRequest(request, env);
  },
  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    if (!env.DB || typeof env.DB.prepare !== "function") return;
    let ownerId: string | null = null;
    try {
      const owner = await env.DB
        .prepare("SELECT id FROM aci_owners LIMIT 1")
        .first<{ id: string }>();
      ownerId = owner?.id ?? null;
    } catch (err) {
      console.error("Scheduled ACI lease owner lookup failed:", err instanceof Error ? err.message : "unknown");
      return;
    }
    if (!ownerId) return;

    const leaseOwner = `cloudflare-cron:${event.scheduledTime}:${crypto.randomUUID()}`;
    let acquired = false;
    try {
      acquired = await acquireSchedulerLease(
        env.DB,
        ownerId,
        "main-cycle",
        leaseOwner,
        Date.now()
      );
      if (!acquired) {
        console.info("Scheduled ACI cycle skipped: another scheduler invocation holds the lease.");
        return;
      }
      await runScheduledTick(env, {
        scheduledTime: event.scheduledTime,
        cron: event.cron,
      });
    } catch (err) {
      console.error("Scheduled ACI cycle failed:", err instanceof Error ? err.message : "unknown");
      throw err;
    } finally {
      if (acquired) {
        try {
          await releaseSchedulerLease(env.DB, ownerId, "main-cycle", leaseOwner);
        } catch (err) {
          console.error("Could not release ACI scheduler lease:", err instanceof Error ? err.message : "unknown");
        }
      }
    }
  },
};
