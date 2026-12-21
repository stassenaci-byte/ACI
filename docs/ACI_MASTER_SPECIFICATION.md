# ACI Master Product & Engineering Specification

**Product:** Artificial Cognitive Intelligence (ACI)  
**Repository:** `stassenaci-byte/ACI`  
**Status:** Master target specification; implementation status must be tracked separately from requirements.  
**Primary client:** Lightweight Android application, Android 13 compatible.  
**Execution:** Cloud/backend orchestration plus selected external models, tools, compute and user-authorized device capabilities.  
**Operating principle:** Free-first, provider-independent, modular, verifiable and permission-controlled.

---

## 1. Product definition

ACI is a persistent personal intelligence, creation and execution platform. It is not merely a chatbot, an app builder, a wrapper around one model, or a dashboard.

The owner describes an outcome in natural language. ACI should understand the intent, retrieve relevant memory, research what is needed, plan the work, select the best available tools and models, execute independent tasks in parallel, test the results, recover from failures, preserve project state and deliver the result. It should ask the owner only when a decision, permission or high-impact approval is genuinely required.

ACI must own its identity, memory, project history, tool registry, workflows and accumulated experience independently of any AI model or external storage vendor.

### 1.1 Product promises

- One conversational control centre for the complete system.
- One persistent memory and project history across sessions, devices and model providers.
- A unified creation system spanning software, media, science, documents and digital products.
- Multiple specialized models and non-model tools coordinated as one system.
- Autonomous, resumable, parallel missions with transparent progress.
- Provider substitution when a tool is unavailable, too expensive, too slow or unsuitable.
- Evidence-based reporting: never claim an action succeeded without verification.
- Free/open-source options preferred; no paid dependency silently introduced.
- Android remains lightweight; heavy generation, rendering, indexing and builds run on suitable external compute where available.
- User control over privacy, permissions, spending, publication and destructive operations.

### 1.2 What “stronger than a single AI model” means

ACI must not claim that its individual language model is more intelligent than every frontier model. Its target is to outperform a single model on complete practical workflows through system-level capabilities:

1. Persistent, searchable memory and project continuity.
2. Model and tool selection per task.
3. Specialized model collaboration and independent review.
4. Deterministic algorithms and domain engines where generative AI is not the best method.
5. Execution, testing, debugging, verification and recovery.
6. Parallel and durable work.
7. Provider independence and cost/quality optimization.
8. Accumulated procedural knowledge and measured improvement.

---

## 2. Master feature catalogue

Every capability below is a product requirement. A requirement is not considered implemented merely because a screen, placeholder, interface, provider name or API route exists. It requires working end-to-end behavior and tests.

### 2.1 Cognitive Core & Conversation Intelligence

- Natural conversation with text, images, documents, audio and other supported inputs.
- Intent recognition, ambiguity detection and clarification only when necessary.
- Multi-step reasoning, decomposition, planning and decision support.
- Context management across long conversations and multiple projects.
- Chat library: list, search, filter, rename, archive, reopen, continue and export conversations.
- Full-text search across message bodies, not only conversation titles.
- Conversation summaries linked to original turns and evidence.
- Project-aware conversation context.
- Tool calling with explicit schemas, permissions and result verification.
- Structured outputs, streaming responses and cancellation.
- Multi-model critique and synthesis for important tasks.
- Clear separation between facts, estimates, assumptions and generated suggestions.

### 2.2 Living Memory System

Separate, linked, versioned memory layers:

1. **Experience archive:** original conversations, messages, decisions, actions, events, task results and failures.
2. **Personal memory:** owner-approved preferences, stable facts and working preferences.
3. **Project memory:** goals, requirements, decisions, files, milestones, dependencies and open work.
4. **Semantic knowledge:** durable facts and concepts with sources, dates, confidence and relationships.
5. **Procedural memory:** tested methods, workflows, recipes, code patterns and how problems were solved.
6. **Experience/quality memory:** successes, failures, causes, corrections and measured outcomes.
7. **Resource memory:** providers, models, APIs, services, capabilities, limits, credentials references and connection history.
8. **Character/creative memory:** reusable characters, visual bibles, voice permissions, world rules, assets and continuity.

