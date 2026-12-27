export type ExistingImagePolicy =
  | "acceptable"
  | "uncertain_verify"
  | "original_capture_required"
  | "not_required";

export interface ImageRequirementAssessment {
  existing_image_policy: ExistingImagePolicy;
  summary: string;
  explanation: string;
  warnings: string[];
  recommended_workflow: string;
  suggested_search_query: string | null;
  requires_image_generation: boolean;
}

export interface VisionAnalysisResult {
  summary: string;
  visible_text: string[];
  objects: string[];
  products_or_brands: string[];
  instruction_explanation: string;
  suitability_notes: string;
  risk_flags: string[];
}

const ORIGINAL_CAPTURE_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  {
    re: /\b(selfie|id card|passport|driver'?s? licen[cs]e|kyc|face scan|holding paper|handwritten note|biometric)\b/i,
    reason: "Identity verification, selfies, and handwritten proof must always come from genuine user capture.",
  },
  {
    re: /\b(your screen|screenshot of|take a screenshot|proof of (signup|registration|payment|follow|like|comment|subscription|order|install)|receipt|invoice you received)\b/i,
    reason: "Proof screenshots and receipts must show your own real action — never reuse unrelated images.",
  },
  {
    re: /\b(take a photo of|photo you took|real[- ]world photo|your (home|desk|room|car|pet|meal|receipt|store|street)|original photo|no stock)\b/i,
    reason: "This task specifically requests an original photo captured by you rather than an existing stock or web image.",
  },
];

const EXISTING_IMAGE_ACCEPTABLE_PATTERNS = [
  /\b(find (an|a|any) (image|photo|picture)|stock photo|reference image|mood ?board|example image|product image|banner|thumbnail|wallpaper|icon|illustration|background|collection of|dataset|gallery|find \d+ images?)\b/i,
];

const IMAGE_TOPIC_PATTERNS = [
  /\b(image|photo|picture|visual|graphic|logo|icon|thumbnail|banner|screenshot|diagram|chart|poster|illustration)\b/i,
];

