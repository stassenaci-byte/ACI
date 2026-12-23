# ACI — Implementation Roadmap

## Phase 1 — Completed & Verified Locally in This Workspace
- Consolidated single Android app identity (`com.aistudio.aci.k7m4xp`) and removed duplicate/insecure APK workflows.
- Hardened `aci-android-release-verify.yml` (JDK 21, unit tests before release build, v2/v3 signature & identity verification).
- Added D1 migration `0009_tasks_integrations_income.sql` and extended `verify-d1-schema.mjs` (`0001`–`0009`).
- Added pure-JS Office/ZIP text extraction (`office-zip-extract.ts`) with zip-bomb and path-traversal caps.
- Implemented backend APIs for Autonomous Tasks, Integrations Catalog, Namibia Zero-Cost Income Tracker, and D1-first Creations.
- Implemented AI Model Router (`model-router.ts`) with cooldown fallback tracking, SSRF-safe OpenAI-compatible adapter (`openai-compatible.ts`), and `POST /v1/ai/route`.
- Connected all new capabilities inside Android: `TasksScreen`, `IntegrationsScreen` (with AI Router & real `DeviceCapabilityInspector`), `IncomeScreen`, and D1-first Creation Studio dialog in `CreationsScreen`.
- Delivered all 7 required Master Mission specification & audit documents.

## Phase 2 — Owner-Actionable Test Deployment (Zero Cost)
1. Sync workspace changes to a feature branch in `stassenaci-byte/ACI` (requires owner's local `.git` / GitHub access).
2. Configure test-only GitHub/Cloudflare secrets (`aci-test`, `aci-test-db`, `GEMINI_API_KEY`, `TOKEN_ENCRYPTION_KEY`, `ACI_BOOTSTRAP_SECRET`).
3. Run `.github/workflows/aci-test-deploy.yml` to apply migrations `0001`–`0009` to `aci-test-db` and deploy `aci-test`.
4. Smoke test `/v1/health`, owner login, Gemini chat, D1-first Creations, Tasks approval gate, Integrations catalog, Income scam-risk check, and `POST /v1/ai/route` against `https://aci-test.stassenaci.workers.dev`.

## Phase 3 — Real Device & Signing Verification
1. Provision a single permanent release upload keystore (`my-upload-key.jks`) in GitHub Secrets (`ACI_UPLOAD_*`). Never rotate casually.
2. Run `aci-android-release-verify.yml` and install the signed APK on the owner's physical Android device.
3. Verify upgrade compatibility, TalkBack accessibility, font scaling, Drive OAuth redirect, offline Room cache recovery, and `DeviceCapabilityInspector` readings.

## Phase 4 — Zero-Cost Capability Expansion (Post-Verification)
- Connect a free-tier or local OpenAI-compatible secondary model endpoint via `OPENAI_COMPATIBLE_BASE_URL` + `OPENAI_COMPATIBLE_MODEL` to verify live automatic failover.
- Add general scheduled execution for approved `aci_tasks` inside Worker `scheduled()`.
- Add document export (Markdown/HTML/TXT/JSON) directly to Google Drive from Creations Studio.
- Add zero-cost on-device `TextToSpeech` / `SpeechRecognizer` where genuinely helpful, and only integrate image/video/music generation when an authorized zero-cost provider key is supplied.
- Add semantic/vector search index if D1/free-tier limits allow.

## Phase 5 — Production Promotion (Explicit Owner Approval Only)
- Review test metrics, security audit, and rollback plan.
- Back up `aci-core-db` before applying any migrations `0005`–`0009` to production.
- Promote only after explicit written owner approval in `docs/ACI_OWNER_APPROVALS.md`.
