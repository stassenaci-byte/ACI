# ACI Executive Acceleration Programme

Status: execution strategy and portfolio control document. This is not a claim that every capability below exists today.

## Executive objective

Build ACI as one integrated, owner-controlled intelligence and creation platform. Accelerate delivery by parallelising independent work, reusing shared foundations, integrating early, and measuring working outcomes rather than counting commits or screens.

The six founding pillars remain: Perception, Living Memory, Cognitive Synthesis, Foresight, Creation, and Execution. The seven studios remain: Film, Video, Image, Music, Animation, App, and Game. Research, opportunity/income workflows, self-improvement, and the permissioned Android companion remain in scope. Google Drive is not a completion dependency.

## Non-negotiable operating constraints

- Zero-paid-service default: no paid API, subscription, rented GPU, or new paid infrastructure without explicit owner approval.
- Android-first operation; development and user workflows must remain practical from a phone.
- No production deployment, production migration, destructive data action, or irreversible external action without fresh explicit approval.
- Private face, voice, and media references must not be sent to external providers without explicit data-specific opt-in.
- Provider availability, model quality, device limits, runtime limits, licensing and latency must be disclosed.
- No capability is complete merely because a UI, type, endpoint, adapter stub, or architecture document exists.
- Never claim background work, test success, render completion, or deployment unless the relevant system confirms it.

## Portfolio architecture

All workstreams integrate through versioned shared contracts:

1. Cognitive Core: engine discovery, planning, routing, bounded parallel scheduling, dependency handling, cancellation and evidence.
2. Memory and knowledge: owner isolation, provenance, retrieval, retention, correction, search and export.
3. Artifact and project model: typed source assets, generated assets, versions, hashes, metadata, lineage and permissions.
4. Execution substrate: durable job state, leases, checkpoints, retries, idempotency, quotas, cancellation and recovery.
5. Quality and evaluation: deterministic checks, benchmark datasets, model-assisted review, human acceptance and regression tracking.
6. Provider adapters: capability declarations, free/local options, health checks, fallback rules, privacy boundaries and provider-independent project formats.
7. Android experience: one conversational interface for projects, files, voice, previews, approvals and progress.

No studio should invent a separate memory, task, artifact or permission system.

## Eight parallel workstreams

### A. Cognitive intelligence and planning
Deliver engine capability registry, intent classification, evidence-grounded planning, tool routing, uncertainty handling, task decomposition and cross-engine synthesis. Acceptance: representative user goals produce inspectable plans; unavailable engines are surfaced; factual answers preserve source provenance; failures do not silently become success.

### B. Living memory and knowledge
Deliver durable conversation/task context, searchable owner-scoped memory, source links, deduplication, correction/version history, retention controls and file-derived knowledge. Acceptance: restart-safe retrieval, owner isolation tests, duplicate prevention, traceable source evidence and reliable deletion/retention behavior.

### C. Perception and audiovisual understanding
Deliver document/image/audio/video ingestion, frame and audio sampling, speech/transcript alignment, scene segmentation, character/identity tracking, timestamped observations and searchable moments. Acceptance: a benchmark set of varied media files produces timestamped, source-grounded results; unsupported formats and sampling gaps are reported honestly.

### D. Creative production studios
Deliver shared production manifests and connected Film, Video, Image, Music, Animation, App and Game pipelines. Establish a director/brief engine, identity/reference management, scene/world representation, motion, voice/dialogue, music/sound, rendering, and quality/repair engines. Acceptance: one project can reuse assets and timing across at least two studios; output files are validated; identity/voice use is consent-gated; quality reports show evidence and limitations.

### E. Software and game creation
Deliver structured requirements, architecture, code generation, isolated workspaces/branches, build/test loops, static analysis, safe repair proposals and reproducible artifacts. Acceptance: generated apps/sites/tools build in isolated CI, tests run, failures are diagnosed from logs, and changes are reviewable before merge. No autonomous production release.

### F. Autonomous execution and self-improvement
Deliver mission/task lifecycle, bounded parallelism, durable checkpoints, lease recovery, retry budgets, cancellation, approval gates, audit logs and safe PR-based self-improvement. Acceptance: interrupted tasks recover without duplicate side effects; unrelated jobs continue after a task fails; no code is merged or deployed without the configured review and approval policy.

### G. Android companion and interaction
Deliver one coherent Android app with conversational navigation, reliable copy/share, file intake, voice input/output, project previews, task progress, approvals and authorized device actions. Acceptance: core flows work on supported Android devices, app state survives restart, permissions are least-privilege and accessible, and APK signing/update compatibility is verified.

### H. Opportunity, research and income workflows
Deliver source-grounded research, opportunity discovery, lead/job/freelance workflows, application preparation, content planning and progress tracking. Acceptance: every opportunity has a source, eligibility/region caveats, deadline/freshness and a clear next action; no earnings are promised; external submissions or financial commitments require owner approval.

## Delivery sequence: capability gates, not calendar promises

### Gate 0 — Portfolio control and truth baseline
Inventory all open PRs, branches, duplicate implementations, stale base commits, workflow failures and unverified claims. Classify each as merge-ready, rebase-and-test, consolidate, blocked, superseded or close. Identify repository CI allocation/billing blockers before relying on automation. Freeze creation of duplicate feature branches until ownership and integration contracts are clear.

Exit: one authoritative capability inventory, one prioritized backlog, known blockers and an explicit source-of-truth branch for each active feature.

