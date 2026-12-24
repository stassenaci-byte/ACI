# ACI Cloudflare Backend Foundation

Independent TypeScript backend for **ACI (Artificial Cognitive Intelligence)** built for **Cloudflare Workers, D1, and R2** on Cloudflare's free tier.

## Architecture

- **Runtime:** Cloudflare Workers (`src/index.ts`, `src/http/router.ts`)
- **Database:** Cloudflare D1 (`migrations/0001_initial_schema.sql`) storing:
  - Single ACI owner account & hashed Bearer sessions (`aci_owners`, `aci_sessions`)
  - Five isolated Google Drive slots (`drive_account_slots`, `slot_index` 1–5)
  - Single-use PKCE/CSRF OAuth state (`oauth_states`)
  - AES-256-GCM encrypted OAuth refresh & access tokens (`drive_token_metadata`)
  - Durable background jobs & execution attempt history (`background_jobs`, `job_executions`)
  - File metadata & R2 object tracking (`files`)
  - Knowledge layers & source provenance (`knowledge_records`, `knowledge_provenance`)
  - Creations & version history (`creations`, `creation_versions`)
- **Object Storage:** Optional Cloudflare R2 bindings for original files, derived files, and creations. The core chat, memory, tasks, and D1-first creation flows do not require R2; file upload/download endpoints require the corresponding bucket binding to be configured.
- **Google Drive OAuth Security:**
  - Uses PKCE (`S256`), single-use hashed `state`, `access_type=offline`, `prompt=consent select_account`.
  - Requests strictly read-only Drive scopes (`drive.readonly`) — no destructive Drive operations.
  - Refresh tokens and access tokens are encrypted with AES-256-GCM inside the Worker and are never returned to Android or browser clients.

## Endpoint Status

| Endpoint | Status | Notes |
| --- | --- | --- |
| `GET /v1/health` | Implemented | Runs live D1 `SELECT 1` + table count and R2 bucket `head` probes |
| `POST /v1/owner/bootstrap`, `/login`, `/logout`, `GET /session` | Implemented | Single-owner claim, PBKDF2-HMAC-SHA256 verification, SHA-256 session tokens |
| `GET /v1/drive/slots` | Implemented | Lists 5 Drive slots for authenticated owner (no tokens returned) |
| `POST /v1/drive/slots/:slotIndex/oauth/start` | Implemented | Generates PKCE + encrypted state & returns Google OAuth URL |
| `GET /v1/drive/oauth/callback` | Implemented | Validates state, exchanges code, encrypts tokens in D1 |
| `POST /v1/drive/slots/:slotIndex/refresh` | Implemented | Refreshes access token server-side from encrypted refresh token |
| `GET /v1/creations`, `GET /v1/memory/summary`, `GET /v1/files`, `GET /v1/jobs` | Implemented | Authenticated D1 reads |
| `POST /v1/files/presign`, `PUT /v1/files/:fileId/upload`, `POST /v1/files/upload` | Implemented; R2-gated | Owner-scoped upload tokens, size/MIME checks, integrity metadata; requires R2 bucket bindings |
| `POST /v1/chat/turns` | Implemented | Provider routing, Gemini inference, memory retrieval, conversation persistence, self-evaluation, optional Drive context |
| `GET /v1/updates/latest`, `GET /v1/updates/download/:tag` | Implemented + production deployed | Owner-authenticated private GitHub release manifest/APK delivery; APK hash and signing identity checked on Android |
| `GET /v1/memory/freshness/status`, `POST /v1/memory/freshness/retrieve`, `POST /v1/memory/freshness/refresh`, `GET /v1/memory/items/:itemId/versions` | Implemented; migration-gated | Additive D1 migration `0011` is required for persistent freshness metadata, retrieval audit logs, and revision history; it is not yet applied to production |
| `/v1/tasks/*`, `/v1/improvements/*`, `/v1/income/*`, `/v1/creations/*` | Implemented | Owner-authenticated task execution, self-improvement proposal/mission workflows, opportunity tracking, and D1-first creation artifacts |

