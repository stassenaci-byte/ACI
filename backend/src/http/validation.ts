export function parseSlotIndex(raw: string | undefined): number | null {
  if (!raw || !/^[1-5]$/.test(raw)) {
    return null;
  }
  return Number(raw);
}

export async function readJsonBody<T extends Record<string, unknown>>(
  request: Request
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return { ok: false, error: "Content-Type must be application/json." };
  }
  try {
    const parsed = (await request.json()) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "Request body must be a JSON object." };
    }
    return { ok: true, data: parsed as T };
  } catch {
    return { ok: false, error: "Malformed JSON request body." };
  }
}

export async function readOptionalJsonBody<T extends Record<string, unknown>>(
  request: Request
): Promise<{ ok: true; data: Partial<T> } | { ok: false; error: string }> {
  const contentLength = request.headers.get("content-length");
  const contentType = request.headers.get("content-type") ?? "";
  if (contentLength === "0" || (!contentType && !contentLength)) {
    return { ok: true, data: {} };
  }
  if (!contentType.toLowerCase().includes("application/json")) {
    const raw = await request.text();
    if (raw.trim().length === 0) {
      return { ok: true, data: {} };
    }
    return { ok: false, error: "Content-Type must be application/json." };
  }
  try {
    const raw = await request.text();
    if (raw.trim().length === 0) {
      return { ok: true, data: {} };
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "Request body must be a JSON object." };
    }
    return { ok: true, data: parsed as Partial<T> };
  } catch {
    return { ok: false, error: "Malformed JSON request body." };
  }
}

export function isValidEmail(email: unknown): email is string {
  if (typeof email !== "string") return false;
  const trimmed = email.trim();
  return trimmed.length >= 3 && trimmed.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

export function sanitizeRedirectUri(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === "https:") {
      return parsed.toString();
    }
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function validateDriveFileId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 128) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(trimmed)) return null;
  return trimmed;
}

export function validateDriveItemName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 255) return null;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  if (trimmed === "." || trimmed === ".." || trimmed.includes("/") || trimmed.includes("\\")) {
    return null;
  }
  return trimmed;
}

export function validateMimeType(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length < 3 || trimmed.length > 160) return null;
  if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(trimmed)) return null;
  return trimmed;
}

export function validateFileSizeBytes(raw: unknown, maxBytes: number): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw) || !Number.isInteger(raw)) {
    return null;
  }
  if (raw < 0 || raw > maxBytes) return null;
  return raw;
}

export function validateModelName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^[a-zA-Z0-9._-]{3,64}$/.test(trimmed)) return null;
  return trimmed;
}

export function parsePositiveInt(raw: string | null, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}
