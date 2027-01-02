export interface ComposioSessionToolPolicyAction {
  toolSlug: string;
  toolkitSlug: string;
  riskLevel: "read_only" | "write" | "destructive" | "financial_or_external_send";
}

export interface ComposioSessionToolPolicyDecision {
  allowed: boolean;
  riskLevel: ComposioSessionToolPolicyAction["riskLevel"];
  toolkitSlug: string;
  actions: ComposioSessionToolPolicyAction[];
  reason: string;
}

type ToolLookup = (slug: string) => Promise<{
  slug: string;
  toolkit_slug: string;
  risk_level: ComposioSessionToolPolicyAction["risk_level"];
} | null>;

const META_READ_ONLY = new Set(["COMPOSIO_SEARCH_TOOLS", "COMPOSIO_GET_TOOL_SCHEMAS"]);

function blocked(reason: string, riskLevel: ComposioSessionToolPolicyAction["riskLevel"] = "write", actions: ComposioSessionToolPolicyAction[] = []): ComposioSessionToolPolicyDecision {
  return { allowed: false, riskLevel, toolkitSlug: actions[0]?.toolkitSlug ?? "composio", actions, reason };
}

export async function assessComposioSessionToolCall(
  toolName: string,
  args: Record<string, unknown>,
  lookup: ToolLookup
): Promise<ComposioSessionToolPolicyDecision> {
  const slug = toolName.trim().toUpperCase();
  if (META_READ_ONLY.has(slug)) {
    return { allowed: true, riskLevel: "read_only", toolkitSlug: "composio", actions: [], reason: "Read-only Composio discovery/schema operation." };
  }
  if (slug === "COMPOSIO_MANAGE_CONNECTIONS" || slug === "COMPOSIO_WAIT_FOR_CONNECTIONS") {
    return blocked("Connection authorization and account management require an explicit owner action in ACI's connector interface.", "write");
  }
  if (slug === "COMPOSIO_PROXY_EXECUTE" || slug === "COMPOSIO_REMOTE_BASH_TOOL" || slug === "COMPOSIO_REMOTE_WORKBENCH" || slug === "COMPOSIO_SUBMIT_FEEDBACK") {
    return blocked("This Composio meta-tool is outside the chat's currently approved execution scope.", "write");
  }

  const toolsArg = args.tools;
  const rawActions = slug === "COMPOSIO_MULTI_EXECUTE_TOOL"
    ? (Array.isArray(toolsArg) ? toolsArg : (typeof toolsArg === "string" ? (() => { try { const parsed = JSON.parse(toolsArg); return Array.isArray(parsed) ? parsed : null; } catch { return null; } })() : null))
    : [{ tool_slug: slug, arguments: args }];
  if (!Array.isArray(rawActions) || rawActions.length === 0 || rawActions.length > 20) {
    return blocked("The requested execution did not contain a bounded, verifiable tool list.", "write");
  }

  const actions: ComposioSessionToolPolicyAction[] = [];
  let highestRisk: ComposioSessionToolPolicyAction["riskLevel"] = "read_only";
  const riskOrder: Record<ComposioSessionToolPolicyAction["riskLevel"], number> = {
    read_only: 1,
    write: 2,
    destructive: 3,
    financial_or_external_send: 4,
  };

  for (const raw of rawActions) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return blocked("A requested action was not a valid object.", "write", actions);
    }
    const item = raw as Record<string, unknown>;
    const actionSlug = [item.tool_slug, item.toolSlug, item.slug]
      .find((value): value is string => typeof value === "string" && value.trim().length > 0);
    if (!actionSlug) {
      return blocked("A requested action did not include a verifiable tool slug.", "write", actions);
    }

    const normalizedSlug = actionSlug.trim().toUpperCase();
    const detail = await lookup(normalizedSlug);
    if (!detail) {
      return blocked(`Tool "${normalizedSlug}" is not present in the verified Composio catalogue.`, "write", actions);
    }

    const action: ComposioSessionToolPolicyAction = {
      toolSlug: detail.slug,
      toolkitSlug: detail.toolkit_slug,
      riskLevel: detail.risk_level,
    };
    actions.push(action);

    if (riskOrder[action.riskLevel] > riskOrder[highestRisk]) {
      highestRisk = action.riskLevel;
    }
  }

  if (highestRisk !== "read_only") {
    return blocked(`Tool execution policy violation: Action requires ${highestRisk} access, which exceeds automatic chat session boundaries.`, highestRisk, actions);
  }

  return {
    allowed: true,
    riskLevel: "read_only",
    toolkitSlug: actions[0]?.toolkitSlug ?? "composio",
    actions,
    reason: "All requested actions are verified read-only operations.",
  };
}
