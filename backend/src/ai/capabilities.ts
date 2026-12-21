export type CapabilityStatus =
  | "implemented"
  | "planned"
  | "blocked"
  | "degraded";

export type ResourceCost = "free" | "paid" | "unknown";

export interface CapabilityDescriptor {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly status: CapabilityStatus;
  readonly executionModes: readonly string[];
  readonly storageIndependent: boolean;
  readonly requiresExternalCompute: boolean;
}

export interface ExecutionCandidate {
  readonly id: string;
  readonly provider: string;
  readonly capabilities: readonly string[];
  readonly cost: ResourceCost;
  readonly available: boolean;
  readonly qualityScore: number;
  readonly latencyScore: number;
  readonly priority?: number;
}

export interface RoutePolicy {
  readonly requiredCapability: string;
  readonly preferFree?: boolean;
  readonly minimumQuality?: number;
  readonly excludedProviders?: readonly string[];
}

export interface RouteDecision {
  readonly selected: ExecutionCandidate;
  readonly score: number;
  readonly reasons: readonly string[];
  readonly alternatives: readonly string[];
}

export const ACI_CAPABILITIES: readonly CapabilityDescriptor[] = [
  {
    id: "chat_reasoning",
    name: "Conversation and reasoning",
    description: "Owner-authenticated conversational inference through the configured Gemini adapter.",
    status: "implemented",
    executionModes: ["remote_model"],
    storageIndependent: true,
    requiresExternalCompute: false,
  },
  {
    id: "chat_history",
    name: "Conversation history and search",
    description: "D1-backed conversation persistence, reopenable turns and owner-scoped substring search.",
    status: "implemented",
    executionModes: ["d1"],
    storageIndependent: true,
    requiresExternalCompute: false,
  },
  {
    id: "provider_routing",
    name: "Provider-neutral model registry",
    description: "Resolve enabled model identifiers to typed provider adapters; multi-provider fallback is not yet connected.",
    status: "implemented",
    executionModes: ["provider_adapter"],
    storageIndependent: true,
    requiresExternalCompute: false,
  },
  {
    id: "web_research",
    name: "Research and source verification",
    description: "Search public sources, preserve provenance, compare claims and summarize evidence.",
    status: "planned",
    executionModes: ["web_search", "retrieval"],
    storageIndependent: true,
    requiresExternalCompute: false,
  },
  {
    id: "knowledge_memory",
    name: "Long-term memory and knowledge",
    description: "Versioned facts, source provenance, cross-chat retrieval, correction and export.",
    status: "planned",
    executionModes: ["d1", "retrieval", "embeddings"],
    storageIndependent: true,
    requiresExternalCompute: false,
  },
  {
    id: "autonomous_missions",
    name: "Durable autonomous missions",
    description: "Queued multi-step work with leases, retries, cancellation, recovery and owner approvals.",
    status: "planned",
    executionModes: ["durable_workflow", "queue"],
    storageIndependent: true,
    requiresExternalCompute: false,
  },
  {
    id: "software_factory",
    name: "Software and website factory",
    description: "Create projects, edit source, build, test, inspect failures and prepare reviewable releases.",
    status: "planned",
    executionModes: ["git", "build_worker", "test_runner"],
    storageIndependent: true,
    requiresExternalCompute: true,
  },
  {
    id: "procedural_graphics",
    name: "Procedural graphics and drawing",
    description: "Deterministic vector, raster, chart and geometry generation without generative inference.",
    status: "planned",
    executionModes: ["svg", "canvas", "raster"],
    storageIndependent: true,
    requiresExternalCompute: false,
  },
  {
    id: "procedural_video",
    name: "Procedural video production",
    description: "Template-driven animation, compositing, captions, audio mixing and deterministic rendering.",
    status: "planned",
    executionModes: ["ffmpeg", "procedural_renderer"],
    storageIndependent: true,
    requiresExternalCompute: true,
  },
  {
    id: "signal_analysis",
    name: "Frequency and vibration analysis",
    description: "Hann-windowed radix-2 FFT, frequency peaks, RMS, crest factor and bounded spectrum output.",
    status: "implemented",
    executionModes: ["dsp", "fft", "spectrum"],
    storageIndependent: true,
    requiresExternalCompute: false,
  },
  {
    id: "audio_music",
    name: "Audio and music production",
    description: "Procedural synthesis, editing, mixing, transcription and optional model-assisted generation.",
    status: "planned",
    executionModes: ["dsp", "synthesizer", "audio_model"],
    storageIndependent: true,
    requiresExternalCompute: true,
  },
  {
    id: "three_d",
    name: "3D geometry and animation",
    description: "Mesh generation, procedural scenes, rigging, animation and rendering.",
    status: "planned",
    executionModes: ["geometry", "webgl", "renderer"],
    storageIndependent: true,
    requiresExternalCompute: true,
  },
  {
    id: "image_generation",
    name: "Generative image creation",
    description: "Image generation and editing through an explicitly configured image model.",
    status: "planned",
    executionModes: ["image_model"],
    storageIndependent: true,
    requiresExternalCompute: true,
  },
  {
    id: "video_generation",
    name: "Generative video and film",
    description: "Model-generated shots, character continuity, multi-shot assembly and quality validation.",
    status: "planned",
    executionModes: ["video_model", "gpu_worker", "ffmpeg"],
    storageIndependent: false,
    requiresExternalCompute: true,
  },
  {
    id: "digital_identity",
    name: "Authorized digital humans and characters",
    description: "Consistent user-authorized likeness, voice, motion, expressions and scene continuity.",
    status: "planned",
    executionModes: ["vision_model", "audio_model", "video_model"],
    storageIndependent: false,
    requiresExternalCompute: true,
  },
  {
    id: "android_agent",
    name: "Android personal agent",
    description: "Permission-scoped device actions, app intents, file workflows and user-visible automation.",
    status: "planned",
    executionModes: ["android_intents", "accessibility_opt_in"],
    storageIndependent: true,
    requiresExternalCompute: false,
  },
  {
    id: "income_partner",
    name: "Income and business partner",
    description: "Eligibility checks, opportunity research, portfolio preparation and submission tracking.",
    status: "planned",
    executionModes: ["research", "workflow", "owner_approval"],
    storageIndependent: true,
    requiresExternalCompute: false,
  },
  {
    id: "publishing",
    name: "Marketing and publishing",
    description: "Prepare campaigns and releases, connect approved platforms and measure outcomes.",
    status: "planned",
    executionModes: ["platform_api", "owner_approval"],
    storageIndependent: false,
    requiresExternalCompute: false,
  },
] as const;

