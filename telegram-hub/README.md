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
6. Explicit GitHub bridge for requests that need the ChatGPT review/approval workflow.
7. Explicit ChatGPT review and approval before a separate executable Manus issue is created.
8. Existing Manus Preview bridge integration and GitHub comment return path to Telegram.
9. Waiting-state notification when Manus asks for additional input.
10. Automated contract tests for storage, dispatch, webhook event state, and GitHub issue creation.

Still out of scope: Telegram file intake, interactive replies to Manus questions, binary upload of Manus attachments into Telegram, automatic invocation of ChatGPT from a Telegram message, and production activation.

## Central orchestrator (first stage)

Every accepted Telegram request is passed through `src/orchestrator.js` before dispatch. The planner classifies the intent (conversation, knowledge, research, project build, or media creation), checks the currently available adapter capabilities, and stores a versioned execution plan with the durable job. It selects a configured text model for ordinary knowledge requests when possible, Manus for project/code/media work, and the GitHub review inbox only for an explicit bridge request or when no compatible adapter is available. The planner is deterministic and does not make provider calls; later stages can extend its plan with multi-agent delegation, validation, retries, and artifact checks.

## Natural-language routing and the GitHub bridge marker

The default provider mode is `auto`; users do not need slash commands for ordinary requests.

- General questions, explanations, translations and summaries go to Google Gemini when configured, otherwise to OpenRouter's free route.
- Build, code, app, website, repository and file-creation requests are routed to the GitHub inbox so ChatGPT can review them and the approved execution can be handed to Manus.
- If no text model is configured, general requests fall back to the GitHub inbox rather than a paid provider.
- The explicit prefixes `پل گیت‌هاب:`, `پل گیتهاب:`, `GitHub Bridge:`, `[github]` and `#github-bridge` force the GitHub path. The prefix is removed before the actual request is stored.
- Telegram replies identify the selected route. GitHub inbox Issues carry the visible `[GITHUB-BRIDGE]` title marker and `ROUTE: SYNORA_GITHUB_BRIDGE` body marker.

Optional controls remain available: `/use auto`, `/use manus`, `/use gemini`, `/use openrouter`, and `/models`. Automatic routing is the default.

## GitHub ↔ ChatGPT ↔ Manus relay

When `/use manus` is selected, a Telegram request is stored as a `[SYNORA-INBOX]` GitHub Issue and its link is returned to the group. The inbox Issue is deliberately not executable. To involve ChatGPT, open or share that Issue link in the active ChatGPT conversation. ChatGPT can inspect the request, write its analysis/plan as an Issue comment, and explicitly approve the handoff by including the marker `<!-- SYNORA_MANUS_APPROVED -->`.

The default-branch workflow `.github/workflows/synora-inbox-approve-manus.yml` then creates a separate `[SYNORA]` execution Issue. The existing `synora-manus-preview-bridge.yml` submits that issue to the Manus Preview Worker. Manus' final comment is relayed to the original Telegram group by `.github/workflows/telegram-inbox-result.yml`. ChatGPT's review comment and the handoff notice are also forwarded to that group.

This is an asynchronous GitHub relay, not a background connection to the ChatGPT model runtime. ChatGPT is not automatically awakened by Telegram; the user must bring the inbox Issue into an active ChatGPT conversation. The Preview Worker needs the `GITHUB_ACTIONS_TOKEN` secret with permission to create repository Issues. The Preview deploy workflow provisions it from the existing GitHub Actions secret `SYNORA_GITHUB_ACTIONS_TOKEN`. Never put token values in source control or chat. GitHub issue-trigger workflows must remain on the repository's default branch (`main`); the Worker implementation itself stays on `rebuild/telegram-hub-v1`.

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


## Preview deployment

Every commit that changes `telegram-hub/**` on `rebuild/telegram-hub-v1` automatically runs the Preview-only deployment workflow from the default branch (push events bypass the manual confirmation input). The workflow validates all tests, deploys only `synora-telegram-hub-preview`, and provisions the GitHub Issues token from the repository secret. The branch-local workflow dispatcher is kept in sync with `main`. It does not target Production.


