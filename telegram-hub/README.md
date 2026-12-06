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

Every accepted Telegram request is passed through `src/orchestrator.js` before dispatch. The planner classifies the intent (conversation, knowledge, research, project build, or media creation), checks the currently available adapter capabilities, and stores a versioned execution plan with the durable job. New project requests and explicit continuations of an existing project both pass through the same coordinated architecture/review stage before Manus implementation; continuation prompts require incremental changes and preservation of existing working features. It selects a configured text model for ordinary knowledge requests when possible, Manus for project/code/media work, and the GitHub review inbox only for an explicit bridge request or when no compatible adapter is available. The planner is deterministic and does not make provider calls. Plan version 3 also records the execution mode, whether human approval is required, synchronous/asynchronous completion, delivery channel, expected output types (for example an Android APK plus source project), and quality checks. This makes the decision auditable before dispatch and gives later execution stages a stable contract for multi-agent delegation, retries, and artifact validation.

## Text-response review and truthful verification

Ordinary text responses receive a structural check only; a non-empty answer is not treated as fact-checked. Requests that explicitly ask for an independent, technical, architectural, audit, research, or comparative review schedule a second text provider when one is configured and differs from the primary provider. If no different provider is available or the review call fails, the coordinator records the review as skipped. The Ledger distinguishes `reviewed` from `unverified`, stores the reviewer identity and findings, and never describes a second-model review as proof of factual correctness. The workflow's verification step is marked skipped when no independent reviewer ran.

## Natural-language routing and the GitHub bridge marker

The default provider mode is `auto`; users do not need slash commands for ordinary requests.

- General questions, explanations, translations and summaries go to Google Gemini when configured, otherwise to OpenRouter's free route.
- Build, code, app, website and file-creation requests go directly to Manus when its project capability is available. The GitHub review inbox is used only when explicitly requested or when no compatible execution provider is available.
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

The Telegram home keyboard is intentionally limited to four sections:

- **انجام کار و گفت‌وگو** — send a normal-language request; optionally choose an AI agent.
- **پروژه‌های من** — create, select, continue, or inspect a project.
- **پیگیری و دریافت خروجی** — review recent requests and project status; the **آرشیو و ساخت ZIP** submenu provides buttons for ZIP creation, archive listing, task archiving, and latest-task archiving.
- **ابزارها و تنظیمات** — inspect/select agents, open the GitHub bridge instructions, or view advanced commands.

The advanced command reference is available through `/commands` or `/help`, but ordinary use does not require slash commands. Keep the home screen short; place secondary actions inside their relevant section. Every new user-facing capability must be added to the appropriate section with a concise explanation.

## Telegram control panel and persistent projects

The owner-only inline keyboard provides:
- Model selection for the currently configured Manus, Gemini, and OpenRouter adapters.
- New project, project list, active project, and project status actions.
- Explicit GitHub bridge help.

A saved project from the `synora-workspace` branch can be selected from **پروژه‌های من → پروژه‌های ذخیره‌شده Workspace**. The selection links it to the existing Hub project record using the fixed repository, branch, project slug, and a server-derived `experiments/<slug>/` path. Re-selecting the same Workspace project for the same owner reuses the existing Hub record instead of creating a duplicate. On the first request, the hub reads the current manifest and README and supplies them to Manus as read-only project context. If a Manus task is later attached, subsequent continuation uses that same task ID. This is read-only Workspace access: the agent must not claim to have committed or changed files on `synora-workspace`; Workspace write-back is a separate future workflow requiring explicit approval.

A project is stored in the existing `HUB_STATE` Durable Object and is scoped to the configured Telegram chat and owner. Each Manus-backed project keeps one canonical `[SYNORA-PROJECT]` GitHub Issue plus one Manus task ID. The first request becomes the Issue body; each follow-up is appended as a comment to that same Issue with a job-id marker so retries do not post the same comment twice. The project list/status view exposes the Issue link. Removing a project from the active list closes its GitHub Issue but does not delete the repository, files, or Manus task. Ordinary messages routed to Manus continue that task through `task.sendMessage`; a new Manus task is created only when no active project task exists or the owner explicitly creates a new project. Selecting a saved project also selects Manus so the next message continues its task. Gemini and OpenRouter text conversations remain provider-local and are not converted into Manus project threads.

Telegram webhook updates include both `message` and `callback_query`. After deploying this version, re-register the Telegram webhook through `/setup/telegram` so Telegram starts forwarding button callbacks. This is a Preview-only change; it does not alter Production resources.

<!-- PREVIEW-DEPLOY-ONCE temporary trigger; removed immediately after deployment -->
