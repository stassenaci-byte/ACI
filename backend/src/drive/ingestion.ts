import type { Env } from "../env.js";
import { upsertDriveFileContentIndex, upsertDriveIndexedFile } from "../db/drive.js";
import { sha256Hex, toBase64 } from "../security/crypto.js";
import { downloadDriveFileContent, type DriveRemoteFile } from "./client.js";
import {
  extractOfficeOpenXmlText,
  extractReadableTextSnippetsFromZip,
  parseZipCentralDirectoryEntries,
} from "./office-zip-extract.js";

export type FileContentCategory =
  | "text_markdown"
  | "source_code"
  | "pdf_office"
  | "image"
  | "audio"
  | "video"
  | "zip_archive"
  | "app_package"
  | "folder"
  | "binary_other";

export type ExtractionStatus =
  | "extracted_text"
  | "multimodal_ready"
  | "manifest_inspected"
  | "metadata_only"
  | "failed";

export interface ArchiveEntrySummary {
  name: string;
  compressedSize: number;
  uncompressedSize: number;
  compressionMethod: number;
}

export interface FileIngestionResult {
  fileId: string;
  slotIndex: number;
  fileName: string;
  mimeType: string;
  contentCategory: FileContentCategory;
  sizeBytes: number;
  sha256Hex: string | null;
  acquisitionStatus: "downloaded" | "exported" | "skipped_too_large" | "metadata_only";
  extractionStatus: ExtractionStatus;
  indexingStatus: "indexed_in_d1" | "metadata_only";
  intelligenceStatus: "ready_for_gemini_text" | "ready_for_gemini_multimodal" | "metadata_context_only";
  extractedText: string | null;
  textExcerpt: string | null;
  lineCount: number | null;
  archiveEntries: ArchiveEntrySummary[];
  inlineMultimodal: {
    mimeType: string;
    dataBase64: string;
  } | null;
  limitationsNote: string | null;
}

const SOURCE_CODE_EXTENSIONS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs",
  ".kt", ".kts", ".java", ".py", ".rb", ".go", ".rs",
  ".c", ".cc", ".cpp", ".h", ".hpp", ".cs", ".swift",
  ".sql", ".xml", ".yaml", ".yml", ".toml", ".ini", ".sh", ".gradle",
  ".html", ".css", ".scss",
]);

const TEXT_EXTENSIONS = new Set([".txt", ".md", ".markdown", ".json", ".csv", ".log", ".env.example"]);

function getExtension(name: string): string {
  const lower = name.toLowerCase();
  const idx = lower.lastIndexOf(".");
  return idx >= 0 ? lower.slice(idx) : "";
}

export function classifyDriveMimeAndName(mimeType: string, name: string): FileContentCategory {
  const mime = mimeType.toLowerCase();
  const ext = getExtension(name);

  if (mime === "application/vnd.google-apps.folder") return "folder";
  if (
    mime === "application/vnd.android.package-archive" ||
    ext === ".apk" ||
    ext === ".aab" ||
    ext === ".ipa"
  ) {
    return "app_package";
  }
  if (
    mime === "application/zip" ||
    mime === "application/x-zip-compressed" ||
    mime === "application/x-tar" ||
    mime === "application/gzip" ||
    ext === ".zip" ||
    ext === ".tar" ||
    ext === ".gz"
  ) {
    return "zip_archive";
  }
  if (
    mime === "application/pdf" ||
    mime.startsWith("application/vnd.google-apps.") ||
    mime.includes("officedocument") ||
    mime === "application/msword" ||
    mime === "application/vnd.ms-excel" ||
    mime === "application/vnd.ms-powerpoint" ||
    ext === ".pdf" ||
    ext === ".docx" ||
    ext === ".xlsx" ||
    ext === ".pptx"
  ) {
    return "pdf_office";
  }
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("video/")) return "video";
  if (SOURCE_CODE_EXTENSIONS.has(ext) || mime === "application/javascript" || mime === "text/x-python") {
    return "source_code";
  }
  if (
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/xml" ||
    TEXT_EXTENSIONS.has(ext)
  ) {
    return "text_markdown";
  }
  return "binary_other";
}

/**
 * Parses ZIP/APK End-of-Central-Directory & Central Directory entries cleanly in pure JS
 * without inflating or executing archive contents.
 */
export function inspectZipCentralDirectory(bytes: Uint8Array, maxEntries = 100): ArchiveEntrySummary[] {
  if (bytes.byteLength < 22) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate EOCD signature 0x06054b50 within last 64KB
  const minOffset = Math.max(0, bytes.byteLength - 65557);
  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return [];

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset >= bytes.byteLength) return [];

  const decoder = new TextDecoder("utf-8");
  const entries: ArchiveEntrySummary[] = [];
  let cursor = cdOffset;
  const limit = Math.min(totalEntries, maxEntries);

  for (let i = 0; i < limit && cursor + 46 <= bytes.byteLength; i++) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const nameStart = cursor + 46;
    if (nameStart + nameLen > bytes.byteLength) break;

    const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLen));
    entries.push({
      name,
      compressedSize,
      uncompressedSize,
      compressionMethod,
    });
    cursor = nameStart + nameLen + extraLen + commentLen;
  }

  return entries;
}

