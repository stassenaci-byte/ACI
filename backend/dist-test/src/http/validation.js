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
//# sourceMappingURL=validation.js.map