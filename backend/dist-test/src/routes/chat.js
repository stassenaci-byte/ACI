import { GeminiProvider } from "../ai/gemini.js";
import { prepareDriveGroundingContext, saveInferenceOutputToDrive, } from "../ai/grounding.js";
import { ProviderError, } from "../ai/provider.js";
import { createChatConversation, createCreationRecord, getChatConversation, insertChatTurn, insertChatTurnSources, listChatConversations, listConversationTurns, listSourcesForTurn, touchChatConversation, } from "../db/chat.js";
import { createCreationWithVersion } from "../db/creations.js";
import { upsertProceduralPolicy } from "../db/knowledge.js";
import { DriveApiError } from "../drive/client.js";
import { DriveAuthExpiredError, OAuthValidationError } from "../drive/oauth.js";
import { getAllowedGeminiModels, getConfiguredGeminiModel, inspectSecretStatus, } from "../env.js";
import { jsonError, jsonOk } from "../http/response.js";
import { readJsonBody, validateModelName } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";
import { buildOwnerR2Key, isR2BucketBound, putOwnerObject, R2AuthorizationError, R2ConfigError, R2StorageError, R2ValidationError, } from "../storage/r2.js";
const DEFAULT_SYSTEM_INSTRUCTION = "You are ACI's personal workspace intelligence engine. Be concise, accurate, and grounded in the user's connected Google Drive sources when provided. Clearly distinguish directly observed content from unparsed binary limitations.";
function mapChatError(err) {
    if (err instanceof ProviderError) {
        const headers = err.options?.retryAfterSeconds !== undefined
            ? { "Retry-After": String(err.options.retryAfterSeconds) }
            : undefined;
        return jsonError(err.httpStatus, err.code, err.message, headers);
    }
    if (err instanceof DriveAuthExpiredError) {
        return jsonError(401, "DRIVE_AUTH_EXPIRED", err.message);
    }
    if (err instanceof DriveApiError) {
        const headers = err.options?.retryAfterSeconds !== undefined
            ? { "Retry-After": String(err.options.retryAfterSeconds) }
            : undefined;
        return jsonError(err.httpStatus, err.code, err.message, headers);
    }
    if (err instanceof OAuthValidationError) {
        return jsonError(400, "DRIVE_SLOT_ERROR", err.message);
    }
    if (err instanceof R2ConfigError ||
        err instanceof R2ValidationError ||
        err instanceof R2AuthorizationError ||
        err instanceof R2StorageError) {
        return jsonError(err.httpStatus, err.code, err.message);
    }
    return null;
}
export async function handleGetAiConfig(ctx) {
    const auth = await requireOwnerSession(ctx.request, ctx.env);
    if (!auth.ok)
        return auth.response;
    return jsonOk({
        provider: "gemini",
        configured: inspectSecretStatus(ctx.env).geminiConfigured,
        default_model: getConfiguredGeminiModel(ctx.env),
        allowed_models: getAllowedGeminiModels(ctx.env),
        streaming_supported: true,
        structured_output_supported: true,
    });
}
export async function handleListConversations(ctx) {
    const auth = await requireOwnerSession(ctx.request, ctx.env);
    if (!auth.ok)
        return auth.response;
    const conversations = await listChatConversations(ctx.env.DB, auth.owner.ownerId);
    return jsonOk({
        conversations: conversations.map((c) => ({
            id: c.id,
            title: c.title,
            default_model: c.default_model,
            created_at: c.created_at,
            updated_at: c.updated_at,
        })),
    });
}
export async function handleGetConversationTurns(ctx) {
    const auth = await requireOwnerSession(ctx.request, ctx.env);
    if (!auth.ok)
        return auth.response;
    const convId = ctx.params.conversationId?.trim();
    if (!convId) {
        return jsonError(400, "INVALID_CONVERSATION_ID", "conversationId is required.");
    }
    const conversation = await getChatConversation(ctx.env.DB, auth.owner.ownerId, convId);
    if (!conversation) {
        return jsonError(404, "CONVERSATION_NOT_FOUND", "Conversation not found.");
    }
    const turns = await listConversationTurns(ctx.env.DB, auth.owner.ownerId, convId, 100);
    const enrichedTurns = await Promise.all(turns.map(async (turn) => {
        const sources = await listSourcesForTurn(ctx.env.DB, auth.owner.ownerId, turn.id);
        return {
            id: turn.id,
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
    }));
    return jsonOk({
        conversation: {
            id: conversation.id,
            title: conversation.title,
            default_model: conversation.default_model,
            created_at: conversation.created_at,
            updated_at: conversation.updated_at,
        },
        turns: enrichedTurns,
    });
}
export async function handleChatTurn(ctx) {
    const auth = await requireOwnerSession(ctx.request, ctx.env);
    if (!auth.ok)
        return auth.response;
    const parsed = await readJsonBody(ctx.request);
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
    let driveContext = null;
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
    const requestedModel = body.model?.trim() || getConfiguredGeminiModel(ctx.env);
    const provider = new GeminiProvider(ctx.env);
    try {
        // 1. Resolve or create conversation
        const now = Date.now();
        let conversation = body.conversation_id?.trim()
            ? await getChatConversation(ctx.env.DB, auth.owner.ownerId, body.conversation_id.trim())
            : null;
        if (body.conversation_id && !conversation) {
            return jsonError(404, "CONVERSATION_NOT_FOUND", "Referenced conversation_id does not exist.");
        }
        const effectiveSystemInstruction = body.system_instruction?.trim() ||
            conversation?.system_instruction ||
            DEFAULT_SYSTEM_INSTRUCTION;
        if (!conversation) {
            conversation = await createChatConversation(ctx.env.DB, {
                id: crypto.randomUUID(),
                ownerId: auth.owner.ownerId,
                title: prompt.slice(0, 80),
                systemInstruction: effectiveSystemInstruction,
                defaultModel: requestedModel,
                now,
            });
        }
        else {
            await touchChatConversation(ctx.env.DB, auth.owner.ownerId, conversation.id, {
                systemInstruction: body.system_instruction?.trim() ?? null,
                defaultModel: requestedModel,
            }, now);
        }
        // 2. Load prior conversation history
        const priorTurns = await listConversationTurns(ctx.env.DB, auth.owner.ownerId, conversation.id, 20);
        const messages = priorTurns.map((t) => ({
            role: t.role,
            parts: [{ type: "text", text: t.content }],
        }));
        // 3. Prepare Drive + local attachment grounding context (clean separation from inference)
        const grounding = await prepareDriveGroundingContext(ctx.env, auth.owner.ownerId, {
            driveContext,
            attachedFileNames: Array.isArray(body.attached_file_names) ? body.attached_file_names : [],
            fetchImpl: ctx.fetchImpl,
        });
        const userParts = [...grounding.contextParts, { type: "text", text: prompt }];
        messages.push({ role: "user", parts: userParts });
        const inferenceReq = {
            model: requestedModel,
            systemInstruction: effectiveSystemInstruction,
            messages,
            temperature: body.temperature ?? undefined,
            maxOutputTokens: body.max_output_tokens ?? undefined,
            responseMimeType: body.response_mode === "json" ? "application/json" : "text/plain",
            responseSchema: body.response_schema ?? undefined,
        };
        // 4a. Streaming SSE response mode
        if (body.stream === true) {
            const userTurnId = crypto.randomUUID();
            await insertChatTurn(ctx.env.DB, {
                id: userTurnId,
                conversationId: conversation.id,
                ownerId: auth.owner.ownerId,
                role: "user",
                content: prompt,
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
            const streamGenerator = provider.stream(inferenceReq, {
                fetchImpl: ctx.fetchImpl,
                signal: ctx.request.signal,
            });
            const sseBody = new ReadableStream({
                async start(controller) {
                    const sendEvent = (eventName, payload) => {
                        controller.enqueue(encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`));
                    };
                    sendEvent("meta", {
                        conversation_id: conversationId,
                        provider: "gemini",
                        model: requestedModel,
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
                    });
                    try {
                        for await (const evt of streamGenerator) {
                            if (evt.type === "delta") {
                                sendEvent("delta", { text: evt.text });
                            }
                            else if (evt.type === "done") {
                                const assistantTurnId = crypto.randomUUID();
                                const doneAt = Date.now();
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
                                sendEvent("done", {
                                    turn_id: assistantTurnId,
                                    conversation_id: conversationId,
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
                                });
                            }
                        }
                    }
                    catch (err) {
                        const message = err instanceof Error ? err.message : "Streaming error";
                        const code = err instanceof ProviderError ? err.code : "AI_STREAM_ERROR";
                        sendEvent("error", { code, message });
                    }
                    finally {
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
        // 4b. Standard non-streaming request-response mode
        const result = await provider.generate(inferenceReq, {
            fetchImpl: ctx.fetchImpl,
            signal: ctx.request.signal,
        });
        const completedAt = Date.now();
        const userTurnId = crypto.randomUUID();
        const assistantTurnId = crypto.randomUUID();
        await insertChatTurn(ctx.env.DB, {
            id: userTurnId,
            conversationId: conversation.id,
            ownerId: auth.owner.ownerId,
            role: "user",
            content: prompt,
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
        await touchChatConversation(ctx.env.DB, auth.owner.ownerId, conversation.id, {}, completedAt);
        // 5. Optional artifact persistence (Creation in R2 + D1 and/or Save to connected Google Drive)
        let savedCreation = null;
        if (body.save_as_creation) {
            const cat = body.save_as_creation.category;
            const validCategory = cat === "code" || cat === "system" || cat === "media" ? cat : "document";
            const creationTitle = body.save_as_creation.title?.trim() || prompt.slice(0, 60);
            const creationId = crypto.randomUUID();
            const extension = validCategory === "code" ? "txt" : body.response_mode === "json" ? "json" : "md";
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
                const contentType = body.response_mode === "json"
                    ? "application/json; charset=utf-8"
                    : validCategory === "document"
                        ? "text/markdown; charset=utf-8"
                        : "text/plain; charset=utf-8";
                let r2Stored = null;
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
                }
                catch (r2Err) {
                    if (r2Err instanceof R2StorageError || r2Err instanceof R2ConfigError) {
                        grounding.warnings.push(`R2 CREATIONS_BUCKET unavailable (${r2Err.code}); saved creation metadata safely in D1.`);
                        await upsertProceduralPolicy(ctx.env.DB, {
                            ownerId: auth.owner.ownerId,
                            title: "Storage Policy: R2 Creation Fallback During Bucket Outage",
                            contentSummary: "CREATIONS_BUCKET write failed during chat generation; preserved creation metadata in D1 without interrupting Gemini or Drive.",
                            now: completedAt,
                        });
                    }
                    else {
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
                }
                else {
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
            else {
                grounding.warnings.push("Optional R2 CREATIONS_BUCKET is not bound; saved creation metadata safely in D1.");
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
        let savedDriveFile = null;
        if (body.save_to_drive && body.save_to_drive.file_name?.trim()) {
            const slotIndex = Number(body.save_to_drive.slot_index);
            const uploaded = await saveInferenceOutputToDrive(ctx.env, auth.owner.ownerId, {
                slotIndex,
                fileName: body.save_to_drive.file_name.trim(),
                content: result.text,
                mimeType: body.save_to_drive.mime_type?.trim() || "text/markdown",
                parentId: body.save_to_drive.parent_id ?? null,
            }, ctx.fetchImpl);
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
        });
    }
    catch (err) {
        const mapped = mapChatError(err);
        if (mapped)
            return mapped;
        throw err;
    }
}
//# sourceMappingURL=chat.js.map