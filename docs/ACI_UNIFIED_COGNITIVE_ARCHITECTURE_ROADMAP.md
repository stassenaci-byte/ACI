# ACI Unified Cognitive Architecture and Delivery Roadmap

**Status:** Architecture proposal and implementation roadmap; not evidence that the proposed components are implemented.
**Parent specification:** ACI_PERMANENT_CAPABILITY_SPECIFICATION.md

## 1. Architectural invariant

ACI is one intelligence with specialized cooperating engines. The Cognitive Core owns goal interpretation, planning, delegation, shared context, result evaluation, and final delivery. Engines do not become isolated assistants or independent memories. They expose capabilities through stable contracts and exchange typed, provenance-bearing artifacts through a shared workspace.

Distinguish model capability, engine capability, product capability, and operational capability. A listed/configured model does not prove an engine works; source code or a UI screen does not prove live operation.

## 2. Logical architecture

Owner / Android / Authorized Integrations
→ Conversation and Intent Gateway
→ ACI Cognitive Core (goal, context, plan, policy, delegation, evaluation, memory)
→ Capability and Model Registry
→ Orchestration and Workflow Runtime
→ Specialized reasoning, perception, research, creation and execution engines
→ Shared Artifact and Knowledge Bus
→ Quality, Safety and Provenance Validation
→ Execution, Delivery and Monitoring
→ Verified outcomes returned to Living Memory and Self-Improvement.

This is a logical architecture, not a claim that a message bus or every engine exists today. Begin with typed in-process interfaces and existing D1/task infrastructure. Introduce distributed services only when measured load or isolation needs justify them.

## 3. Core engine contract

Every engine should expose:
- Stable engine ID, version, supported capabilities, input/output schemas.
- Execute operation returning a structured result, not an untyped text blob.
- Health and limitations reporting, including dependencies, quotas and unavailable features.
- Cancellation, deadline, bounded resource use, idempotency key and checkpoint support for long jobs.
- Provenance: model/provider/version, source references, algorithm versions, timestamps, parameters and artifact hashes.
- Evidence-based status: planned, implemented, tested, verified_operational or blocked.

Capability registry entries should include modality, task type, benchmark-backed quality, reliability, latency, memory/compute needs, license, privacy/data handling, cost, quota and geographic restrictions. Missing measurements remain unknown.

## 4. Cognitive Core responsibilities

1. Parse the goal and constraints; ask only for essential missing information.
2. Retrieve relevant owner-authorized memory and current project state.
3. Decompose work into dependency-aware plans with measurable acceptance criteria.
4. Select deterministic tools, models or engine combinations using evidence and constraints.
5. Delegate bounded jobs while preserving shared task context.
6. Validate outputs against schemas, safety rules, provenance and quality gates.
7. Retry, repair or choose alternatives only within bounded policy and resource limits.
8. Present results, uncertainty, costs, failures and remaining work.
9. Store only useful, permitted, verified lessons and outcomes.

The Core must not silently broaden permissions, incur costs, link accounts, expose private data, run destructive actions, or deploy/migrate production systems.

## 5. Engine boundaries and cooperation

| Engine group | Responsibility | Cooperation |
|---|---|---|
| Reasoning and synthesis | Plans, analysis, problem solving, uncertainty | All engines |
| Memory and knowledge | Retrieval, provenance, versions, corrections | Core, research, perception |
| Model orchestration | Capability-based model selection and fallback | All model-backed engines |
| Perception | Documents, image, audio, video and structured data | Memory, reasoning, creation |
| Image, drawing and identity | Image creation/editing, editable drawing, consent-based identity assets | Video, 3D, memory |
| Video and film | Generation, scene continuity, editing, sound, rendering | Image, audio, 3D, Core |
| Music, audio and voice | Analysis, synthesis/generation, speech, synchronization | Video, frequency, identity |
| Frequency and mathematics | Signal transforms, vibration, motion, numerical methods | Audio, video, 3D, science |
| Compact information and models | Representation research, compression, quantization, reconstruction | Media, model registry, storage |
| 3D and spatial | Multi-view reconstruction, geometry, materials, animation | Perception, image, video |
| Software and games | Source generation, builds, tests, packaging | Core, execution |
| Science and simulation | Reproducible computation and simulations | Reasoning, frequency, 3D |
| Execution and self-improvement | Tasks, checkpoints, tests, PRs, monitoring | All engines |
| Mobile and integrations | Permissioned device and external workflows | Core, memory, execution |
| Business and opportunity | Evidence-based market and income workflows | Research, creation, execution |

