# ACI — Feature Inventory (Verified Codebase Audit)

Last updated after the Master Mission integration pass (Model Router, OpenAI-compatible plug-in adapter, Android Tasks/Integrations/Income/Device Capability UI, and D1-first Creation workflow).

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
| Google Drive (5-slot) | `/v1/drive/slots`, OAuth start/callback, refresh, disconnect, account, files CRUD, resumable upload, sync, index | Yes | Yes | Yes | Pending | Encrypted tokens (`TOKEN_ENCRYPTION_KEY`); requires live OAuth credentials. |
| Document Ingestion | `POST /v1/drive/slots/:slotIndex/files/:fileId/ingest`, `office-zip-extract.ts` | Yes | Yes | Yes | Pending | Pure-JS ZIP/DOCX/XLSX/PPTX XML extraction with zip-bomb caps (`512 KiB/entry`, `1 MiB total`) and path-traversal rejection. |
| AI Config & Provider Registry | `GET /v1/ai/config`, `POST /v1/ai/route`, `provider-registry.ts`, `model-router.ts`, `openai-compatible.ts` | Yes | Yes | Yes | Pending | Gemini primary (`gemini-3.5-flash-lite`), optional OpenAI-compatible HTTP adapter (SSRF-validated), capability-based routing + cooldown tracking + queue guidance. |
| Grounded Chat & Streaming | `POST /v1/chat/turns`, conversation list/update/delete/turns | Yes | Yes | Yes | Pending | Idempotent `client_message_id`, SSE streaming, Drive grounding, memory fencing, response self-evaluation. |
| Persistent Memory & Eval | `/v1/memory/summary`, `items` CRUD, `retrieve`, `evaluations` | Yes | Yes | Yes | Pending | `<untrusted_memory_context>` fencing, prompt-injection quarantine, Room v2 local cache. |
| Creations Workspace | `GET /v1/creations`, `POST /v1/creations`, detail, download, delete | Yes | Yes | Yes | Pending | D1-first creation works without R2; optional R2 binary artifacts with explicit delete confirmation. |
| Files & Optional R2 Storage | `/v1/files/*`, `/v1/storage/status`, `maintain`, `audit`, `quarantine`, `restore` | Yes | Yes | Yes | Pending | Graceful degradation when R2 buckets are unbound. |
| Autonomous Tasks & History | `GET/POST /v1/tasks`, `PATCH /v1/tasks/:id`, `approve`, `cancel`, `retry`, `history` | Yes | Yes | Yes | Pending | Enforces `OWNER_APPROVAL_REQUIRED` (403) before running/completing gated tasks; retry cap (409); immutable `aci_task_events`. |
| Integrations Catalog | `GET /v1/integrations`, `POST /v1/integrations/:providerKey/approval` | Yes | Yes | Yes | Pending | Secret-free catalog reporting real runtime status + owner approval state. |
| Income & Opportunity Tracker | `GET/POST /v1/income/opportunities`, `PATCH`, `DELETE`, `POST /v1/income/assess` | Yes | Yes | Yes | Pending | Deterministic scam/fee/Namibia-eligibility check, `OWNER_APPROVAL_REQUIRED` (403) before `applied`/`active`, net earned/expense summary. |
| Self-Improvement Engine | `/v1/improvements/*` (status, analyze, capabilities, proposals CRUD/plan/generate/submit-pr/check-ci/verify/repair/decision, missions, metrics, benchmarks, learning, audit, github/check) | Yes | Yes | Yes | Pending | Strict CI conclusion checks, stale-base protection, owner approval gate for PRs; requires `GITHUB_TOKEN`/`GITHUB_REPO` for live GitHub actions. |
| Cron Scheduler | `scheduled()` in `backend/src/index.ts` | Yes | Partial | N/A | Pending | Steps active self-improvement mission using lease ownership. |

## 2. D1 Migrations (`backend/migrations/`)