export function listCapabilities(): CapabilityDescriptor[] {
  return ACI_CAPABILITIES.map((item) => ({
    ...item,
    executionModes: [...item.executionModes],
  }));
}

/**
 * Deterministic free-first route selection. This function never calls a provider;
 * it only chooses among candidates that the caller has already health-checked.
 */
export function selectExecutionRoute(
  policy: RoutePolicy,
  candidates: readonly ExecutionCandidate[]
): RouteDecision {
  const minimumQuality = policy.minimumQuality ?? 0;
  const excluded = new Set(policy.excludedProviders ?? []);
  const eligible = candidates.filter((candidate) =>
    candidate.available &&
    candidate.capabilities.includes(policy.requiredCapability) &&
    !excluded.has(candidate.provider) &&
    Number.isFinite(candidate.qualityScore) &&
    candidate.qualityScore >= minimumQuality &&
    Number.isFinite(candidate.latencyScore) &&
    candidate.qualityScore >= 0 &&
    candidate.qualityScore <= 100 &&
    candidate.latencyScore >= 0 &&
    candidate.latencyScore <= 100
  );

  if (eligible.length === 0) {
    throw new Error(`No healthy execution route satisfies capability "${policy.requiredCapability}".`);
  }

  const scored = eligible.map((candidate) => {
    const freeBonus = policy.preferFree && candidate.cost === "free" ? 30 : 0;
    const paidPenalty = policy.preferFree && candidate.cost === "paid" ? 30 : 0;
    const unknownPenalty = policy.preferFree && candidate.cost === "unknown" ? 10 : 0;
    const priority = candidate.priority ?? 0;
    const score =
      candidate.qualityScore * 0.65 +
      candidate.latencyScore * 0.2 +
      priority * 0.15 +
      freeBonus -
      paidPenalty -
      unknownPenalty;
    return { candidate, score };
  }).sort((a, b) =>
    b.score - a.score ||
    a.candidate.provider.localeCompare(b.candidate.provider) ||
    a.candidate.id.localeCompare(b.candidate.id)
  );

  const winner = scored[0]!;
  const reasons = [
    `Supports required capability: ${policy.requiredCapability}.`,
    `Quality score ${winner.candidate.qualityScore}/100 meets minimum ${minimumQuality}/100.`,
    `Availability check passed for ${winner.candidate.provider}.`,
  ];
  if (policy.preferFree) {
    reasons.push(
      winner.candidate.cost === "free"
        ? "Free route preferred and selected."
        : `No higher-scoring eligible free route; selected cost tier is ${winner.candidate.cost}.`
    );
  }

  return {
    selected: winner.candidate,
    score: Math.round(winner.score * 100) / 100,
    reasons,
    alternatives: scored.slice(1).map((entry) => entry.candidate.id),
  };
}
