const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

export function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...SECURITY_HEADERS,
      ...(extraHeaders ?? {}),
    },
  });
}

export function jsonOk(body: unknown, status = 200): Response {
  return jsonResponse(body, status);
}

export function jsonError(
  status: number,
  code: string,
  message: string,
  extraHeaders?: Record<string, string>
): Response {
  return jsonResponse(
    {
      error: code,
      code,
      message,
    },
    status,
    extraHeaders
  );
}

/**
 * Returns a standard 501 Not Implemented response.
 * 
 * Intentional boundary: This helper is kept as a standard way to signal
 * features that are intentionally out-of-scope or not yet implemented
 * in specific worker endpoints, avoiding complex mock logic.
 */
export function jsonNotImplemented(feature: string, detail: string): Response {
  return jsonResponse(
    {
      error: "NOT_IMPLEMENTED",
      code: "NOT_IMPLEMENTED",
      status: "not_implemented",
      feature,
      message: detail,
    },
    501
  );
}

export function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
      ...SECURITY_HEADERS,
    },
  });
}
