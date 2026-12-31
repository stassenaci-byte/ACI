import {
  type ComposioSyncStatus,
  createSyncRun,
  recalculateToolkitToolsCount,
  updateSyncRun,
  upsertTool,
  upsertToolkit,
} from "../db/composio.js";
import { type Env, inspectComposioConfig } from "../env.js";
import {
  ComposioClient,
  ComposioClientError,
  type FetchLike,
  redactComposioSecret,
} from "../integrations/composio-client.js";

export type ComposioSyncScope = "full" | "toolkits" | "tools" | "toolkit";

export interface ComposioSyncOptions {
  scope?: ComposioSyncScope;
  toolkitSlug?: string;
  includeTools?: boolean;
  maxPages?: number;
  pageLimit?: number;
  startCursor?: string | null;
  fetchImpl?: FetchLike;
}

export interface ComposioSyncResult {
  sync_run_id: string;
  scope: ComposioSyncScope;
  status: ComposioSyncStatus;
  complete: boolean;
  next_cursor: string | null;
  toolkits_discovered: number;
  toolkits_stored: number;
  toolkits_updated: number;
  toolkits_skipped: number;
  actions_discovered: number;
  actions_stored: number;
  actions_updated: number;
  actions_skipped: number;
  pages_processed: number;
  error_count: number;
  errors: string[];
  note: string;
}

interface EncodedCursor {
  phase: "toolkits" | "tools";
  cursor: string | null;
}

function decodeStartCursor(
  raw: string | null | undefined,
  defaultPhase: "toolkits" | "tools"
): EncodedCursor {
  if (!raw || !raw.trim()) {
    return { phase: defaultPhase, cursor: null };
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as { phase?: unknown; cursor?: unknown };
      if (parsed.phase === "toolkits" || parsed.phase === "tools") {
        return {
          phase: parsed.phase,
          cursor: typeof parsed.cursor === "string" && parsed.cursor.trim() ? parsed.cursor.trim() : null,
        };
      }
    } catch {
      // Fall back to opaque cursor string.
    }
  }
  return { phase: defaultPhase, cursor: trimmed };
}

function encodeCursor(phase: "toolkits" | "tools", cursor: string | null): string {
  return JSON.stringify({ phase, cursor });
}

