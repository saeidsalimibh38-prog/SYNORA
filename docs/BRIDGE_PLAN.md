# SYNORA Bridge — Design

## Goal
Use the existing SYNORA Cloudflare Worker and Manus connection. Keep the production branch and current site unchanged while developing on `synora-bridge-dev`.

## Free-tier-friendly first prototype
Use GitHub Issues as a message mailbox:
1. ChatGPT creates an issue in this repository containing a request with a strict marker, e.g. `[SYNORA-BRIDGE]`.
2. A GitHub Actions workflow (added to the default branch only after testing) receives the issue event and calls a dedicated authenticated endpoint on the existing Cloudflare Worker.
3. The Worker validates the request, creates or continues a Manus task using the existing Manus API key, waits/polls for a final assistant response, then returns the result.
4. The workflow posts the result as an issue comment.
5. ChatGPT reads the issue comments through its already-connected GitHub integration.

## Important constraint
This is an asynchronous relay, not a native direct connection between the ChatGPT model runtime and Manus. ChatGPT can create/read GitHub issues only when the GitHub integration exposes the required actions. The user may need to open the issue or ask ChatGPT to inspect it after the workflow completes.

## Security
- Never put `MANUS_API_KEY`, `SYNORA_API_TOKEN`, or a GitHub token in source files, issue bodies, comments, or logs.
- Use a separate high-entropy bridge secret for the workflow-to-Worker endpoint.
- Validate issue title/body size, repository identity, event action, and request marker.
- Restrict accepted commands to plain text requests; do not allow arbitrary URLs, shell commands, or code execution.
- Redact credentials and avoid returning raw provider errors.
- Add rate limiting and idempotency before enabling the bridge in production.

## Rollout
- Develop and test all code on `synora-bridge-dev`.
- Do not change the production branch or deploy automatically during development.
- Only merge after reviewing the workflow, Worker routes, and secret setup with the user.
