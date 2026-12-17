import { jsonError } from "./response.js";
export class Router {
    routes = [];
    on(method, path, handler) {
        this.routes.push({
            method: method.toUpperCase(),
            segments: splitPath(path),
            handler,
        });
        return this;
    }
    get(path, handler) {
        return this.on("GET", path, handler);
    }
    post(path, handler) {
        return this.on("POST", path, handler);
    }
    put(path, handler) {
        return this.on("PUT", path, handler);
    }
    patch(path, handler) {
        return this.on("PATCH", path, handler);
    }
    delete(path, handler) {
        return this.on("DELETE", path, handler);
    }
    async handle(request, env, fetchImpl = fetch) {
        const url = new URL(request.url);
        const reqSegments = splitPath(url.pathname);
        const reqMethod = request.method.toUpperCase();
        let pathMatched = false;
        for (const route of this.routes) {
            const params = matchSegments(route.segments, reqSegments);
            if (!params)
                continue;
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
function splitPath(path) {
    const trimmed = path.replace(/^\/+|\/+$/g, "");
    return trimmed.length === 0 ? [] : trimmed.split("/");
}
function matchSegments(pattern, actual) {
    if (pattern.length !== actual.length)
        return null;
    const params = {};
    for (let i = 0; i < pattern.length; i++) {
        const p = pattern[i];
        const a = actual[i];
        if (p.startsWith(":")) {
            params[p.slice(1)] = decodeURIComponent(a);
        }
        else if (p !== a) {
            return null;
        }
    }
    return params;
}
//# sourceMappingURL=router.js.map