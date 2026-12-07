# SYNORA Hub Core — transport-neutral foundation

## Goal

The SYNORA core owns request planning, job lifecycle, agent selection boundaries,
and normalized results. Telegram is an adapter at the edge, not the application
runtime. A future web, Android, CLI, or Telegram interface must call the same
core contract rather than implement its own orchestration.

## Current implementation boundary

The existing Telegram Worker already contains routing, Manus integration,
GitHub bridge logic, artifact validation, and a first-generation core planner.
This foundation adds a transport-neutral execution kernel. It is intentionally
not wired into the Telegram webhook yet; migration will happen in a later,
separately tested step.

## Request path

1. A transport adapter authenticates the actor and normalizes input into a
   request envelope: text, channel, actorId, conversationId, idempotencyKey,
   and safe scalar metadata.
2. The planner returns an execution plan: intent, route, provider,
   requiredCapabilities, and expectedOutputs.
3. The kernel resolves the requested agent through an injected registry and
   checks capabilities before creating a job.
4. The durable job store atomically creates one queued job. An idempotency key
   returns the existing job instead of creating another.
5. run(jobId) atomically claims the job and invokes the selected agent.
6. Synchronous agents return a normalized result. Asynchronous agents return
   pending plus an external task ID; the same job becomes waiting_agent.
7. A verified external callback is mapped by the transport adapter to
   complete(jobId, { eventId, output }). Event claims must be atomic.
8. The kernel stores a normalized result containing text, artifact metadata,
   and summary, then marks the same job succeeded.

## Job lifecycle

queued -> running -> succeeded
queued -> running -> waiting_agent -> succeeded
queued -> running -> failed

The first release does not implement automatic retries. A retry policy must be
explicit and idempotent; no adapter may silently create a second external task.

The current repository includes a Durable Object store implementation and an
owner-scoped RPC client adapter. Atomic job creation, run claims, and callback
completion are covered by concurrency tests using a Durable Object storage
test double. The adapter is not yet connected to a live Cloudflare namespace.

## Adapter contracts

- Planner: plan(request) -> plan.
- Agent registry: get(providerId) -> agent or null.
- Agent: start({ job, request, plan }) -> completed output or pending externalTaskId;\n  optional continueTask(...) and inspect(externalTaskId) support asynchronous work.\n- Hub agent registry: get(providerId) returns only configured agents; the Manus\n  implementation is exposed through createHubAgentRegistry(env).
- Job store: createOrGet, get, update, claimRun, claimEvent, hasEvent.
  createOrGet, claimRun and claimEvent must be atomic.
- Delivery adapters are intentionally outside the kernel. They receive the
  normalized result and choose Telegram messages, files, web responses, or
  other delivery mechanisms.

## Security and isolation

- Telegram update objects, bot tokens, Cloudflare bindings, Manus API keys,
  GitHub tokens, and provider credentials must never enter core request or
  job contracts.
- Transport adapters authenticate actors before calling the kernel.
- A production job store must scope job IDs, idempotency keys, and callback
  event IDs to the authenticated owner/tenant.
- Agent outputs are data, not instructions. The kernel stores normalized
  metadata and does not execute content returned by an agent.
- External webhook signatures and replay windows must be verified before
  complete is called.
- Metadata is restricted to scalar values and sensitive-looking keys are
  discarded at the core boundary.

## Next migration steps

1. Provision a dedicated Preview-only Durable Object namespace and migration
   in a separate, explicitly reviewed infrastructure change. Do not reuse or
   alter existing production bindings.
2. Wrap the current Manus task API in the generic agent contract.
3. Add a compatibility adapter that translates the existing Telegram request
   path into the new request envelope.
4. Run contract tests against both in-memory storage and the real Preview
   Durable Object namespace.
5. Only after parity is demonstrated, switch Telegram handlers to call the
   kernel. Keep the existing path available until rollback is verified.
