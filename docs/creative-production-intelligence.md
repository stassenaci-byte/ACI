# ACI Creative Production Intelligence

Status: architecture and implementation contract. This document does not claim the full creative stack is implemented.

## Product objective

Turn a user's brief, optional identity references, optional voice references, movement references, music references and source assets into a coherent audiovisual production. ACI is the director and quality controller: it plans, generates or assembles assets, evaluates them against the brief, repairs failures and exports a reproducible project.

The target is controllable, repeatable quality—not an unsupported promise that every output will be perfect or generated instantly. Quality is measured against explicit acceptance tests and user approval.

## User workflow

1. Create a project from a natural-language brief or a source image/audio/video.
2. Optionally add identity reference sets: front, three-quarter, profile, expressions, body poses, clothing and environment. Each reference is labelled by view/pose and may be excluded or replaced by the user.
3. Optionally add voice samples, pronunciation guidance, delivery/emotion references and movement clips.
4. ACI builds a production brief, character bible, voice profile, storyboard, shot list, audio plan, timing map and asset dependency graph. The user can edit/approve these.
5. Independent tasks run concurrently: identity conditioning, scene layout, audio/music composition, motion planning, dialogue timing and asset preparation.
6. ACI generates previews progressively, then evaluates visual identity, temporal continuity, motion plausibility, audio quality, lip-sync, timing and instruction coverage.
7. Failed checks trigger bounded local repair attempts; unresolved failures are surfaced with evidence and alternatives.
8. Export final video/audio plus editable project manifest, source attribution/licensing notes and quality report.

## Engine boundaries

- Creative Director: converts brief into structured requirements, shot plan, style bible, timing and dependency graph.
- Identity & Reference Engine: stores user-approved reference embeddings/metadata and per-shot conditioning; tracks identity drift and reference coverage.
- Scene & World Engine: scene layout, lighting, props, backgrounds, spatial continuity and reusable scene assets.
- Motion Engine: pose estimation, keypoints, camera paths, facial action, body motion and interpolation; uses reference motion only with user permission.
- Voice & Dialogue Engine: transcription, phoneme timing, voice activity, expressive delivery controls and optional user-authorized voice likeness.
- Music & Sound Engine: original composition, stems, arrangement, synthesis, sound effects, mixing and loudness management.
- Render & Timeline Engine: frame scheduling, audio/video synchronization, chunked rendering, checkpoints, resumable jobs and encoding.
- Quality & Repair Engine: objective checks, model-based review, issue localization, bounded retries and human approval gates.

Engines communicate through versioned typed artifacts, not opaque chat messages. Every artifact records project ID, task ID, inputs, model/tool version, settings, timestamps, provenance and validation results.

## Quality contract

No system can guarantee subjective perfection across arbitrary prompts, hardware and free model availability. ACI must guarantee process properties it controls:

- Never mark a deliverable complete unless required checks passed or the user explicitly accepts a disclosed exception.
- Preserve the approved identity references and flag measurable face/voice/style drift.
- Validate frame rate, resolution, duration, codec, audio sample rate, clipping, loudness and A/V offset.
- Measure lip-sync using phoneme/viseme timing where supported; report uncertainty when only coarse audio-driven animation is available.
- Check motion for discontinuities, impossible pose jumps, flicker and temporal inconsistency.
- Check storyboard coverage, scene order, required objects/actions and requested duration.
- Run automated checks plus a final visual/audio review; provide preview checkpoints and user approval.
- Use bounded retries and stop conditions. Do not silently loop, consume unbounded compute or claim success after a failed render.
- Keep an audit report with pass/fail, scores, evidence timestamps and known limitations.

Quality thresholds must be calibrated against a versioned evaluation set and human review. Scores are indicators, not universal truth.

## Implementation phases

### Phase 0 — Contracts and benchmark foundation
Define project/asset/task schemas, engine interfaces, provenance, deterministic settings, quality gates and a small reference benchmark. Add tests for validation, cancellation, checkpointing, dependency scheduling and export integrity.

### Phase 1 — Reliable production timeline
Implement a typed shot/scene timeline, media asset registry, chunked renderer, audio mixer, progress reporting, cancellation and resumable checkpoints. Support local/open-source tools first; feature-detect platform codecs and model availability.

### Phase 2 — Reference-guided identity and motion
Build multi-view reference intake, pose/expression labels, face/character consistency evaluation, keypoint-based motion tracks and camera paths. Allow optional reference photos and movement clips; never require them.

### Phase 3 — Voice, phonemes and performance
Add audio ingestion, speech recognition, forced alignment/phoneme timestamps, viseme generation, facial performance controls and user-consented voice conditioning. Keep generic TTS as a fallback, clearly labelled.

### Phase 4 — Original music and sound production
Build a symbolic composition pipeline (tempo, key, meter, chords, melody, harmony, arrangement), instrument synthesis, vocal/audio generation adapters, stem editing, sound design and mastering. Evaluate musical structure, clipping, loudness, timing and user brief adherence. Do not promise Suno-level vocal realism until benchmarked.

### Phase 5 — Scene generation and temporal coherence
Connect scene/world representations to image/video generation adapters; support keyframes, controlled camera trajectories, motion interpolation, scene continuity and multi-shot character consistency. Prefer reusable assets and deterministic seeds/settings when available.

### Phase 6 — Director orchestration and repair
Use the bounded parallel task scheduler for independent stages. Add dependency-aware previews, quality-driven repair plans, cost/compute budgets, cancellation and human approval for irreversible or expensive operations.

### Phase 7 — Android creative studio
Provide a conversational Android-first project workflow: add references, approve storyboards, inspect previews, compare takes, hear audio, monitor progress and export. Keep controls touch-friendly and never require desktop tooling.

## Resource and provider policy

- Zero-paid-service default. No paid APIs, subscriptions, rented GPUs or new paid infrastructure without explicit user approval.
- Use Android hardware, existing backend capacity and free/open-source local or self-hostable components where feasible.
- Add provider adapters so ACI can switch between local models, existing user-authorized providers and optional future providers without binding the project format to one vendor.
- Show capability, hardware, latency and licensing constraints before starting a task.
- Do not silently upload private face, voice or video references to external services. Require explicit opt-in per provider/data class.
- Keep production deployment and destructive data operations behind explicit approval.

## First implementation slice

Start with the durable production contract and quality harness, then wire the existing movie-analysis and media foundations into it. The first shippable slice is a project manifest + scene/shot timeline + task graph + validation report + resumable render job. This creates the backbone that music, character, motion and video generators can share instead of building isolated demos.
