export interface ChatConversationRow {
  id: string;
  owner_id: string;
  title: string | null;
  system_instruction: string | null;
  default_model: string | null;
  archived_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface ChatConversationSummaryRow extends ChatConversationRow {
  turn_count: number;
  last_message_preview: string | null;
}

export interface ChatTurnRow {
  id: string;
  conversation_id: string;
  owner_id: string;
  role: "user" | "model";
  content: string;
  provider: string | null;
  model: string | null;
  finish_reason: string | null;
  prompt_tokens: number | null;
  candidates_tokens: number | null;
  total_tokens: number | null;
  latency_ms: number | null;
  client_message_id: string | null;
  created_at: number;
}

export interface ChatTurnSourceRow {
  id: string;
  turn_id: string;
  owner_id: string;
  source_type: "google_drive" | "staged_attachment" | "knowledge_record";
  drive_slot_index: number | null;
  drive_file_id: string | null;
  file_name: string;
  mime_type: string | null;
  grounding_mode: string;
  excerpt_preview: string | null;
  created_at: number;
}

export interface NewChatTurnSource {
  sourceType: "google_drive" | "staged_attachment" | "knowledge_record";
  driveSlotIndex?: number | null;
  driveFileId?: string | null;
  fileName: string;
  mimeType?: string | null;
  groundingMode: string;
  excerptPreview?: string | null;
}

export async function createChatConversation(
  db: D1Database,
  params: {
    id: string;
    ownerId: string;
    title?: string | null;
    systemInstruction?: string | null;
    defaultModel?: string | null;
    now?: number;
  }
): Promise<ChatConversationRow> {
  const now = params.now ?? Date.now();
  await db
    .prepare(
      `INSERT INTO chat_conversations (
         id, owner_id, title, system_instruction, default_model, archived_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`
    )
    .bind(
      params.id,
      params.ownerId,
      params.title ?? null,
      params.systemInstruction ?? null,
      params.defaultModel ?? null,
      now,
      now
    )
    .run();

  return {
    id: params.id,
    owner_id: params.ownerId,
    title: params.title ?? null,
    system_instruction: params.systemInstruction ?? null,
    default_model: params.defaultModel ?? null,
    archived_at: null,
    created_at: now,
    updated_at: now,
  };
}

export async function getChatConversation(
  db: D1Database,
  ownerId: string,
  conversationId: string
): Promise<ChatConversationRow | null> {
  return db
    .prepare(
      `SELECT * FROM chat_conversations
       WHERE id = ? AND owner_id = ?
       LIMIT 1`
    )
    .bind(conversationId, ownerId)
    .first<ChatConversationRow>();
}

export async function listChatConversations(
  db: D1Database,
  ownerId: string,
  options: number | { query?: string; includeArchived?: boolean; limit?: number } = 30
): Promise<ChatConversationSummaryRow[]> {
  const opts = typeof options === "number" ? { limit: options } : options;
  const bounded = Math.min(100, Math.max(1, opts.limit ?? 30));
  const clauses = ["c.owner_id = ?"];
  const params: unknown[] = [ownerId];

  if (!opts.includeArchived) {
    clauses.push("c.archived_at IS NULL");
  }

  const q = opts.query?.trim();
  if (q) {
    const escaped = q.replace(/[%_\\]/g, "\\$&");
    const like = `%${escaped}%`;
    clauses.push(
      `(COALESCE(c.title, '') LIKE ? ESCAPE '\\' OR EXISTS (
          SELECT 1 FROM chat_turns st
          WHERE st.conversation_id = c.id AND st.owner_id = c.owner_id
            AND st.content LIKE ? ESCAPE '\\'
       ))`
    );
    params.push(like, like);
  }

  params.push(bounded);

  const res = await db
    .prepare(
      `SELECT c.id, c.owner_id, c.title, c.system_instruction, c.default_model,
              c.archived_at, c.created_at, c.updated_at,
              (SELECT COUNT(*) FROM chat_turns t WHERE t.conversation_id = c.id AND t.owner_id = c.owner_id) AS turn_count,
              (SELECT SUBSTR(t.content, 1, 140) FROM chat_turns t
               WHERE t.conversation_id = c.id AND t.owner_id = c.owner_id
               ORDER BY t.created_at DESC, t.rowid DESC LIMIT 1) AS last_message_preview
       FROM chat_conversations c
       WHERE ${clauses.join(" AND ")}
       ORDER BY c.updated_at DESC, c.rowid DESC
       LIMIT ?`
    )
    .bind(...params)
    .all<ChatConversationSummaryRow>();
  return res.results.map((r) => ({
    ...r,
    archived_at: r.archived_at ?? null,
    turn_count: Number(r.turn_count ?? 0),
    last_message_preview: r.last_message_preview ?? null,
  }));
}

export async function updateChatConversationMeta(
  db: D1Database,
  ownerId: string,
  conversationId: string,
  updates: { title?: string | null; archived?: boolean },
  now = Date.now()
): Promise<ChatConversationRow | null> {
  const existing = await getChatConversation(db, ownerId, conversationId);
  if (!existing) return null;

  const nextTitle =
    updates.title !== undefined
      ? updates.title?.trim().slice(0, 120) || existing.title
      : existing.title;
  const nextArchivedAt =
    updates.archived === true
      ? existing.archived_at ?? now
      : updates.archived === false
        ? null
        : existing.archived_at;

  await db
    .prepare(
      `UPDATE chat_conversations
       SET title = ?, archived_at = ?, updated_at = ?
       WHERE id = ? AND owner_id = ?`
    )
    .bind(nextTitle, nextArchivedAt, now, conversationId, ownerId)
    .run();

  return {
    ...existing,
    title: nextTitle,
    archived_at: nextArchivedAt,
    updated_at: now,
  };
}

export async function deleteChatConversation(
  db: D1Database,
  ownerId: string,
  conversationId: string
): Promise<boolean> {
  const res = await db
    .prepare(`DELETE FROM chat_conversations WHERE id = ? AND owner_id = ?`)
    .bind(conversationId, ownerId)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

export async function touchChatConversation(
  db: D1Database,
  ownerId: string,
  conversationId: string,
  updates?: {
    title?: string | null;
    systemInstruction?: string | null;
    defaultModel?: string | null;
  },
  now = Date.now()
): Promise<void> {
  await db
    .prepare(
      `UPDATE chat_conversations
       SET title = COALESCE(?, title),
           system_instruction = COALESCE(?, system_instruction),
           default_model = COALESCE(NULLIF(TRIM(?), ''), default_model),
           updated_at = ?
       WHERE id = ? AND owner_id = ?`
    )
    .bind(
      updates?.title ?? null,
      updates?.systemInstruction ?? null,
      updates?.defaultModel ?? null,
      now,
      conversationId,
      ownerId
    )
    .run();
}

export async function insertChatTurn(
  db: D1Database,
  params: {
    id: string;
    conversationId: string;
    ownerId: string;
    role: "user" | "model";
    content: string;
    provider?: string | null;
    model?: string | null;
    finishReason?: string | null;
    promptTokens?: number | null;
    candidatesTokens?: number | null;
    totalTokens?: number | null;
    latencyMs?: number | null;
    clientMessageId?: string | null;
    now?: number;
  }
): Promise<ChatTurnRow> {
  const now = params.now ?? Date.now();
  const clientMsgId = params.clientMessageId?.trim().slice(0, 128) || null;
  await db
    .prepare(
      `INSERT INTO chat_turns (
         id, conversation_id, owner_id, role, content, provider, model,
         finish_reason, prompt_tokens, candidates_tokens, total_tokens,
         latency_ms, client_message_id, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      params.id,
      params.conversationId,
      params.ownerId,
      params.role,
      params.content,
      params.provider ?? null,
      params.model ?? null,
      params.finishReason ?? null,
      params.promptTokens ?? null,
      params.candidatesTokens ?? null,
      params.totalTokens ?? null,
      params.latencyMs ?? null,
      clientMsgId,
      now
    )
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
    client_message_id: clientMsgId,
    created_at: now,
  };
}

export async function findTurnPairByClientMessageId(
  db: D1Database,
  ownerId: string,
  clientMessageId: string,
  conversationId?: string | null
): Promise<{ userTurn: ChatTurnRow; assistantTurn: ChatTurnRow | null } | null> {
  const cleanId = clientMessageId.trim();
  if (!cleanId) return null;

  const userTurn = conversationId
    ? await db
        .prepare(
          `SELECT id, conversation_id, owner_id, role, content, provider, model,
                  finish_reason, prompt_tokens, candidates_tokens, total_tokens,
                  latency_ms, client_message_id, created_at
           FROM chat_turns
           WHERE owner_id = ? AND conversation_id = ? AND client_message_id = ? AND role = 'user'
           LIMIT 1`
        )
        .bind(ownerId, conversationId, cleanId)
        .first<ChatTurnRow>()
    : await db
        .prepare(
          `SELECT id, conversation_id, owner_id, role, content, provider, model,
                  finish_reason, prompt_tokens, candidates_tokens, total_tokens,
                  latency_ms, client_message_id, created_at
           FROM chat_turns
           WHERE owner_id = ? AND client_message_id = ? AND role = 'user'
           ORDER BY created_at DESC, rowid DESC
           LIMIT 1`
        )
        .bind(ownerId, cleanId)
        .first<ChatTurnRow>();

  if (!userTurn) return null;

  const assistantTurn = await db
    .prepare(
      `SELECT id, conversation_id, owner_id, role, content, provider, model,
              finish_reason, prompt_tokens, candidates_tokens, total_tokens,
              latency_ms, client_message_id, created_at
       FROM chat_turns
       WHERE owner_id = ? AND conversation_id = ? AND role = 'model'
         AND (created_at > ? OR (created_at = ?))
       ORDER BY created_at ASC, rowid ASC
       LIMIT 1`
    )
    .bind(ownerId, userTurn.conversation_id, userTurn.created_at, userTurn.created_at)
    .first<ChatTurnRow>();

  return { userTurn, assistantTurn: assistantTurn ?? null };
}

export async function listConversationTurns(
  db: D1Database,
  ownerId: string,
  conversationId: string,
  limit = 40
): Promise<ChatTurnRow[]> {
  const bounded = Math.min(100, Math.max(1, limit));
  const res = await db
    .prepare(
      `SELECT id, conversation_id, owner_id, role, content, provider, model,
              finish_reason, prompt_tokens, candidates_tokens, total_tokens,
              latency_ms, client_message_id, created_at
       FROM (
         SELECT id, conversation_id, owner_id, role, content, provider, model,
                finish_reason, prompt_tokens, candidates_tokens, total_tokens,
                latency_ms, client_message_id, created_at, rowid AS _turn_rowid
         FROM chat_turns
         WHERE owner_id = ? AND conversation_id = ?
         ORDER BY created_at DESC,
                  CASE WHEN role = 'model' THEN 0 ELSE 1 END ASC,
                  rowid DESC
         LIMIT ?
       )
       ORDER BY created_at ASC,
                CASE WHEN role = 'user' THEN 0 ELSE 1 END ASC,
                _turn_rowid ASC`
    )
    .bind(ownerId, conversationId, bounded)
    .all<ChatTurnRow>();
  return res.results;
}

export async function insertChatTurnSources(
  db: D1Database,
  params: {
    turnId: string;
    ownerId: string;
    sources: NewChatTurnSource[];
    now?: number;
  }
): Promise<ChatTurnSourceRow[]> {
  const now = params.now ?? Date.now();
  const inserted: ChatTurnSourceRow[] = [];

  for (const src of params.sources) {
    const id = crypto.randomUUID();
    await db
      .prepare(
        `INSERT INTO chat_turn_sources (
           id, turn_id, owner_id, source_type, drive_slot_index, drive_file_id,
           file_name, mime_type, grounding_mode, excerpt_preview, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        params.turnId,
        params.ownerId,
        src.sourceType,
        src.driveSlotIndex ?? null,
        src.driveFileId ?? null,
        src.fileName,
        src.mimeType ?? null,
        src.groundingMode,
        src.excerptPreview ?? null,
        now
      )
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

export async function listSourcesForTurn(
  db: D1Database,
  ownerId: string,
  turnId: string
): Promise<ChatTurnSourceRow[]> {
  const res = await db
    .prepare(
      `SELECT * FROM chat_turn_sources
       WHERE owner_id = ? AND turn_id = ?
       ORDER BY created_at ASC, rowid ASC`
    )
    .bind(ownerId, turnId)
    .all<ChatTurnSourceRow>();
  return res.results;
}

export async function createCreationRecord(
  db: D1Database,
  params: {
    ownerId: string;
    title: string;
    category: "document" | "code" | "system" | "media";
    summary: string;
    now?: number;
  }
): Promise<{ id: string; title: string; category: string; updatedAt: number }> {
  const id = crypto.randomUUID();
  const now = params.now ?? Date.now();
  await db
    .prepare(
      `INSERT INTO creations (
         id, owner_id, title, category, summary, current_version, r2_bucket, r2_key, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 1, NULL, NULL, ?, ?)`
    )
    .bind(
      id,
      params.ownerId,
      params.title.slice(0, 200),
      params.category,
      params.summary.slice(0, 1200),
      now,
      now
    )
    .run();

  return {
    id,
    title: params.title.slice(0, 200),
    category: params.category,
    updatedAt: now,
  };
}
