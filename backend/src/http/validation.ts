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

export async function readJsonBody<T = any>(request: Request): Promise<{ ok: boolean; data: T; error?: string }> {
  try {
    const json = await request.json();
    return { ok: true, data: json as T };
  } catch (err: any) {
    return { ok: false, data: {} as T, error: err?.message || "Invalid JSON body" };
  }
}
