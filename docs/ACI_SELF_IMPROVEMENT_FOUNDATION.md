# ACI Autonomous Self-Improvement Engine

This document describes the implemented autonomous self-improvement engine inside ACI. All components use existing free-tier infrastructure (Cloudflare Workers, D1, GitHub REST API, GitHub Actions, and server-side Gemini via `GEMINI_API_KEY` when configured).

**Mandatory scope:** [ACI Permanent Capability Specification](ACI_PERMANENT_CAPABILITY_SPECIFICATION.md) is the canonical product-coverage baseline for every self-improvement audit and roadmap. It preserves all six founding pillars and the complete creative/media requirements, including actual video generation, music/audio, image and drawing/3D creation, VectorStream 3D, compact frequency-domain video models, frequency/vibration mathematics, and digital humans. Google Drive is explicitly excluded from required completion scope; self-development must use available non-Drive storage and must not make Drive a blocker.

## Architecture Overview

| Layer | Files | Purpose |
| --- | --- | --- |
| D1 Schema | `backend/migrations/0004_self_improvement_proposals.sql` | 12 owner-scoped tables covering snapshots, capabilities, missions, deduplicated proposals, tasks with leases/conflict locks, code changes, test runs, repair attempts, owner approvals, honest metrics, learning memory, and hash-chained audit events. |
| Safety Policy | `backend/src/ai/improvement-safety.ts` | Deterministic path protection, isolated `aci-improve/` branch enforcement, prompt-injection detection/quoting, secret redaction, dangerous-code blocking, test-skip blocking, and approval policy gates. |
| GitHub Client | `backend/src/integrations/github.ts` | SSRF-safe REST client pinned strictly to `https://api.github.com`. Creates isolated `aci-improve/` branches, commits safe changes, opens draft PRs, inspects check runs, and refuses automated merges into protected branches. |
| Engine | `backend/src/ai/improvement-engine.ts` | Repository intelligence, capability inventory, deterministic + optional Gemini discovery, trade-off planning, isolated code validation, PR submission, bounded repair loop, mission scheduler integrated with `background_jobs` and `knowledge_records`, and honest metrics. |
| REST API | `backend/src/routes/improvements.ts` | Owner-authenticated `/v1/improvements/*` endpoints mounted in `backend/src/index.ts`. |
| Android UI | `app/src/main/java/com/example/ui/screens/SelfImprovementScreen.kt` | Owner control console reachable from Memory → Self-Improvement Engine (`ROUTE_IMPROVEMENTS`). |
| CI Workflow | `.github/workflows/aci-self-improve-check.yml` | Read-only verification workflow (`contents: read`). Never deploys or merges. |

## API Endpoints (All require valid owner session)

- `GET /v1/improvements/status` — Readiness (AI, GitHub, audit integrity, active missions, honest metrics).
- `POST /v1/improvements/analyze` — Inspect repository manifest (GitHub tree when configured, or caller-supplied snapshot) and discover deduplicated proposals.
- `GET /v1/improvements/capabilities` — Honest capability inventory (`planned`, `implemented`, `tested`, `verified_operational`, `blocked`).
- `GET /v1/improvements/proposals` / `POST /v1/improvements/proposals` — List or submit deduplicated proposals.
- `GET /v1/improvements/proposals/:proposalId` — Full proposal detail including code changes, test runs, repair attempts, approvals, and learning records.
- `POST /v1/improvements/proposals/:proposalId/plan` — Generate structured plan & trade-offs (Gemini when configured, deterministic fallback otherwise).
- `POST /v1/improvements/proposals/:proposalId/generate` — Generate/validate code changes against deterministic safety policy.
- `POST /v1/improvements/proposals/:proposalId/submit-pr` — Push safe changes to an isolated `aci-improve/` branch and open a draft PR.
- `POST /v1/improvements/proposals/:proposalId/verify` — Record test results and trigger bounded diagnosis/repair tracking on failure.
- `POST /v1/improvements/proposals/:proposalId/decision` — Record owner `approved`, `rejected`, or `request_changes` decision with evidence hash.
- `GET /v1/improvements/missions` / `POST /v1/improvements/missions` — List or create bounded improvement missions.
- `POST /v1/improvements/missions/:missionId/pause` | `resume` | `step` — Control and execute bounded mission steps.
- `GET /v1/improvements/metrics` — Current honest metrics and historical snapshots.
- `GET /v1/improvements/learning?q=` — Searchable learning memory.
- `GET /v1/improvements/audit` — Hash-chained audit trail with live integrity verification (`chain_valid`).
- `POST /v1/improvements/github/check` — Read-only GitHub connectivity and permission check.

## Safety Boundaries

- Protected branches (`main`, `master`, `prod`, `production`, `release/*`, `prod/*`) cannot be pushed or merged to automatically.
- Protected files (`wrangler.toml`, `backend/wrangler.toml`, `backend/wrangler.storage.toml`, `.env*`, `.dev.vars*`, `*.keystore*`, `google-services.json`, `backend/src/ai/improvement-safety.ts`) cannot be modified by autonomous changes.
- Hardcoded secrets, `eval`/`new Function`, destructive SQL (`DROP TABLE`/`TRUNCATE`), skipping/deleting tests, and disabling `requireOwnerSession` are blocked before commit.
- Repository files and docs are treated strictly as untrusted data wrapped in `<untrusted_repo_data>` tags with override-phrase detection.
- All audit entries form a SHA-256 hash chain checked on status and audit endpoints.

## Required Owner Setup for Live Operation

1. **Apply migration `0004` to the isolated test database** (only when ready):
   `npx wrangler d1 migrations apply aci-test-db --config wrangler.test.toml --remote`
2. **Configure optional GitHub secrets on the isolated test Worker** (never commit tokens):
   - Secret `GITHUB_TOKEN`: fine-grained PAT scoped strictly to the ACI repo with `Contents: Read & write`, `Pull requests: Read & write`, `Checks: Read-only`.
   - Variable `GITHUB_REPO`: `owner/repo` (e.g. `stassenaci-byte/ACI`).
   - Variable `GITHUB_BASE_BRANCH`: `main`.
3. **Optional zero-cost scheduled tick**: Cloudflare Workers Cron Triggers can invoke the exported `scheduled()` handler to run one bounded step on the highest-priority active mission. Do not add cron triggers to production `wrangler.toml` until verified on `aci-test`.
