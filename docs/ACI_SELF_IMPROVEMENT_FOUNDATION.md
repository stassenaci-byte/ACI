# ACI Self-Improvement Foundation

## What is implemented

The owner-authenticated `GET /v1/improvements/plan` endpoint produces a deterministic, prioritized backlog from the repository capability catalogue. It ranks incomplete capabilities by declared impact and gap state, gives each task a concrete next step and acceptance evidence, and reports a conservative maturity estimate. The owner can persist a proposal with `POST /v1/improvements/proposals`, list proposals with `GET /v1/improvements/proposals`, and approve or reject a proposed task with `PATCH /v1/improvements/proposals/:proposalId`. Proposal decisions are owner-scoped and recorded in an append-only audit table.

The endpoint is assessment-only. It does not invoke an AI provider, modify source code, create a Git branch, start a background worker, spend money, change credentials, merge a pull request, or deploy.

## Why this is a foundation, not a completed autonomous loop

A real self-improvement loop requires an isolated code-execution environment, a narrowly scoped GitHub identity, durable mission state, resource/time limits, test and security gates, patch review, and an owner approval step. Those runtime permissions and execution adapters are not present in the current Worker environment. Claiming otherwise would be unsafe and misleading.

## Required next stages

1. Persist mission checkpoints and execution attempts using the existing durable job system.
3. Add a sandbox adapter that can only create isolated branches and propose patches; never merge or deploy.
4. Run backend and Android tests, static analysis, dependency/security checks and regression benchmarks on each proposal.
5. Reject failed or out-of-policy patches; preserve logs and allow retry with bounded backoff.
6. Add a user-visible mission queue with pause/cancel controls and explicit approvals.
7. Add a schedule trigger only after the above safeguards are verified.

## Safety invariants

- Owner authentication is required to read the plan.
- Source changes, branch creation, external accounts, sensitive permissions, paid usage, merges and deployments require explicit authorization.
- The engine must prefer existing/free resources and must not assume a provider quota is free.
- A capability is not operational merely because it appears in the catalogue.
- Percentages are provisional until supported by automated and live operational evidence.
