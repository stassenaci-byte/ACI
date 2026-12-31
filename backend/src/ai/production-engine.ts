import type { CognitiveEngine } from "./cognitive-core.js";
import { validateProductionProject } from "./production-contract.js";

/** Validates a shared project manifest before any production task can be scheduled. */
export function createProductionValidationCognitiveEngine(): CognitiveEngine {
  return {
    descriptor: {
      id: "production.validate_manifest",
      version: "1.0.0",
      capabilities: [
        "shared_studio_manifest",
        "scene_shot_timeline_validation",
        "asset_provenance",
        "task_dependency_validation",
        "reference_consent_validation",
        "quality_gate_validation",
      ],
      status: "ready",
    },
    async execute(input) {
      const project = input.project ?? input.manifest;
      if (!project || typeof project !== "object") {
        throw new Error("A production project manifest is required.");
      }
      return validateProductionProject(project);
    },
  };
}
