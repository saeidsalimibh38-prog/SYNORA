# Integration branch reconciliation — Telegram Hub v1

This document records a selective reconciliation of `integration/synora-unified` against `rebuild/telegram-hub-v1`. It is an implementation map, not a request to merge either branch wholesale.

## Scope and branch relationship

At review time, GitHub compared `rebuild/telegram-hub-v1` (base) with `integration/synora-unified` (head) as diverged: integration was 40 commits ahead and 568 commits behind. The comparison reported eight changed paths. The integration branch does not contain `telegram-hub/`; its main runtime changes are in the older root `src/worker.js` and GitHub Actions workflows.

Therefore, copying integration files or merging the branch would mix two different runtimes and deployment contracts. The Telegram Hub remains the only owner of Telegram request orchestration.

## Reconciliation decisions

| Integration capability | Existing Hub v1 owner | Decision |
|---|---|---|
| Durable Task Ledger with analysis, preparation, execution, output-verification and delivery stages | `telegram-hub/src/state.js`: canonical `job:<id>` record, bounded `lifecycle` history, `plan.execution.workflow.steps`, job quality verification and delivery claims | Do not add a second ledger or duplicate Durable Object record. Map the five concepts onto the existing job and workflow state. |
| Automatic/manual stale-task recovery | `/jobs/stale` and `/jobs/:id/recovery` in HubState; Hub Manus polling uses the existing `taskId` | Keep one recovery lease and one task identity. Recovery may poll the known Manus task; it must never create a replacement task as a retry. |
| Stage-by-stage Telegram delivery receipts | `deliverTelegramOnce` in `telegram-hub/src/index.js` plus durable `/deliveries/:id/{claim,done,review}` in HubState | Keep the Hub's delivery claims as the single idempotency authority. A completed item is skipped; an uncertain send is held for review. Do not copy the integration workflow's parallel receipt ledger. |
| Generic Manus ZIP/APK/JSON/TXT/LOG attachment handling and safe filenames | `telegram-hub/src/artifact-validation.js`, `telegramSendManusDocument`, and the existing GitHub artifact archive path | Reuse the Hub's normalized attachment pipeline and validation policy. Do not copy the root Worker's separate KV file cache or its `/api/files/:id` endpoint into the Telegram Hub merely to forward a file to Telegram. |
| Attachment content integrity and verification | `validateArtifact` and Hub job verification/quality fields | Keep validation at the Hub delivery boundary. A provider's claim that a file exists is not proof that its bytes are valid or delivered. |
| Recovery workflow polling existing Manus task | Hub recovery workflow and job recovery contract | Reconcile behavior only after verifying its Preview target and trigger semantics. Never point it at Production as part of this migration. |

## Stage mapping

The integration ledger's stage vocabulary should be represented as a view over the Hub's existing records, not as a second persistence model:

- `analysis` → execution workflow step `analyze`.
- `preparation` → workflow step `prepare`.
- `execution` → workflow step `execute` and the canonical provider/task state.
- `output_verification` → workflow step `verify` plus the persisted job quality result.
- `delivery` → workflow step `deliver` plus the durable per-item Telegram delivery claim.

The Hub's workflow-step states are intentionally not copied verbatim from the integration ledger. Any API or UI that needs ledger-shaped output should derive it from the canonical Hub job record.

## Deliberately not ported

- The root `src/worker.js` implementation and its separate KV-backed generic-file download API.
- A second Task Ledger store, second recovery lease, or second delivery-idempotency mechanism.
- Integration branch workflows that target `synora-unified-preview` or depend on GitHub Issue markers as a second orchestration path.
- Any Production Worker, webhook, binding, KV/DO namespace, or secret changes.

## Remaining verification work

1. Review the Hub's attachment tests against the integration branch's generic attachment cases. Add only missing cases to `telegram-hub/test`; do not import the old Worker implementation.
2. Confirm whether Hub delivery records need Telegram `message_id` audit metadata. This is an observability enhancement only; the existing deterministic delivery key remains the duplicate-prevention authority.
3. Run the Hub's existing syntax and contract test workflows on this branch.
4. Keep end-to-end Telegram sends as an explicitly controlled manual test. Unit tests and Preview deployment do not prove live Telegram delivery.

No Production deployment, webhook update, secret/binding change, or live Telegram send is authorized by this reconciliation.
