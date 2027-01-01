export function parsePositiveInt(value: unknown, fallback: number, max?: number): number {
  const num = typeof value === "string" ? parseInt(value, 10) : typeof value === "number" ? value : NaN;
  if (!Number.isFinite(num) || num <= 0) {
    return fallback;
  }
  const floored = Math.floor(num);
  return max !== undefined ? Math.min(max, floored) : floored;
}

export async function readJsonBody<T>(request: Request): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const text = await request.text();
    if (!text) {
      return { ok: true, data: {} as T };
    }
    const data = JSON.parse(text);
    return { ok: true, data };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Invalid JSON body" };
  }
}
