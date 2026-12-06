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
- Telegram delivery is marked `completed` only after Bot API confirms the text and every available attachment with message IDs persisted in the ledger. Confirmed items are skipped on a safe retry.
- Never mark an artifact delivered based only on a local filesystem path.

## Current limitations

This is the Preview persistence/API foundation. It is not yet a user-facing task dashboard and does not automatically resume failed Manus tasks. Telegram file forwarding is implemented in the Preview workflow but still requires a controlled live test.

No Production Worker, Production Telegram webhook, Production binding, KV namespace, Durable Object namespace, or secret is modified by this implementation.

## Recovery workflow

- `.github/workflows/recover-manus-result-to-telegram.yml` is the manual recovery path. It polls the already-created Manus task and never submits a replacement task. It uses a stable issue marker to avoid duplicate result comments and updates the ledger after recovery.
- `.github/workflows/synora-auto-recovery.yml` scans eligible open execution issues, but only considers ledgers whose execution stage has remained `in_progress` for at least 55 minutes. It polls the existing task, publishes a result once, and leaves output verification as `needs_verification`.
- Both scheduled and manually dispatched runs require the workflow to exist on the repository's default branch. The integration branch is not merged, so neither trigger is active for this workflow yet. No merge is performed as part of this work.
- Recovery never creates a new Manus task. If the existing task has no final answer yet, its ledger remains in progress and a later recovery pass can check again.
- Telegram result delivery is implemented in Preview to send supported output files; it is not active in the default branch and has not been tested with a live Telegram send.

## Stage-specific Telegram file delivery

The Preview result-delivery workflow now reads the cached Manus result and can send supported output attachments to Telegram using `sendDocument`.

- Supported generic result types are those classified by the Worker (ZIP, APK, JSON, TXT and LOG); maximum four files, 15 MiB per file.
- Each confirmed Telegram message ID is stored in `ledger.delivery_receipt`. A retry skips the text or files already confirmed, so a definite rejection can resume at the failed item rather than resend earlier items.
- The delivery stage is marked `completed` only after Telegram confirms the result text and every available attachment. If Telegram rejects a request, the stage is `failed`; if the network outcome is ambiguous, it becomes `needs_verification` and automatic retry is blocked to avoid duplicates.
- A delivery marked `failed` can be resumed with the workflow's manual `workflow_dispatch` input `issue_number`. The workflow fetches the owner-created execution issue and canonical result comment, then resumes from stored receipts. Per-issue concurrency prevents overlapping sends.
- An interrupted `in_progress` delivery is deliberately changed to `needs_verification` on manual recovery instead of being resent: a runner could have stopped after Telegram accepted a message but before its receipt was saved. The destination must be checked before any further attempt. `needs_verification` is never automatically retried.
- GitHub requires a workflow to exist on the repository's default branch before scheduled or manually dispatched runs can be started. This Preview branch has not been merged, so this workflow is not live for real Telegram delivery yet.
- No live Telegram send was performed during implementation.

## Recovery boundary

Recovery is stage-specific only for the Telegram delivery path at this point. It does not automatically resubmit failed Manus tasks, rebuild missing artifacts, or restart verification. Ambiguous Telegram sends intentionally require human review rather than risking duplicate messages.
