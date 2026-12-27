# Microworker connector (safe read-only foundation)

ACI can securely call the Microworker.app employer-account API from its Cloudflare Worker.

## Secret
Set the Cloudflare Worker secret `MICROWORKER_API_KEY`. Never put it in the Android APK, GitHub, logs, or chat.

## Owner-authenticated routes
- `GET /v1/microworker/me` — key/account metadata and scopes.
- `GET /v1/microworker/wallet` — wallet balances and ledger entries.
- `GET /v1/microworker/tasks` — tasks owned by the employer account.
- `GET /v1/microworker/submissions` — submissions for the employer's tasks.
- `GET /v1/microworker/usage` — API usage.

These routes require an ACI owner session. Only a fixed GET endpoint allowlist is exposed; arbitrary upstream paths and methods are not accepted.

## Important product limitation
This API is for posting/managing employer tasks and reviewing their submissions. It does **not** expose the public worker task board, claiming worker jobs, or submitting worker proofs. Therefore this connector cannot automate the worker-earning workflow shown in the Microworker.app task list. The separate Microworkers.com service has a different API and credentials.

## Safety boundary
This first implementation is read-only. It does not create, publish, fund, edit, approve, reject, or cancel tasks. Do not grant ACI permission to spend funds until a separate, explicit workflow and confirmation controls have been designed and tested.
