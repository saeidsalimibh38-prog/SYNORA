# SYNORA

**AI Collaboration & Orchestration Hub**

SYNORA is a general-purpose hub for coordinating work between the user, ChatGPT, Manus, and potentially other AI providers. It is intended for research, writing, analysis, planning, software, and file-based tasks—not just one app.

## Intended workflow

1. The user describes a goal.
2. ChatGPT helps clarify the goal and prepares a structured plan.
3. SYNORA securely hands the approved task to the selected AI provider.
4. The provider returns its result.
5. ChatGPT reviews the result against the original goal.
6. If needed, a focused follow-up is sent; otherwise the result is presented to the user.

## Runtime options

- `src/server.js`: conventional Node.js server (kept as the original implementation).
- `src/worker.js`: Cloudflare Workers entry point for a small serverless deployment.

The Cloudflare version is kept on the separate `cloudflare-workers` branch until it is tested. It does not replace the original `main` branch.

## Cloudflare setup

1. Create a Worker named `synora-bridge` and connect this repository/branch, or deploy with Wrangler.
2. Configure these two values as **Worker Secrets**, never as source files:
   - `MANUS_API_KEY`: the Manus API key.
   - `SYNORA_API_TOKEN`: a separate, long random token used by ChatGPT to authenticate to SYNORA.
3. Deploy and check `GET /health`.
4. Import `openapi.yaml` into the ChatGPT action configuration and replace its server URL with the deployed Worker URL.

For Wrangler, secrets can be added with `npx wrangler secret put MANUS_API_KEY` and `npx wrangler secret put SYNORA_API_TOKEN`. Do not paste either value into GitHub files, issues, or chat.

## API routes

- `GET /health` — public health check.
- `POST /api/tasks` — create a private Manus task.
- `GET /api/tasks/{task_id}/messages` — read task messages.
- `POST /api/tasks/{task_id}/messages` — send a follow-up to a task.

All routes except `/health` require `Authorization: Bearer <SYNORA_API_TOKEN>`.

## Important limitations

This is an initial bridge, not a complete orchestration platform. It does not yet provide persistent task storage, automatic polling, webhooks, provider switching, or a review engine. The free Cloudflare plan has usage limits; stay within the free plan and do not enable paid services without explicit approval.

## Security

Never place real API keys, passwords, access tokens, or private credentials in source files, issues, logs, or chat messages. Use deployment secrets. Manus tasks are created with private visibility by default.

## Image generation lab deployment

The experimental Cloudflare Worker `synora-image-lab` is deployed from the `synora-image-generation-lab` branch. Configure `MANUS_API_KEY` and `SYNORA_API_TOKEN` as Production Worker Secrets in Cloudflare; never commit their values to this repository. Changes pushed to this branch trigger the connected deployment workflow.

After rotating either Production Worker Secret, publish a fresh deployment from this branch so the Worker runs with the updated configuration.
