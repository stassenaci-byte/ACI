import type { Env } from "../env.js";
import { jsonError } from "./response.js";

export interface RouteContext {
  request: Request;
  env: Env;
  url: URL;
  params: Record<string, string>;
  fetchImpl: typeof fetch;
}

export type RouteHandler = (ctx: RouteContext) => Promise<Response>;

interface RouteEntry {
  method: string;
  segments: string[];
  handler: RouteHandler;
}

export class Router {
  private readonly routes: RouteEntry[] = [];

  on(method: string, path: string, handler: RouteHandler): this {
    this.routes.push({
      method: method.toUpperCase(),
      segments: splitPath(path),
      handler,
    });
    return this;
  }

  get(path: string, handler: RouteHandler): this {
    return this.on("GET", path, handler);
  }

  post(path: string, handler: RouteHandler): this {
    return this.on("POST", path, handler);
  }

  put(path: string, handler: RouteHandler): this {
    return this.on("PUT", path, handler);
  }

  patch(path: string, handler: RouteHandler): this {
    return this.on("PATCH", path, handler);
  }

  delete(path: string, handler: RouteHandler): this {
    return this.on("DELETE", path, handler);
  }

  async handle(request: Request, env: Env, fetchImpl: typeof fetch = fetch): Promise<Response> {
    const url = new URL(request.url);
    const reqSegments = splitPath(url.pathname);
    const reqMethod = request.method.toUpperCase();

    let pathMatched = false;

    for (const route of this.routes) {
      let params: Record<string, string> | null;
      try {
        params = matchSegments(route.segments, reqSegments);
      } catch {
        return jsonError(400, "INVALID_PATH_ENCODING", "The request path contains invalid percent-encoding.");
      }
      if (!params) continue;
      pathMatched = true;
      if (route.method === reqMethod) {
        return route.handler({
          request,
          env,
          url,
          params,
          fetchImpl,
        });
      }
    }

    if (pathMatched) {
      return jsonError(405, "METHOD_NOT_ALLOWED", `Method ${reqMethod} is not allowed on ${url.pathname}.`);
    }
    return jsonError(404, "NOT_FOUND", `Route ${url.pathname} not found.`);
  }
}

function splitPath(path: string): string[] {
  const trimmed = path.replace(/^\/+|\/+$/g, "");
  return trimmed.length === 0 ? [] : trimmed.split("/");
}

function matchSegments(pattern: string[], actual: string[]): Record<string, string> | null {
  if (pattern.length !== actual.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pattern.length; i++) {
    const p = pattern[i]!;
    const a = actual[i]!;
    if (p.startsWith(":")) {
      params[p.slice(1)] = decodeURIComponent(a);
    } else if (p !== a) {
      return null;
    }
  }
  return params;
}