Requirements:
- Preserve original records; summaries never replace the archive.
- Version corrections and important memory updates.
- Search and retrieve original evidence.
- Attribute memory to its source and owner.
- Support inspect, edit, export, retention and deliberate deletion.
- Avoid duplicate/conflicting memories and surface unresolved conflicts.
- Use retrieval policies, relevance scoring and context budgets.
- Back up and test restoration; monitor integrity and capacity.
- Provider/model changes must not lose memory.
- Do not invent memories or claim unavailable records exist.

### 2.3 Worldwide Knowledge Acquisition & Research

- Search public web sources and available APIs.
- Discover and evaluate websites, documentation, research papers, universities, government datasets, public datasets, open-source repositories, books and digital libraries, news and industry sources.
- Search multiple sources and compare claims.
- Detect contradictory, stale, low-quality or unsupported information.
- Capture title, author/publisher, URL, publication date, retrieval date, relevant excerpts where permitted, conclusions and confidence.
- Preserve provenance and link findings to projects and decisions.
- Monitor selected sources and revisit facts that become outdated.
- Produce research briefs, reports, comparisons, evidence tables and learning plans.
- Learn new APIs and tools from official documentation.
- Respect copyright, access controls, rate limits and source terms; do not bulk-copy the internet.

### 2.4 AI Model Intelligence & Provider Independence

ACI requires a model/resource registry and routing system, not one hard-coded provider.

For each provider/model, record:
- Modalities and supported tasks.
- Input/output formats and limits.
- Context length, maximum output, duration/resolution constraints.
- Latency, throughput, reliability and observed error rate.
- Pricing, free quota, quota reset, rate limits and concurrency.
- Hardware requirements and deployment availability.
- License, commercial-use terms and usage restrictions.
- Data handling, retention and privacy properties.
- Geographic availability and required owner credentials.
- Last verification time and evidence.

Capabilities:
- Discover new hosted APIs, open models, local models and remote inference/compute options.
- Register versioned provider adapters.
- Route tasks using capability, quality, cost, latency, privacy, availability and user policy.
- Use different models for planning, code, review, image, video, audio, speech and embeddings.
- Switch provider/model on timeout, outage, rate limit, quota exhaustion or quality failure.
- Distinguish temporary rate limits from exhausted quotas; do not retry a permanently exhausted quota indefinitely.
- Use circuit breakers, bounded retries, exponential backoff, jitter, idempotency and health checks.
- Maintain provider fallback chains and task-specific quality thresholds.
- Run independent review or cross-checks for important outputs.
- Track actual usage and estimated/actual costs.
- Never expose API keys in source, logs, client apps or user-visible errors.
- Never silently create paid usage, accounts, legal commitments or subscriptions.
- Keep provider credentials encrypted and least-privileged.

**Free-first policy:** Prefer suitable free/open-source models, public endpoints and authorized existing resources. ACI must verify current quotas and terms rather than assume a model is free. When no suitable free resource exists, explain the limitation and request approval before incurring cost.

### 2.5 Universal Creation & Production System

A single Creation Orchestrator coordinates all media and software engines. A creation project has a brief, plan, inputs, assets, versions, jobs, tests, outputs, provenance and publication status.

#### A. Video, animation & film engine
- Text-to-video, image-to-video, drawing-to-video and video transformation.
- Script-to-storyboard, storyboard-to-scenes and scene-to-film.
- Short clips, loops, social videos, advertisements, explainers, documentaries, trailers, music videos and long-form films.
- Character, object, environment and style consistency across shots.
- Camera planning, framing, lighting, visual effects, transitions and compositing.
- Scene sequencing, timeline editing, subtitles, captions and localization.
- Dialogue, voice-over, sound effects, Foley, music and audio synchronization.
- Upscaling, interpolation, stabilization, cropping, format conversion and compression.
- Automated scene inspection, artifact detection, audio/video sync checks and export validation.
- Resume partial projects; reuse approved assets; regenerate only failed scenes.
- Support both generative video models and procedural/algorithmic animation/rendering.
- Select providers by task and clip complexity; a premium model must not be the default for every simple clip.

