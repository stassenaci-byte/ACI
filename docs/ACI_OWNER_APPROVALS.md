# ACI — Owner Approvals & Safety Gate Catalog

Owner: `stassenaci@gmail.com`  
Default Spending Policy: **$0 (zero-cost only — no paid APIs, hosting, or subscriptions)**

## Actions That ALWAYS Require Explicit Owner Approval

| Action Category | Current Enforcement | Status |
|---|---|---|
| Production backend deploy (`aci.stassenaci.workers.dev`) | Separate `wrangler.toml`; never triggered automatically by test workflows | **Locked (Awaiting Approval)** |
| Production D1 migrations (`aci-core-db`) | Separate DB ID; only additive migrations `0001`–`0009` prepared | **Locked (Awaiting Approval)** |
| Creating/rotating production or release secrets (`GEMINI_API_KEY`, `TOKEN_ENCRYPTION_KEY`, `ACI_UPLOAD_*`, `GITHUB_TOKEN`) | Managed outside source code via Cloudflare/GitHub Secrets | **Owner Action Required** |
| Signing & releasing canonical production APK (`com.aistudio.aci.k7m4xp`) | `aci-android-release-verify.yml` verifies keystore secrets & refuses random keystores | **Owner Action Required** |
| Merging self-improvement PRs to `main` | Backend requires owner decision endpoint; never auto-merges | **Enforced in Code** |
| Executing gated autonomous tasks (`requires_approval = true`) | `PATCH /v1/tasks/:id` returns `403 OWNER_APPROVAL_REQUIRED` until `POST /approve` | **Enforced in Code & UI** |
| Moving an income opportunity to `applied` or `active` | `PATCH /v1/income/opportunities/:id` returns `403 OWNER_APPROVAL_REQUIRED` until `owner_approved=true` | **Enforced in Code & UI** |
| Enabling external integrations / OAuth connectors | Secret-free catalog records explicit `owner_approved` flag per provider | **Enforced in Code & UI** |
| Any financial commitment, paid tier, fee, or payout setup | Zero-cost policy enforced; nonzero upfront cost flagged `reject` by risk assessor | **Enforced in Code** |
| Deleting creations or R2 files | Backend requires `{ confirm: true, confirm_creation_id }` / explicit delete confirmation | **Enforced in Code** |

## Pending Owner Decisions (Next Concrete Actions)
1. **Sync & Test Deploy:** Push this verified workspace to a feature branch in `stassenaci-byte/ACI`, confirm test secrets are configured, and run `aci-test-deploy.yml` against `aci-test` / `aci-test-db`.
2. **Release Signing Identity:** Provide or confirm permanent `my-upload-key.jks` secrets (`ACI_UPLOAD_*`) in GitHub Actions so all future APK updates install cleanly over the same `com.aistudio.aci.k7m4xp` app.
3. **Optional Secondary AI Provider:** Decide if you want to supply a free-tier or local OpenAI-compatible endpoint (`OPENAI_COMPATIBLE_BASE_URL` + `OPENAI_COMPATIBLE_MODEL`) for live multi-provider failover.
4. **Production Promotion:** Keep production untouched until `aci-test` and physical Android device checks pass and you explicitly approve promotion.
