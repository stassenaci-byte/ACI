# ACI Phase A — Capability Evidence Audit

**Audit type:** Source-tree and existing inventory inspection.
**Audited refs:** main `17c08a3ab7688bddb4eb8f3bda0a8fa450c1d611`; architecture branch at audit time `979a9267835621f62d34a0757ddb66b3c09f1e40`.
**Important:** This is a source-level audit, not a live production or physical-device test. The existing feature inventory records automated test coverage for many features but labels live backend/device verification as pending. This document does not independently rerun CI or production probes.

## 1. Status definitions

- **Source present:** identifiable implementation code exists.
- **Test evidence:** automated tests are referenced by the existing feature inventory; this audit has not rerun them.
- **UI evidence:** an Android screen/controller is present in the source tree.
- **Live operational:** must be demonstrated against the deployed Worker or physical device. No live operational claim is made here.
- **Research gap:** required technical approach has not yet been evidenced in the inspected source tree.

## 2. Evidence matrix

| Engine / capability | Source evidence found | Current evidence-based assessment | Main gap / next proof |
|---|---|---|---|
| Cognitive Core / reasoning | `backend/src/ai/routed-inference.ts`, `model-router.ts`, `chat-tool-router.ts`, `grounding.ts`, `self-evaluator.ts`; `routes/chat.ts` | Routed chat and task classification exist. A complete goal-plan-delegate-evaluate workflow across specialized engines is not established by these files alone. | Define typed goal/plan/engine contracts; prove a task is delegated to two engines, validated and resumed. |
| Model intelligence / orchestration | `provider-registry.ts`, `provider.ts`, `gemini.ts`, `workers-ai.ts`, `openai-compatible.ts`, `openai.ts`, `model-router.ts` | Multiple provider adapters and task-type routing exist. This is provider routing, not yet a demonstrated specialist-model marketplace with benchmark-based selection and multi-model collaboration. | Add task/capability metadata, license/cost/quota/resource filters, measured benchmark selection and verifier workflows. |
| Memory and knowledge | `routes/memory.ts`, `routes/knowledge.ts`, `ai/memory-retrieval.ts`, `ai/knowledge-freshness.ts`, `db/memory.ts`, `db/knowledge.ts`, `db/knowledge-freshness.ts` | Persistent memory, knowledge retrieval and freshness/versioning foundations are present in source and documented inventory. | Verify live persistence, owner isolation, source freshness, correction/deletion and cross-engine retrieval. |
| Perception / document ingestion | `routes/drive.ts`, `routes/files.ts`, `backend/src` Office/ZIP extraction module referenced in feature inventory | Drive/file ingestion and Office/ZIP extraction are documented as implemented/tested. | Expand modality-specific accuracy evaluation; verify large/complex files and live Drive ingestion. |
| Image intelligence | `routes/images.ts`, `ai/image-intelligence.ts`, Android `ImageStudioScreen.kt`, `core/media/LocalImageProcessor.kt` | Image analysis/search and image workflow UI exist. The inspected evidence does not establish a native generative image model or advanced identity reconstruction. | Separate image understanding, search, local processing, editing and actual model generation in registry; test each independently. |
| Drawing / vector | Android `DrawingStudioScreen.kt`; `creations/generators.ts` | A local Compose drawing canvas and SVG artifact generation are documented. | Add editable layer/vector-path model, precision tracing and structured import/export; verify editing survives round trips. |
| Identity reconstruction | No dedicated face/identity reconstruction or consent-reference pipeline identified in inspected source paths. | Not established. | Design privacy/consent controls, reference asset lifecycle, identity consistency tests and abuse safeguards before implementation. |
| Video / film | No dedicated video-generation, scene orchestration, timeline/render pipeline identified in inspected backend source paths. | Not established. | Build resumable scene/shot project model and connect actual video-generation providers only when available; measure continuity and rendering. |
| Music / audio / voice | `creations/generators.ts`; Android audio/TTS source such as `core/audio/AciTtsPlayer.kt` | Procedural WAV creation and Android text-to-speech are documented. These do not establish generative music, neural voice cloning or professional audio production. | Add waveform/audio analysis and distinguish local TTS, procedural synthesis and model-generated audio; require consent for voice replication. |
| Frequency / vibration mathematics | No dedicated FFT/Fourier, spectral analysis, vibration or motion-signal engine identified in inspected source paths. | Research/implementation gap. | Add tested numerical library and reproducible FFT, waveform, phase, harmonics and motion benchmarks. |
| Compact information / frequency video models | No dedicated compact media representation, encoder/decoder or frequency-domain video model identified. | Experimental research gap; the approximately 1 MB film concept is not implemented or proven. | Establish codec/latent/vector/procedural baselines and held-out reconstruction benchmarks before proposing a novel representation. |
| Compact AI models | Provider registry supports configured providers/models, but no evidence in inspected files of systematic local quantized-model catalog, hardware benchmark suite or compact-model lifecycle. | Partial provider foundation; compact-model capability not established. | Build model inventory with license, memory, latency, task quality and device/server requirements. |
| 3D / spatial reconstruction | `creations/generators.ts` with OBJ/STL formats per feature inventory | Procedural 3D file generation/export exists. Multi-view photogrammetry, camera-pose estimation, depth reconstruction and rotatable scene pipeline are not established. | Add guided capture, pose estimation, point-cloud/mesh reconstruction, held-out-view validation and viewer. |
| Software / game creation | Self-improvement modules, GitHub integration and artifact generators; Android build/test workflows | Code analysis, safe PR workflows and document/web/structured artifact generation foundations exist. A full game engine or complete autonomous app-publishing workflow is not established. | Prove reproducible build/test/package pipeline; separately scope games and publishing with approval gates. |
| Scientific research / simulation | `ai/grounding.ts`, resource discovery, research-oriented retrieval and task infrastructure | Evidence retrieval and reasoning support exist; a dedicated reproducible scientific simulation/numerical engine is not established. | Add domain-specific validated solvers, units/error handling, reproducibility manifests and benchmark suites. |
| Execution / self-improvement | `ai/improvement-engine.ts`, `improvement-analyzer.ts`, `improvement-repair.ts`, `improvement-safety.ts`, `ai/task-executor.ts`, `routes/improvements.ts`, `routes/tasks.ts` | Significant source foundation for repository analysis, isolated PRs, CI verification/repair and leased task execution. Live scheduler, live GitHub actions and production operation remain separate verification questions. | Verify actual deployed runtime, quota handling, pause/resume/cancel, failure recovery and evidence-backed learning. |
| Mobile companion / integrations | Android `MainActivity.kt`, device inspector, voice/TTS, Drive/GitHub and integration controllers/screens | Android companion UI and permissioned integration foundations exist. Physical-device behavior and full screen/camera/location/accessibility workflows are not established by source presence. | Physical-device tests and explicit permission/security review for each device capability. |
| Business / opportunity intelligence | `routes/income.ts`, `routes/opportunities.ts`, `ai/opportunity-ranking.ts`, `ai/opportunity-monitor.ts`, Android income/opportunity screens | Opportunity tracking, ranking and eligibility/scam checks are present. Actual earnings, payouts or successful external work are not proven by these systems. | Verify each platform's Namibia eligibility, fees, payout receipt and user-authorized execution outcomes. |
| Google Drive storage | `routes/drive.ts`, `db/drive.ts`, Android Drive/storage screens | Five-slot OAuth and Drive workflows are documented in the existing inventory. Current live connection state and durable refresh behavior require live probes. | Test one account end-to-end, refresh-token persistence/recovery, reconnect behavior and owner isolation before expanding slots. |

