# SYNORA Multi-Provider Architecture

## Goal

Evolve SYNORA from a Manus-specific interface into a provider-neutral AI workspace while preserving the current Manus workflow and its production behavior.

This document defines the first implementation boundary. It does not enable a second provider, change production routing, or require new secrets.

## Non-negotiable compatibility rules

- Manus remains the default provider until the user explicitly selects another configured provider.
- Existing Manus task IDs, task history, bridge inbox records, recovery flow, idempotency keys, usage counters, and release history must continue to work.
- Existing routes remain backward compatible:
  - `POST /api/tasks`
  - `POST /api/tasks/continue`
  - `GET /api/tasks/:taskId/result`
  - `GET|POST /api/tasks/:taskId/messages`
  - GitHub bridge routes under `/api/bridge/*`
- No provider API key may be stored in source code, browser storage, history, logs, or GitHub issues. Provider credentials belong only in Cloudflare Worker Secrets.
- A provider must be explicitly configured and available before it can be selected for a real request. Never silently reroute a request to a different provider.
- No new paid service, plan, or external API is enabled without explicit approval.

## Target architecture

Introduce a small provider registry behind the existing authenticated Worker API.

Each provider adapter should expose a consistent internal contract:

- `id`: stable provider identifier, e.g. `manus`.
- `label`: user-facing name.
- `capabilities`: supported operations such as task creation, continuation, message retrieval, and final-answer retrieval.
- `getStatus(env)`: reports only configured / unavailable / not configured; never returns credentials.
- `createTask(env, input)`
- `sendMessage(env, input)`
- `listMessages(env, input)`
- `getResult(env, input)`

The registry must be an explicit allowlist. It must not accept arbitrary URLs, model names, headers, or credential names from browser input.

## Request and history model

Newly created conversations should record a stable provider identifier, for example `provider: "manus"`, alongside the provider task ID. Older history records with no provider field must be interpreted as Manus for backward compatibility.

Provider selection is fixed for the lifetime of a provider task. Continuing a task must use the provider recorded on that task; switching providers means creating a new task, not reusing an incompatible task ID.

Bridge-created requests remain Manus-only in the first migration phase. The GitHub bridge must not change behavior as part of the initial registry work.

## UI direction

Add a compact provider selector near the composer, not a large settings form. It should show:

- Manus — available when its Worker Secret is configured.
- Other providers — shown as unavailable / coming soon until their adapters and secrets are configured.

The selector must not imply that an unconfigured provider can receive requests. The selected provider should be visible in the conversation header and persisted with the conversation.

The first UI-only step may display Manus as the sole active option. It must not send any request to another provider.

## Security and reliability requirements

- Keep authentication, rate limiting, idempotency, request-size limits, and CSP protections in place.
- Validate provider IDs against the server-side registry.
- Do not expose secret names or secret values in provider status responses.
- Do not log prompts, responses, authorization headers, API keys, or provider request bodies.
- Use provider-specific error categories without leaking upstream secrets or raw sensitive payloads.
- Do not retry non-idempotent provider operations unless the adapter can guarantee safe idempotency.
- Provider outages must be reported clearly; no automatic cross-provider fallback in the initial release.

## Incremental implementation plan

1. **Architecture baseline (this document):** document the contract and compatibility rules. No runtime behavior changes.
2. **Provider registry:** add a server-side registry containing only the existing Manus adapter. Route existing task operations through it without changing their external API behavior.
3. **Provider metadata:** add a safe authenticated endpoint returning provider IDs, labels, capabilities, and availability flags only.
4. **UI selector:** show Manus as active and future providers as unavailable. Persist the provider ID with new conversations; interpret legacy conversations as Manus.
5. **Second provider:** choose one provider only after its API, pricing, data handling, and Cloudflare secret requirements are reviewed. Implement and test it independently.
6. **Provider-aware history and monitoring:** distinguish provider usage and task metadata while retaining existing Manus counters and records.

## Acceptance checks before any runtime deployment

- Existing Manus create, continue, result, messages, and recovery paths remain compatible.
- Existing GitHub bridge remains Manus-only and unchanged.
- Legacy history without a provider field still opens and continues as Manus.
- Unknown or unavailable provider IDs are rejected before any upstream request.
- No second-provider request can occur until a server-side adapter and secret are configured.
- No test request is sent to Manus merely to validate UI or metadata changes.
- Cloudflare deployment is considered complete only after a successful deployment log is reviewed.