## Manus artifact archive (Preview only)

The owner can archive the output files from any existing Manus task without creating a new task:

`/archive_task TASK_ID`

The Worker verifies that the requested task belongs to the configured Manus account and is in the `stopped` state, collects downloadable attachments from task details and paginated assistant messages, and stores up to 10 validated files under `artifacts/manus/TASK_ID/` on `rebuild/telegram-hub-v1`. Each file is checked against its GitHub blob SHA and SHA-256 digest. Repeating the command for the same task is safe: an existing file is accepted only when GitHub reports the expected blob hash and size. The command is owner/group restricted and never creates a Manus task. Use `/archive_status TASK_ID` to list files already stored for that task; this is a read-only GitHub lookup and does not call Manus. Use `/archive_latest` to select the newest stopped Manus task (excluding tasks with active background jobs) and archive its outputs; it never creates a new task and does not silently fall back to an older task when the latest completed task has no downloadable files. All commands are owner/group restricted and Preview-only.

## In-bot navigation

The Telegram home keyboard provides four main sections plus a direct shortcut for Project Guardian:

- **انجام کار و گفت‌وگو** — send a normal-language request; optionally choose an AI agent.
- **پروژه‌های من** — create, select, continue, or inspect a project.
- **پیگیری و دریافت خروجی** — review recent requests and project status; artifact archive commands are explained here.
- **🛡 نگهبان هوشمند** — open the Guardian status report and enable/disable controls.
- **ابزارها و تنظیمات** — inspect/select agents, open the GitHub bridge instructions, or view advanced commands.

The advanced command reference is available through `/commands` or `/help`, but ordinary use does not require slash commands. Keep the home screen short; place secondary actions inside their relevant section. Every new user-facing capability must be added to the appropriate section with a concise explanation.

## Telegram control panel and persistent projects

The owner-only inline keyboard provides:
- Model selection for the currently configured Manus, Gemini, and OpenRouter adapters.
- New project, project list, active project, and project status actions.
- Explicit GitHub bridge help.

A project is stored in the existing `HUB_STATE` Durable Object and is scoped to the configured Telegram chat and owner. Each Manus-backed project keeps one canonical `[SYNORA-PROJECT]` GitHub Issue plus one Manus task ID. The first request becomes the Issue body; each follow-up is appended as a comment to that same Issue with a job-id marker so retries do not post the same comment twice. The project list/status view exposes the Issue link. Removing a project from the active list closes its GitHub Issue but does not delete the repository, files, or Manus task. Ordinary messages routed to Manus continue that task through `task.sendMessage`; a new Manus task is created only when no active project task exists or the owner explicitly creates a new project. Selecting a saved project also selects Manus so the next message continues its task. Gemini and OpenRouter text conversations remain provider-local and are not converted into Manus project threads.

Telegram webhook updates include both `message` and `callback_query`. After deploying this version, re-register the Telegram webhook through `/setup/telegram` so Telegram starts forwarding button callbacks. This is a Preview-only change; it does not alter Production resources.


## Project Guardian (Preview)

Project Guardian is an opt-in, read-only monitor for the private owner's linked GitHub projects.

- Enable or inspect it with `/guardian`, `/guardian on`, or `/guardian off`, or from the dedicated **🛡 نگهبان هوشمند** home-keyboard button.
- The existing five-minute Cron trigger runs the monitor; no new Cron, Durable Object class, binding, KV namespace, or secret is introduced.
- It checks linked GitHub Issue state/activity and recent GitHub Actions workflow results, then sends deduplicated Telegram alerts.
- The first run establishes a baseline and does not send alerts for old activity.
- The monitor uses the existing `GITHUB_ACTIONS_TOKEN` binding and the existing private-owner Durable Object for settings and snapshots.
- Version one is report-only: it does not edit code, open pull requests, rerun workflows, create Manus tasks, or deploy anything. AI diagnosis and repair remain an explicit later action after the alert flow is verified.

This feature is developed on `feat/project-guardian-preview` and must remain Preview-only until explicitly reviewed and approved. The branch has a dedicated test-only workflow; it does not deploy the Worker.