## Local Development & Verification (Node 22+)

```bash
cd backend
npm install
npm run typecheck
npm test
```

## Deploying via AI Studio -> GitHub -> Cloudflare Workers Builds (No Local CLI Needed)

Both repository root (`/wrangler.toml` + `/.nvmrc`) and `backend/` (`backend/wrangler.toml` + `backend/.nvmrc`) are pre-configured so Cloudflare Workers Builds succeeds with either layout:

1. **Push from Google AI Studio to GitHub.**
2. In **Cloudflare Dashboard -> Workers & Pages -> Create -> Import a repository**, select your GitHub repo and set:
   - **Worker name:** `aci` (must match `name` in `wrangler.toml`)
   - **Root directory:** `backend` *(recommended; leaving `/` also works via root `wrangler.toml`)*
   - **Build command:** `npm run typecheck && npm test` *(when Root directory is `backend`; leave blank if using `/`)*
   - **Deploy command:** `npx wrangler deploy` *(or `npm run cf:deploy` when Root directory is `backend` to deploy and apply D1 migrations)*
3. In Cloudflare **Workers & Pages -> aci -> Settings -> Variables and Secrets**, add the four encrypted secrets:
   - `TOKEN_ENCRYPTION_KEY` (base64-encoded 32-byte key)
   - `GOOGLE_OAUTH_CLIENT_ID`
   - `GOOGLE_OAUTH_CLIENT_SECRET`
   - `ACI_BOOTSTRAP_SECRET`
   - Update `GOOGLE_OAUTH_REDIRECT_URI` to `https://<your-worker>.workers.dev/v1/drive/oauth/callback` (and add it in Google Cloud Console).
4. **Initial Deploy vs. Full Storage (`wrangler.storage.toml`):**
   - `/wrangler.toml` and `backend/wrangler.toml` deploy cleanly out of the box even before you create D1/R2 resources in your Cloudflare account (`/v1/health` reports `503 degraded` until bindings are attached).
   - Once you activate R2 and create `aci-core-db` + `aci-original-files`, `aci-derived-files`, and `aci-creations` in the Cloudflare Dashboard, uncomment the `[[d1_databases]]` / `[[r2_buckets]]` blocks in `wrangler.toml` (copied from `backend/wrangler.storage.toml`) and run `backend/migrations/0001_initial_schema.sql` in the D1 Console (or `npm run d1:migrate:remote`).

## Automated Post-Deployment Verification & Recovery

- **Verify live deployment (allows degraded mode before D1/R2 are attached):**
  ```bash
  npm --prefix backend run verify:live
  ```
- **Strict verification (requires D1 `>=12` tables, all 3 R2 buckets, secrets, and HTTP `401` auth gate):**
  ```bash
  npm --prefix backend run verify:live:strict
  ```
- **Deploy + migrate + verify + automatic non-destructive Worker rollback on failure:**
  ```bash
  npm --prefix backend run deploy:verify:strict
  ```
- **GitHub Actions (`.github/workflows/aci-deploy-verify.yml`):** Automatically runs `typecheck`, unit tests, and Wrangler `--dry-run` on push, and supports manual/CI live verification and safe Worker rollback when `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets are configured.

## Cloudflare Free-Tier CLI Deployment (Optional)

1. `npx wrangler login`
2. `npx wrangler d1 create aci-core-db` and create R2 buckets `aci-original-files`, `aci-derived-files`, `aci-creations`
3. `npm run d1:migrate:remote`
4. Set secrets via `npx wrangler secret put <NAME>` (`TOKEN_ENCRYPTION_KEY`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `ACI_BOOTSTRAP_SECRET`)
5. `npx wrangler deploy` (only when authorized by owner)
6. Claim owner account once:
   ```bash
   curl -X POST https://<your-worker>.workers.dev/v1/owner/bootstrap \
     -H "Content-Type: application/json" \
     -d '{"email":"owner@example.com","password":"your-strong-passphrase","bootstrap_secret":"<your-secret>"}'
   ```

