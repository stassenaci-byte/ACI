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
- **Object Storage:** Three Cloudflare R2 bucket bindings:
  - `ORIGINAL_FILES` (`aci-original-files`)
  - `DERIVED_FILES` (`aci-derived-files`)
  - `CREATIONS_BUCKET` (`aci-creations`)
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
| `POST /v1/files/presign` | `501 NOT_IMPLEMENTED` | Explicit stub until R2 SigV4 upload signing is configured |
| `POST /v1/chat/turns` | `501 NOT_IMPLEMENTED` | Explicit stub until cognitive inference provider is wired |

## Local Development & Verification (Node 20+)

```bash
cd backend
npm install
npm run typecheck
npm test
```

## Cloudflare Free-Tier Deployment Guide (Manual — Not Auto-Deployed)

1. **Authenticate Wrangler** (free Cloudflare account):
   ```bash
   npx wrangler login
   ```
2. **Create the D1 Database** (Free tier: 5 GB):
   ```bash
   npx wrangler d1 create aci-core-db
   ```
   Copy the returned `database_id` into `backend/wrangler.toml`.
3. **Apply D1 Migrations**:
   ```bash
   npm run d1:migrate:remote
   ```
4. **Create the Three R2 Buckets** (Free tier: 10 GB/month total):
   ```bash
   npx wrangler r2 bucket create aci-original-files
   npx wrangler r2 bucket create aci-derived-files
   npx wrangler r2 bucket create aci-creations
   ```
5. **Generate & Upload Required Secrets** (never commit secrets):
   - Generate a 32-byte base64 key locally:
     ```bash
     node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
     ```
   - Upload secrets to Cloudflare:
     ```bash
     npx wrangler secret put TOKEN_ENCRYPTION_KEY
     npx wrangler secret put GOOGLE_OAUTH_CLIENT_ID
     npx wrangler secret put GOOGLE_OAUTH_CLIENT_SECRET
     npx wrangler secret put ACI_BOOTSTRAP_SECRET
     ```
6. **Configure Google Cloud OAuth Redirect URI**:
   - In Google Cloud Console (OAuth 2.0 Web Client), add `https://<your-worker>.workers.dev/v1/drive/oauth/callback` as an authorized redirect URI, and update `GOOGLE_OAUTH_REDIRECT_URI` in `wrangler.toml`.
7. **Deploy Worker** (only when authorized by owner):
   ```bash
   npx wrangler deploy
   ```
8. **Claim Single Owner Account** (once after deployment):
   ```bash
   curl -X POST https://<your-worker>.workers.dev/v1/owner/bootstrap \
     -H "Content-Type: application/json" \
     -d '{"email":"owner@example.com","password":"your-strong-passphrase","bootstrap_secret":"<your-secret>"}'
   ```
