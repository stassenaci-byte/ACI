import type { Env } from "../env.js";
import type { NewChatTurnSource } from "../db/chat.js";
import {
  listDriveFiles,
  uploadDriveFileMultipart,
  type DriveRemoteFile,
} from "../drive/client.js";
import { ingestDriveFileForProcessing } from "../drive/ingestion.js";
import type { InferencePart } from "./provider.js";
import { prepareUploadedFileGrounding } from "./uploaded-file-grounding.js";

export interface DriveGroundingInput {
  slotIndex: number;
  fileIds?: string[];
  searchQuery?: string | null;
  maxFiles?: number;
  includeMultimodal?: boolean;
}

export interface PreparedGroundingContext {
  contextParts: InferencePart[];
  sources: NewChatTurnSource[];
  warnings: string[];
}

export async function prepareDriveGroundingContext(
  env: Env,
  ownerId: string,
  options: {
    driveContext?: DriveGroundingInput | null;
    attachedFileNames?: string[];
    uploadedFileIds?: string[];
    fetchImpl?: typeof fetch;
  }
): Promise<PreparedGroundingContext> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const contextParts: InferencePart[] = [];
  const sources: NewChatTurnSource[] = [];
  const warnings: string[] = [];

  if (options.driveContext) {
    const dc = options.driveContext;
    const maxFiles = Math.min(5, Math.max(1, dc.maxFiles ?? 3));
    const targetFileIds: string[] = Array.isArray(dc.fileIds)
      ? dc.fileIds.map((id) => id.trim()).filter((id) => id.length > 0).slice(0, maxFiles)
      : [];

    if (targetFileIds.length === 0 && dc.searchQuery && dc.searchQuery.trim().length > 0) {
      const searchResult = await listDriveFiles(env, ownerId, dc.slotIndex, {
        query: dc.searchQuery.trim(),
        pageSize: maxFiles,
        fetchImpl,
      });
      for (const f of searchResult.files) {
        if (!f.isFolder && targetFileIds.length < maxFiles) {
          targetFileIds.push(f.id);
        }
      }
      if (targetFileIds.length === 0) {
        warnings.push(
          `No matching Drive files found in slot DRV-0${dc.slotIndex} for query "${dc.searchQuery.trim()}".`
        );
      }
    }

    const textBlocks: string[] = [];
    for (let i = 0; i < targetFileIds.length; i++) {
      const fileId = targetFileIds[i]!;
      const ingested = await ingestDriveFileForProcessing(env, ownerId, dc.slotIndex, fileId, {
        includeMultimodalInline: dc.includeMultimodal !== false,
        fetchImpl,
        persistKnowledge: false,
      });

      const sourceHeader = `[Drive Source #${i + 1} | slot=DRV-0${dc.slotIndex} | file_id=${
        ingested.fileId
      } | name="${ingested.fileName}" | mime=${ingested.mimeType} | category=${
        ingested.contentCategory
      } | extraction=${ingested.extractionStatus}]`;

      if (ingested.extractedText) {
        textBlocks.push(`${sourceHeader}\n${ingested.extractedText}`);
      } else {
        textBlocks.push(
          `${sourceHeader}\nMetadata only. Limitations: ${
            ingested.limitationsNote ?? "Binary file without plain-text extraction."
          }`
        );
      }

      if (ingested.inlineMultimodal) {
        contextParts.push({
          type: "inline_binary",
          mimeType: ingested.inlineMultimodal.mimeType,
          dataBase64: ingested.inlineMultimodal.dataBase64,
        });
      }

      if (ingested.limitationsNote) {
        warnings.push(`${ingested.fileName}: ${ingested.limitationsNote}`);
      }

      sources.push({
        sourceType: "google_drive",
        driveSlotIndex: dc.slotIndex,
        driveFileId: ingested.fileId,
        fileName: ingested.fileName,
        mimeType: ingested.mimeType,
        groundingMode: ingested.extractionStatus,
        excerptPreview: ingested.textExcerpt ?? ingested.limitationsNote ?? null,
      });
    }

    if (textBlocks.length > 0) {
      contextParts.unshift({
        type: "text",
        text:
          "Connected Google Drive context (cite exact file names and file IDs when referencing these documents; never fabricate unread content when extraction limitations are noted):\n\n" +
          textBlocks.join("\n\n---\n\n"),
      });
    }
  }

  if (options.uploadedFileIds?.length) {
    const uploaded = await prepareUploadedFileGrounding(env, ownerId, options.uploadedFileIds);
    contextParts.push(...uploaded.contextParts);
    sources.push(...uploaded.sources);
    warnings.push(...uploaded.warnings);
  }

  for (const name of options.attachedFileNames ?? []) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    sources.push({
      sourceType: "staged_attachment",
      fileName: trimmed,
      groundingMode: "staged_reference",
      excerptPreview: "Attached from local workspace staging",
    });
  }

  return {
    contextParts,
    sources,
    warnings,
  };
}

export async function saveInferenceOutputToDrive(
  env: Env,
  ownerId: string,
  params: {
    slotIndex: number;
    fileName: string;
    content: string;
    mimeType?: string;
    parentId?: string | null;
  },
  fetchImpl: typeof fetch = fetch
): Promise<DriveRemoteFile> {
  const bytes = new TextEncoder().encode(params.content);
  return uploadDriveFileMultipart(
    env,
    ownerId,
    params.slotIndex,
    {
      fileName: params.fileName,
      mimeType: params.mimeType ?? "text/markdown",
      bytes,
      parentId: params.parentId ?? null,
      description: "Generated by ACI via Gemini & saved by owner",
    },
    fetchImpl
  );
}
