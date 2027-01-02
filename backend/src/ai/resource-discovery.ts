export type ResourceCategory =
  | "ai_inference"
  | "storage"
  | "media_creation"
  | "document_tools"
  | "code_hosting"
  | "income_research";

export interface DiscoverableResource {
  id: string;
  name: string;
  category: ResourceCategory;
  zero_cost_tier: boolean;
  pricing_note: string;
  namibia_notes: string;
  requires_approval: boolean;
  requires_external_key: boolean;
  capabilities: string[];
  limitations: string;
}

const CATALOG: DiscoverableResource[] = [
  {
    id: "gemini_free_tier",
    name: "Google Gemini API (Free Tier)",
    category: "ai_inference",
    zero_cost_tier: true,
    pricing_note: "Free tier available with rate/daily quotas; verify live limits in Google AI Studio.",
    namibia_notes: "Check country availability directly in Google AI Studio before enabling billing.",
    requires_approval: false,
    requires_external_key: true,
    capabilities: ["text", "reasoning", "coding", "multimodal", "streaming", "structured_json"],
    limitations: "Rate-limited on free tier; requires GEMINI_API_KEY Worker secret.",
  },
  {
    id: "cloudflare_workers_ai",
    name: "Cloudflare Workers AI (Native Binding)",
    category: "ai_inference",
    zero_cost_tier: true,
    pricing_note: "Daily free neuron allowance included on Cloudflare Workers free plan; verify current allowance in dashboard.",
    namibia_notes: "Global edge inference; no external API key needed when [ai] binding is enabled.",
    requires_approval: true,
    requires_external_key: false,
    capabilities: ["text", "fast_qa", "fallback_inference"],
    limitations: "Text-only fallback adapter in ACI; requires owner approval to add [ai] binding.",
  },
  {
    id: "ollama_local",
    name: "Ollama / LM Studio (OpenAI-Compatible Local)",
    category: "ai_inference",
    zero_cost_tier: true,
    pricing_note: "100% free open-source local execution on hardware with enough RAM/GPU.",
    namibia_notes: "Works offline once model weights are downloaded.",
    requires_approval: true,
    requires_external_key: false,
    capabilities: ["text", "coding", "offline_fallback"],
    limitations: "Needs a reachable host/tunnel; not runnable inside a Cloudflare Worker itself.",
  },
  {
    id: "aci_builtin_generators",
    name: "ACI Built-In Artifact Generators",
    category: "document_tools",
    zero_cost_tier: true,
    pricing_note: "$0 built-in pure TypeScript/Android generators — zero external API calls.",
    namibia_notes: "Works reliably even on low bandwidth or offline on Android.",
    requires_approval: false,
    requires_external_key: false,
    capabilities: ["docx", "xlsx", "csv", "pptx", "html", "svg", "obj", "stl", "wav", "md", "json"],
    limitations: "Procedural/structured outputs (not photorealistic diffusion imagery or neural video).",
  },
  {
    id: "android_tts_drawing",
    name: "Android On-Device Drawing, Photo Edit, TTS & Voice Input",
    category: "media_creation",
    zero_cost_tier: true,
    pricing_note: "$0 native Android APIs (Canvas, Photo Picker, TextToSpeech, RecognizerIntent).",
    namibia_notes: "Zero dangerous storage or mic permissions; works with offline TTS voices.",
    requires_approval: false,
    requires_external_key: false,
    capabilities: ["freehand_drawing", "photo_annotation", "png_export", "read_aloud_tts", "voice_input"],
    limitations: "No neural diffusion painting or AI video synthesis on-device.",
  },
  {
    id: "google_drive_5slot",
    name: "Google Drive via Composio",
    category: "storage",
    zero_cost_tier: true,
    pricing_note: "Uses the owner's existing Google Drive storage through ACI's shared Composio integration.",
    namibia_notes: "Connect through Composio-hosted authorization; no separate Google OAuth client secret is required.",
    requires_approval: true,
    requires_external_key: true,
    capabilities: ["tool_discovery", "read", "search", "upload", "create", "update", "delete", "grounding"],
    limitations: "Chat execution is read-only by default; uploads, sharing, edits and deletion require explicit owner approval.",
  },
  {
    id: "github_free",
    name: "GitHub Repositories & Actions",
    category: "code_hosting",
    zero_cost_tier: true,
    pricing_note: "Free tier supports repos, isolated branches, PRs, and CI verification.",
    namibia_notes: "Used by ACI self-improvement engine; never pushes directly to main.",
    requires_approval: true,
    requires_external_key: true,
    capabilities: ["branching", "pull_requests", "ci_verification", "self_improvement"],
    limitations: "Requires GITHUB_TOKEN secret and owner PR approval.",
  },
  {
    id: "namibia_income_checklist",
    name: "Namibia Remote Income Verification Checklist",
    category: "income_research",
    zero_cost_tier: true,
    pricing_note: "$0 local tracking + deterministic scam/fee screening; zero guarantees or auto-applications.",
    namibia_notes: "Always confirm NAD payout method, wire/PayPal/Payoneer fees, tax obligations, and country eligibility directly on each platform.",
    requires_approval: true,
    requires_external_key: false,
    capabilities: ["scam_screening", "fee_tracking", "ledger", "approval_gate"],
    limitations: "Live job board scraping is intentionally omitted to respect ToS and avoid unverified claims.",
  },
];

export function discoverResources(options?: {
  category?: string;
  zeroCostOnly?: boolean;
}): DiscoverableResource[] {
  const categoryFilter = options?.category?.trim().toLowerCase() || "";
  const zeroCostOnly = options?.zeroCostOnly !== false;
  return CATALOG.filter((item) => {
    if (zeroCostOnly && !item.zero_cost_tier) return false;
    if (categoryFilter && item.category !== categoryFilter) return false;
    return true;
  });
}
