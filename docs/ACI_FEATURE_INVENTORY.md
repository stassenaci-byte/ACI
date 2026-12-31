# ACI — Feature Inventory (Verified Codebase Audit)

Last updated after the integrated platform sprint: bounded parallel Cognitive Core execution, shared creative-production contracts, procedural 3D/vector expansion, restart-safe Android task journal, the Android-connected visual movie-understanding workflow, public YouTube caption ingestion, and encrypted local voice samples with configurable device narration. This inventory distinguishes source implementation, automated tests, visible Android UI, and live runtime evidence.

Legend:
- **Impl** = implemented in source code
- **Test** = covered by automated tests in this container
- **UI** = wired and reachable in the single Android app (`com.aistudio.aci.k7m4xp`)
- **Live** = verified against live deployed backend / physical device (requires owner credentials/device — not available in this container)

## 1. Backend API & Core Services (`backend/src/`)

| Domain | Endpoints / Modules | Impl | Test | UI | Live | Notes |
|---|---|---|---|---|---|---|
| Health & Root | `GET /`, `GET /v1/health` | Yes | Yes | Yes | Pending | Public probe; reports D1/R2/secret readiness flags only. |
| Owner Auth | `POST /v1/owner/bootstrap`, `login`, `logout`, `GET /v1/owner/session` | Yes | Yes | Yes | Pending | PBKDF2 password hashing, hashed session tokens, `requireOwnerSession` on all protected routes. |
| Google Drive (optional connector) | `/v1/drive/slots`, OAuth start/callback, refresh, disconnect, account, files CRUD, resumable upload, sync, index | Yes | Yes | Yes | Pending | Optional legacy connector only; explicitly excluded from ACI completion gates. Core memory, file intelligence, creation and task workflows must work without it. |
| Document Ingestion | `POST /v1/drive/slots/:slotIndex/files/:fileId/ingest`, `office-zip-extract.ts` | Yes | Yes | Yes | Pending | Pure-JS ZIP/DOCX/XLSX/PPTX XML extraction with zip-bomb caps (`512 KiB/entry`, `1 MiB total`) and path-traversal rejection. |
| AI Config, Providers & Routed Inference | `GET /v1/ai/config`, `POST /v1/ai/route`, `provider-registry.ts`, `model-router.ts`, `routed-inference.ts`, `workers-ai.ts`, `openai-compatible.ts` | Yes | Yes | Yes | Pending | 3 adapters (`gemini` primary `gemini-3.5-flash-lite`, `workers_ai` Cloudflare Workers AI binding, `openai_compatible` SSRF-safe HTTP); sequential failover, cooldown tracking, sole-provider recovery, and optional outage queueing into `aci_tasks`. |
| Grounded Chat & Streaming | `POST /v1/chat/turns`, conversation list/update/delete/turns | Yes | Yes | Yes | Pending | Both non-streaming and streaming turns execute through `executeRoutedInference` / `prepareRoutedStream`; returns `routing_decision` (and `queued_task_id` on outage when requested); preserves flat `{ error, code, message }` error shape. |
| Persistent Memory, Eval & Knowledge Freshness | `/v1/memory/*`, freshness status/retrieve/refresh/version history | Yes | Yes | Yes | Pending | `<untrusted_memory_context>` fencing, prompt-injection quarantine, Room v2 cache, dynamic UTC clock, live source retrieval, conflict-safe refresh, immutable version history, and retrieval audit logs (migration `0011`). |
| Audiovisual Movie Understanding | `POST /v1/media/movie/analyze-frames`, `POST /v1/media/movie/understand`, `ai/movie-understanding.ts`, Android `MovieFrameSampler` + `MovieUnderstandingRepository`, Files-screen video picker | Yes | Yes | Video picker, tracked analysis task and structured report are wired into Files | Pending | Visual-only workflow samples up to 24 frames per batch and produces timestamped observations, scene timelines, character/setting summaries and searchable moments. Audio extraction/transcription is not integrated; not complete full-film audiovisual coverage. |
| YouTube Caption Import | `POST /v1/media/youtube/source`, `ai/youtube-source.ts`, Android `YouTubeSourceCard` + `AciViewModel.importYouTubeCaptions` | Yes | Yes | Files-screen import card resolves metadata and stages public VTT captions locally | Pending | No API key required; only publicly accessible caption tracks are imported. Metadata-only results are reported honestly when captions are unavailable. This is transcript ingestion, not video download or automatic speech recognition. |
| Creations Workspace & Real Artifact Generators | `GET/POST /v1/creations`, `/:id`, `/download`, `/generate`, `/publish-drive`, `delete`, `creations/zip-writer.ts`, `creations/generators.ts`, `db/creation-artifacts.ts` | Yes | Yes | Yes | Pending | Real downloadable binary/text files stored in D1 (`creation_artifacts`) with `X-ACI-SHA256`: `.docx`, `.xlsx`, `.pptx`, `.csv`, `.html`, `.svg`, `.obj`, `.stl`, `.wav` (RIFF/WAVE), `.md`, `.json`, plus versioned regeneration and multipart Drive publishing. |
| Files & Optional R2 Storage | `/v1/files/*`, `/v1/storage/status`, `maintain`, `audit`, `quarantine`, `restore` | Yes | Yes | Yes | Pending | Graceful degradation when R2 buckets are unbound. |
| Autonomous Tasks & Executor | `GET/POST /v1/tasks`, `PATCH`, `approve`, `cancel`, `retry`, `run`, `run-due`, `history`, `ai/task-executor.ts` | Yes | Yes | Yes | Pending | Enforces `OWNER_APPROVAL_REQUIRED` (403), retry cap (409), atomic lease recovery, retry backoff, AI artifact persistence, `income_research` scam/zero-cost check alignment, and immutable `aci_task_events`. |
| Integrations & Resource Discovery | `GET /v1/integrations`, `POST /v1/integrations/:providerKey/approval`, `GET /v1/integrations/discover`, `ai/resource-discovery.ts` | Yes | Yes | Yes | Pending | Secret-free catalog reporting real runtime status + owner approval state + zero-cost resource directory. |
| Income & Opportunity Tracker | `GET/POST /v1/income/opportunities`, `PATCH`, `DELETE`, `POST /v1/income/assess` | Yes | Yes | Yes | Pending | Deterministic scam/fee/Namibia-eligibility check (`scam_risk_level`, `zero_cost_compliant`, `recommended_action`, `scam_risk_flags`), `OWNER_APPROVAL_REQUIRED` (403) before `applied`/`active`, net totals. |
| Self-Improvement Engine | `/v1/improvements/*` | Yes | Yes | Yes | Pending | Strict CI conclusion checks, stale-base protection, owner approval gate for PRs; requires `GITHUB_TOKEN`/`GITHUB_REPO` for live GitHub actions. |
| Cron Scheduler | `scheduled()` in `backend/src/index.ts` | Yes | Partial | N/A | Pending | Steps active self-improvement mission using lease ownership; task queue exposes `POST /v1/tasks/run-due` and `POST /v1/tasks/:id/run`. |

