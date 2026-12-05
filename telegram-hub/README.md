# SYNORA Telegram Hub v1

A clean, private-first Telegram AI hub. This folder is the new implementation boundary; it does not reuse the legacy web app runtime or its Cloudflare bindings.

## Product rules

- One private Telegram group owned by the operator and the SYNORA bot.
- Strict allowlist: both the configured Telegram group ID and the owner's Telegram user ID must match.
- Other people can later deploy their own isolated instance. No shared group, history, files, credentials, or jobs.
- One request enters through one path, becomes one tracked job, and exits through one result-delivery path.
- Providers are adapters behind a single registry; provider-specific logic never leaks into Telegram handlers.
- No production webhook, Worker, secret, KV, Durable Object, or existing deployment is changed by this v1 branch.

## v1 scope

1. Telegram webhook + health endpoint.
2. Isolated Manus API v2 adapter with task creation, message polling, and follow-up support.
2. Owner/group authorization and safe update idempotency.
3. Text requests and bounded document attachments.
4. Central request parser/planner interface.
5. One provider adapter first (Manus), with explicit capability and status reporting.
6. Job lifecycle, retry policy, result/file delivery, and audit-safe diagnostics.
7. Automated unit/contract tests with mocked Telegram and provider APIs.

## Deliberately not in v1

- Public multi-user hosting or shared tenancy.
- A web chat UI or Android app.
- Automatic access to a user's ChatGPT subscription from a server.
- Unverified provider integrations or paid API calls.
- Production deployment or changing an existing Telegram webhook.

## Repository layout

- `src/telegram/`: webhook parsing, authorization, Telegram API adapter.
- `src/core/`: request model, planner interface, job lifecycle, idempotency policy.
- `src/providers/`: provider registry and isolated adapters.
- `src/storage/`: one job-state abstraction backed by a single Durable Object.
- `src/delivery/`: Telegram text and file result delivery.
- `test/`: deterministic unit and contract tests.
- `docs/`: architecture, migration map, setup and operations.

## Development boundary

All v1 work stays on `rebuild/telegram-hub-v1` under `telegram-hub/`. Legacy `src/worker.js`, existing Workers, existing secrets/bindings, production webhooks and old PRs are out of scope unless explicitly approved.
