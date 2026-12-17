export function parseSlotIndex(raw) {
    if (!raw || !/^[1-5]$/.test(raw)) {
        return null;
    }
    return Number(raw);
}
export async function readJsonBody(request) {
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
        return { ok: false, error: "Content-Type must be application/json." };
    }
    try {
        const parsed = (await request.json());
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return { ok: false, error: "Request body must be a JSON object." };
        }
        return { ok: true, data: parsed };
    }
    catch {
        return { ok: false, error: "Malformed JSON request body." };
    }
}
export async function readOptionalJsonBody(request) {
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
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return { ok: false, error: "Request body must be a JSON object." };
        }
        return { ok: true, data: parsed };
    }
    catch {
        return { ok: false, error: "Malformed JSON request body." };
    }
}
export function isValidEmail(email) {
    if (typeof email !== "string")
        return false;
    const trimmed = email.trim();
    return trimmed.length >= 3 && trimmed.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}
export function sanitizeRedirectUri(raw) {
    if (!raw)
        return null;
    try {
        const parsed = new URL(raw.trim());
        if (parsed.protocol === "https:") {
            return parsed.toString();
        }
        if (parsed.protocol === "http:" &&
            (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")) {
            return parsed.toString();
        }
        return null;
    }
    catch {
        return null;
    }
}
export function escapeHtml(input) {
    return input
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}
export function validateDriveFileId(raw) {
    if (typeof raw !== "string")
        return null;
    const trimmed = raw.trim();
    if (trimmed.length === 0 || trimmed.length > 128)
        return null;
    if (!/^[A-Za-z0-9_-]+$/.test(trimmed))
        return null;
    return trimmed;
}
export function validateDriveItemName(raw) {
    if (typeof raw !== "string")
        return null;
    const trimmed = raw.trim();
    if (trimmed.length === 0 || trimmed.length > 255)
        return null;
    if (/[\u0000-\u001f\u007f]/.test(trimmed))
        return null;
    if (trimmed === "." || trimmed === ".." || trimmed.includes("/") || trimmed.includes("\\")) {
        return null;
    }
    return trimmed;
}
export function validateMimeType(raw) {
    if (typeof raw !== "string")
        return null;
    const trimmed = raw.trim().toLowerCase();
    if (trimmed.length < 3 || trimmed.length > 160)
        return null;
    if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(trimmed))
        return null;
    return trimmed;
}
export function validateFileSizeBytes(raw, maxBytes) {
    if (typeof raw !== "number" || !Number.isFinite(raw) || !Number.isInteger(raw)) {
        return null;
    }
    if (raw < 0 || raw > maxBytes)
        return null;
    return raw;
}
export function validateModelName(raw) {
    if (typeof raw !== "string")
        return null;
    const trimmed = raw.trim();
    if (!/^[a-zA-Z0-9._-]{3,64}$/.test(trimmed))
        return null;
    return trimmed;
}
//# sourceMappingURL=validation.js.map