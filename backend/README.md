# ACI Cloudflare Backend Foundation

Independent TypeScript backend for **ACI (Artificial Cognitive Intelligence)** built for **Cloudflare Workers, D1, and R2** on Cloudflare's free tier.

## Architecture

- **Runtime:** Cloudflare Workers (`src/index.ts`, `src/http/router.ts`)
- **Database:** Cloudflare D1 (`migrations/0001_initial_schema.sql`) storing:
  - Single ACI owner account & hashed Bearer sessions (`aci_owners`, `aci_sessions`)
  - Owner-scoped Composio sessions and connected accounts for Google Drive and other plugin toolkits
  - Legacy five-slot Google Drive OAuth state/token tables retained only for backward compatibility
  - Durable background jobs & execution attempt history (`background_jobs`, `job_executions`)
  - File metadata & R2 object tracking (`files`)
  - Knowledge layers & source provenance (`knowledge_records`, `knowledge_provenance`)
  - Creations & version history (`creations`, `creation_versions`)
- **Object Storage:** Optional Cloudflare R2 bindings for original files, derived files, and creations. The core chat, memory, tasks, and D1-first creation flows do not require R2; file upload/download endpoints require the corresponding bucket binding to be configured.
- **Google Drive / Composio Security:**
  - New connections use owner-scoped Composio sessions and Composio-hosted authorization links; ACI does not implement a second Google OAuth flow.
  - The Composio API key and session IDs remain server-side. Provider access credentials are managed by Composio.
  - Chat execution is limited to catalogue-verified read-only actions. Writes, sharing, uploads, and deletion require explicit owner approval.
  - Legacy direct OAuth routes remain for backward compatibility and are not required for the Composio integration.

## Endpoint Status

| Endpoint | Status | Notes |
| --- | --- | --- |
| `GET /v1/health` | Implemented | Runs live D1 `SELECT 1` + table count and R2 bucket `head` probes |
| `POST /v1/owner/bootstrap`, `/login`, `/logout`, `GET /session` | Implemented | Single-owner claim, PBKDF2-HMAC-SHA256 verification, SHA-256 session tokens |
| `GET /v1/drive/slots` | Legacy | Old five-slot direct OAuth view; no longer used by the Storage screen |
| `POST /v1/drive/slots/:slotIndex/oauth/start` | Legacy | Retained for old clients; new connections use `POST /v1/composio/accounts/initiate` |
| `GET /v1/drive/oauth/callback` | Legacy | Retained only for old direct-OAuth clients |
| `POST /v1/drive/slots/:slotIndex/refresh` | Legacy | Old direct-OAuth token refresh; not required by Composio sessions |
| `GET /v1/creations`, `GET /v1/memory/summary`, `GET /v1/files`, `GET /v1/jobs` | Implemented | Authenticated D1 reads |
| `POST /v1/files/presign`, `PUT /v1/files/:fileId/upload`, `POST /v1/files/upload` | Implemented; R2-gated | Owner-scoped upload tokens, size/MIME checks, integrity metadata; requires R2 bucket bindings |
| `POST /v1/composio/accounts/initiate`, `POST /v1/composio/execute` | Implemented | Composio-hosted account authorization and owner-scoped session tool execution; writes require explicit approval |
| `POST /v1/composio/files/upload` | Implemented | Owner-authenticated, schema-checked file staging to Composio presigned storage (20 MiB cap); returns the tool file reference, never the API key or presigned URL |
| `POST /v1/chat/turns` | Implemented | Provider routing, Gemini inference, memory retrieval, Composio session tool loop for verified read-only app actions, conversation persistence and self-evaluation |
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
3. In Cloudflare **Workers & Pages -> aci -> Settings -> Variables and Secrets**, configure the required secrets:
   - `TOKEN_ENCRYPTION_KEY` (base64-encoded 32-byte key)
   - `ACI_BOOTSTRAP_SECRET`
   - `COMPOSIO_API_KEY` (shared plugin catalogue, owner sessions, hosted authorization, and tool execution)
   - `GEMINI_API_KEY` (free-first chat inference, if using Gemini)
   - `GOOGLE_OAUTH_CLIENT_ID/SECRET/REDIRECT_URI` are legacy-only for old Drive slot endpoints and are not required by the Composio Drive integration.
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
4. Set secrets via `npx wrangler secret put <NAME>` (`TOKEN_ENCRYPTION_KEY`, `ACI_BOOTSTRAP_SECRET`, `COMPOSIO_API_KEY`, and `GEMINI_API_KEY` when using Gemini)
5. `npx wrangler deploy` (only when authorized by owner)
6. Claim owner account once:
   ```bash
   curl -X POST https://<your-worker>.workers.dev/v1/owner/bootstrap \
     -H "Content-Type: application/json" \
     -d '{"email":"owner@example.com","password":"your-strong-passphrase","bootstrap_secret":"<your-secret>"}'
   ```

