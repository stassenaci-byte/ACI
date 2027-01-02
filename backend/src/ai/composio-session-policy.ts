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
  risk_level: "read_only" | "write" | "destructive" | "financial_or_external_send";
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
    const toolSlug = typeof item.tool_slug === "string" ? item.tool_slug.trim().toUpperCase() : "";
    if (!toolSlug) {
      return blocked("A requested action lacked a valid tool slug.", "write", actions);
    }

    const detail = await lookup(toolSlug);
    if (!detail) {
      return blocked(`Tool ${toolSlug} was not found in the verified Composio catalogue.`, "write", actions);
    }

    const riskLevel = detail.risk_level;
    const actionObj: ComposioSessionToolPolicyAction = {
      toolSlug,
      toolkitSlug: detail.toolkit_slug,
      riskLevel,
    };
    actions.push(actionObj);

    if (riskOrder[riskLevel] > riskOrder[highestRisk]) {
      highestRisk = riskLevel;
    }
  }

  if (highestRisk !== "read_only") {
    return blocked(`Execution includes actions with risk level ${highestRisk}, requiring explicit owner policy review.`, highestRisk, actions);
  }

  return {
    allowed: true,
    riskLevel: "read_only",
    toolkitSlug: actions[0]?.toolkitSlug ?? "composio",
    actions,
    reason: "All requested actions are verified read-only operations.",
  };
}