## 2. D1 Migrations (`backend/migrations/`)

- `0001`–`0004`: core owners, sessions, Drive slots, sync index, conversations, creations, files, jobs.
- `0005`–`0007`: storage resilience, self-improvement engine, audit chain, learning records.
- `0008_persistent_memory_and_eval.sql`: persistent memory layers, response evaluations, `client_message_id` idempotency.
- `0009_tasks_integrations_income.sql`: additive tables `aci_tasks`, `aci_task_events`, `integration_connections`, `income_opportunities`.
- `0010_creation_artifacts_and_task_leases.sql`: additive tables/columns for generated `creation_artifacts` and autonomous task leases/backoff/execution metadata.
- `0011_knowledge_freshness_and_retrieval.sql`: additive memory freshness metadata, `knowledge_versions`, and `knowledge_retrieval_logs` with owner-scoped indexes.
- Schema verifier `backend/scripts/verify-d1-schema.mjs` validates `0001`–`0011` with `--include-extended`.

## 3. Android App (`com.aistudio.aci.k7m4xp`)

| Screen / Component | Route | Status | Notes |
|---|---|---|---|
| Home Chat, Voice Input & Read Aloud | `home` | Impl + UI + Test | Model selector, Drive/local attachments, conversation library sheet, zero-permission `RecognizerIntent.ACTION_RECOGNIZE_SPEECH` mic input (`home_voice_input_button`), zero-permission offline `TextToSpeech` Read Aloud (`AciTtsPlayer` / `read_aloud_button`), explicit copy button and long-press full-response copy, quick workspace links. |
| Voice Sample Library & Device Narration Controls | `VoiceIdentityCard`, `VoiceVaultRepository`, `AciTtsPlayer` | Yes | Yes | Settings includes explicit record/save/play/delete controls, encrypted local samples, installed TTS voice selection, rate and pitch settings | Pending | Samples are encrypted with Android Keystore AES-256-GCM and stay on-device. TTS uses installed device voices; voice cloning or generative voice synthesis is not implemented. Microphone permission is requested only when recording is started. |
| Files | `files` | Impl + UI + Test | Zero-permission Photo Picker & document staging, optional R2 upload/download/delete. |
| Creations Studio | `creations` | Impl + UI + Test | D1-first multi-format generator dialog (`.docx`, `.xlsx`, `.csv`, `.pptx`, `.html`, `.svg`, `.obj`, `.stl`, `.wav`, `.md`, `.json`), Drive publish action for writable linked slots, and shortcut to Drawing Studio. |
| Drawing Studio | `drawing` | Impl + UI + Test | Local Compose canvas studio with brush/color/size/eraser/undo/clear and real file export/share (`FileProvider`). |
| Memory & Knowledge | `memory` | Impl + UI + Test | Summary metrics, persistent memory CRUD, verification tags, entry to Self-Improve. |
| Storage & Drive | `storage` | Impl + UI + Test | 5-slot Google Drive connector, folder browser, Office/ZIP ingestion report, autonomous storage maintenance. |
| Tasks & Autonomous Execution | `tasks` | Impl + UI + Test | Persistent backend task list plus bounded local restart-safe task journal, create dialog, approve/cancel/retry actions, **Run Now** (`onRunTask`), **Run Due Queue** (`onRunDueTasks`), event history dialog. |
| Integrations, AI Router & Resources | `integrations` | Impl + UI + Test | Secret-free integration catalog with approval toggle, zero-cost resource discovery directory, interactive AI Model Router tester, and real `DeviceCapabilityInspector` hardware readout. |
| Income & Opportunities | `income` | Impl + UI + Test | Namibia eligibility & zero-cost tracker, deterministic scam-risk checker, owner approval gate before `applied`/`active`, net total summary. |
| Self-Improvement | `improvements` | Impl + UI + Test | Analysis, proposals, plan/code/PR/CI/repair controls, missions, learning search, audit chain. |
| Settings, Updates, Local Backup & Telemetry | `settings` | Impl + UI + Test | Worker HTTPS URL, health probe, owner bootstrap/login/verify/logout, `SelfUpdateController` (private release check/download, SHA-256 and signing-certificate verification, Android installer handoff), `LocalStorageAndResourcesCard` (live CPU/RAM/tier, ACI private storage usage, retention & uninstall/clear-data notice, JSON Export Backup via `FileProvider`, non-destructive JSON Merge Restore via `OpenDocument`). |

