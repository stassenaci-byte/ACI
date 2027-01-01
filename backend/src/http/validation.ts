import { jsonError } from "./response.js";

export interface ValidationResult<T> {
  ok: boolean;
  data?: T;
  response?: Response;
}

export async function readJsonBody<T>(request: Request): Promise<ValidationResult<T>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return {
      ok: false,
      response: jsonError("Invalid JSON body", 400),
    };
  }

  return {
    ok: true,
    data: body as T,
  };
}

export function parsePositiveInt(value: unknown, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value === "number" && Number.isInteger(value)) {
    return Math.min(max, Math.max(1, value));
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isInteger(parsed)) {
      return Math.min(max, Math.max(1, parsed));
    }
  }
  return fallback;
}