## 6. Shared artifact and knowledge model

Engines exchange references to versioned artifacts rather than copying large payloads into prompts. Each artifact should carry owner/access scope, type/format/size/hash, storage reference, parent/source lineage, engine/model/algorithm versions, generation parameters, rights/consent metadata where relevant, validation results, quality measurements, creation time and retention/deletion policy.

Google Drive is the preferred user-owned vault when authorized and operational. Storage providers remain replaceable. Tokens stay encrypted server-side. Avoid duplicating large media into D1; store metadata, references and compact indexes where appropriate.

## 7. Model selection and multi-model cooperation

Select by task, not brand. Filter first by modality/task, license, privacy, permitted data handling, availability, cost, quota and compute. Then rank using measured task quality, reliability, latency and resource consumption.

Use multiple models only when measured improvement justifies added latency and compute. A verifier may critique or test a generator, but agreement between models is not proof. Prefer deterministic validators and external evidence for factual or structural checks. Fallbacks must preserve constraints and disclose degraded quality. Respect free-tier quotas and licenses; never evade restrictions.

## 8. Long-running creative workflows

Long outputs such as a feature film must be resumable projects, not one oversized model request:
1. Brief, rights/consent checks, script and scene breakdown.
2. Character, location, prop and style bibles with stable reference IDs.
3. Shot plans, duration budgets, continuity constraints and audio plan.
4. Scene/shot generation or procedural production with per-shot provenance.
5. Checks for duration, frame integrity, continuity proxies, audio sync and missing assets.
6. Human review checkpoints for identity-sensitive and high-impact creative choices.
7. Timeline assembly, audio mix, subtitles, render and export.
8. Final validation, project manifest, editable source assets and resumable checkpoints.

A 90-minute film is a project-scale ambition. Feasibility depends on available models, quotas, compute, render time and quality. Do not promise completion or throughput without benchmarks.

## 9. Multi-view and identity reconstruction

For authorized captures: guide overlapping views and camera metadata; estimate camera poses and scene geometry; reconstruct point clouds/meshes or suitable neural representations; refine texture, geometry and scale; expose uncertainty; validate against held-out views and geometric error metrics; export editable geometry and a rotatable viewer asset. Add motion/rigging only when source capture supports it.

Identity and voice references require explicit permission and rights. Keep source assets private, scoped and revocable. Possession of a photo or recording is not consent.

## 10. Frequency and compact-representation research

Treat this as reproducible research, not a marketing claim. Establish baselines before proposing new representations: conventional codecs; transform/frequency-domain features; motion fields; sparse/vector/latent codes; procedural scene descriptions; reusable asset libraries; and hybrid learned plus deterministic reconstruction.

Record source data and rights, representation size, reconstruction fidelity, temporal stability, perceptual quality, editability, random access, encode/decode time, memory, compute, energy/cost and hardware/model versions. Test held-out scenes. A tiny file cannot recreate arbitrary missing visual information without stored data, shared assets, learned priors or generated content. Quantify exactly what is stored, assumed or generated. The approximately 1 MB film concept remains a hypothesis to investigate, not a presumed result.

## 12. Phase B implementation baseline

The first Cognitive Core implementation now exists in:
- `backend/src/ai/cognitive-core.ts`: versioned goal/plan/step/engine contracts; dependency and cycle validation; bounded step count; owner-approval gates; cancellation; per-step provenance; checkpoint callbacks.
- `backend/src/ai/cognitive-chat.ts`: adapter that routes standard non-streaming chat turns through the Core while preserving existing provider routing and original provider errors.
- `backend/test/cognitive_core.test.ts`: multi-engine dependency delegation, provenance, cycle rejection, unavailable-engine blocking, approval gate, cancellation and step-limit tests.

