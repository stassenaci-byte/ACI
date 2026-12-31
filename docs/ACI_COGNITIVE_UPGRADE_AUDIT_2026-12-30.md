# ACI Cognitive Upgrade — Evidence Audit

**Date:** 2026-12-31  
**Scope:** Main ACI architecture and the coordinated cognitive-planning upgrade in PR #112.  
**Evidence boundary:** Repository source and automated CI only. This document does not claim physical-device or production end-to-end verification.

## Executive finding

ACI is not only a code-generation system. Its backend contains a unified cognitive engine registry with research, knowledge synthesis, structured reasoning, public image retrieval, mathematics/science, media planning, persistent-memory retrieval, engineering analysis, project scaffolding, and self-improvement adapters.

The main intelligence bottleneck was orchestration. The current platform now has a bounded dependency-aware scheduler that executes independent steps in parallel (default concurrency 3, maximum 8), a shared production manifest/orchestrator, stable per-task idempotency keys, and the first callable audiovisual movie-understanding path. A separate Android task journal preserves recent progress across process restarts and labels interrupted work honestly.

This is a meaningful systems upgrade, not proof of general intelligence or finished media generation. The scheduler remains capped at 20 plan steps; the creative runner's checkpoint callback is not yet wired to durable D1 persistence; and movie analysis still lacks local audio extraction/transcription and a visible Android import flow.

## Evidence by permanent pillar

| Pillar | Source evidence | Honest status and remaining proof |
|---|---|---|
| Perception | File routes and Office/ZIP extraction; public image search integration; chat multimodal request support | Implemented components exist. Broad image/audio/video understanding accuracy and real-device ingestion are not established by this audit. |
| Living Memory | Owner-scoped D1 memory records; relevance ranking; freshness/verification weighting; prompt-injection quarantine; memory engine in the cognitive ecosystem | Implemented source exists. Cross-session recall quality, owner isolation under live load, correction/deletion and retrieval benchmarks require dedicated live tests. |
| Cognitive Synthesis | Structured reasoning engine; Bayesian update, decision matrix, Fermi estimation, premortem and fallacy heuristics; knowledge graph synthesis; research engine; bounded Cognitive Core | Implemented foundations exist. Multi-source, multi-engine reasoning quality and calibrated uncertainty need benchmark evidence. |
| Foresight | Research engine, opportunity/self-employment modules, scheduled task and mission infrastructure | Components exist. Current discovery precision, freshness, Namibia eligibility/payout verification and proactive end-to-end delivery require live tests. |
| Creation | Document and structured artifact generators; project scaffolder; media studio planning; public image retrieval | Some real artifact creation exists. Media planning is not video generation; music theory output is not neural music generation; public image retrieval is not image generation. |
| Execution | Cognitive plan validation, dependency ordering, per-step evidence, cancellation, checkpoint callbacks, bounded parallel scheduler, D1 task leases/retries and Android local task journal | Independent Cognitive Core steps run concurrently with a default limit of 3 and hard maximum of 8. The plan limit is 20. Android history survives restart but in-flight operations are marked interrupted; creative production checkpoints are not yet durably resumed from D1. |

## Changes in this upgrade

- Every automatically decomposed objective receives a structured reasoning step after memory retrieval.
- Objective classification is multi-label, allowing a goal to span business, research, visual, mathematics, video, music, engineering and creation signals.
- Ordinary software objectives can select the engineering specialist panel and, when an explicit build/create/develop intent is present, the project scaffolder.
- Research, visual, mathematics and media planning routes now use the shared domain classification.
- Regression coverage checks ordinary objectives and multiple domain routes.
- Existing owner approval, provider budget, authentication, secret-handling and external-mutation safeguards remain in force.

## Known limitations not solved by this pass

1. Domain detection remains deterministic; it is not yet a model-driven planner that can infer arbitrary new capabilities.
2. Specialist engines expose different input/output contracts; there is no universal typed adapter for every possible tool or integration.
3. The Cognitive Core is a bounded parallel scheduler, not an unbounded general agent runtime; it caps plans at 20 steps and concurrency at 8.
4. Checkpoint callbacks and audit events do not by themselves prove durable resume after Worker restart; production-run persistence still needs a D1 adapter and recovery tests.
5. The movie-understanding path samples up to 24 visual frames per batch; audio extraction/transcription and visible Android movie-import UI remain unfinished.
6. A configured model/provider or source module is not proof of live availability or quality.
7. Media planning, procedural artifacts, image retrieval and actual neural media generation must remain separate capability claims.
8. Production and physical Android verification must be recorded separately from PR CI.

## Verification gates

- Backend typecheck and unit tests must pass on the exact PR head.
- Wrangler dry-run must pass for supported deployment configurations.
- PR verification does not deploy production.
- Production rollout requires the normal CI-gated deploy workflow and post-deployment health checks.
- Any capability not proven by the relevant test or live probe remains implemented, experimental, or unverified rather than being marked complete.

## Free-first and safety constraints

No paid provider, subscription, rented GPU, new permission, Google Drive dependency, or external spending is introduced by this upgrade. Mutating external actions remain approval-gated. Untrusted memory and tool outputs remain data, not instructions.
