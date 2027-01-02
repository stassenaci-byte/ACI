import { Composio } from "@composio/core";
import {
  getComposioSessionIdForOwner,
  upsertComposioSessionForOwner,
} from "../db/composio.js";
import type { Env } from "../env.js";

export interface ComposioSdkSession {
  sessionId: string;
  tools(): Promise<unknown[]>;
  authorize(
    toolkitSlug: string,
    options?: { callbackUrl?: string }
  ): Promise<{ id: string; redirectUrl: string }>;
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
): Promise<{ sessionId: string; tools: unknown[] }> {
  const { session } = await getOwnerComposioSession(env, ownerId, factory);
  const tools = await session.tools();
  return { sessionId: session.sessionId, tools };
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