**Scope boundary:** This is the first orchestration spine, not yet durable cross-request resume, a full specialist engine registry, multi-model reasoning, or unattended code modification. The chat adapter currently invokes the existing routed-inference engine as one step. The generic planner test proves two-engine cooperation, but that two-engine test is not evidence that two production specialist engines are already connected.

Acceptance before merge: backend typecheck and complete backend test suite green on the latest PR head; inspect any Android workflow result; no production deploy or database migration is part of this phase.

## 11. Delivery roadmap and acceptance gates

The initial source-level baseline is recorded in [ACI Phase A Capability Evidence Audit](ACI_PHASE_A_CAPABILITY_EVIDENCE_AUDIT.md). It is explicitly not a live production/device audit; update it only with traceable source, test, workflow, runtime and device evidence.

### Phase A — Trustworthy inventory
Normalize capability IDs across six pillars and all engines. Map each to source, tests, Android route, dependencies, live probes and benchmark evidence. Separate missing, implemented, tested, operational, blocked and experimental.
**Acceptance:** no capability marked operational solely from source/UI/provider configuration or historical tests.

### Phase B — Cognitive Core contract
Define typed goal, plan, engine request/result, artifact reference, provenance and evaluation schemas. Add capability registry and deterministic selection/fallback policy. Connect existing chat, memory, provider router and task executor through adapters without breaking current APIs.
**Acceptance:** integration tests show one multi-step task delegated to at least two distinct engines, validated, checkpointed and returned with traceable provenance; failures and cancellation are tested.

### Phase C — Shared memory and artifact lifecycle
Add artifact lineage, hashes, owner scope, consent metadata and retention controls. Use Drive through the existing provider abstraction; avoid unnecessary media duplication.
**Acceptance:** create, retrieve, version, export and revoke/delete an artifact reference with owner isolation and audit evidence.

### Phase D — Model intelligence
Inventory free/open models and deterministic libraries by task, license, hardware, privacy and quota. Add benchmark harnesses and adapters only where resources are available.
**Acceptance:** reproducible comparative results and graceful fallback; unavailable models are not presented as operational.

### Phase E — Mathematical and compact research
Implement tested FFT/waveform/signal utilities and baseline reconstruction experiments. Establish standard codec and representation baselines before novel compact-encoding claims.
**Acceptance:** numerical correctness tests, experiment manifests and reproducible size/quality/compute comparisons.

### Phase F — Creative and spatial pipelines
Build image/drawing/vector, audio/music, video/film and multi-view 3D workflows as independently testable stages connected by shared artifacts. Prioritize one complete vertical workflow at a time while preserving the full scope in the registry.
**Acceptance:** downloadable editable artifacts, quality checks, provenance, interruption/resume and honest model-versus-procedural labels.

### Phase G — Closed-loop execution and evolution
Connect task outcomes, external confirmations and benchmark regressions to self-improvement proposals. Run isolated branch/PR workflows and bounded repair; preserve owner approval gates.
**Acceptance:** verified evidence triggers a safe proposal, tests run, failures are reported, and no protected production action occurs without approval.

## 12. First end-to-end proof

Start with a modest, fully testable research-plus-creation workflow:
- Core retrieves relevant memory, plans and delegates research and artifact creation.
- Research evidence is cited and uncertainty recorded.
- A creation engine produces a real downloadable artifact.
- A verifier checks structure and content constraints.
- The task checkpoints and resumes after simulated failure.
- Final response links the artifact and reports evidence, limitations and costs.
- Only verified outcomes enter learning memory.

This proves orchestration foundations, not the entire ACI vision.

## 13. Resource, safety and reporting rules

Free/open-source and user-owned resources first; disclose license, quota, hardware and cost. Required owner approval remains mandatory for paid services, account linking, credential/permission changes, private-data disclosure, destructive deletion, production deployment and migrations. Use least privilege, secret redaction, prompt-injection isolation, owner scoping, audit trails and bounded retries. Long-running work supports pause/resume/cancel, checkpoints, deadlines and quota-aware backoff. Report proposed, attempted, completed, externally confirmed, blocked and unverified separately. Make no claims of sentience, unlimited resources, perfect reconstruction, guaranteed income or unmeasured throughput.
