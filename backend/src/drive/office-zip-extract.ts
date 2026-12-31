/**
 * Zero-dependency, bounded ZIP/Office XML extractor using Web Standard
 * DecompressionStream("deflate-raw") — works natively in Cloudflare Workers
 * and Node.js 22 without paid APIs or third-party dependencies.
 *
 * Defenses:
 * - Strictly bounds per-entry and total decompressed bytes (zip-bomb defense).
 * - Rejects path traversal entry names and never executes extracted contents.
 * - Decodes XML text safely via entity unescaping without HTML/DOM execution.
 */

export interface ZipCentralEntry {
  name: string;
  compressedSize: number;
  uncompressedSize: number;
  compressionMethod: number;
  localHeaderOffset: number;
}

export const MAX_DECOMPRESSED_ENTRY_BYTES = 512 * 1024;
export const MAX_DECOMPRESSED_TOTAL_BYTES = 1024 * 1024;
const MAX_XML_OUTPUT_CHARS = 24_000;

export function parseZipCentralDirectoryEntries(
  bytes: Uint8Array,
  maxEntries = 100
): ZipCentralEntry[] {
  if (bytes.byteLength < 22 || !Number.isSafeInteger(maxEntries) || maxEntries <= 0) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // EOCD must be fully present, including its declared comment. Multi-disk and
  // ZIP64 archives are deliberately rejected: this parser only supports the
  // bounded single-disk ZIP format used by the Office extractor.
  const minOffset = Math.max(0, bytes.byteLength - 65557);
  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      const commentLength = view.getUint16(i + 20, true);
      if (i + 22 + commentLength === bytes.byteLength) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset < 0) return [];

  const diskNumber = view.getUint16(eocdOffset + 4, true);
  const centralDirectoryDisk = view.getUint16(eocdOffset + 6, true);
  const entriesOnDisk = view.getUint16(eocdOffset + 8, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (
    diskNumber !== 0 ||
    centralDirectoryDisk !== 0 ||
    entriesOnDisk !== totalEntries ||
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff ||
    cdOffset > eocdOffset ||
    cdSize > eocdOffset - cdOffset
  ) return [];

  const cdEnd = cdOffset + cdSize;
  const decoder = new TextDecoder("utf-8");
  const entries: ZipCentralEntry[] = [];
  let cursor = cdOffset;
  const limit = Math.min(totalEntries, Math.floor(maxEntries));

  for (let i = 0; i < limit; i++) {
    // Every fixed header and its variable-length fields must fit wholly inside
    // the declared central-directory region, not merely somewhere in the ZIP.
    if (cursor > cdEnd || cdEnd - cursor < 46) return [];
    if (view.getUint32(cursor, true) !== 0x02014b50) return [];

    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);
    const variableLength = nameLen + extraLen + commentLen;
    const nameStart = cursor + 46;

    if (
      variableLength > cdEnd - nameStart ||
      localHeaderOffset === 0xffffffff ||
      localHeaderOffset > cdOffset ||
      cdOffset - localHeaderOffset < 30 ||
      view.getUint32(localHeaderOffset, true) !== 0x04034b50
    ) return [];

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const localDataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    if (
      localDataStart > cdOffset ||
      compressedSize > cdOffset - localDataStart
    ) return [];

    const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLen));
    entries.push({
      name,
      compressedSize,
      uncompressedSize,
      compressionMethod,
      localHeaderOffset,
    });
    cursor = nameStart + variableLength;
  }

  return entries;
}

async function readStreamWithLimit(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
        }
        truncated = true;
        await reader.cancel("decompression size cap exceeded");
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return { bytes: out, truncated };
}