export async function syncComposioCatalog(
  env: Env,
  ownerId: string,
  options: ComposioSyncOptions = {}
): Promise<ComposioSyncResult> {
  const config = inspectComposioConfig(env);
  const scope: ComposioSyncScope = options.scope ?? (options.toolkitSlug ? "toolkit" : "full");
  const includeTools =
    scope === "tools" || scope === "toolkit" || (scope === "full" && options.includeTools !== false);
  const includeToolkits = scope === "toolkits" || scope === "full";
  const maxPages = Math.min(200, Math.max(1, options.maxPages ?? config.defaultSyncMaxPages));
  const pageLimit = Math.min(100, Math.max(1, options.pageLimit ?? 50));

  const run = await createSyncRun(
    env.DB,
    ownerId,
    options.toolkitSlug ? `${scope}:${options.toolkitSlug.toLowerCase()}` : scope
  );

  let toolkitsDiscovered = 0;
  let toolkitsStored = 0;
  let toolkitsUpdated = 0;
  let toolkitsSkipped = 0;
  let actionsDiscovered = 0;
  let actionsStored = 0;
  let actionsUpdated = 0;
  let actionsSkipped = 0;
  let pagesProcessed = 0;
  const errors: string[] = [];
  let nextCursorOut: string | null = null;
  let reachedLimit = false;
  let fatalError = false;
  const touchedToolkits = new Set<string>();

  if (!config.configured) {
    const message = "COMPOSIO_API_KEY is not configured on this Worker.";
    errors.push(message);
    await updateSyncRun(env.DB, run.id, {
      status: "failed",
      nextCursor: null,
      toolkitsDiscovered: 0,
      toolkitsStored: 0,
      toolkitsUpdated: 0,
      actionsDiscovered: 0,
      actionsStored: 0,
      actionsUpdated: 0,
      actionsSkipped: 0,
      pagesProcessed: 0,
      errors,
      finishedAt: new Date().toISOString(),
    });
    return {
      sync_run_id: run.id,
      scope,
      status: "failed",
      complete: false,
      next_cursor: null,
      toolkits_discovered: 0,
      toolkits_stored: 0,
      toolkits_updated: 0,
      toolkits_skipped: 0,
      actions_discovered: 0,
      actions_stored: 0,
      actions_updated: 0,
      actions_skipped: 0,
      pages_processed: 0,
      error_count: 1,
      errors,
      note: message,
    };
  }

  let client: ComposioClient;
  try {
    client = ComposioClient.fromEnv(env, { fetchImpl: options.fetchImpl });
  } catch (err) {
    const msg = redactComposioSecret(
      err instanceof Error ? err.message : String(err),
      env.COMPOSIO_API_KEY
    );
    errors.push(msg);
    await updateSyncRun(env.DB, run.id, {
      status: "failed",
      nextCursor: null,
      toolkitsDiscovered: 0,
      toolkitsStored: 0,
      toolkitsUpdated: 0,
      actionsDiscovered: 0,
      actionsStored: 0,
      actionsUpdated: 0,
      actionsSkipped: 0,
      pagesProcessed: 0,
      errors,
      finishedAt: new Date().toISOString(),
    });
    return {
      sync_run_id: run.id,
      scope,
      status: "failed",
      complete: false,
      next_cursor: null,
      toolkits_discovered: 0,
      toolkits_stored: 0,
      toolkits_updated: 0,
      toolkits_skipped: 0,
      actions_discovered: 0,
      actions_stored: 0,
      actions_updated: 0,
      actions_skipped: 0,
      pages_processed: 0,
      error_count: errors.length,
      errors,
      note: msg,
    };
  }

  const initialCursor = decodeStartCursor(
    options.startCursor,
    includeToolkits ? "toolkits" : "tools"
  );

  // Phase 1: Toolkits pagination (NEVER writes connected accounts).
  if (includeToolkits && initialCursor.phase === "toolkits") {
    let cursor: string | null = initialCursor.cursor;
    const seenCursors = new Set<string>();
    if (cursor) seenCursors.add(cursor);

    while (pagesProcessed < maxPages) {
      try {
        const page = await client.listToolkits({ cursor, limit: pageLimit });
        pagesProcessed += 1;
        toolkitsDiscovered += page.items.length;

        for (const toolkit of page.items) {
          try {
            const outcome = await upsertToolkit(env.DB, toolkit);
            if (outcome === "inserted") toolkitsStored += 1;
            else if (outcome === "updated") toolkitsUpdated += 1;
            else toolkitsSkipped += 1;
          } catch (dbErr) {
            const msg = redactComposioSecret(
              `Failed storing toolkit '${toolkit.slug}': ${dbErr instanceof Error ? dbErr.message : String(dbErr)}`,
              env.COMPOSIO_API_KEY
            );
            errors.push(msg);
          }
        }

        if (!page.nextCursor) {
          cursor = null;
          break;
        }
        if (seenCursors.has(page.nextCursor)) {
          errors.push("Repeated toolkit pagination cursor detected; stopping to prevent an infinite loop.");
          fatalError = true;
          nextCursorOut = null;
          break;
        }
        seenCursors.add(page.nextCursor);
        cursor = page.nextCursor;

        if (pagesProcessed >= maxPages) {
          reachedLimit = true;
          nextCursorOut = encodeCursor("toolkits", cursor);
          break;
        }
      } catch (err) {
        const detail =
          err instanceof ComposioClientError
            ? `[${err.code}] ${err.message}`
            : err instanceof Error
              ? err.message
              : String(err);
        errors.push(redactComposioSecret(`Toolkits sync stopped: ${detail}`, env.COMPOSIO_API_KEY));
        fatalError = true;
        if (cursor) {
          nextCursorOut = encodeCursor("toolkits", cursor);
        }
        break;
      }
    }

    if (!reachedLimit && !fatalError && includeTools && pagesProcessed >= maxPages) {
      reachedLimit = true;
      nextCursorOut = encodeCursor("tools", null);
    }
  }

  // Phase 2: Tools pagination (NEVER writes connected accounts).
  if (includeTools && !reachedLimit && !fatalError) {
    let cursor: string | null = initialCursor.phase === "tools" ? initialCursor.cursor : null;
    const seenCursors = new Set<string>();
    if (cursor) seenCursors.add(cursor);

    while (pagesProcessed < maxPages) {
      try {
        const page = await client.listTools({
          toolkitSlug: options.toolkitSlug?.trim().toLowerCase() || undefined,
          cursor,
          limit: pageLimit,
        });
        pagesProcessed += 1;
        actionsDiscovered += page.items.length;

        for (const tool of page.items) {
          try {
            const outcome = await upsertTool(env.DB, tool);
            touchedToolkits.add(tool.toolkitSlug);
            if (outcome === "inserted") actionsStored += 1;
            else if (outcome === "updated") actionsUpdated += 1;
            else actionsSkipped += 1;
          } catch (dbErr) {
            const msg = redactComposioSecret(
              `Failed storing action '${tool.slug}': ${dbErr instanceof Error ? dbErr.message : String(dbErr)}`,
              env.COMPOSIO_API_KEY
            );
            errors.push(msg);
          }
        }

        if (!page.nextCursor) {
          cursor = null;
          break;
        }
        if (seenCursors.has(page.nextCursor)) {
          errors.push("Repeated tools pagination cursor detected; stopping to prevent an infinite loop.");
          fatalError = true;
          nextCursorOut = null;
          break;
        }
        seenCursors.add(page.nextCursor);
        cursor = page.nextCursor;

        if (pagesProcessed >= maxPages) {
          reachedLimit = true;
          nextCursorOut = encodeCursor("tools", cursor);
          break;
        }
      } catch (err) {
        const detail =
          err instanceof ComposioClientError
            ? `[${err.code}] ${err.message}`
            : err instanceof Error
              ? err.message
              : String(err);
        errors.push(redactComposioSecret(`Actions sync stopped: ${detail}`, env.COMPOSIO_API_KEY));
        fatalError = true;
        if (cursor) {
          nextCursorOut = encodeCursor("tools", cursor);
        }
        break;
      }
    }
  }

  for (const toolkitSlug of touchedToolkits) {
    try {
      await recalculateToolkitToolsCount(env.DB, toolkitSlug);
    } catch {
      // Non-fatal count refresh.
    }
  }

  const totalProcessed = toolkitsDiscovered + actionsDiscovered;
  let status: ComposioSyncStatus;
  if (!fatalError && !reachedLimit && errors.length === 0) {
    status = "complete";
  } else if (totalProcessed === 0 && errors.length > 0) {
    status = "failed";
  } else {
    status = "partial";
  }

  const finishedAt = new Date().toISOString();
  await updateSyncRun(env.DB, run.id, {
    status,
    nextCursor: nextCursorOut,
    toolkitsDiscovered,
    toolkitsStored,
    toolkitsUpdated,
    actionsDiscovered,
    actionsStored,
    actionsUpdated,
    actionsSkipped,
    pagesProcessed,
    errors,
    finishedAt,
  });

  const note =
    status === "complete"
      ? "Catalogue sync completed cleanly. No external accounts were connected or modified."
      : status === "partial"
        ? nextCursorOut
          ? "Partial sync saved. Resume with next_cursor to continue indexing remaining pages."
          : "Partial sync saved with errors; review errors before retrying."
        : "Catalogue sync failed; existing indexed data was preserved.";

  return {
    sync_run_id: run.id,
    scope,
    status,
    complete: status === "complete",
    next_cursor: nextCursorOut,
    toolkits_discovered: toolkitsDiscovered,
    toolkits_stored: toolkitsStored,
    toolkits_updated: toolkitsUpdated,
    toolkits_skipped: toolkitsSkipped,
    actions_discovered: actionsDiscovered,
    actions_stored: actionsStored,
    actions_updated: actionsUpdated,
    actions_skipped: actionsSkipped,
    pages_processed: pagesProcessed,
    error_count: errors.length,
    errors: errors.slice(0, 25),
    note,
  };
}
