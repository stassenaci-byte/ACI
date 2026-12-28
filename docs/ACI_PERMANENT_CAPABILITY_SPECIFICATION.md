# ACI Permanent Capability Specification

**Status:** Canonical product and self-development requirements  
**Purpose:** Preserve the complete ACI vision across implementation, audits, model discovery, capability scoring, and future self-improvement cycles.

This specification is a requirements contract, not a claim that every capability is implemented or available. Every capability must carry evidence-based status: **planned**, **implemented**, **tested**, **verified_operational**, or **blocked**. A source file, configured provider, successful historical test, mock, or UI screen alone does not prove live operation.

## Architecture and delivery roadmap

The companion [ACI Unified Cognitive Architecture and Delivery Roadmap](ACI_UNIFIED_COGNITIVE_ARCHITECTURE_ROADMAP.md) defines the Cognitive Core, engine contracts, shared artifact model, model selection, long-running creative workflows, multi-view reconstruction, compact-representation research, phased delivery gates, and first end-to-end proof. It is an architecture proposal; implementation status must be established separately through code, tests, and live evidence.

## 1. Founding purpose and six permanent pillars

ACI is a personal intelligence, creation, and execution environment—not merely a chatbot, dashboard, or code-improvement tool.

Founding sequence: **Understand. Remember. Discover. Create. Execute. Evolve.**

The six pillars must remain connected and permanently represented in the capability inventory:

1. **Perception** — understand messages, documents, code, images, drawings, audio, speech, video, and instructions.
2. **Living Memory** — retain and retrieve useful preferences, knowledge, projects, discoveries, decisions, creative assets, and verified lessons with privacy, provenance, correction, export, and deletion controls.
3. **Cognitive Synthesis** — reason across domains and modalities; connect evidence; identify patterns, contradictions, uncertainty, and missing information; solve problems.
4. **Foresight** — conduct scheduled research, detect changes and trends, discover and score opportunities, anticipate needs, and explain uncertainty.
5. **Creation** — create software, websites, applications, games, books, images, drawings, 2D/3D assets, music, audio, video, films, simulations, and business/media assets.
6. **Execution** — carry out authorized workflows; build, test, repair, publish with required approval, monitor, distribute, measure outcomes, and feed verified results back into learning.

No self-improvement roadmap may optimize only coding, scheduler operation, or dashboards while leaving any pillar unassessed.

## 2. Perception and knowledge abilities

ACI should progressively support:
- Text, chat, web pages, code repositories, APIs, structured data, and live information sources.
- PDF, DOC/DOCX, XLS/XLSX, PPT/PPTX, CSV, Markdown, JSON, ZIP and other common formats.
- Images, screenshots, diagrams, charts, drawings, layers, vectors, and 3D assets.
- Audio files, speech, music, sound effects, voice characteristics, waveforms, and transcripts.
- Video and film: scene, shot, motion, timing, subtitles, dialogue, sound, visual continuity, and metadata.
- Cross-modal retrieval and reasoning, with source provenance, freshness, corroboration, conflict handling, and prompt-injection isolation.

## 3. Intelligence, memory, and foresight

Required abilities include:
- Evidence-grounded research across multiple independent sources, source comparison, citations, and confidence/uncertainty reporting.
- Cross-domain reasoning, mathematical and scientific analysis, planning, debugging, forecasting, and decision support.
- Pattern discovery, anomaly detection, causal hypotheses clearly distinguished from proven causes, and identification of unknowns.
- Durable, searchable, owner-controlled memory with provenance, deduplication, versioning, retrieval evaluation, and safe retention.
- Proactive, scheduled research and opportunity monitoring with checkpoints, quotas, fair task selection, pause/resume/stop controls, and honest reports.
- Learning from verified outcomes without treating generated text or an unverified action as evidence of success.

## 4. Creative, media, and mathematical engines

These are first-class product capabilities and must appear in self-development discovery, gap analysis, model research, benchmarks, and roadmaps.

### 4.1 Image and visual-art engine
- Understand, classify, analyze, compare, transform, and edit images when tools permit.
- Create original images and visual assets using actual image-generation models when available, as well as deterministic/procedural methods where suitable.
- Support styles, composition, lighting, typography, diagrams, storyboards, concept art, textures, and exportable assets.
- Distinguish image understanding, image editing, procedural drawing, and generative image creation as separate tested capabilities.

### 4.2 Drawing, illustration, vector, and 3D engine
- Freehand drawing, painting, brushes, layers, erasing, undo/redo, selection, and export.
- Vector paths, SVG, shape construction, illustration, diagrams, and editable layered output.
- 3D geometry, mesh creation, manipulation, materials, camera, animation, and common 3D exports.
- Convert sketches and photographs into structured layers, vectors, meshes, or 3D scenes where technically feasible.
- Preserve editability and provenance rather than returning only flattened images.

