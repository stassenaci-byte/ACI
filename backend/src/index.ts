import type { Env } from "./env.js";
import { jsonError } from "./http/response.js";
import { Router } from "./http/router.js";
import {
  handleOwnerBootstrap,
  handleOwnerLogin,
  handleOwnerLogout,
  handleOwnerSessionStatus,
} from "./routes/auth.js";
import { handleChatTurn } from "./routes/chat.js";
import { handleListCreations } from "./routes/creations.js";
import {
  handleDriveOAuthCallbackRoute,
  handleListDriveSlots,
  handleRefreshDriveSlot,
  handleStartDriveOAuth,
} from "./routes/drive.js";
import { handleListFiles, handlePresignUpload } from "./routes/files.js";
import { handleHealthCheck } from "./routes/health.js";
import { handleGetJobDetail, handleListJobs } from "./routes/jobs.js";
import { handleMemorySummary } from "./routes/memory.js";

export function createWorkerRouter(): Router {
  const router = new Router();

  // Public health probe
  router.get("/v1/health", handleHealthCheck);

  // Single-owner account bootstrap & session auth
  router.post("/v1/owner/bootstrap", handleOwnerBootstrap);
  router.post("/v1/owner/login", handleOwnerLogin);
  router.get("/v1/owner/session", handleOwnerSessionStatus);
  router.post("/v1/owner/logout", handleOwnerLogout);

  // Five-slot Google Drive OAuth & non-destructive read-only status
  router.get("/v1/drive/slots", handleListDriveSlots);
  router.post("/v1/drive/slots/:slotIndex/oauth/start", handleStartDriveOAuth);
  router.get("/v1/drive/oauth/callback", handleDriveOAuthCallbackRoute);
  router.post("/v1/drive/slots/:slotIndex/refresh", handleRefreshDriveSlot);

  // Files, Jobs, Creations, Knowledge Memory & Chat (explicit 501 where not implemented)
  router.get("/v1/files", handleListFiles);
  router.post("/v1/files/presign", handlePresignUpload);
  router.get("/v1/jobs", handleListJobs);
  router.get("/v1/jobs/:jobId", handleGetJobDetail);
  router.get("/v1/creations", handleListCreations);
  router.get("/v1/memory/summary", handleMemorySummary);
  router.post("/v1/chat/turns", handleChatTurn);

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