export async function extractZipEntryBytes(
  zipBytes: Uint8Array,
  entry: ZipCentralEntry,
  maxBytes = MAX_DECOMPRESSED_ENTRY_BYTES
): Promise<{ bytes: Uint8Array; truncated: boolean } | null> {
  if (entry.name.includes("..") || entry.name.startsWith("/") || entry.name.includes("\\")) {
    return null;
  }
  if (entry.localHeaderOffset + 30 > zipBytes.byteLength) return null;
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  if (view.getUint32(entry.localHeaderOffset, true) !== 0x04034b50) return null;

  const localNameLen = view.getUint16(entry.localHeaderOffset + 26, true);
  const localExtraLen = view.getUint16(entry.localHeaderOffset + 28, true);
  const dataStart = entry.localHeaderOffset + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataStart > zipBytes.byteLength || dataEnd > zipBytes.byteLength) return null;

  const compressed = zipBytes.subarray(dataStart, dataEnd);
  if (entry.compressionMethod === 0) {
    const truncated = compressed.byteLength > maxBytes;
    return {
      bytes: compressed.subarray(0, Math.min(compressed.byteLength, maxBytes)),
      truncated,
    };
  }
  if (entry.compressionMethod === 8) {
    if (typeof DecompressionStream === "undefined") return null;
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    const copy = new Uint8Array(compressed.byteLength);
    copy.set(compressed);
    const writePromise = writer.write(copy).then(() => writer.close()).catch(() => undefined);
    const readResult = await readStreamWithLimit(ds.readable as ReadableStream<Uint8Array>, maxBytes);
    await writePromise;
    return readResult;
  }
  return null;
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number.parseInt(n, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => {
      const code = Number.parseInt(h, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&amp;/g, "&");
}

function extractXmlTagTexts(xml: string, tagRegex: RegExp): string[] {
  const out: string[] = [];
  for (const match of xml.matchAll(tagRegex)) {
    const text = decodeXmlEntities((match[1] ?? "").replace(/<[^>]+>/g, "")).trim();
    if (text) out.push(text);
  }
  return out;
}

function extractDocxText(xml: string): string {
  const paragraphs = xml.split(/<\/w:p>/i);
  const lines: string[] = [];
  for (const p of paragraphs) {
    const runs = extractXmlTagTexts(p, /<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>/gi);
    if (runs.length > 0) {
      lines.push(runs.join(""));
    }
  }
  return lines.join("\n").trim();
}

function extractPptxSlideText(xml: string): string {
  const texts = extractXmlTagTexts(xml, /<a:t(?:\s+[^>]*)?>([\s\S]*?)<\/a:t>/gi);
  return texts.join("\n").trim();
}

function extractXlsxSharedStrings(xml: string): string[] {
  const items = xml.split(/<\/si>/i);
  const out: string[] = [];
  for (const si of items) {
    if (!/<si[\s>]/i.test(si)) continue;
    const parts = extractXmlTagTexts(si, /<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/gi);
    out.push(parts.join(""));
  }
  return out;
}

function extractXlsxWorksheetText(xml: string, sharedStrings: string[]): string {
  const rows: string[] = [];
  for (const rowMatch of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/gi)) {
    const rowXml = rowMatch[1] ?? "";
    const values: string[] = [];
    for (const cellMatch of rowXml.matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/gi)) {
      const attrs = cellMatch[1] ?? "";
      const body = cellMatch[2] ?? "";
      const isShared = /\bt="s"/.test(attrs);
      const isInline = /\bt="inlineStr"/.test(attrs);
      if (isInline) {
        const inlineParts = extractXmlTagTexts(body, /<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/gi);
        values.push(inlineParts.join(""));
      } else {
        const vMatch = /<v[^>]*>([\s\S]*?)<\/v>/i.exec(body);
        const rawVal = vMatch ? decodeXmlEntities(vMatch[1] ?? "").trim() : "";
        if (isShared) {
          const idx = Number.parseInt(rawVal, 10);
          values.push(Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] ?? "" : rawVal);
        } else {
          values.push(rawVal);
        }
      }
    }
    const cleanRow = values.map((v) => v.trim()).filter((v) => v.length > 0);
    if (cleanRow.length > 0) rows.push(cleanRow.join(" | "));
  }
  return rows.join("\n").trim();
}

