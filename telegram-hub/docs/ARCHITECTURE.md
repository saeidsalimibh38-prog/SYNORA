# SYNORA Telegram Hub v1 — Architecture

## 1. Request path

```text
Private Telegram group
        |
        v
Telegram webhook (single Worker entrypoint)
        |
        v
Identity + group allowlist
        |
        v
Update idempotency gate
        |
        v
Request intake (text / supported attachment)
        |
        v
Central planner interface
        |
        v
Job record + state machine
        |
        v
Provider registry
        |
        v
Provider adapter (Manus first)
        |
        v
Result normalizer + file collector
        |
        v
Telegram delivery (same private group)
```

Every inbound update follows this path. No provider is called directly from a Telegram route.

## 2. Security and privacy

- Require exact match for both `TELEGRAM_OWNER_USER_ID` and `TELEGRAM_ALLOWED_CHAT_ID`.
- Reject all other users/chats before storing request content.
- Verify Telegram's webhook secret header using constant-time comparison.
- Never put bot tokens, provider credentials, raw authorization headers, or signed download URLs in logs or Git.
- Bound request size, attachment size, file count, extracted text size, and execution time.
- Treat attachment contents and provider outputs as untrusted data.
- The owner may later distribute a setup package, but each installation gets its own bot token, owner ID, group ID, state store and provider credentials.

## 3. One source of truth for jobs

A single storage interface owns job state. The initial Cloudflare implementation should use one Durable Object (SQLite-backed where available) as the authoritative state machine and idempotency ledger. KV may be used only for non-authoritative cache/configuration if later justified.

Job states:

`received → validated → planned → queued → running → awaiting_provider → delivering → completed`

Terminal or recoverable alternatives:

- `needs_input`
- `retry_wait`
- `failed`
- `cancelled`

Every transition records timestamp, attempt number, safe error code and provider task reference. A duplicate Telegram update must return the prior outcome and must never create a second job. A failed downstream step must not permanently mark an update complete before the job is durably recorded.

## 4. Planner and providers

The planner is a replaceable interface. It returns a structured execution plan: intent, required capabilities, selected provider, input references, safety/size constraints, and expected output types.

The provider registry advertises capabilities such as:
- text reasoning
- code/project work
- document analysis
- image generation
- video generation
- file creation

A provider adapter must implement a common contract: submit, poll/continue, normalize result, collect files, classify errors, and report retryability. Provider-specific API shapes stay inside the adapter.

Manus is the first adapter because the previous project demonstrated a working GitHub-based Manus execution path. That path may be reused behind the adapter, but the old Telegram inbox workflow must not remain the central architecture.

Gemini, DeepSeek, Grok and ChatGPT are not enabled merely because they appear in a provider list. Each requires a verified, permitted connection method and a passing adapter contract test. A local ChatGPT account/OAuth session is not assumed to be a server-side unattended API.

## 5. Telegram adapter

Telegram code is limited to:
- webhook verification and update parsing
- owner/group authorization
- supported commands and request intake
- file metadata/download with strict limits
- progress and final-result delivery

It does not choose providers, implement job state transitions, or call provider APIs directly.

## 6. Reliability

- Persist the job and update-to-job mapping before acknowledging successful intake.
- Use explicit idempotency keys derived from Telegram update IDs.
- Retry only errors classified as transient, with bounded exponential backoff and jitter.
- Use Durable Object alarms for scheduled recovery; alarms resume known jobs, not blindly replay provider submissions.
- Store provider task IDs before polling.
- Make delivery idempotent where Telegram's API permits; record delivery attempts and message IDs.
- Never claim completion until the result and delivery state are persisted.

## 7. Observability

Expose a minimal health endpoint and owner-only status command. Record job ID, state, provider, attempt count, elapsed time and sanitized error code. Do not log full prompts, attachment contents, credentials, or personal files by default.

## 8. Deployment boundary

The first deployment target is a new, isolated Preview Worker with a new binding namespace and new secrets. It must not reuse or overwrite production resources. The Telegram webhook is switched only after the owner explicitly approves a tested cutover.
