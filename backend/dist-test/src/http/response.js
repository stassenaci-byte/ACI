const SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
};
export function jsonResponse(body, status = 200, extraHeaders) {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            ...SECURITY_HEADERS,
            ...(extraHeaders ?? {}),
        },
    });
}
export function jsonOk(body, status = 200) {
    return jsonResponse(body, status);
}
export function jsonError(status, code, message, extraHeaders) {
    return jsonResponse({
        error: code,
        code,
        message,
    }, status, extraHeaders);
}
export function jsonNotImplemented(feature, detail) {
    return jsonResponse({
        error: "NOT_IMPLEMENTED",
        code: "NOT_IMPLEMENTED",
        status: "not_implemented",
        feature,
        message: detail,
    }, 501);
}
export function htmlResponse(html, status = 200) {
    return new Response(html, {
        status,
        headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
            ...SECURITY_HEADERS,
        },
    });
}
//# sourceMappingURL=response.js.map