### Gate 1 — Shared execution backbone
Finish and verify the production manifest, scheduler adapter, checkpoint contract, persistent job adapter and failure/cancellation semantics. Integrate existing cognitive mission and media workflows rather than building parallel schedulers.

Exit: integration tests prove dependency order, bounded concurrency, approval preflight, restart recovery, idempotency and evidence persistence against a real durable store.

### Gate 2 — Memory and perception vertical slice
Connect file/media ingestion to searchable memory with provenance and timestamps. Deliver one complete media analysis path from input to structured timeline to follow-up question answering.

Exit: a fixed benchmark of documents, images, audio and video is processed repeatably; results survive restart and can be queried by source and timestamp.

### Gate 3 — First end-to-end creative production
Build one complete short-form production workflow before expanding every studio: brief -> storyboard -> scene/shot plan -> audio/voice plan -> assets -> timeline assembly -> validation -> export -> quality report. Reuse the same contracts for other studios.

Exit: reproducible project manifest, playable exported media, measured audio/video sync, visible quality failures and resumable rendering. Clearly label any generated or synthetic voice and any approximated motion.

### Gate 4 — Studio expansion
Add specialist capabilities behind the shared interfaces. Prioritise the most reusable components (identity/reference, motion, phoneme timing, music stems, scene continuity, 3D/vector assets) and integrate them into the first end-to-end workflow.

Exit: at least two distinct studios share assets, timeline and quality controls; no isolated demo is counted as platform integration.

### Gate 5 — Software creation and self-improvement
Connect requirements -> plan -> isolated code changes -> CI -> diagnostics -> bounded repair proposal -> human review. Use the same job/artifact/evidence substrate.

Exit: generated software has reproducible build/test evidence and safe rollback; production deployment remains owner-gated.

### Gate 6 — Android productisation
Expose completed end-to-end capabilities through one conversational Android experience. Improve reliability, copy, voice, file handling, task visibility, previews and approvals.

Exit: representative workflows can be completed on the user's Android phone without requiring desktop development tools.

### Gate 7 — Opportunity workflows and continuous improvement
Connect verified research and opportunity pipelines, track freshness and outcomes, and use measured product feedback to prioritise the next release.

Exit: useful opportunities are source-grounded and actionable; performance is evaluated against baselines rather than marketing claims.

## Parallel execution model

- Maintain one accountable owner/lead per workstream and a shared integration lead.
- Run independent work in parallel only after contracts, ownership and file boundaries are agreed.
- Use short-lived feature branches; rebase frequently; avoid stacked branches unless dependencies are explicit.
- Integrate small vertical slices continuously. Avoid giant PRs that combine unrelated features.
- Every PR states: user outcome, exact files/scope, dependencies, privacy/security impact, test evidence, known gaps and rollback plan.
- Every task has an owner, priority, dependency, acceptance test, status, checkpoint and evidence link.
- Use a WIP limit: finish or explicitly block existing work before opening more parallel branches.
- A failed workstream must not prevent unrelated work from progressing, but shared contract changes require integration review.

## Prioritisation model

Score each candidate from 1–5 on: user value, reuse/leverage across pillars, confidence of delivery under free constraints, urgency, and dependency-unblocking power. Score effort and risk separately. Prioritise high leverage and high confidence; split high-risk ambitions into testable slices. Security, data integrity, and build/CI blockers can outrank visible features because they unblock all tracks.

## Quality and performance scorecard

Track these measures for every release:

- Goal completion rate on a fixed, versioned benchmark.
- Evidence coverage: percentage of factual outputs with traceable sources.
- Task reliability: success/failure/blocked/cancelled rates and recovery success.
- Parallel efficiency: wall-clock time against the same serial workload, with concurrency ceilings.
- Memory retrieval precision/recall and duplicate rate.
- Media analysis timestamp accuracy, scene coverage and identity consistency.
- Creative output: brief adherence, A/V sync offset, dropped frames, audio clipping/loudness, temporal flicker, export validity and human preference.
- Software generation: build pass rate, test pass rate, repair success rate and regressions.
- Android: crash-free sessions, core-flow success, copy/voice/file reliability and APK update compatibility.
- Resource use: device memory, CPU/GPU load, storage, network, provider limits and actual cost (target zero paid spend).

Never publish a multiplier or quality claim without a defined baseline, dataset, method and repeatable result.

## Immediate execution priorities

1. Reconcile PR #168 against the actual code and tests; its production task runner currently exposes checkpoint persistence as a callback, so durable storage integration remains a separate acceptance requirement.
2. Verify the latest PR head with CI. If Actions cannot allocate runners, diagnose the repository-level blocker and use available safe local/static checks without pretending they replace CI.
3. Audit open PRs and branches for stale bases, duplicated work, missing verification and conflicts. Consolidate before adding more feature branches.
4. Identify the canonical durable task/memory stores already present and integrate the production runner with them; do not invent a second persistence layer.
5. Connect the existing audiovisual analysis and media studio capabilities to the shared project/artifact model.
6. Build a small benchmark and an end-to-end export path to measure actual creative quality and speed.
7. Improve the Android user path only as backend capabilities become genuinely usable.

## Definition of done

A capability is complete only when its implementation exists, is reachable through the product workflow, has automated tests, has integration evidence, handles failure and restart safely, respects permissions/privacy, documents free-resource limitations, and has been verified on the intended runtime. A merged PR is not proof of production deployment; a passing unit test is not proof of end-to-end capability.
