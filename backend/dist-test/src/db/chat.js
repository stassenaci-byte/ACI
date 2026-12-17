export async function createChatConversation(db, params) {
    const now = params.now ?? Date.now();
    await db
        .prepare(`INSERT INTO chat_conversations (
         id, owner_id, title, system_instruction, default_model, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .bind(params.id, params.ownerId, params.title ?? null, params.systemInstruction ?? null, params.defaultModel ?? null, now, now)
        .run();
    return {
        id: params.id,
        owner_id: params.ownerId,
        title: params.title ?? null,
        system_instruction: params.systemInstruction ?? null,
        default_model: params.defaultModel ?? null,
        created_at: now,
        updated_at: now,
    };
}
export async function getChatConversation(db, ownerId, conversationId) {
    return db
        .prepare(`SELECT * FROM chat_conversations
       WHERE id = ? AND owner_id = ?
       LIMIT 1`)
        .bind(conversationId, ownerId)
        .first();
}
export async function listChatConversations(db, ownerId, limit = 30) {
    const bounded = Math.min(100, Math.max(1, limit));
    const res = await db
        .prepare(`SELECT * FROM chat_conversations
       WHERE owner_id = ?
       ORDER BY updated_at DESC
       LIMIT ?`)
        .bind(ownerId, bounded)
        .all();
    return res.results;
}
export async function touchChatConversation(db, ownerId, conversationId, updates, now = Date.now()) {
    await db
        .prepare(`UPDATE chat_conversations
       SET title = COALESCE(?, title),
           system_instruction = COALESCE(?, system_instruction),
           default_model = COALESCE(?, default_model),
           updated_at = ?
       WHERE id = ? AND owner_id = ?`)
        .bind(updates?.title ?? null, updates?.systemInstruction ?? null, updates?.defaultModel ?? null, now, conversationId, ownerId)
        .run();
}
export async function insertChatTurn(db, params) {
    const now = params.now ?? Date.now();
    await db
        .prepare(`INSERT INTO chat_turns (
         id, conversation_id, owner_id, role, content, provider, model,
         finish_reason, prompt_tokens, candidates_tokens, total_tokens,
         latency_ms, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(params.id, params.conversationId, params.ownerId, params.role, params.content, params.provider ?? null, params.model ?? null, params.finishReason ?? null, params.promptTokens ?? null, params.candidatesTokens ?? null, params.totalTokens ?? null, params.latencyMs ?? null, now)
        .run();
    return {
        id: params.id,
        conversation_id: params.conversationId,
        owner_id: params.ownerId,
        role: params.role,
        content: params.content,
        provider: params.provider ?? null,
        model: params.model ?? null,
        finish_reason: params.finishReason ?? null,
        prompt_tokens: params.promptTokens ?? null,
        candidates_tokens: params.candidatesTokens ?? null,
        total_tokens: params.totalTokens ?? null,
        latency_ms: params.latencyMs ?? null,
        created_at: now,
    };
}
export async function listConversationTurns(db, ownerId, conversationId, limit = 40) {
    const bounded = Math.min(100, Math.max(1, limit));
    const res = await db
        .prepare(`SELECT * FROM (
         SELECT * FROM chat_turns
         WHERE owner_id = ? AND conversation_id = ?
         ORDER BY created_at DESC
         LIMIT ?
       )
       ORDER BY created_at ASC`)
        .bind(ownerId, conversationId, bounded)
        .all();
    return res.results;
}
export async function insertChatTurnSources(db, params) {
    const now = params.now ?? Date.now();
    const inserted = [];
    for (const src of params.sources) {
        const id = crypto.randomUUID();
        await db
            .prepare(`INSERT INTO chat_turn_sources (
           id, turn_id, owner_id, source_type, drive_slot_index, drive_file_id,
           file_name, mime_type, grounding_mode, excerpt_preview, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .bind(id, params.turnId, params.ownerId, src.sourceType, src.driveSlotIndex ?? null, src.driveFileId ?? null, src.fileName, src.mimeType ?? null, src.groundingMode, src.excerptPreview ?? null, now)
            .run();
        inserted.push({
            id,
            turn_id: params.turnId,
            owner_id: params.ownerId,
            source_type: src.sourceType,
            drive_slot_index: src.driveSlotIndex ?? null,
            drive_file_id: src.driveFileId ?? null,
            file_name: src.fileName,
            mime_type: src.mimeType ?? null,
            grounding_mode: src.groundingMode,
            excerpt_preview: src.excerptPreview ?? null,
            created_at: now,
        });
    }
    return inserted;
}
export async function listSourcesForTurn(db, ownerId, turnId) {
    const res = await db
        .prepare(`SELECT * FROM chat_turn_sources
       WHERE owner_id = ? AND turn_id = ?
       ORDER BY created_at ASC`)
        .bind(ownerId, turnId)
        .all();
    return res.results;
}
export async function createCreationRecord(db, params) {
    const id = crypto.randomUUID();
    const now = params.now ?? Date.now();
    await db
        .prepare(`INSERT INTO creations (
         id, owner_id, title, category, summary, current_version, r2_bucket, r2_key, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 1, NULL, NULL, ?, ?)`)
        .bind(id, params.ownerId, params.title.slice(0, 200), params.category, params.summary.slice(0, 1200), now, now)
        .run();
    return {
        id,
        title: params.title.slice(0, 200),
        category: params.category,
        updatedAt: now,
    };
}
//# sourceMappingURL=chat.js.map