### 4.3 VectorStream 3D
Retain **VectorStream 3D** as the named target capability:
- Transform a drawing or photo into layered artwork, vectors, structured 3D assets, and animated scenes.
- Support paths from sketch/photo to editable layers, vector geometry, 3D reconstruction, rigging/animation, and rendered output.
- Permit animation and visual parameters to respond to audio rhythm, frequency bands, amplitude, phase, and other measurable signals.
- Evaluate each conversion stage independently; do not imply perfect photo-to-3D reconstruction without evidence.

### 4.4 Music and audio engine
- Compose original music, melodies, harmonies, arrangements, songs, and soundtracks.
- Generate or synthesize instrument parts, vocals, speech, and sound effects where a capable model or synthesis engine is available.
- Analyze music and sound: tempo, beat, pitch, key, harmony, timbre, structure, lyrics/transcription where permitted, and audio quality.
- Support mixing, mastering, editing, separation where available, and synchronization to video, animation, and scenes.
- Keep procedural synthesis and actual neural/generative music models as distinct routes with separate quality tests.

### 4.5 Video and film engine
ACI must ultimately have a real video-generation capability—not only a script writer, storyboard planner, slideshow builder, or clip assembler.

Required workflows:
- Text-to-video, image-to-video, drawing-to-video, and script/storyboard-to-film.
- Scene and shot generation, camera/motion control, transitions, effects, and scene regeneration/editing.
- Character, object, location, and style consistency across shots.
- Dialogue, narration, voices, music, sound effects, subtitles, lip-sync, and timing.
- Assemble, edit, render, export, and validate finished video/film artifacts.
- Distinguish actual model-generated video from procedural animation, template rendering, and conventional editing.

### 4.6 Compact frequency-domain video and media models
Preserve the user's compact-frequency video-model requirement as a dedicated research and engineering track. It must not be reduced to ordinary file compression or a generic video-generation API.

Investigate and benchmark:
- Compact representations of visual and temporal information using frequency-domain, transform, vector/latent, indexed, sparse, and procedural methods.
- Fourier/FFT and related transforms over temporal and spatial signals; motion, periodicity, phase, amplitude, harmonics, and frequency-band structure.
- Hybrid representations that store reusable scene, object, motion, texture, and sound components and reconstruct only what is needed.
- Frequency-aware encoding, retrieval, generation, interpolation, editing, and synchronization.
- Model architectures that combine learned representations with deterministic signal processing and procedural reconstruction.
- Quality, fidelity, temporal consistency, controllability, editability, storage size, compute, latency, and energy/cost trade-offs.

Do not assume a particular architecture is feasible or superior before research and reproducible experiments. Keep the phrase “compact frequency video models” in capability search terms so the original requirement is not lost.

### 4.7 Frequency, vibration, and mathematical engine
- FFT/Fourier transforms, waveform analysis, amplitude, phase, frequency, harmonics, resonance, vibration, filtering, and signal processing.
- Audio/video synchronization and frequency-reactive animation.
- Numerical methods, simulations, visualization, and mathematical modelling.
- Explain units, assumptions, sampling limits, aliasing, uncertainty, and numerical error.

## 5. Digital humans, characters, and identity

- Create original reusable characters and digital humans.
- With explicit owner authorization and appropriate rights, use reference photos and voice samples to build a consistent character identity.
- Target consistent appearance, voice, speech, lip-sync, expressions, gestures, movement, and animation across scenes.
- Keep identity assets private and permission-controlled; do not infer consent from possession of a file.
- Benchmark identity consistency and disclose when only approximate consistency is available.

## 6. Engineering, tools, and digital products

- Build, test, debug, document, and maintain Android applications, websites, APIs, backend systems, databases, games, automation, and developer tools.
- Generate usable source projects and downloadable artifacts, not only mockups or descriptions.
- Integrate appropriate free/open-source models, libraries, runtimes, and APIs through provider-independent adapters.
- Discover, compare, install, configure, and evaluate tools only within permissions and budget constraints.
- Use deterministic/procedural algorithms when they are more reliable, cheaper, or more controllable than generative models.

## 7. Action, device, and environmental companion

- Browse and research public information; operate connected services and browser workflows within granted permissions.
- Manage projects, tasks, files, and authorized workflows; execute bounded steps with checkpoints and recovery.
- Support voice conversation, read-aloud, speech input, and multimodal interaction.
- Use phone screen, camera, microphone, location, accessibility, and app context only when the owner explicitly grants the relevant Android permission and the action is lawful and visible.
- Clearly distinguish a planned device integration from one that is installed, permissioned, and verified on the physical device.
- Explore offline/local processing when device capability and model licensing make it practical; do not claim unsupported “non-physical GPU” performance.

## 8. Business, opportunity, and real-world outcomes

- Research markets, customers, competitors, suppliers, and distribution channels.
- Discover and rank freelance, employment, self-employment, product, service, and business opportunities.
- Verify Namibia eligibility, payout methods, fees, withdrawal thresholds, net earnings, time to first payment, and scam risk before recommending an opportunity as actionable.
- Create portfolios, proposals, websites, product assets, marketing content, and customer workflows.
- Measure completed work, customer value, retention, and money actually received; never equate a listing, application, or projected revenue with earnings.

