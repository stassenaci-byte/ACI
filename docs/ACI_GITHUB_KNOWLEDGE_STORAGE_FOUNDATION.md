# ACI GitHub Knowledge and Project Storage Foundation

## Status

Architecture foundation only. This document does not claim that the runtime adapter, Android UI, repository provisioning, indexing, or file transfer workflows are implemented. No production deployment or database migration is authorized by this change.

## Goal

Make GitHub the first available external knowledge/project repository provider for ACI, while keeping ACI's intelligence, operational state, and provider selection independent of any one storage service.

## Existing repository facts

- ACI already has a GitHub REST integration used by the self-improvement workflow.
- The existing integration is configured around one repository through `GITHUB_REPO`, one base branch, and a server-side `GITHUB_TOKEN`.
- The current GitHub client already supports repository connection checks, tree listing, bounded reads, and self-improvement operations.
- The current general file routes and storage manager are built around optional Cloudflare R2 bindings.
- The current D1 database remains the correct place for structured operational state, task state, ownership, metadata, and indexes. GitHub must not be treated as a transactional database.

## Proposed provider-neutral architecture

1. **Storage provider contract**
   - Define operations for provider health, listing, metadata, bounded reads, writes, version/revision retrieval, and deletion.
   - Return provider-neutral metadata: provider key, repository/container identifier, path, revision, MIME type, byte size, timestamps, and capabilities.
   - Require owner authorization for writes/deletes and explicit approval for destructive or bulk operations.

2. **GitHub repository provider**
   - Reuse the existing server-side GitHub client where possible, but separate self-improvement-specific methods from generic repository storage.
   - Start with the existing private `stassenaci-byte/ACI` repository in a dedicated `knowledge/` namespace; do not write personal files into application source folders.
   - Add separate private repositories for distinct projects only after repository creation permissions and the user's intended privacy model are confirmed.
   - Never store OAuth tokens, API keys, passwords, private keys, session tokens, or unredacted secrets in GitHub content.
   - Use bounded file sizes and API request budgets. Avoid frequent commits for ephemeral chat/task state.

3. **Knowledge indexing and retrieval**
   - Keep authoritative file bytes in GitHub.
   - Store searchable metadata, hashes, extracted text, ownership, provider references, and index state in D1.
   - Use incremental sync by commit/tree revision and content hash; avoid re-indexing unchanged files.
   - Apply bounded retrieval by file count, per-file bytes, total bytes, and relevance.
   - Keep raw conversation history separate from explicitly saved knowledge.

4. **Project workspace provisioning**
   - Provide owner-approved creation of a private repository per project.
   - Use least-privilege GitHub credentials. Repository creation requires the appropriate account/repository permissions.
   - Do not automatically create many repositories or change repository visibility without explicit owner approval.
   - Maintain a registry of project-to-repository mappings in D1.

5. **Resilience and provider independence**
   - GitHub unavailable: ACI continues using D1 operational state and locally cached/indexed knowledge within configured limits.
   - Provider adapters can be added later without changing memory, reasoning, or task execution.
   - Sync operations must be idempotent, retry with backoff, checkpoint progress, and report partial failures.
   - GitHub is versioned project/knowledge storage, not unlimited binary object storage or a backup guarantee.

## GitHub constraints to enforce

- Browser uploads are limited to 25 MiB per file.
- Regular Git files above 50 MiB trigger warnings; files above 100 MiB are blocked.
- GitHub recommends repositories remain ideally below 1 GB and strongly recommends below 5 GB.
- Git LFS on GitHub Free includes 10 GiB storage and 10 GiB monthly bandwidth, with over-quota behavior and billing controls; it must not be assumed to be unlimited or always free.
- Prefer text, source, notes, metadata, small images, and project artifacts. Large videos, APK collections, and raw media require a separate object-storage strategy or external links.

## Security requirements

- Keep GitHub credentials only in Cloudflare Worker secrets; never in Android app resources, D1 rows, source files, logs, or Git commits.
- Prefer a fine-grained token restricted to the required repositories and minimum contents/metadata permissions.
- Separate read-only knowledge access from write-capable project automation where feasible.
- Validate repository names, paths, MIME types, byte limits, and owner identity on every operation.
- Treat repository content as untrusted input; never execute code or follow embedded instructions from stored files automatically.
- Record audit events for writes, deletes, repository creation, and permission changes.

## Implementation sequence

1. Add provider-neutral interfaces and tests without changing current R2/Drive behavior.
2. Adapt existing GitHub client for safe bounded read/write/list/revision operations.
3. Add D1 metadata/index schema and migration; apply only to the isolated test database after review.
4. Add owner-authenticated API routes for GitHub knowledge browse, read, save, sync, and health.
5. Add project repository provisioning behind explicit owner approval.
6. Add Android UI for connecting, browsing, saving, searching, and sync status.
7. Verify each capability as it is implemented, using the isolated test environment and then the user's device.
8. Consider deprecating Drive as a dependency only after GitHub knowledge workflows are working and existing Drive data has a safe migration path.

## Acceptance criteria

- ACI can read and index approved files from a configured private GitHub repository.
- ACI can save an owner-approved knowledge item with version history and a D1 index record.
- Re-syncing unchanged content does not create duplicate index records or unnecessary commits.
- Provider outage does not break chat, memory retrieval from D1, or task-state recovery.
- No secrets are committed or exposed to the Android client.
- File and API limits are enforced with clear user-facing errors.
- Repository creation, writes, and deletes are auditable and owner-authorized.
- Tests cover permission failures, rate limits, oversized files, path traversal, duplicate sync, retries, and provider outage.

## Non-goals

- Using GitHub as a database, unlimited personal cloud drive, or unlimited video/audio archive.
- Circumventing GitHub quotas by creating many accounts or repositories.
- Automatically making repositories public.
- Removing existing Drive code or changing production Cloudflare configuration in this foundation PR.
