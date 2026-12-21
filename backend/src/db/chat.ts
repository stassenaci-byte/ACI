export interface ChatConversationRow {
  id: string;
  owner_id: string;
  title: string | null;
  system_instruction: string | null;
  default_model: string | null;
  created_at: number;
  updated_at: number;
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
         id, owner_id, title, system_instruction, default_model, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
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
  limit = 30
): Promise<ChatConversationRow[]> {
  const bounded = Math.min(100, Math.max(1, limit));
  const res = await db
    .prepare(
      `SELECT * FROM chat_conversations
       WHERE owner_id = ?
       ORDER BY updated_at DESC
       LIMIT ?`
    )
    .bind(ownerId, bounded)
    .all<ChatConversationRow>();
  return res.results;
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
           default_model = COALESCE(?, default_model),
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
    now?: number;
  }
): Promise<ChatTurnRow> {
  const now = params.now ?? Date.now();
  await db
    .prepare(
      `INSERT INTO chat_turns (
         id, conversation_id, owner_id, role, content, provider, model,
         finish_reason, prompt_tokens, candidates_tokens, total_tokens,
         latency_ms, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
    created_at: now,
  };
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
      `SELECT * FROM (
         SELECT rowid AS _sequence, * FROM chat_turns
         WHERE owner_id = ? AND conversation_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?
       )
       ORDER BY created_at ASC, _sequence ASC`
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
       ORDER BY created_at ASC`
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

export interface ChatSearchResultRow {
  conversation_id: string;
  title: string | null;
  turn_id: string;
  role: "user" | "model";
  content_preview: string;
  matched_at: number;
  match_type: "title" | "message";
}

/**
 * Owner-scoped, case-insensitive phrase search across conversation titles and
 * turn content. Uses instr() rather than LIKE so user wildcards are literal.
 */
export async function searchChatHistory(
  db: D1Database,
  ownerId: string,
  query: string,
  limit = 20
): Promise<ChatSearchResultRow[]> {
  const normalized = query.trim();
  if (normalized.length < 2 || normalized.length > 200) {
    throw new Error("Search query must contain between 2 and 200 characters.");
  }
  const bounded = Math.min(50, Math.max(1, Math.trunc(limit) || 20));
  const res = await db
    .prepare(
      `SELECT
         c.id AS conversation_id,
         c.title AS title,
         t.id AS turn_id,
         t.role AS role,
         substr(t.content, 1, 320) AS content_preview,
         t.created_at AS matched_at,
         CASE
           WHEN instr(lower(COALESCE(c.title, '')), lower(?)) > 0 THEN 'title'
           ELSE 'message'
         END AS match_type
       FROM chat_conversations c
       INNER JOIN chat_turns t
         ON t.conversation_id = c.id AND t.owner_id = c.owner_id
       WHERE c.owner_id = ?
         AND (
           instr(lower(COALESCE(c.title, '')), lower(?)) > 0
           OR instr(lower(t.content), lower(?)) > 0
         )
       ORDER BY t.created_at DESC, t.rowid DESC
       LIMIT ?`
    )
    .bind(normalized, ownerId, normalized, normalized, bounded)
    .all<ChatSearchResultRow>();
  return res.results;
}
