import type { RouteContext } from "../http/router.js";
import { jsonError, jsonOk } from "../http/response.js";
import { requireOwnerSession } from "../security/auth.js";

const COMPOSIO_API = "https://backend.composio.dev/api/v3";
const DRIVE_TOOLKIT = "googledrive";
const MAX_DRIVE_SLOTS = 5;

type ComposioEnvelope<T> = { items?: T[]; data?: T; error?: { message?: string }; message?: string };
type AuthConfig = { id?: string; toolkit?: { slug?: string }; is_composio_managed?: boolean; status?: string };
type ConnectedAccount = {
  id?: string;
  user_id?: string;
  alias?: string;
  status?: string;
  toolkit?: { slug?: string };
  auth_config?: { id?: string };
  created_at?: string;
};

function composioError(status: number, message: string): Response {
  const safeStatus = status === 401 || status === 403 ? 502 : status === 429 ? 503 : 502;
  return jsonError(safeStatus, "COMPOSIO_UPSTREAM_ERROR", message);
}

async function composioRequest<T>(
  ctx: RouteContext,
  path: string,
  init: RequestInit = {}
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  const apiKey = ctx.env.COMPOSIO_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, response: jsonError(503, "COMPOSIO_NOT_CONFIGURED", "Composio is not configured on this ACI environment.") };
  }
  const response = await ctx.fetchImpl(`${COMPOSIO_API}${path}`, {
    ...init,
    headers: {
      "x-api-key": apiKey,
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const raw = await response.text();
  let parsed: T;
  try {
    parsed = (raw ? JSON.parse(raw) : {}) as T;
  } catch {
    return { ok: false, response: composioError(response.status, "Composio returned an unreadable response.") };
  }
  if (!response.ok) {
    const envelope = parsed as ComposioEnvelope<unknown>;
    const message = envelope?.error?.message ?? envelope?.message ?? `Composio request failed (HTTP ${response.status}).`;
    return { ok: false, response: composioError(response.status, message) };
  }
  return { ok: true, data: parsed };
}

export async function handleComposioDriveAccounts(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const query = new URLSearchParams({
    toolkit_slugs: DRIVE_TOOLKIT,
    user_ids: auth.owner.ownerId,
    limit: "100",
    order_by: "created_at",
    order_direction: "asc",
  });
  const result = await composioRequest<ComposioEnvelope<ConnectedAccount>>(ctx, `/connected_accounts?${query}`);
  if (!result.ok) return result.response;

  const accounts = (result.data.items ?? []).map((account) => ({
    connected_account_id: account.id ?? null,
    alias: account.alias ?? null,
    status: account.status ?? "UNKNOWN",
    toolkit: account.toolkit?.slug ?? DRIVE_TOOLKIT,
    created_at: account.created_at ?? null,
    slot_index: /^aci-drive-slot-([1-5])$/.exec(account.alias ?? "")?.[1]
      ? Number(/^aci-drive-slot-([1-5])$/.exec(account.alias ?? "")![1])
      : null,
  }));
  return jsonOk({ provider: "composio", toolkit: DRIVE_TOOLKIT, max_slots: MAX_DRIVE_SLOTS, accounts });
}

export async function handleComposioDriveLink(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = Number(ctx.params.slotIndex);
  if (!Number.isInteger(slotIndex) || slotIndex < 1 || slotIndex > MAX_DRIVE_SLOTS) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  const query = new URLSearchParams({
    toolkit_slug: DRIVE_TOOLKIT,
    is_composio_managed: "true",
    limit: "100",
  });
  const configs = await composioRequest<ComposioEnvelope<AuthConfig>>(ctx, `/auth_configs?${query}`);
  if (!configs.ok) return configs.response;
  const authConfig = (configs.data.items ?? []).find((item) =>
    item.toolkit?.slug === DRIVE_TOOLKIT && item.is_composio_managed === true && item.status !== "DISABLED" && Boolean(item.id)
  );
  if (!authConfig?.id) {
    return jsonError(503, "COMPOSIO_DRIVE_AUTH_CONFIG_MISSING", "No enabled Composio-managed Google Drive auth configuration was found in this Composio project.");
  }

  const alias = `aci-drive-slot-${slotIndex}`;
  const existingQuery = new URLSearchParams({
    toolkit_slugs: DRIVE_TOOLKIT,
    user_ids: auth.owner.ownerId,
    limit: "100",
  });
  const existing = await composioRequest<ComposioEnvelope<ConnectedAccount>>(ctx, `/connected_accounts?${existingQuery}`);
  if (!existing.ok) return existing.response;
  const slotAccount = (existing.data.items ?? []).find((item) => item.alias === alias && item.status === "ACTIVE");
  if (slotAccount) {
    return jsonError(409, "DRIVE_SLOT_ALREADY_LINKED", "This ACI Drive slot already has an active Composio account. Disconnect or choose another slot first.");
  }

  const linked = await composioRequest<{
    connected_account_id?: string;
    redirect_url?: string;
    expires_at?: string;
  }>(ctx, "/connected_accounts/link", {
    method: "POST",
    body: JSON.stringify({
      auth_config_id: authConfig.id,
      user_id: auth.owner.ownerId,
      alias,
    }),
  });
  if (!linked.ok) return linked.response;
  if (!linked.data.redirect_url || !linked.data.connected_account_id) {
    return jsonError(502, "COMPOSIO_INVALID_LINK_RESPONSE", "Composio did not return the expected authorization URL and connected account ID.");
  }
  return jsonOk({
    provider: "composio",
    toolkit: DRIVE_TOOLKIT,
    slot_index: slotIndex,
    connected_account_id: linked.data.connected_account_id,
    authorization_url: linked.data.redirect_url,
    expires_at: linked.data.expires_at ?? null,
    status: "awaiting_authorization",
  }, 201);
}
