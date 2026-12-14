import { jsonError, jsonOk } from "./http/response.js";
import { Router } from "./http/router.js";
import { handleOwnerBootstrap, handleOwnerLogin, handleOwnerLogout, handleOwnerSessionStatus, } from "./routes/auth.js";
import { handleChatTurn } from "./routes/chat.js";
import { handleListCreations } from "./routes/creations.js";
import { handleDriveOAuthCallbackRoute, handleListDriveSlots, handleRefreshDriveSlot, handleStartDriveOAuth, } from "./routes/drive.js";
import { handleListFiles, handlePresignUpload } from "./routes/files.js";
import { handleHealthCheck } from "./routes/health.js";
import { handleGetJobDetail, handleListJobs } from "./routes/jobs.js";
import { handleMemorySummary } from "./routes/memory.js";
function withDatabase(handler) {
    return async (ctx) => {
        if (!ctx.env.DB || typeof ctx.env.DB.prepare !== "function") {
            return jsonError(503, "D1_NOT_CONFIGURED", "D1 database binding (DB) is not attached yet. Create aci-core-db and enable bindings in wrangler.storage.toml.");
        }
        return handler(ctx);
    };
}
export function createWorkerRouter() {
    const router = new Router();
    // Root discovery & public health probe
    router.get("/", async (ctx) => jsonOk({
        service: "aci",
        version: ctx.env.ACI_VERSION ?? "0.1.0",
        health_endpoint: "/v1/health",
    }));
    router.get("/v1/health", handleHealthCheck);
    // Single-owner account bootstrap & session auth
    router.post("/v1/owner/bootstrap", withDatabase(handleOwnerBootstrap));
    router.post("/v1/owner/login", withDatabase(handleOwnerLogin));
    router.get("/v1/owner/session", withDatabase(handleOwnerSessionStatus));
    router.post("/v1/owner/logout", withDatabase(handleOwnerLogout));
    // Five-slot Google Drive OAuth & non-destructive read-only status
    router.get("/v1/drive/slots", withDatabase(handleListDriveSlots));
    router.post("/v1/drive/slots/:slotIndex/oauth/start", withDatabase(handleStartDriveOAuth));
    router.get("/v1/drive/oauth/callback", withDatabase(handleDriveOAuthCallbackRoute));
    router.post("/v1/drive/slots/:slotIndex/refresh", withDatabase(handleRefreshDriveSlot));
    // Files, Jobs, Creations, Knowledge Memory & Chat (explicit 501 where not implemented)
    router.get("/v1/files", withDatabase(handleListFiles));
    router.post("/v1/files/presign", withDatabase(handlePresignUpload));
    router.get("/v1/jobs", withDatabase(handleListJobs));
    router.get("/v1/jobs/:jobId", withDatabase(handleGetJobDetail));
    router.get("/v1/creations", withDatabase(handleListCreations));
    router.get("/v1/memory/summary", withDatabase(handleMemorySummary));
    router.post("/v1/chat/turns", withDatabase(handleChatTurn));
    return router;
}
export async function handleWorkerRequest(request, env, fetchImpl = fetch) {
    try {
        const router = createWorkerRouter();
        return await router.handle(request, env, fetchImpl);
    }
    catch (err) {
        console.error("Unhandled ACI Worker error:", err instanceof Error ? err.message : "unknown");
        return jsonError(500, "INTERNAL_ERROR", "An internal server error occurred.");
    }
}
export default {
    async fetch(request, env) {
        return handleWorkerRequest(request, env);
    },
};
//# sourceMappingURL=index.js.map