async function computeSha256HexBytes(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

const MAX_INGEST_BYTES = 4 * 1024 * 1024; // 4 MB bound for Worker memory + Gemini inline limits
const MAX_TEXT_CONTEXT_CHARS = 24_000;

export async function ingestDriveFileForProcessing(
  env: Env,
  ownerId: string,
  slotIndex: number,
  fileId: string,
  options?: {
    includeMultimodalInline?: boolean;
    fetchImpl?: typeof fetch;
    persistKnowledge?: boolean;
  }
): Promise<FileIngestionResult> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const downloaded = await downloadDriveFileContent(env, ownerId, slotIndex, fileId, {
    maxBytes: MAX_INGEST_BYTES,
    fetchImpl,
  });

  const file: DriveRemoteFile = downloaded.metadata;
  const category = classifyDriveMimeAndName(file.mimeType, file.name);
  const bytes = downloaded.bytes;
  const sha256 = await computeSha256HexBytes(bytes);
  const decoder = new TextDecoder("utf-8");

  let extractionStatus: ExtractionStatus = "metadata_only";
  let intelligenceStatus: FileIngestionResult["intelligenceStatus"] = "metadata_context_only";
  let extractedText: string | null = null;
  let lineCount: number | null = null;
  let archiveEntries: ArchiveEntrySummary[] = [];
  let inlineMultimodal: FileIngestionResult["inlineMultimodal"] = null;
  let limitationsNote: string | null = null;

  if (
    category === "text_markdown" ||
    category === "source_code" ||
    downloaded.contentType.startsWith("text/")
  ) {
    const rawText = decoder.decode(bytes);
    extractedText = rawText.slice(0, MAX_TEXT_CONTEXT_CHARS);
    lineCount = rawText.split(/\r?\n/).length;
    extractionStatus = "extracted_text";
    intelligenceStatus = "ready_for_gemini_text";
    if (rawText.length > MAX_TEXT_CONTEXT_CHARS) {
      limitationsNote = `Text truncated at ${MAX_TEXT_CONTEXT_CHARS} characters (full file length ${rawText.length} chars).`;
    }
  } else if (category === "zip_archive" || category === "app_package") {
    const detailedEntries = parseZipCentralDirectoryEntries(bytes, 100);
    archiveEntries = detailedEntries.map(({ name, compressedSize, uncompressedSize, compressionMethod }) => ({
      name,
      compressedSize,
      uncompressedSize,
      compressionMethod,
    }));
    if (archiveEntries.length > 0) {
      const hasManifest = archiveEntries.some((e) => e.name === "AndroidManifest.xml");
      const previewList = archiveEntries
        .slice(0, 40)
        .map((e) => `- ${e.name} (${e.uncompressedSize} bytes)`)
        .join("\n");
      if (category === "app_package") {
        extractedText = `Application package manifest inspection (AndroidManifest.xml=${hasManifest ? "present" : "absent"}):\n${previewList}`;
        extractionStatus = "manifest_inspected";
        intelligenceStatus = "ready_for_gemini_text";
        limitationsNote =
          "APK/package central directory inspected; compiled binary DEX/resources are not decompiled.";
      } else {
        const snippetResult = await extractReadableTextSnippetsFromZip(bytes, detailedEntries, 5, 8000);
        if (snippetResult.filesRead > 0) {
          extractedText = `ZIP archive directory listing:\n${previewList}\n\nExtracted text previews (${snippetResult.filesRead} file(s)):\n${snippetResult.text}`;
          extractionStatus = "extracted_text";
          lineCount = extractedText.split(/\r?\n/).length;
          intelligenceStatus = "ready_for_gemini_text";
          limitationsNote = snippetResult.truncated
            ? "ZIP directory listed and readable text previews extracted (truncated to bounded safety caps); binary entries were not executed."
            : "ZIP directory listed and readable text previews extracted safely; binary entries were not executed.";
        } else {
          extractedText = `ZIP archive directory listing:\n${previewList}`;
          extractionStatus = "manifest_inspected";
          intelligenceStatus = "ready_for_gemini_text";
          limitationsNote =
            "ZIP archive entry listing inspected; no readable small text entries found to extract.";
        }
      }
    } else {
      extractionStatus = "metadata_only";
      limitationsNote = "Archive central directory could not be parsed cleanly.";
    }
  } else if (
    file.mimeType === "application/pdf" ||
    category === "image" ||
    category === "audio" ||
    category === "video"
  ) {
    extractionStatus = "multimodal_ready";
    if (options?.includeMultimodalInline && bytes.byteLength <= MAX_INGEST_BYTES) {
      inlineMultimodal = {
        mimeType: file.mimeType,
        dataBase64: toBase64(bytes),
      };
      intelligenceStatus = "ready_for_gemini_multimodal";
    } else {
      intelligenceStatus = "metadata_context_only";
    }
    limitationsNote =
      file.mimeType === "application/pdf"
        ? "PDF binary acquired; send inline to Gemini multimodal or attach extracted text."
        : `${category} binary acquired; requires Gemini multimodal input rather than plain-text parsing.`;
  } else if (category === "pdf_office") {
    // Office Open XML (DOCX/XLSX/PPTX): bounded pure-JS extraction with honest fallback for legacy binary (.doc/.xls/.ppt)
    const detailedEntries = parseZipCentralDirectoryEntries(bytes, 100);
    archiveEntries = detailedEntries.map(({ name, compressedSize, uncompressedSize, compressionMethod }) => ({
      name,
      compressedSize,
      uncompressedSize,
      compressionMethod,
    }));
    if (detailedEntries.length > 0) {
      const office = await extractOfficeOpenXmlText(bytes, detailedEntries, file.name, file.mimeType);
      if (office.extractedText) {
        extractedText = office.extractedText;
        lineCount = office.lineCount;
        extractionStatus = "extracted_text";
        intelligenceStatus = "ready_for_gemini_text";
        limitationsNote = office.note;
      } else {
        extractionStatus = "manifest_inspected";
        extractedText = `Office container entries (${archiveEntries.length}):\n${archiveEntries
          .slice(0, 20)
          .map((e) => `- ${e.name} (${e.uncompressedSize} bytes)`)
          .join("\n")}`;
        intelligenceStatus = "metadata_context_only";
        limitationsNote =
          office.note ??
          "Office container inspected at entry level; no plain-text XML content could be extracted.";
      }
    } else {
      extractionStatus = "metadata_only";
      intelligenceStatus = "metadata_context_only";
      limitationsNote =
        "Legacy binary Office format (.doc/.xls/.ppt) or unrecognized container acquired; convert/export to DOCX/XLSX/PPTX or Markdown/CSV for full text extraction.";
    }
  } else {
    extractionStatus = "metadata_only";
    intelligenceStatus = "metadata_context_only";
    limitationsNote = `Binary MIME type "${file.mimeType}" is acquired cleanly, but plain-text extraction is not supported.`;
  }

  const textExcerpt = extractedText ? extractedText.slice(0, 400) : null;

  await upsertDriveIndexedFile(env.DB, {
    ownerId,
    slotIndex,
    driveFileId: file.id,
    name: file.name,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes || bytes.byteLength,
    parentIds: file.parents,
    modifiedTime: file.modifiedTime,
    md5Checksum: file.md5Checksum,
    sha256Checksum: sha256,
    webViewLink: file.webViewLink,
    isFolder: file.isFolder,
    trashed: file.trashed,
    contentCategory: category,
    ingestionStatus: extractionStatus,
    ingestionNote: limitationsNote ?? `Extracted (${extractionStatus})`,
  });

  if (extractedText && extractedText.trim().length > 0) {
    await upsertDriveFileContentIndex(env.DB, {
      ownerId,
      slotIndex,
      driveFileId: file.id,
      fileName: file.name,
      mimeType: file.mimeType,
      contentCategory: category,
      sha256Checksum: sha256,
      extractedText,
    });
  }

  if (options?.persistKnowledge && textExcerpt) {
    const knowledgeId = crypto.randomUUID();
    const now = Date.now();
    await env.DB
      .prepare(
        `INSERT INTO knowledge_records (id, owner_id, layer, title, content_summary, created_at, updated_at)
         VALUES (?, ?, 'semantic', ?, ?, ?, ?)`
      )
      .bind(
        knowledgeId,
        ownerId,
        file.name,
        textExcerpt,
        now,
        now
      )
      .run();

    await env.DB
      .prepare(
        `INSERT INTO knowledge_provenance (
           id, knowledge_id, source_type, drive_slot_index, drive_file_id,
           source_uri, excerpt_note, created_at
         ) VALUES (?, ?, 'drive_file', ?, ?, ?, ?, ?)`
      )
      .bind(
        crypto.randomUUID(),
        knowledgeId,
        slotIndex,
        file.id,
        file.webViewLink ?? `drive://slot/${slotIndex}/file/${file.id}`,
        `${extractionStatus}${lineCount ? ` · ${lineCount} lines` : ""}`,
        now
      )
      .run();
  }

  return {
    fileId: file.id,
    slotIndex,
    fileName: file.name,
    mimeType: file.mimeType,
    contentCategory: category,
    sizeBytes: file.sizeBytes || bytes.byteLength,
    sha256Hex: sha256,
    acquisitionStatus: downloaded.exported ? "exported" : "downloaded",
    extractionStatus,
    indexingStatus: "indexed_in_d1",
    intelligenceStatus,
    extractedText,
    textExcerpt,
    lineCount,
    archiveEntries,
    inlineMultimodal,
    limitationsNote,
  };
}