## 3. Cross-cutting architectural gaps

1. **No explicit universal engine contract is evidenced yet.** Define versioned inputs/outputs, capability declarations, cancellation, deadlines, checkpoints, health and limitations.
2. **No universal artifact lineage contract is evidenced yet.** Define owner scope, hashes, source references, transformation lineage, consent, validation and retention.
3. **Provider routing is not the same as specialist orchestration.** Add measured capability-based model selection and multi-engine delegation.
4. **Tests are not live proof.** Keep source/test/UI/live evidence as separate fields; attach commit, workflow run, runtime probe and device test references.
5. **Creative output types are not interchangeable.** SVG/OBJ/STL/WAV generation, image analysis, TTS and actual neural image/video/music generation must remain distinct capabilities.
6. **Research ambitions need baselines.** Frequency media encoding, 1 MB film representation, multi-view reconstruction and compact models require reproducible comparisons, not status labels based on intent.

## 4. Recommended implementation sequence

1. Define capability IDs and a versioned engine contract.
2. Extend the capability registry to expose evidence level, limitations, dependencies, benchmark references and live-probe timestamp.
3. Connect existing chat, memory, provider routing and task execution through adapters without breaking existing APIs.
4. Add shared artifact references and provenance.
5. Demonstrate one research-plus-creation workflow delegated across at least two engines, with deterministic verification and resume after failure.
6. Then develop specialist pipelines in measured vertical slices: frequency utilities, multi-view reconstruction, image generation, audio/music, video/film and compact-representation research.

## 5. Audit limitations

- Source-tree review is based on the inspected GitHub branch and the existing `docs/ACI_FEATURE_INVENTORY.md`.
- This audit did not execute backend tests, Android tests, CI, production probes, Google OAuth, Drive synchronization or physical-device interactions.
- Absence from the inspected source paths means "not established by this audit", not proof that no prototype exists anywhere.
- Re-audit after implementation and record exact commit/test/runtime evidence.