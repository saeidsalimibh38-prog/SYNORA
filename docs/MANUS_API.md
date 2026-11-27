# Manus API v2 — Verified Integration Notes

These notes are based on the official Manus API v2 documentation checked on 2026-11-27. Re-check the docs before implementation because API behavior can change.

## Base URL and authentication

- Base URL: `https://api.manus.ai`
- API key header: `x-manus-api-key: <secret>`
- Keep the key in a server-side environment variable or deployment secret named `MANUS_API_KEY`.
- Never send the key to the browser/mobile client or commit it to Git.

## Core task lifecycle

1. `POST /v2/task.create` — create an asynchronous task. The request contains a `message` object; its `content` can be plain text or content-part objects.
2. `GET /v2/task.listMessages?task_id=...` — poll task events and inspect `agent_status`.
3. `GET /v2/task.detail?task_id=...` — inspect task details, including whether background jobs remain active.
4. `POST /v2/task.sendMessage` — send a follow-up message to continue a task or answer an agent question.
5. `POST /v2/task.confirmAction` — respond to a supported action-confirmation event only after presenting the exact action and receiving user approval.

## Status handling

- `running`: continue polling with sensible backoff.
- `waiting`: inspect the waiting event type. Questions can be answered with `task.sendMessage`. Action confirmations must be treated separately and require explicit user approval.
- `stopped`: read the results and check `task.detail`; stopped does not necessarily mean all background work is finished.
- `error`: capture the provider error for diagnosis and show a clear failure state.

## Initial implementation boundary

The first adapter should support task creation, status/result retrieval, and follow-up messages. Do not automatically approve external actions. Webhooks can be added later for push notifications; polling is sufficient for the first reliable prototype.

## Official documentation

- https://open.manus.ai/docs/v2/introduction
- https://open.manus.ai/docs/v2/authentication
- https://open.manus.ai/docs/v2/task.create
- https://open.manus.ai/docs/v2/task-lifecycle
- https://open.manus.ai/docs/v2/task.sendMessage
