# SYNORA Bridge — Implementation and rollout

## Goal
Use the existing SYNORA Cloudflare Worker and Manus connection. Keep the production branch and current site unchanged while developing on `synora-bridge-dev`.

## Prototype flow
1. In this repository, ChatGPT creates an Issue whose title contains `[SYNORA]` and whose body begins with the marker `<!-- SYNORA_MANUS_REQUEST -->`.
2. The GitHub Actions workflow `.github/workflows/synora-manus-bridge.yml` runs for newly opened issues matching both markers.
3. The workflow sends the issue data to the existing Worker endpoint `POST /api/bridge/tasks`.
4. The Worker authenticates the workflow with the separate `BRIDGE_API_SECRET`, validates the repository, issue number, title, marker and prompt length, creates a private Manus task, and stores its task ID in the existing KV namespace under a separate `bridge:issue:v1:` key prefix.
5. The workflow polls `GET /api/bridge/tasks/{issue_number}/result` and posts the final Manus answer as an Issue comment using GitHub Actions' temporary `GITHUB_TOKEN`.
6. ChatGPT reads the Issue comments through the connected GitHub integration.

This is an asynchronous relay, not a native direct connection between the ChatGPT model runtime and Manus. The GitHub connector must expose issue creation and comment reading in the current ChatGPT session.

## Required secrets (never put values in source or chat)
Repository Actions secrets in GitHub:
- `SYNORA_WORKER_URL`: the existing Worker base URL, without a trailing slash.
- `SYNORA_BRIDGE_SECRET`: a newly generated, high-entropy secret.

Worker secret in Cloudflare:
- `BRIDGE_API_SECRET`: exactly the same value as `SYNORA_BRIDGE_SECRET`.

These three settings have been entered by the user. Their values are intentionally not stored in this document or in source control.

The existing `MANUS_API_KEY`, `SYNORA_API_TOKEN`, and `SYNORA_HISTORY` remain unchanged. No GitHub personal access token is required; the workflow uses its built-in, issue-scoped `GITHUB_TOKEN`.

## Request format
Issue title:
`[SYNORA] A short description`

Issue body:
`<!-- SYNORA_MANUS_REQUEST -->`
followed by a blank line and the plain-text request.

Only newly opened issues are processed in this prototype. A given issue number is idempotent for seven days, so rerunning the workflow will not create a second Manus task.

## Current prototype limits
- A GitHub Actions job waits up to 25 minutes for Manus to return a final answer.
- The prototype handles one new task per Issue; continuing an existing Manus conversation is a later enhancement.
- A failed or timed-out workflow can be inspected and rerun from the repository Actions tab.
- The Worker endpoints are protected by a dedicated bridge secret and do not weaken the existing SYNORA API-token checks.
- Add rate limiting and more extensive automated tests before broad use.

## Rollout
- Worker changes are isolated on `synora-bridge-dev` and proposed in PR #1 targeting `synora-web-worker`.
- The issue-triggered workflow is separately proposed in PR #2 targeting the repository default branch `main`; GitHub issue workflows must exist on the default branch to receive issue events.
- Neither pull request is merged. The production branch and deployed Worker remain unchanged.
- Safe rollout order: merge PR #1, wait for Cloudflare deployment, verify `/health` and the bridge routes, then merge PR #2 and run an owner-created test Issue.
- Do not merge either pull request until the user explicitly approves the rollout.
