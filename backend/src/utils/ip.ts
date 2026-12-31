export function extractClientIp(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp && cfIp.length > 0 && /^[a-fA-F0-9\.\:\%]+$/.test(cfIp)) {
    return cfIp;
  }
  const forwardedHeader = request.headers.get("x-forwarded-for");
  if (forwardedHeader) {
    const parts = forwardedHeader.split(",");
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.length > 0 && /^[a-fA-F0-9\.\:\%]+$/.test(trimmed)) {
        return trimmed;
      }
    }
  }
  return "direct";
}