#### B. High-throughput video production requirement
**Target:** More than 1,000 completed video outputs in a 24-hour period under a defined benchmark profile.

This is a capacity target, not a claim of currently available free capacity or a guarantee independent of hardware/provider limits.

The benchmark must define:
- What counts as one video (duration, resolution, frame rate, audio, format and quality threshold).
- Separate profiles for simple template/procedural clips, AI-generated short clips and complex cinematic clips.
- Required percentage successfully completed, not merely submitted.
- Maximum queue age, median and p95 completion time.
- Maximum cost per accepted video and total daily cost.
- Provider/model mix and measured GPU/CPU resources.
- Failed, retried, rejected and regenerated outputs.
- Storage and egress required for completed outputs.

Engineering requirements:
- Durable distributed job queue; bounded concurrency per provider and compute worker.
- Work splitting into scenes/shots and independently retryable jobs.
- Backpressure, rate-limit awareness, fair scheduling and tenant/owner quotas.
- Idempotency keys; no duplicate billing or duplicate deliverables on retries.
- Provider circuit breakers and alternate model/algorithm fallback.
- Worker leases, heartbeats, timeout handling and dead-letter/recovery queues.
- GPU worker discovery and workload placement when remote compute is available.
- Batch compatible jobs where provider/model supports it.
- Reuse cached approved assets and templates where appropriate.
- Quality gates before marking a video complete.
- Export assembly and verification separate from generation.
- Live capacity forecast: estimated achievable videos/day based on observed service times, quota and available workers.

Capacity math must be explicit. For a 24-hour period, 1,000 completions means an average of 41.67 completions/hour, or one every 86.4 seconds. If a job occupies a worker for 10 minutes on average, approximately 7 continuously active workers are needed before overhead, retries and safety margin. Complex videos may require much more. ACI must report the measured capacity and bottleneck rather than inventing throughput.

Fallback ladder for simple clips:
1. Local/procedural template and animation engine where suitable.
2. Verified free/open-source video model on authorized available GPU/compute.
3. A verified free-tier hosted model/API within its current quota.
4. Lower-cost suitable hosted model only if owner has approved that provider/cost policy.
5. If no permitted route is available, queue or explain the blocker; never silently charge.

#### C. Music & audio engine
- Original composition, melodies, harmony, rhythm, arrangements and instrument parts.
- Song structures, backing tracks, vocals and harmonies where supported.
- Virtual instruments, synthesis, sampling and sound design.
- Electronic, orchestral, cinematic, ambient and other requested styles.
- Voice recording, speech synthesis, transcription and translation.
- Sound effects, ambience, Foley and game audio.
- Audio cleanup, denoising, source separation where supported, mixing and mastering.
- Tempo, beat, key, loudness, pitch and spectral analysis.
- Audio-to-video synchronization and soundtrack generation.
- Rights/license and source provenance for models, samples and generated assets.

#### D. Drawing, image & visual design engine
- Sketching, painting, illustration, photorealistic and stylized image generation.
- Logos, icons, branding, typography, layouts, diagrams and product design.
- Inpainting, outpainting, image editing, restoration and upscaling.
- Image understanding, object/shape recognition, segmentation and tracing.
- Layer extraction and editable vector representations where possible.
- Style and design consistency across project assets.
- Original character sheets, poses, expressions, costumes and environments.

#### E. VectorStream 3D — Drawing-to-Movie Engine
A named ACI engine that:
1. Accepts drawings, photographs, sketches and generated images.
2. Detects shapes, objects, contours and semantic components.
3. Separates layers and creates vector/mesh representations where feasible.
4. Adds depth, materials, lighting, rigging and camera.
5. Builds 2D, 2.5D or 3D scenes.
6. Creates motion through procedural animation, rigging or suitable generative models.
7. Analyzes audio and maps beats, amplitude, frequency bands and events to motion, lighting, particles and geometry.
8. Composes scenes and exports animation/video and reusable source assets.
9. Preserves editable project data and character continuity.