## 9. Self-development: mandatory coverage and improvement loop

The self-development engine must use this specification as its permanent coverage baseline.

For every capability and meaningful sub-capability it must:
1. Maintain a canonical capability record, mapped to one or more of the six pillars and the relevant engine above.
2. Inspect the codebase, tests, app UI, integrations, provider/model registry, runtime configuration, documentation, and available live probes.
3. Identify missing, weak, duplicated, blocked, stale, or unverified abilities—even if the owner has not named the gap.
4. Research suitable models, open-source projects, algorithms, datasets, APIs, hardware constraints, licenses, safety issues, and zero-cost routes.
5. Compare providers and approaches by quality, reliability, latency, throughput, memory/storage, compute, privacy, licensing, quotas, and total cost.
6. Prefer free/open-source and user-owned resources. Do not add paid services, subscriptions, hosted GPUs, or fees without explicit owner approval. Never evade quotas or terms.
7. Create a measurable implementation plan with dependencies, risks, acceptance tests, and honest expected limitations.
8. Implement safe changes in isolated branches/PRs; preserve protected files and approval gates.
9. Run unit, integration, regression, safety, performance, and quality tests appropriate to the capability.
10. Verify the exact build/runtime/provider on a live environment when credentials and permission exist; otherwise retain a non-operational status.
11. Measure before/after results and record reproducible evidence, cost, failure modes, and remaining gaps.
12. Save useful verified lessons and schedule follow-up improvements without claiming unconfigured or unverified continuous operation.

The engine must assess all six pillars and all creative/media engines on every full coverage audit. It must not mark a domain “covered” merely because a related UI screen, generic provider adapter, file exporter, or documentation entry exists.

## 10. Required benchmark families

- **Perception:** format coverage, extraction accuracy, modality recognition, retrieval precision/recall, provenance completeness.
- **Living Memory:** recall accuracy, continuity, freshness, conflict resolution, privacy, retention, and correction success.
- **Cognitive Synthesis:** evidence correctness, multi-step reasoning, calibration, contradiction detection, reproducibility.
- **Foresight:** opportunity precision/recall, freshness, false-positive rate, country/payout evidence, useful lead time.
- **Creation:** artifact validity, editability, visual/audio/video quality, consistency, generation success, regeneration success.
- **Execution:** task completion rate, external confirmation, retry/recovery success, safety-policy compliance, rollback and audit integrity.
- **Images/drawing/3D:** perceptual quality, structural validity, editability, layer/vector/mesh correctness, consistency.
- **Music/audio:** musical coherence, timing, pitch/rhythm quality, intelligibility, mix quality, synchronization.
- **Video/film:** temporal coherence, motion quality, scene/character consistency, controllability, audio synchronization, export integrity.
- **Compact frequency media:** reconstruction fidelity, temporal stability, representation size, selective decode/reconstruction, latency, controllability, compute and cost.
- **Frequency/signal:** transform correctness, numerical error, sampling/aliasing handling, reproducibility.
- **Digital humans:** identity consistency, lip-sync, speech/voice consistency, expression and motion quality, privacy controls.

Benchmark claims must identify the dataset/test set, method, sample size, hardware/provider, model version, cost, and reproducibility limits. Targets such as more than 1,000 videos per day are experimental throughput goals, not promises.

## 11. Storage and Google Drive are replaceable infrastructure, not product scope

The storage architecture changed; ACI's abilities did not.

- Google Drive is the preferred user-owned personal file and knowledge vault where available, supporting authorized read, write, search, update, sync, ingestion, and publishing.
- Drive access should persist through secure server-side token handling and automatic refresh/retry where legitimate; ask for reauthorization only when refresh is revoked/invalid or consent is genuinely required.
- Support multiple independent Drive accounts/pools through a provider abstraction, with clear per-account authorization and owner control. Current slot limits are implementation limits, not permanent product limits.
- Keep OAuth tokens encrypted server-side; never place credentials in the APK, logs, prompts, or repository.
- Keep storage provider-independent. R2 or another storage adapter may be optional, but lack of R2 or Drive must not erase ACI's reasoning, creation, model-routing, or execution capabilities.
- Minimize duplicate storage and prefer references/indexes or compact representations when safe, while preserving recoverability and user control.
- Never delete or overwrite user files without the required approval.

## 12. Non-negotiable constraints and truthfulness

- Zero-cost-first: no paid APIs, subscriptions, rented GPUs, paid infrastructure, or purchases without explicit approval.
- Respect provider quotas, licenses, privacy, copyright, safety, and platform rules.
- No secrets in APKs, logs, prompts, source, PRs, or generated artifacts.
- No production deployments, production migrations, account/credential changes, destructive actions, or sensitive sharing without the required approval.
- Report what is implemented, tested, live-verified, blocked, or only planned. Do not fabricate model availability, image/video/music outputs, throughput, autonomy, or revenue.
- ACI remains an AI system, not a sentient being; its value is measured by useful, safe, verified outcomes.
