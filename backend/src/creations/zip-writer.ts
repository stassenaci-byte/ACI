/**
 * Minimal pure-TypeScript ZIP archive writer (STORE method 0, zero dependencies).
 * Produces spec-compliant PKZIP archives readable by Microsoft Office, LibreOffice,
 * macOS/Windows/Android unzip tools, and ACI's own office-zip-extract.ts.
 */

export interface ZipEntryInput {
  name: string;
  data: Uint8Array | string;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeU16LE(view: DataView, offset: number, value: number): void {
  view.setUint16(offset, value & 0xffff, true);
}

function writeU32LE(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value >>> 0, true);
}

function sanitizeZipEntryName(name: string): string {
  const normalized = name.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.includes("..")) {
    throw new Error(`Unsafe ZIP entry name: "${name}"`);
  }
  return normalized;
}

export function buildZipArchive(entries: ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const prepared = entries.map((entry) => {
    const safeName = sanitizeZipEntryName(entry.name);
    const nameBytes = encoder.encode(safeName);
    const dataBytes = typeof entry.data === "string" ? encoder.encode(entry.data) : entry.data;
    const checksum = crc32(dataBytes);
    return { nameBytes, dataBytes, checksum };
  });

  // Fixed reproducible DOS timestamp (2026-01-01 00:00:00)
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  let localSize = 0;
  let centralSize = 0;
  for (const item of prepared) {
    localSize += 30 + item.nameBytes.length + item.dataBytes.length;
    centralSize += 46 + item.nameBytes.length;
  }

  const totalSize = localSize + centralSize + 22;
  const buffer = new Uint8Array(totalSize);
  const view = new DataView(buffer.buffer);

  const offsets: number[] = [];
  let cursor = 0;

  // Local file headers + data
  for (const item of prepared) {
    offsets.push(cursor);
    writeU32LE(view, cursor, 0x04034b50); // Local file header signature
    writeU16LE(view, cursor + 4, 20); // Version needed to extract (2.0)
    writeU16LE(view, cursor + 6, 0x0800); // General purpose bit flag (UTF-8)
    writeU16LE(view, cursor + 8, 0); // Compression method: STORE
    writeU16LE(view, cursor + 10, dosTime);
    writeU16LE(view, cursor + 12, dosDate);
    writeU32LE(view, cursor + 14, item.checksum);
    writeU32LE(view, cursor + 18, item.dataBytes.length);
    writeU32LE(view, cursor + 22, item.dataBytes.length);
    writeU16LE(view, cursor + 26, item.nameBytes.length);
    writeU16LE(view, cursor + 28, 0); // Extra field length
    buffer.set(item.nameBytes, cursor + 30);
    buffer.set(item.dataBytes, cursor + 30 + item.nameBytes.length);
    cursor += 30 + item.nameBytes.length + item.dataBytes.length;
  }

  const centralDirOffset = cursor;

  // Central directory headers
  for (let i = 0; i < prepared.length; i++) {
    const item = prepared[i]!;
    const localOffset = offsets[i]!;
    writeU32LE(view, cursor, 0x02014b50); // Central directory signature
    writeU16LE(view, cursor + 4, 20); // Version made by
    writeU16LE(view, cursor + 6, 20); // Version needed
    writeU16LE(view, cursor + 8, 0x0800); // UTF-8
    writeU16LE(view, cursor + 10, 0); // STORE
    writeU16LE(view, cursor + 12, dosTime);
    writeU16LE(view, cursor + 14, dosDate);
    writeU32LE(view, cursor + 16, item.checksum);
    writeU32LE(view, cursor + 20, item.dataBytes.length);
    writeU32LE(view, cursor + 24, item.dataBytes.length);
    writeU16LE(view, cursor + 28, item.nameBytes.length);
    writeU16LE(view, cursor + 30, 0); // Extra length
    writeU16LE(view, cursor + 32, 0); // Comment length
    writeU16LE(view, cursor + 34, 0); // Disk number start
    writeU16LE(view, cursor + 36, 0); // Internal file attributes
    writeU32LE(view, cursor + 38, 0); // External file attributes
    writeU32LE(view, cursor + 42, localOffset);
    buffer.set(item.nameBytes, cursor + 46);
    cursor += 46 + item.nameBytes.length;
  }

  // End of central directory record
  writeU32LE(view, cursor, 0x06054b50);
  writeU16LE(view, cursor + 4, 0); // Disk number
  writeU16LE(view, cursor + 6, 0); // Disk where central directory starts
  writeU16LE(view, cursor + 8, prepared.length);
  writeU16LE(view, cursor + 10, prepared.length);
  writeU32LE(view, cursor + 12, centralSize);
  writeU32LE(view, cursor + 16, centralDirOffset);
  writeU16LE(view, cursor + 20, 0); // Comment length

  return buffer;
}