- `0001`–`0004`: core owners, sessions, Drive slots, sync index, conversations, creations, files, jobs.
- `0005`–`0007`: storage resilience, self-improvement engine, audit chain, learning records.
- `0008_persistent_memory_and_eval.sql`: persistent memory layers, response evaluations, `client_message_id` idempotency.
- `0009_tasks_integrations_income.sql`: additive tables `aci_tasks`, `aci_task_events`, `integration_connections`, `income_opportunities`.
- Schema verifier `backend/scripts/verify-d1-schema.mjs` validates `0001`–`0009` with `--include-extended`.

## 3. Android App (`com.aistudio.aci.k7m4xp`)

| Screen / Component | Route | Status | Notes |
|---|---|---|---|
| Home Chat & Grounding | `home` | Impl + UI + Test | Model selector, Drive/local attachments, conversation library sheet, quick workspace links (Tasks, Integrations, Income). |
| Files | `files` | Impl + UI + Test | Zero-permission Photo Picker & document staging, optional R2 upload/download/delete. |
| Creations Studio | `creations` | Impl + UI + Test | D1-first creation dialog (Document, Code/App, Visual Brief/Storyboard, Audio/Video Script); honest notice that external media rendering requires credentials. |
| Memory & Knowledge | `memory` | Impl + UI + Test | Summary metrics, persistent memory CRUD, verification tags, entry to Self-Improve. |
| Storage & Drive | `storage` | Impl + UI + Test | 5-slot Google Drive connector, folder browser, Office/ZIP ingestion report, autonomous storage maintenance. |
| Tasks & Approvals | `tasks` | Impl + UI + Test | Persistent autonomous task list, create dialog, approve/cancel/retry actions, event history dialog. |
| Integrations, AI Router & Device | `integrations` | Impl + UI + Test | Live secret-free integration catalog with approval toggle, interactive AI Model Router tester, and real `DeviceCapabilityInspector` hardware readout. |
| Income & Opportunities | `income` | Impl + UI + Test | Namibia eligibility & zero-cost tracker, deterministic scam-risk checker, owner approval gate before `applied`/`active`, net total summary. |
| Self-Improvement | `improvements` | Impl + UI + Test | Analysis, proposals, plan/code/PR/CI/repair controls, missions, learning search, audit chain. |
| Settings & Owner Auth | `settings` | Impl + UI + Test | Worker HTTPS URL, health probe, owner bootstrap/login/verify/logout, timeout/diagnostics, shortcuts to Tasks/Integrations/Income. |

## 4. CI/CD Workflows (`.github/workflows/`)

- `aci-android-release-verify.yml`: single canonical APK release workflow (JDK 21, runs `:app:testDebugUnitTest` + `:app:assembleRelease`, verifies v2/v3 signatures, package ID, version, SDK bounds, writes `ACI-release-identity.txt`).
- `aci-self-improve-check.yml`: backend + Android verification (JDK 21, `platforms;android-36`, `build-tools;36.0.0`).
- `aci-test-deploy.yml`: isolated test deployment to `aci-test` / `aci-test-db` with migration checks `0001`–`0009` and production-isolation assertions.
- Removed insecure/duplicate workflows: `android-apk.yml` (random keystore per run), `aci-android-preview.yml` (duplicate Preview app + evicting cache keystore).

## 5. Honest Capability Gaps (Not Yet Live / Blocked Externally)

- Live image, video, music, and voice rendering adapters (no free external API credentials configured; studio supports structured briefs, storyboards, prompts, and scripts instead).
- OpenAI-compatible secondary model endpoint works in code (`openai-compatible.ts`) when configured, but no secondary URL/key is set in this container.
- Live Cloudflare test/prod deployment, D1 migration execution, live OAuth Google Drive callback, GitHub PR automation, and physical Android device installation verification are blocked by missing external credentials, `.git`, and ADB/device access.