#### F. Frequency, vibration, signal & mathematical engine
- FFT and inverse FFT.
- Time/frequency-domain analysis, spectrograms and waveform visualization.
- Amplitude, phase, harmonics, resonance and spectral features.
- Audio and vibration filtering, denoising and signal transformations.
- Anomaly and pattern detection.
- Sensor-driven analysis when the owner authorizes access to compatible device sensors.
- Mathematical wave/oscillation models and simulations.
- Sound-reactive graphics, geometry, particles, lighting and animation.
- Cymatics-inspired visual exploration with clear distinction between simulation and physical measurement.
- Accuracy tests, sampling limits, aliasing checks and reconstruction-error measurement.
- Do not claim that frequency conversion provides lossless compression or arbitrary size reduction; measure fidelity and information loss.

#### G. 3D, motion & virtual-world engine
- 3D modeling, sculpting, mesh processing and procedural geometry.
- Materials, textures, lighting, environments and scene assembly.
- Rigging, skeletal animation, motion capture processing and retargeting.
- Facial animation, body movement, gestures and physics-based motion.
- 2D/3D character animation, motion graphics and visual effects.
- Interactive scenes, virtual environments and export to supported engines/formats.

#### H. Digital identity, human & character engine
With the subject's authorization:
- Build a reusable digital likeness from a set of photographs (the user's initial target was approximately ten photos) and optional video.
- Build an authorized voice profile from voice recordings.
- Preserve facial identity, proportions, appearance and style across outputs.
- Create facial expressions, speech, lip synchronization, gestures and body movement.
- Generate outfits, poses, scenes and performances.
- Create fictional original humans, creatures, animals, robots and characters.
- Maintain character bibles: identity, visual references, personality, voice, history, costume, movement and world continuity.
- Reuse authorized characters in films, games, animation, music videos, education and virtual environments.
- Protect identity data; require authorization for likeness/voice use and prevent deceptive impersonation.

#### I. Game creation engine
- Game concept, design documents, mechanics, levels, quests and narrative.
- 2D/3D assets, characters, animation, sound and environments.
- Gameplay code, UI, physics and AI behaviors.
- Build, automated tests, performance checks and packaging.
- Export to supported game engines and target platforms.
- Preserve source projects and version history.

#### J. Document, knowledge & digital-product engine
- Books, e-books, reports, research papers, manuals and courses.
- Presentations, spreadsheets, diagrams and templates.
- Marketing copy, product descriptions, catalogues and business plans.
- Digital downloads, learning products and reusable business resources.
- Quality, fact-check, formatting, accessibility and export validation.

#### K. Software & website factory
- Websites, web apps, e-commerce, portals and business systems.
- Android and desktop apps, games, APIs, backends and automation tools.
- Database design, authentication, integrations and deployment configuration.
- Requirements, architecture, UX, code generation and repository changes.
- Build, unit/integration/UI tests, security scans, performance checks and debugging.
- Versioned releases, documentation, rollback and monitoring.
- Use GitHub as source-of-truth for ACI code; builder platforms are optional workers, never the only editable source.

### 2.6 Science, Engineering & Simulation
- Mathematical reasoning and symbolic/numeric computation.
- Data cleaning, statistics, visualization and reproducible analysis.
- Physics, engineering, signal, fluid, motion and other simulations using suitable engines.
- Experiment design, hypothesis tracking, parameter sweeps and result comparisons.
- Research assistance with sources and uncertainty.
- CAD-like geometry and prototype generation where supported.
- Distinguish simulated results from real-world measurements and validated engineering advice.

### 2.7 Phone Intelligence & Android Agent

ACI is an extension of the owner's Android device, not merely an app installed on it.

- Device model, Android version and capability awareness.
- Storage, memory, battery, network and connectivity awareness within platform permissions.
- Installed-app discovery and app compatibility information.
- Authorized file and folder access through Android's Storage Access Framework and other permitted APIs.
- Camera, microphone, sensors and Bluetooth only after explicit permission and user-initiated/authorized scope.
- Official app APIs, intents, deep links and app links first.
- User-enabled Accessibility Service for permitted screen understanding and interaction where necessary.
- Read visible screen content, navigate supported interfaces, tap, scroll and enter text with user-granted permissions.
- Cross-app workflows, document handling, browser workflows and file organization.
- Notifications, task status and approval requests.
- Diagnose device/app problems and offer or perform permitted remediation.
- Device profile and learned workflow preferences, inspectable and revocable.
- Never covertly monitor screen, camera, microphone, location or messages.
- Respect Android 13 compatibility, background execution restrictions and battery limits.
- Heavy compute remains remote; keep Android APK lightweight.
- Sensitive actions (payments, account changes, sending/publishing, deletion, permissions) require the appropriate owner confirmation.

### 2.8 Autonomous Mission & Execution Engine

- Convert one natural-language goal into a dependency-aware plan.
- Create missions, subtasks, checkpoints and acceptance criteria.
- Run independent tasks in parallel with resource limits.
- Durable queue and workflow state; continue after app closure or backend restart.
- Pause, resume, cancel, prioritize and reprioritize missions.
- Scheduled and recurring tasks.
- Retry transient failures with bounded policies.
- Provider/resource substitution and safe fallback.
- Detect blockers and request owner attention only when required.
- Persist inputs, outputs, logs, provenance and task state.
- Report progress based on completed verified work, not invented percentages.
- Recover interrupted jobs and prevent duplicate side effects.
- Owner can inspect every mission and stop it.

### 2.9 Resource Discovery & Integration Manager

- Discover useful APIs, AI models, open-source tools, compute, GPUs, storage, hosting, publishing and business platforms.
- Evaluate capability, terms, price, quota, reliability, privacy, licensing and country availability.
- Connect supported services using owner-authorized OAuth or API credentials.
- Store credentials encrypted on backend; use least privilege and rotation/revocation.
- Test every connection and record verified status, last check and failure reason.
- Keep provider adapters replaceable.
- Maintain integration inventory and permissions.
- No account creation accepting legal terms, sensitive permission grants, purchases, paid plans or high-impact commitments without owner approval.

### 2.10 Business, Freelance & Income Partner

- Discover legitimate opportunities, surveys, freelance work, content creation and business ideas.
- Verify Namibia eligibility, identity requirements, payment/withdrawal methods, fees and restrictions.
- Assess scam signals, platform rules and reputation.
- Teach the owner required skills and workflows.
- Build portfolio, profiles, proposals, applications and samples.
- Prepare and organize submissions; submit only with owner authorization where required.
- Track deadlines, responses, deliverables, performance and payments.
- Analyze outcomes and improve strategy.
- Never promise earnings or bypass platform rules.

### 2.11 Marketing, Publishing & Distribution

- Brand and campaign strategy.
- Social media content planning and creation.
- Ad creatives and campaigns.
- Website/app publishing and hosting.
- App-store preparation and release workflows.
- Video, music, book and digital-product publishing.
- Analytics, SEO and performance reporting.
- Multi-platform scheduling where APIs permit.
- Owner approval for public publication, advertising spend, contracts and irreversible releases.

### 2.12 Personal Productivity & Communication

- Tasks, projects, deadlines, reminders and recurring plans.
- Calendar and email integrations when connected.
- Draft, summarize and organize communications.
- Translation and contextual interpretation with uncertainty warnings.
- Meeting and document summaries.
- Follow-ups and unfinished-work tracking.
- Notifications that are useful, configurable and non-intrusive.

### 2.13 Self-Development & Learning

ACI may improve its own software and tools through a controlled engineering lifecycle:
1. Inspect current repository, architecture, tests and deployment state.
2. Identify a measured deficiency and write an implementation plan.
3. Create an isolated Git branch.
4. Make small, reviewable changes.
5. Run type checks, unit/integration/security/regression tests.
6. Build Android APK and backend artifacts.
7. Evaluate against acceptance criteria and benchmarks.
8. Open a pull request with evidence and known limitations.
9. Preserve version history and rollback path.
10. Deploy only to approved environments after explicit authorization.

ACI must never silently weaken authentication, permissions, safety policies, audit logs or owner control. It must not self-grant access or bypass review.

---

## 3. Video throughput architecture and acceptance tests

### 3.1 Separate the production pipeline

`Brief -> Story/Template -> Shot Plan -> Asset Generation -> Clip Jobs -> Quality Gate -> Assembly -> Export -> Delivery`

Each stage is independently versioned and retryable. Simple clips should use the least expensive suitable route; premium models are reserved for tasks whose quality requirements justify them.

### 3.2 Job lifecycle

`queued -> scheduled -> running -> validating -> assembling -> completed`

Alternative terminal/recovery states:
- `retry_wait`
- `needs_owner`
- `failed`
- `cancelled`
- `rejected_quality`

Every job needs an owner, idempotency key, creation/update timestamps, provider/model, capability, cost estimate, actual usage when available, attempt count, lease/heartbeat, input/output references, quality results and failure classification.

### 3.3 Provider routing policy

Route using a weighted policy, not just a fixed preference:
- Capability fit and task constraints.
- Minimum acceptable quality.
- Free quota remaining and cost ceiling.
- Predicted latency and queue depth.
- Provider health and historical failure rate.
- Data sensitivity and geographic/terms restrictions.
- User's explicit provider restrictions.

A route must record why a provider was selected and why fallback occurred.

### 3.4 Benchmark profiles

At minimum, define and measure:
- **Procedural micro-video:** template/algorithmic, short duration.
- **Generated short clip:** model-generated scene, fixed profile.
- **Character-consistent clip:** reference character continuity.
- **Multi-shot short production:** multiple generated clips assembled.
- **Long-form production:** scenes, audio, editing and final render.

For every profile, report submitted, completed, accepted, rejected, failed, retried, average duration, p50/p95 completion time, queue wait, cost, provider distribution and resource utilization.

### 3.5 Acceptance criteria for 1,000/day target

- A repeatable load test simulates at least 1,000 eligible jobs over a 24-hour production window.
- A production-like test records at least 1,000 accepted outputs, not merely queued jobs.
- The output profile is explicitly stated; do not equate a 5-second template clip with a 10-minute cinematic film.
- Provider quotas and compute capacity are measured.
- Failure/retry behavior does not create duplicate outputs or duplicate charges.
- The system can pause intake when capacity or cost policy is exceeded.
- If available free capacity is below target, report the measured ceiling and exact bottleneck.

---

## 4. Technical architecture

### 4.1 Android client
- Lightweight Kotlin/Jetpack Compose app.
- Android 13-compatible baseline, with graceful feature detection.
- Conversational Home, chat library, tasks/missions, creations, memory/knowledge, integrations, device agent and settings.
- Local staging and secure owner session.
- No large model or heavy media pipeline required on phone.

### 4.2 Cognitive backend
- Provider-independent orchestration and tool execution.
- Authenticated owner API.
- Memory and knowledge retrieval.
- Mission/job coordination.
- Model/resource registry.
- Creation project and asset metadata.
- Permissions and audit history.
- Observability, health and recovery.

### 4.3 Storage strategy
- Cloudflare D1 is structured operational storage, not a large binary vault.
- Google Drive or other user-authorized storage may be an archive destination; ACI must not require Drive to perform storage-independent reasoning, coding, research or task orchestration.
- R2/object storage is optional until configured and verified.
- Generated media and large binary artifacts require an authorized object/file destination or external provider storage.
- Keep metadata, provenance, job state and compact text records separate from large media blobs.
- Avoid copying entire connected drives into ACI storage without explicit user direction.
- No single storage provider may own ACI's identity or be the only source of project state.

### 4.4 Execution infrastructure
- Cloudflare Workers for API/orchestration, not as an assumed large-GPU video renderer.
- D1 for structured state.
- Queues/Workflows/Cron or equivalent durable execution primitives when implemented and configured.
- External GPU/CPU workers and model providers for heavy inference/rendering.
- Worker adapter protocol so compute providers can be replaced.
- Health checks, heartbeats, metrics, concurrency and capacity controls.

### 4.5 Provider adapter interfaces
Define typed contracts by capability:
- Text/chat/reasoning.
- Embeddings/reranking.
- Image generation/editing/vision.
- Video generation/transformation.
- Audio/music/speech/transcription.
- 3D/geometry/animation.
- Code/build/test agents.
- Search/research.
- Compute/render workers.
- Storage and publishing destinations.

A provider adapter must declare its capabilities, limits, auth mode, cost/quota metadata, health check, input/output schema, cancellation support, error taxonomy and test fixtures. Provider-specific code must not leak into product logic.

---

## 5. Security, privacy and owner permissions

Use three action classes:
1. **Independent:** low-risk read-only/reversible work within granted scope.
2. **Delegated:** actions the owner has explicitly authorized under a bounded policy.
3. **Attention-required:** payments, paid subscriptions, legal agreements, account creation accepting terms, sensitive permissions, external publication, messages sent to others, destructive changes, security changes and other high-impact actions.

Requirements:
- Encrypted secrets and tokens, never stored in Android source or logs.
- Least privilege and scoped OAuth.
- Separate test and production credentials/data.
- Auditable action records.
- Explicit permission scope and revocation.
- Confirmation before destructive or high-impact operations.
- Safe handling of untrusted web content and tool outputs.
- Input validation, output validation and rate limits.
- Data minimization and privacy-aware model routing.
- Backup, integrity and restore verification.
- Security controls cannot be silently removed by self-development.

---

## 6. Reliability and quality rules

- No fake progress, fake output or false success.
- Every important action has a verifiable result.
- Every creation has acceptance criteria.
- Retry only transient errors; classify permanent failures.
- Use idempotency for side-effecting operations.
- Preserve source inputs and version outputs.
- Keep logs useful but secret-free.
- Track model/provider regressions.
- Run tests before merge and deployment.
- Maintain a recovery path for interrupted jobs.
- Show blockers and next required owner action.
- Keep a capability registry with statuses: planned, designed, implemented, tested, verified-live, degraded, blocked.

---

## 7. Cost and resource policy

- Default to zero-cost or free/open-source routes when they meet quality and legal requirements.
- Never assume free-tier limits are unlimited or permanent.
- Discover current provider terms and quotas before use.
- Prefer procedural algorithms for simple, repeatable media when they meet requirements.
- Use generative models only where they add meaningful value.
- Batch and cache only when permitted and useful.
- Forecast cost and capacity before large jobs.
- Require owner approval before paid use, paid account creation or subscription.
- Provide a clear no-cost fallback or state why one is unavailable.
- Separate “can be implemented” from “provider connected” and “capacity verified.”

---

## 8. Current repository baseline (must be refreshed during implementation)

The following facts were observed in the repository audit on 2026-12-21; they are not a substitute for a fresh test run:
- Android Kotlin/Jetpack Compose client exists.
- Cloudflare Worker and D1 backend exist.
- Owner bootstrap/login/session endpoints exist.
- Google Drive five-slot OAuth and file operations exist in backend code.
- At the initial main-branch audit, Gemini was the only provider wired directly into the chat route. PR #3 introduces a provider-neutral registry boundary, but Gemini remains the only real registered chat adapter until additional providers are implemented and verified.
- D1-backed chat conversation/turn endpoints exist.
- PR #2, `aci-chat-history-memory-foundation`, is open as a draft and has a successful Android PR build, but on-device restoration testing remains outstanding. Do not merge it automatically.
- The test environment has previously returned a real Gemini chat response.
- Drive slots were last reported unlinked.
- R2 is optional and was not verified.
- Production changes, production migrations, secret changes and deployment require separate explicit approval.

Every status must be rechecked against GitHub, Actions, test Worker and owner-device tests before being updated.

---

## 9. Delivery roadmap and dependency order

### Phase 0 — Protect and baseline
- Audit main, open PRs, test and production configuration.
- Preserve PR #2 and validate it on-device before merge.
- Record current tests, routes, schema and environment differences.
- Establish capability registry and master specification.

### Phase 1 — Persistent continuity
- Complete chat history and full-text search.
- Active conversation persistence.
- Experience archive, versioned memory and project memory.
- Knowledge library, provenance and retrieval.
- Backup/export/restore tests.

### Phase 2 — Provider-independent intelligence
- Refactor chat from direct Gemini construction to provider registry/router.
- Preserve Gemini adapter and behavior.
- Add model capability registry, routing policies, quota/cost metadata and fallback tests.
- Add independent review and provider health telemetry.
- Add resource/integration manager.

### Phase 3 — Durable autonomous execution
- Mission/task schemas, queue and durable workflow execution.
- Idempotency, leases, retries, cancellation, recovery and progress.
- Scheduled tasks and owner notifications.
- Parallelism controls and audit trail.

### Phase 4 — Universal creation foundation
- Creation project/asset/version model.
- Capability-specific provider adapters.
- Media job lifecycle and output validation.
- Procedural graphics/audio/video foundations.
- Software build/test/deploy pipeline.

### Phase 5 — Media creation engines
- Image/drawing.
- Audio/music/voice.
- Video generation and editing.
- VectorStream 3D.
- Frequency/vibration/signal engine.
- Digital identity/character and motion.
- Movie production orchestration.
- Game/virtual-world pipeline.

### Phase 6 — Throughput and external compute
- GPU/compute worker discovery and registration.
- Distributed video queue and worker protocol.
- Benchmark profiles and load testing.
- Demonstrate measured throughput toward 1,000 accepted videos/day.
- Cost/quality/capacity optimization and fallback.

### Phase 7 — Phone intelligence
- Device capability registry and permissions.
- Official app integrations and intents.
- File and media workflows.
- Optional user-enabled accessibility automation.
- Background missions and notification/approval flow.
- Android 13 and battery/privacy tests.

### Phase 8 — Business, publishing and self-development
- Income opportunity research and country eligibility checks.
- Portfolio, applications and task tracking.
- Marketing, analytics and publishing integrations.
- Controlled repository-aware self-development lifecycle.
- Continuous quality and reliability improvement.

---

## 10. Definition of done

A feature is complete only when:
1. Requirements and permission scope are documented.
2. Backend and Android implementation exist where needed.
3. API contracts and data ownership are defined.
4. Unit and integration tests pass.
5. Security and regression tests pass.
6. The feature is exercised in the isolated test environment.
7. Android UI/device behavior is tested when applicable.
8. Failure, retry, cancellation and recovery paths are tested.
9. Documentation and capability status are updated.
10. Production deployment is separately approved and verified.

A pull request build passing is not proof of on-device correctness. A preview deployment is not production. A provider adapter compiling is not proof that an external provider is connected or that it has sufficient quota.

---

## 11. Non-negotiable project constraints

- Android-first and Android 13 compatible; user works from an Android phone.
- Keep the APK lightweight; move heavy work to backend/remote compute.
- Free-first; disclose quotas and limits; no surprise costs.
- Google Drive is useful but not a prerequisite for storage-independent ACI capabilities.
- R2 remains optional until the owner can verify it.
- Keep GitHub as authoritative source for ACI code.
- Preserve test/production separation.
- Do not merge open PRs or deploy production without the appropriate approval.
- Never store credentials in code or expose them in logs.
- One integrated ACI system, not a collection of disconnected apps.
- ChatGPT and Gemini may be collaborators/providers, not permanent dependencies or owners of ACI memory.
- ACI must remain inspectable, portable, recoverable and owner-controlled.

---

## 12. Implementation tracking format

Every feature should have a record with:
- Stable feature ID.
- Name and description.
- User-visible outcome.
- Backend modules/routes and database changes.
- Android screens/components.
- Provider/tool dependencies.
- Free route and fallback.
- Permissions and risk class.
- Acceptance tests and benchmark.
- Current status and evidence links.
- Known limits and next action.

Recommended status vocabulary:
- `PLANNED`
- `DESIGNED`
- `IMPLEMENTED`
- `TESTED`
- `VERIFIED_TEST_ENV`
- `VERIFIED_DEVICE`
- `VERIFIED_PRODUCTION`
- `DEGRADED`
- `BLOCKED`

Do not mark a capability complete from code presence alone.
