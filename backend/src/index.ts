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
  handleGetAiConfig,
  handleGetConversationTurns,
  handleListConversations,
  handleSearchChatHistory,
} from "./routes/chat.js";
import {
  handleDeleteCreation,
  handleDownloadCreationArtifact,
  handleGetCreationDetail,
  handleListCreations,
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
import { handleAnalyzeSignal } from "./routes/signal.js";
import { handleListCapabilities } from "./routes/capabilities.js";
import { handleCreateImprovementProposal, handleDecideImprovementProposal, handleGetImprovementPlan, handleListImprovementProposals } from "./routes/improvements.js";
import { handleGetJobDetail, handleListJobs } from "./routes/jobs.js";
import { handleMemorySummary } from "./routes/memory.js";
import {
  handleCreateMemoryRecord,
  handleDeleteMemoryRecord,
  handleGetMemoryRecord,
  handleListMemoryRecords,
  handleUpdateMemoryRecord,
} from "./routes/memory-records.js";
import {
  handleQuarantineFile,
  handleRestoreFile,
  handleStorageAudit,
  handleStorageMaintain,
  handleStorageStatus,
} from "./routes/storage.js";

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
  router.post("/v1/analysis/signal", withDatabase(handleAnalyzeSignal));

  // Owner-visible capability catalogue; read-only and independent of media storage.
  router.get("/v1/capabilities", withDatabase(handleListCapabilities));
  router.get("/v1/improvements/plan", withDatabase(handleGetImprovementPlan));
  router.get("/v1/improvements/proposals", withDatabase(handleListImprovementProposals));
  router.post("/v1/improvements/proposals", withDatabase(handleCreateImprovementProposal));
  router.patch("/v1/improvements/proposals/:proposalId", withDatabase(handleDecideImprovementProposal));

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

  // Server-side Gemini AI configuration & grounded chat runtime
  router.get("/v1/ai/config", withDatabase(handleGetAiConfig));
  router.get("/v1/chat/conversations", withDatabase(handleListConversations));
  router.get("/v1/chat/search", withDatabase(handleSearchChatHistory));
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
  router.get("/v1/creations", withDatabase(handleListCreations));
  router.get("/v1/creations/:creationId", withDatabase(handleGetCreationDetail));
  router.get("/v1/creations/:creationId/download", withDatabase(handleDownloadCreationArtifact));
  router.delete("/v1/creations/:creationId", withDatabase(handleDeleteCreation));
  router.get("/v1/memory/summary", withDatabase(handleMemorySummary));
  router.get("/v1/memory/records", withDatabase(handleListMemoryRecords));
  router.post("/v1/memory/records", withDatabase(handleCreateMemoryRecord));
  router.get("/v1/memory/records/:recordId", withDatabase(handleGetMemoryRecord));
  router.put("/v1/memory/records/:recordId", withDatabase(handleUpdateMemoryRecord));
  router.delete("/v1/memory/records/:recordId", withDatabase(handleDeleteMemoryRecord));

  // Autonomous Storage Manager & Resilience
  router.get("/v1/storage/status", withDatabase(handleStorageStatus));
  router.post("/v1/storage/maintain", withDatabase(handleStorageMaintain));
  router.get("/v1/storage/audit", withDatabase(handleStorageAudit));
  router.post("/v1/storage/files/:fileId/quarantine", withDatabase(handleQuarantineFile));
  router.post("/v1/storage/files/:fileId/restore", withDatabase(handleRestoreFile));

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
};
