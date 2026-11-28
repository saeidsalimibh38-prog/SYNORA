# SYNORA OpenAI–Manus Orchestrator

This service adds a server-side collaboration loop between an OpenAI API model and Manus. It is separate from the current ChatGPT conversation: it uses the OpenAI API account configured on the Cloudflare Worker.

## Required configuration

Keep all credentials in Cloudflare Worker secrets. Never commit them to GitHub or paste them into chat.

- `OPENAI_API_KEY`: API key from the OpenAI Platform. API usage is billed separately from a ChatGPT subscription.
- `MANUS_API_KEY`: existing Manus API key.
- `SYNORA_API_TOKEN`: existing SYNORA bearer token.
- `SYNORA_HISTORY`: existing KV namespace binding.

Optional Worker variable:

- `OPENAI_MODEL`: model name to use. Defaults to `gpt-6.2-astra`.

## Start a collaboration

Send an authenticated request:

```http
POST /api/orchestrator/tasks
Authorization: Bearer <SYNORA_API_TOKEN>
Content-Type: application/json

{"message":"Research the requested topic, ask Manus to gather evidence, then review its result and follow up if needed."}
```

The response includes an `orchestration_id` and a status. Poll:

```http
GET /api/orchestrator/tasks/<orchestration_id>
Authorization: Bearer <SYNORA_API_TOKEN>
```

Possible statuses:

- `waiting_for_manus`: Manus is working; poll again later.
- `processing`: the OpenAI coordinator is reviewing a Manus result or deciding on a follow-up.
- `completed`: the final reviewed answer is available in `answer`.
- `needs_attention`: the per-turn tool-call limit was reached.
  
The coordinator can create a private Manus task, send follow-up messages to tasks created in the same orchestration session, and read their recent messages. Task IDs from other sessions are rejected.

## Deployment note

The routes are protected by the existing SYNORA bearer-token authentication. They are not active on the production Worker until this pull request is reviewed, merged, and deployed. After adding `OPENAI_API_KEY` as a Cloudflare Worker secret, redeploy the Worker before testing.