export interface OfficeExtractionResult {
  extractedText: string | null;
  lineCount: number | null;
  truncated: boolean;
  format: "docx" | "xlsx" | "pptx" | "none";
  note: string | null;
}

export async function extractOfficeOpenXmlText(
  bytes: Uint8Array,
  entries: ZipCentralEntry[],
  fileName: string,
  mimeType: string
): Promise<OfficeExtractionResult> {
  const lowerName = fileName.toLowerCase();
  const lowerMime = mimeType.toLowerCase();
  const entryMap = new Map(entries.map((e) => [e.name, e]));
  const decoder = new TextDecoder("utf-8");

  let totalDecompressed = 0;
  let anyTruncated = false;

  const readEntryUtf8 = async (entry: ZipCentralEntry): Promise<string | null> => {
    const budget = Math.min(
      MAX_DECOMPRESSED_ENTRY_BYTES,
      MAX_DECOMPRESSED_TOTAL_BYTES - totalDecompressed
    );
    if (budget <= 0) {
      anyTruncated = true;
      return null;
    }
    const res = await extractZipEntryBytes(bytes, entry, budget);
    if (!res) return null;
    totalDecompressed += res.bytes.byteLength;
    if (res.truncated) anyTruncated = true;
    return decoder.decode(res.bytes);
  };

  if (
    lowerName.endsWith(".docx") ||
    lowerMime.includes("wordprocessingml") ||
    entryMap.has("word/document.xml")
  ) {
    const docEntry = entryMap.get("word/document.xml");
    if (!docEntry) {
      return { extractedText: null, lineCount: null, truncated: false, format: "docx", note: "DOCX archive is missing word/document.xml." };
    }
    const xml = await readEntryUtf8(docEntry);
    if (!xml) {
      return { extractedText: null, lineCount: null, truncated: anyTruncated, format: "docx", note: "DOCX document.xml could not be inflated." };
    }
    const text = extractDocxText(xml);
    if (!text) {
      return { extractedText: null, lineCount: null, truncated: anyTruncated, format: "docx", note: "DOCX contains no extractable plain text runs." };
    }
    const clipped = text.slice(0, MAX_XML_OUTPUT_CHARS);
    return {
      extractedText: clipped,
      lineCount: clipped.split(/\r?\n/).length,
      truncated: anyTruncated || text.length > MAX_XML_OUTPUT_CHARS,
      format: "docx",
      note: anyTruncated || text.length > MAX_XML_OUTPUT_CHARS
        ? "DOCX text extracted (truncated to bounded context limit)."
        : "DOCX text extracted directly from word/document.xml.",
    };
  }

  if (
    lowerName.endsWith(".xlsx") ||
    lowerMime.includes("spreadsheetml") ||
    entries.some((e) => e.name.startsWith("xl/worksheets/"))
  ) {
    const sharedEntry = entryMap.get("xl/sharedStrings.xml");
    const sharedXml = sharedEntry ? await readEntryUtf8(sharedEntry) : null;
    const sharedStrings = sharedXml ? extractXlsxSharedStrings(sharedXml) : [];
    const sheetEntries = entries
      .filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(e.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      .slice(0, 6);
    if (sheetEntries.length === 0) {
      return { extractedText: null, lineCount: null, truncated: false, format: "xlsx", note: "XLSX archive has no readable worksheet XML entries." };
    }
    const sections: string[] = [];
    for (const se of sheetEntries) {
      const sheetXml = await readEntryUtf8(se);
      if (!sheetXml) continue;
      const sheetText = extractXlsxWorksheetText(sheetXml, sharedStrings);
      if (sheetText) {
        sections.push(`[${se.name}]\n${sheetText}`);
      }
    }
    const combined = sections.join("\n\n").trim();
    if (!combined) {
      return { extractedText: null, lineCount: null, truncated: anyTruncated, format: "xlsx", note: "XLSX worksheets contain no readable cell text." };
    }
    const clipped = combined.slice(0, MAX_XML_OUTPUT_CHARS);
    return {
      extractedText: clipped,
      lineCount: clipped.split(/\r?\n/).length,
      truncated: anyTruncated || combined.length > MAX_XML_OUTPUT_CHARS,
      format: "xlsx",
      note: anyTruncated || combined.length > MAX_XML_OUTPUT_CHARS
        ? "XLSX cell text extracted (bounded to first sheets / size cap)."
        : "XLSX cell text extracted directly from worksheet XML.",
    };
  }

  if (
    lowerName.endsWith(".pptx") ||
    lowerMime.includes("presentationml") ||
    entries.some((e) => e.name.startsWith("ppt/slides/"))
  ) {
    const slideEntries = entries
      .filter((e) => /^ppt\/slides\/slide\d+\.xml$/i.test(e.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      .slice(0, 20);
    if (slideEntries.length === 0) {
      return { extractedText: null, lineCount: null, truncated: false, format: "pptx", note: "PPTX archive has no readable slide XML entries." };
    }
    const sections: string[] = [];
    for (const se of slideEntries) {
      const slideXml = await readEntryUtf8(se);
      if (!slideXml) continue;
      const slideText = extractPptxSlideText(slideXml);
      if (slideText) {
        sections.push(`[${se.name}]\n${slideText}`);
      }
    }
    const combined = sections.join("\n\n").trim();
    if (!combined) {
      return { extractedText: null, lineCount: null, truncated: anyTruncated, format: "pptx", note: "PPTX slides contain no readable text runs." };
    }
    const clipped = combined.slice(0, MAX_XML_OUTPUT_CHARS);
    return {
      extractedText: clipped,
      lineCount: clipped.split(/\r?\n/).length,
      truncated: anyTruncated || combined.length > MAX_XML_OUTPUT_CHARS,
      format: "pptx",
      note: anyTruncated || combined.length > MAX_XML_OUTPUT_CHARS
        ? "PPTX slide text extracted (bounded to first 20 slides / size cap)."
        : "PPTX slide text extracted directly from slide XML.",
    };
  }

  return { extractedText: null, lineCount: null, truncated: false, format: "none", note: null };
}

const READABLE_ZIP_TEXT_EXT = /\.(?:txt|md|markdown|json|csv|xml|ya?ml|toml|ts|tsx|js|jsx|kt|java|py|sql|html|css|gradle|sh)$/i;

export async function extractReadableTextSnippetsFromZip(
  bytes: Uint8Array,
  entries: ZipCentralEntry[],
  maxFiles = 5,
  maxCharsTotal = 8000
): Promise<{ text: string; filesRead: number; truncated: boolean }> {
  const decoder = new TextDecoder("utf-8");
  const candidates = entries
    .filter((e) => !e.name.endsWith("/") && READABLE_ZIP_TEXT_EXT.test(e.name) && e.uncompressedSize <= 256 * 1024)
    .slice(0, maxFiles);

  const chunks: string[] = [];
  let totalChars = 0;
  let totalBytes = 0;
  let filesRead = 0;
  let truncated = false;

  for (const entry of candidates) {
    if (totalChars >= maxCharsTotal || totalBytes >= MAX_DECOMPRESSED_TOTAL_BYTES) {
      truncated = true;
      break;
    }
    const budget = Math.min(64 * 1024, MAX_DECOMPRESSED_TOTAL_BYTES - totalBytes);
    const res = await extractZipEntryBytes(bytes, entry, budget);
    if (!res) continue;
    totalBytes += res.bytes.byteLength;
    if (res.truncated) truncated = true;
    const content = decoder.decode(res.bytes).replace(/\0/g, "");
    const remaining = maxCharsTotal - totalChars;
    const snippet = content.slice(0, remaining);
    if (snippet.length < content.length) truncated = true;
    chunks.push(`--- ${entry.name} ---\n${snippet}`);
    totalChars += snippet.length;
    filesRead++;
  }

  return { text: chunks.join("\n\n"), filesRead, truncated };
}
