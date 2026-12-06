# SYNORA Task Ledger (Preview)

The Preview bridge keeps a durable, per-GitHub-Issue task record in the existing `SYNORA_IDEMPOTENCY` Durable Object namespace. It does not add a Cloudflare binding or store the user's full prompt in the ledger.

## API

Both routes require the existing `BRIDGE_API_SECRET` bearer authorization.

- `GET /api/bridge/tasks/:issue_number/ledger` reads the ledger.
- `POST /api/bridge/tasks/:issue_number/ledger` applies a stage update.

Example update:

```json
{
  "agent": "manus",
  "project_id": "calculator",
  "stages": {
    "execution": {
      "status": "completed",
      "evidence": "Final answer was received and posted to the GitHub issue."
    }
  }
}
```

Allowed stages: `analysis`, `preparation`, `execution`, `output_verification`, `delivery`.

Allowed statuses: `pending`, `in_progress`, `completed`, `failed`, `needs_verification`, `not_applicable`.

Each record retains the latest stage state and up to 40 stage-change events. Records expire after seven days, matching the existing Durable Object bridge-record retention limit. The record includes the issue number, optional project/agent labels, timestamps, stage states and short evidence strings. It deliberately does not duplicate the original request body or credentials.

## Evidence rules

- Manus task acceptance starts execution; it does not prove completion.
- A final Manus answer completes execution, but output verification remains `needs_verification` until tests and claimed artifacts are independently checked.
- The Telegram workflow marks delivery `needs_verification` after Telegram confirms a text message with a `message_id`. The current workflow sends text only; it does not prove that a file attachment reached Telegram.
- Never mark an artifact delivered based only on a local filesystem path.

## Current limitations

This is the Preview persistence/API foundation. It is not yet a user-facing task dashboard, does not automatically resume failed Manus tasks, and does not implement Telegram file-attachment forwarding. Those are separate follow-up steps.

No Production Worker, Production Telegram webhook, Production binding, KV namespace, Durable Object namespace, or secret is modified by this implementation.