function extractSuggestedQuery(title: string, instructions: string, hint?: string): string {
  const raw = (hint?.trim() || `${title} ${instructions.slice(0, 140)}`)
    .replace(/\b(find|search|upload|submit|attach|provide|take|create|need|please|task|microworker|image|images|photo|photos|picture|pictures|screenshot|proof|high|resolution|quality|with|for|the|and|that|this|your|from)\b/gi, " ")
    .replace(/[^a-zA-Z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = raw.split(" ").filter((w) => w.length >= 2).slice(0, 6);
  return words.join(" ") || title.trim().slice(0, 60) || "product photo";
}

export function assessMicroworkerImageRequirement(input: {
  title: string;
  instructions: string;
  imageHint?: string | null;
}): ImageRequirementAssessment {
  const title = input.title.trim();
  const instructions = input.instructions.trim();
  const combined = `${title}\n${instructions}\n${input.imageHint ?? ""}`.trim();

  if (!combined) {
    return {
      existing_image_policy: "uncertain_verify",
      summary: "Insufficient task details to verify image rules.",
      explanation: "Paste the task title and instructions so ACI can check whether an existing licensed image is allowed.",
      warnings: ["Do not submit any image until you confirm the task's rules."],
      recommended_workflow: "Review task instructions first.",
      suggested_search_query: null,
      requires_image_generation: false,
    };
  }

  for (const rule of ORIGINAL_CAPTURE_PATTERNS) {
    if (rule.re.test(combined)) {
      return {
        existing_image_policy: "original_capture_required",
        summary: "Original user capture required — do NOT use web/stock images.",
        explanation: rule.reason,
        warnings: [
          "Never submit unrelated web images, fabricated evidence, or misleading proof.",
          "Complete the requested action yourself and capture a genuine screenshot or photo.",
        ],
        recommended_workflow:
          "Use on-device Inspect & Edit only to verify readability or crop/compress your own real capture before uploading in Microworker.",
        suggested_search_query: null,
        requires_image_generation: false,
      };
    }
  }

  const mentionsImages = IMAGE_TOPIC_PATTERNS.some((re) => re.test(combined));
  if (!mentionsImages) {
    return {
      existing_image_policy: "not_required",
      summary: "No image requirement detected in task text.",
      explanation:
        "This task does not appear to request an image upload. Search existing images only if you need a visual reference.",
      warnings: [],
      recommended_workflow: "Proceed with normal task review in the Microworker browser.",
      suggested_search_query: null,
      requires_image_generation: false,
    };
  }

  const clearlyAllowsExisting = EXISTING_IMAGE_ACCEPTABLE_PATTERNS.some((re) => re.test(combined));
  const query = extractSuggestedQuery(title, instructions, input.imageHint ?? undefined);

  if (clearlyAllowsExisting) {
    return {
      existing_image_policy: "acceptable",
      summary: "Existing licensed images appear acceptable.",
      explanation:
        "Use fast image retrieval first (Openverse / Wikimedia Commons) with license filtering and attribution instead of paying for image generation.",
      warnings: [
        "Verify the selected image matches the exact subject and license required by the requester.",
        "Keep attribution details ready when using Creative Commons images.",
      ],
      recommended_workflow:
        "Search existing images → compare candidates → optionally crop/resize on-device → review before uploading.",
      suggested_search_query: query,
      requires_image_generation: false,
    };
  }

  return {
    existing_image_policy: "uncertain_verify",
    summary: "Image mentioned — verify whether existing licensed images are permitted.",
    explanation:
      "The instructions mention an image, but do not clearly state whether existing licensed images or original captures are required.",
    warnings: [
      "Check the requester's rules before using a web image; never submit misleading proof.",
      "Prefer Creative Commons / Public Domain sources if existing images are allowed.",
    ],
    recommended_workflow:
      "Search existing candidates for review, and only use on-device crop/resize after confirming the task allows them.",
    suggested_search_query: query,
    requires_image_generation: false,
  };
}

export function buildVisionAnalysisPrompt(userPrompt?: string | null): string {
  const focus = userPrompt?.trim()
    ? `\nSpecific owner question/task context: ${userPrompt.trim().slice(0, 1200)}`
    : "";
  return (
    "Inspect this image carefully and respond ONLY with a valid JSON object matching this exact structure:\n" +
    `{\n` +
    `  "summary": "Concise 1-2 sentence description of what is shown",\n` +
    `  "visible_text": ["Exact readable text strings seen in the image"],\n` +
    `  "objects": ["Main objects or UI elements visible"],\n` +
    `  "products_or_brands": ["Recognizable products, logos, or brands only if clearly visible"],\n` +
    `  "instruction_explanation": "If the image shows instructions, a form, or a screenshot task, explain clearly what it asks. Otherwise write 'No explicit instructions visible.'",\n` +
    `  "suitability_notes": "Notes on image clarity, framing, watermarks, or usability",\n` +
    `  "risk_flags": ["Any watermark, blurry text, personal data/ID exposure, misleading proof risk, or empty array"]\n` +
    `}\n` +
    "Never fabricate text, brands, or evidence that is not clearly visible." +
    focus
  );
}

function asStringArray(value: unknown, maxItems = 20): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter(Boolean)
    .slice(0, maxItems);
}

export function parseVisionAnalysisResponse(
  rawText: string,
  parsedJson?: unknown
): VisionAnalysisResult {
  let obj: Record<string, unknown> | null = null;
  if (parsedJson && typeof parsedJson === "object" && !Array.isArray(parsedJson)) {
    obj = parsedJson as Record<string, unknown>;
  } else {
    const cleaned = rawText
      .trim()
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/i, "");
    try {
      const candidate = JSON.parse(cleaned) as unknown;
      if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
        obj = candidate as Record<string, unknown>;
      }
    } catch {
      obj = null;
    }
  }

  if (!obj) {
    return {
      summary: rawText.trim().slice(0, 600) || "Image inspected, but structured output could not be parsed.",
      visible_text: [],
      objects: [],
      products_or_brands: [],
      instruction_explanation: "See summary above.",
      suitability_notes: "Review visually before using.",
      risk_flags: [],
    };
  }

  return {
    summary: typeof obj.summary === "string" ? obj.summary.trim().slice(0, 800) : "Image analyzed.",
    visible_text: asStringArray(obj.visible_text, 25),
    objects: asStringArray(obj.objects, 20),
    products_or_brands: asStringArray(obj.products_or_brands, 15),
    instruction_explanation:
      typeof obj.instruction_explanation === "string"
        ? obj.instruction_explanation.trim().slice(0, 800)
        : "No explicit instructions visible.",
    suitability_notes:
      typeof obj.suitability_notes === "string"
        ? obj.suitability_notes.trim().slice(0, 600)
        : "Review visually before using.",
    risk_flags: asStringArray(obj.risk_flags, 10),
  };
}
