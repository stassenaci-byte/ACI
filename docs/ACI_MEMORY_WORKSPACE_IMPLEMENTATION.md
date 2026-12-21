# ACI Memory Workspace Implementation

## Current implementation

The Android Memory screen now has a saved-record workspace backed by the owner-authenticated D1 memory API.

- List records and search title/content using the Worker substring search.
- Filter by the supported memory layer through the API contract.
- Create, edit and delete records from the Android screen.
- Load records when the Memory screen opens and refresh the counts and record list together.
- Keep memory text in D1; this workflow does not require R2.
- Keep all requests behind the existing owner bearer-session handling in BackendGateway.

## API contract

- `GET /v1/memory/records?q=&layer=&limit=100`
- `POST /v1/memory/records`
- `GET /v1/memory/records/:recordId`
- `PUT /v1/memory/records/:recordId`
- `DELETE /v1/memory/records/:recordId`

Supported layers: `working`, `episodic`, `semantic`, and `procedural`.

## Explicit limitations

This is manual memory-record management, not automatic memory extraction. It does not yet create memories from chats, files, Drive ingestion, or external research. Search is case-insensitive substring matching, not semantic/vector retrieval. Provenance is displayed by the backend detail response but is not yet surfaced in the Android UI.

## Verification gate

The Android unit-test/build workflow and backend typecheck/test workflow must pass on the updated branch before this work is treated as CI-verified. A passing CI run does not replace live test-Worker verification or on-device interaction testing.
