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

1. Telegram webhook + health endpoint with strict owner/group authorization.
2. Isolated Manus API v2 adapter for task creation and status/message lookup.
3. Durable job lifecycle and Telegram update idempotency.
4. Signed Manus webhook receiver with RSA-SHA256 verification and timestamp replay protection.
5. Task-ID correlation and idempotent event processing.
6. Automatic Telegram delivery of Manus completion text and HTTPS attachment links.
9. GitHub review inbox for Manus-bound Telegram requests, with a durable issue link and explicit ChatGPT review before a separate execution issue is created.
7. Waiting-state notification when Manus asks for additional input.
8. Automated contract tests for storage, dispatch, and webhook event state.

Not yet implemented: Telegram file intake, interactive replies to Manus questions, binary upload of GitHub-relayed Manus outputs into Telegram, and production activation.

## GitHub review relay

When `/use manus` is selected, a Telegram request is stored as a `[SYNORA-INBOX]` GitHub Issue and its link is returned to the group. The inbox Issue is deliberately not marked as an executable Manus request. ChatGPT reviews it when the user brings its link into the active ChatGPT conversation, then creates a separate `[SYNORA]` execution Issue using the existing default-branch Manus bridge. This is an asynchronous GitHub relay, not a background connection to the ChatGPT model runtime. The Preview Worker needs the `GITHUB_ACTIONS_TOKEN` secret with permission to create repository Issues; do not put its value in source control or chat.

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
