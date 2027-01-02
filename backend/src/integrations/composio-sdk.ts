import { Composio, OpenAIProvider } from "@composio/core";
import {
  getComposioSessionIdForOwner,
  upsertComposioSessionForOwner,
} from "../db/composio.js";
import type { Env } from "../env.js";

export interface ComposioSdkSession {
  sessionId: string;
  config?: { connected_accounts?: Record<string, string | string[]>; connectedAccounts?: Record<string, string | string[]> };
  update(config: { connectedAccounts: Record<string, string | string[]> }): Promise<unknown>;
  tools(): Promise<unknown[]>;
  authorize(
    toolkitSlug: string,
    options?: { callbackUrl?: string }
  ): Promise<{ id: string; redirectUrl: string }>;
  execute(
    toolSlug: string,
    arguments_?: Record<string, unknown>
  ): Promise<{ resultType: "completed" | "failed" | "blocked"; data?: unknown; error?: string | null; logId?: string }>;
}

export interface ComposioSdkClient {
  sessions: {
    create(userId: string): Promise<ComposioSdkSession>;
    use(sessionId: string): Promise<ComposioSdkSession>;
  };
}

export type ComposioSdkFactory = (apiKey: string) => ComposioSdkClient;

const defaultComposioSdkFactory: ComposioSdkFactory = (apiKey) =>
  new Composio({
    apiKey,
    provider: new OpenAIProvider(),
    allowTracking: false,
  }) as unknown as ComposioSdkClient;

/**
 * Return the authenticated owner's persistent Composio session.
 * ACI's owner ID is derived from the verified owner session, never from request input.
 */
export async function getOwnerComposioSession(
  env: Env,
  ownerId: string,
  factory: ComposioSdkFactory = defaultComposioSdkFactory
): Promise<{ session: ComposioSdkSession; created: boolean }> {
  const apiKey = env.COMPOSIO_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("COMPOSIO_NOT_CONFIGURED: COMPOSIO_API_KEY is not configured.");
  }
  if (!ownerId.trim()) {
    throw new Error("COMPOSIO_OWNER_REQUIRED: An authenticated owner ID is required.");
  }

  const composio = factory(apiKey);
  const existingSessionId = await getComposioSessionIdForOwner(env.DB, ownerId);
  if (existingSessionId) {
    const session = await composio.sessions.use(existingSessionId);
    return { session, created: false };
  }

  const session = await composio.sessions.create(ownerId);
  if (!session.sessionId) {
    throw new Error("COMPOSIO_SESSION_ID_MISSING: Composio did not return a session ID.");
  }
  await upsertComposioSessionForOwner(env.DB, ownerId, session.sessionId);
  return { session, created: true };
}

/** Return the SDK's small, session-scoped meta-tool set for ACI's agent runtime. */
export async function getOwnerComposioTools(
  env: Env,
  ownerId: string,
  factory?: ComposioSdkFactory
): Promise<{ sessionId: string; session: ComposioSdkSession; tools: Array<{ name: string; description: string; parametersJsonSchema: Record<string, unknown> }> }> {
  const { session } = await getOwnerComposioSession(env, ownerId, factory);
  const rawTools = await session.tools();
  const tools = rawTools.flatMap((raw) => {
    if (typeof raw !== "object" || raw === null) return [];
    const item = raw as {
      type?: unknown;
      function?: { name?: unknown; description?: unknown; parameters?: unknown };
    };
    if (item.type !== "function" || typeof item.function?.name !== "string") return [];
    const schema =
      typeof item.function.parameters === "object" &&
      item.function.parameters !== null &&
      !Array.isArray(item.function.parameters)
        ? (item.function.parameters as Record<string, unknown>)
        : { type: "object", properties: {}, required: [] };
    return [{
      name: item.function.name,
      description: typeof item.function.description === "string" ? item.function.description : "",
      // Gemini's parametersJsonSchema accepts JSON Schema; this avoids lossy conversion
      // of Composio's nested/open-object input schemas into the narrower OpenAPI Schema type.
      parametersJsonSchema: {
        type: "object",
        properties: {},
        required: [],
        ...schema,
      },
    }];
  });
  return { sessionId: session.sessionId, session, tools };
}

export async function authorizeOwnerComposioToolkit(
  env: Env,
  ownerId: string,
  toolkitSlug: string,
  options?: { callbackUrl?: string },
  factory?: ComposioSdkFactory
): Promise<{ sessionId: string; connectedAccountId: string; redirectUrl: string }> {
  const { session } = await getOwnerComposioSession(env, ownerId, factory);
  const connection = await session.authorize(toolkitSlug.trim().toLowerCase(), options);
  if (!connection.id || !connection.redirectUrl) {
    throw new Error("COMPOSIO_AUTH_LINK_INCOMPLETE: Composio did not return a connection ID and redirect URL.");
  }
  return {
    sessionId: session.sessionId,
    connectedAccountId: connection.id,
    redirectUrl: connection.redirectUrl,
  };
}
