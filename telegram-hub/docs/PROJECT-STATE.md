# SYNORA Telegram Hub — Project State Ledger

Last reviewed: 2026-12-06

This document preserves the verified Telegram Hub architecture, completed capabilities, operational constraints, and current development state so future work can continue without repeating earlier steps.

## Product goal

SYNORA is intended to be a practical private AI work hub, not merely a chat UI. The owner sends an ordinary Telegram message; SYNORA classifies the request, selects an available agent, tracks the work, stores project context, and returns status and deliverables. GitHub is the durable handoff and audit layer for work that needs review or asynchronous execution.

## Repository and runtime boundaries

- Repository: `saeidsalimibh38-prog/SYNORA`.
- Main Telegram bot: `@SYNORA_Hub_AI_Bot`.
- Isolated Telegram Hub Preview Worker: `synora-telegram-hub-preview`.
- Older inbox Worker: `synora-telegram-inbox-preview`.
- Existing web Worker: `synora-web`; keep it separate and do not modify it as part of Telegram Hub work.
- Telegram Hub implementation: `telegram-hub/src/`.
- Stable Preview implementation branch: `rebuild/telegram-hub-v1`.
- The Hub uses the existing `HUB_STATE` Durable Object class and the existing five-minute Cron trigger in `telegram-hub/wrangler.toml`.

## Routing and agent behavior

- Ordinary questions and text work are routed to Google Gemini when configured; the verified working text model was `gemini-3.5-flash-lite`.
- Project/code/file creation and media work use Manus when available.
- The GitHub bridge is the auditable handoff for work that needs ChatGPT review/approval before Manus execution.
- This is an asynchronous GitHub relay, not a background connection that automatically wakes ChatGPT.
- Provider-specific behavior is isolated behind the provider adapters and the central request planner.

## Completed Telegram Hub capabilities

- Strict owner/group allowlist for the private Telegram group.
- Natural-language intake, routing, job tracking, status reporting, and provider selection.
- Manus task creation, continuation, status/message lookup, signed webhook processing, and safe result recovery.
- Idempotent Telegram update handling and delivery protection. Uncertain sends are held for review instead of blindly resent.
- GitHub inbox/project issue creation and continuation, with project history linked to GitHub.
- GitHub project list, detail, continue, and confirmed removal controls. Removing a project from SYNORA does not delete its repository or files.
- Manus output archive commands in Preview:
  - `/archive_task TASK_ID`
  - `/archive_status TASK_ID`
  - `/archive_latest`
- Archive operations read completed/stopped Manus tasks, save artifacts to the Preview branch, and verify GitHub integrity and SHA-256. They do not create a new Manus task.
- Verified archive test included a real text artifact and a ZIP artifact; the latest saved test output was `SYNORA-DELIVERY-TEST.txt`.

## Current Project Guardian implementation

Development branch: `feat/project-guardian-preview`

Draft PR: https://github.com/saeidsalimibh38-prog/SYNORA/pull/125

Project Guardian v1 is an opt-in, read-only monitor:
- Controls: `/guardian`, `/guardian on`, `/guardian off`, and a dedicated button on the Telegram home keyboard.
- Reuses the existing five-minute scheduled trigger.
- Reuses `HUB_STATE` to store owner-scoped enabled settings and monitoring snapshots.
- Uses the existing `GITHUB_ACTIONS_TOKEN` to read linked GitHub Issue state/comment activity and recent GitHub Actions results.
- Sends deduplicated Telegram alerts for project state changes, new comments, and newly completed workflow runs.
- First check establishes a baseline and does not alert on historical activity.
- Snapshots for projects no longer tracked are pruned.
- Version one does not edit source code, rerun workflows, create Manus tasks, or deploy anything. AI diagnosis/repair should be an explicit follow-up action after alert delivery is verified.

## Validation record

- Project Guardian unit tests for baseline behavior, Issue changes, and workflow completion: 3 passed locally.
- Dedicated Project Guardian Preview Checks run `47568584079`: success. It installed dependencies and completed `npm run check`, including JavaScript syntax validation and the Telegram Hub test suite.
- Existing Telegram Hub Checks also passed on the feature branch.
- No Preview deployment or Production deployment was triggered for Project Guardian.

## Non-negotiable operational constraints

- Keep new development Preview-only until explicitly approved.
- Do not merge or deploy a draft PR without explicit approval.
- Do not change the production Telegram webhook, bot settings, Worker, or secrets.
- Do not change Cloudflare bindings, KV namespaces, Durable Objects, or account configuration.
- Do not modify `synora-web` as part of Telegram Hub work.
- Never expose secret values in source, logs, or chat.
- Do not create test Manus tasks or consume Manus quota unless the owner explicitly asks.
- Do not blindly retry an operation whose result may already have been accepted; preserve idempotency and require review when uncertain.

## Current next step

Review PR #125 and, only after explicit approval, plan a controlled deployment to the isolated Preview Worker. Validate `/guardian on`, the initial baseline, a real Issue/Actions state change, deduplicated Telegram delivery, and `/guardian off`. Do not activate the feature on the main bot or Production as part of this step.
