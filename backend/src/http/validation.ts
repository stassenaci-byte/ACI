export function parsePositiveInt(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = parseInt(value, 10);
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return fallback;
}

export function readJsonBody<T>(request: Request): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  return request.json()
    .then((data) => ({ ok: true as const, data: data as T }))
    .catch((err) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }));
}