## 4. CI/CD Workflows (`.github/workflows/`)

- `aci-android-release-verify.yml`: canonical APK release workflow (JDK 21, runs `:app:testDebugUnitTest` + `:app:assembleRelease`, verifies v2/v3 signatures, package ID, version, SDK bounds).
- `aci-self-improve-check.yml`: backend + Android verification (JDK 21, `platforms;android-36`, `build-tools;36.0.0`).
- `aci-test-deploy.yml`: isolated test deployment to `aci-test` / `aci-test-db` with migration checks through `0011` and production-isolation assertions.
- `aci-android-release-verify.yml`: signed release APK verification; updater implementation is in `app/` and `backend/src/routes/updates.ts`.

## 5. Honest Capability Gaps (Not Yet Live / Blocked Externally)

- Production updater Worker deployment, health probe, and unauthenticated update-route auth gate are verified by GitHub Actions. The authenticated update check/download and Android installer handoff still require owner-session + physical-phone verification. Migration `0011` is committed and covered by SQLite tests, but is not applied to production D1; persistent knowledge freshness/history remains blocked until explicitly approved and applied. Live Gemini/Workers AI/OAuth/GitHub operations and autonomous GitHub PR automation still need live service verification.
- Photorealistic diffusion image generation, full video generation, and neural music rendering require capable external/local model runtimes not yet integrated (new paid GPU services are outside the zero-budget policy; procedural `.svg`/`.obj`/`.stl`/`.wav` and Compose `DrawingStudioScreen` are implemented instead).
- Movie understanding now has a visible Files-screen video picker and report workflow backed by local frame sampling + backend visual analysis. YouTube import can stage public caption tracks as local VTT evidence, but arbitrary local-video audio extraction/transcription is still absent; do not describe this as complete audiovisual film understanding.
- The shared creative-production manifest/orchestrator validates projects and delegates bounded tasks; durable production-run checkpoints still require integration with the canonical D1 task store and restart verification.
- No Android `WorkManager` dependency is added (background task execution runs on the backend via `POST /v1/tasks/run-due`, `POST /v1/tasks/:id/run`, and Cloudflare `scheduled()`).
- No upload keystore (`my-upload-key.jks`) for Play Store signed release AAB.
- No physical Android device or ADB available: microphone recording/playback, speech recognition, offline TTS playback, Photo Picker, `FileProvider` share sheet, SAF backup export/restore, and live network sync remain untested on real hardware.
