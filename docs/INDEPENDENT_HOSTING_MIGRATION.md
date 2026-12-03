# SYNORA Independent Hosting Migration

## Goal

Create a second, independently deployable SYNORA runtime without changing or disabling the current production Cloudflare Worker. Cloudflare remains the live fallback until the independent runtime passes parity and smoke tests.

## Current production baseline (read-only audit)

- Production branch: `synora-web-worker`
- Current Worker entry: `src/worker.js`
- Worker config: `wrangler.toml`
- Node server entry already present: `src/server.js`
- Node provider module: `src/providers/manus.js`
- The production Worker currently serves the web UI from the `WEB_APP` constant embedded in `src/worker.js`; the UI must be extracted into a shared static asset before a second host can serve it cleanly.
- Current Worker bindings include Workers KV (`SYNORA_HISTORY`), Durable Objects (`SYNORA_IDEMPOTENCY`), a Workers rate limiter, version metadata, and Workers AI. These are Cloudflare-specific and must be replaced behind portable interfaces.

## Feature parity inventory

The Worker contains substantially more functionality than the current Node server. The existing `src/server.js` only implements a health endpoint and a small Manus task API; it is not a production replacement.

The independent runtime must account for these feature groups before cutover:

1. Web application delivery and security headers/CSP.
2. Authentication and token verification.
3. Provider registry and provider selection: Manus, Gemini, OpenRouter.
4. Task creation, continuation, message retrieval, provider-specific task state, and idempotency.
5. Provider model discovery and free-model filtering for OpenRouter.
6. File upload, provider file storage, chunking, and ZIP text extraction.
7. Image generation/editing and image attachment retrieval.
8. Video generation, attachment storage, signed playback URLs, and HTTP Range streaming.
9. Conversation history and trash synchronization.
10. APK build dispatch, build metadata, release history, and downloads.
11. GitHub bridge task creation, inbox retrieval, results, and deletion.
12. Usage tracking, monitoring events, and connectivity diagnostics.
13. Rate limiting, request-size limits, timeouts, retries, and safe error responses.

## Proposed portable architecture

- **Web frontend:** extract the existing embedded UI to a versioned static directory and serve it from an independent static host. Do not redesign the UI during the first migration.
- **API runtime:** Node.js 20+ service using the existing `src/server.js` entry as a starting point, expanded to feature parity with the Worker.
- **Database:** PostgreSQL for durable application state (history, task metadata, usage, build metadata, monitoring, and idempotency). Use migrations and explicit retention policies.
- **File storage:** S3-compatible object storage for uploads, provider files, generated media, and APK artifacts. Keep provider credentials server-side.
- **Portable adapters:** define interfaces for database, object storage, rate limiting, and task locking so Cloudflare and the independent host can coexist during migration.
- **Provider adapters:** retain the current Manus/Gemini/OpenRouter behavior and credentials as server-side environment secrets. Never commit secrets or ask the user to paste them into GitHub.
- **Fallback routing:** initially expose the independent host on a separate test URL. Only after end-to-end verification should a frontend configuration switch or custom domain route users to it.

## Migration phases

### Phase 0 — Baseline and safety
- Keep `synora-web-worker` and the production Worker unchanged.
- Work only on `synora-independent-hosting`.
- Treat the production Worker as the behavior reference.
- Do not copy Cloudflare secret values into source control.

### Phase 1 — Extract and map
- Extract `WEB_APP` to a standalone static asset without changing its content.
- Build a complete route/method inventory from `handle()` and `handleBridge()`.
- Identify all Cloudflare binding operations and map each to a portable adapter.

### Phase 2 — Build portable runtime
- Implement PostgreSQL and S3-compatible adapters.
- Port route families incrementally, preserving request/response contracts.
- Add health/readiness endpoints and structured, redacted logs.
- Add automated tests for auth, limits, idempotency, uploads, media streaming, history, providers, builds, and bridge routes.

### Phase 3 — Independent-host validation
- Deploy to a host unrelated to Cloudflare.
- Configure secrets only in that host's secret manager.
- Run smoke tests without sending paid provider tasks unless explicitly approved.
- Verify frontend, auth, history round-trips, provider configuration status, uploads, and media paths.

### Phase 4 — Controlled cutover
- Keep Cloudflare deployment available as rollback.
- Switch traffic only after parity tests pass.
- Do not delete the original Worker, KV namespace, Durable Object, or GitHub workflows during the transition.

## Acceptance criteria

- The independent host serves the same mobile RTL UI.
- All existing API route families have parity or are explicitly marked unsupported before cutover.
- History and file operations work against portable storage.
- Provider secrets remain private and can be rotated independently.
- No paid model calls are needed for routine health checks.
- A failure of Cloudflare does not prevent the independent frontend/API from operating.
- A rollback path to the current Worker remains documented and tested.

## Known limitation / next implementation task

The current Node server is only a partial Manus bridge. The next code change should not simply deploy it as-is. First extract the embedded `WEB_APP` safely and create a route-by-route compatibility layer. Then port the Worker in small, testable groups.


## Provider migration progress (independent Node runtime)

The independent Node API now has an initial text-only provider layer:

- Manus remains wired through the existing `src/providers/manus.js` adapter.
- Gemini uses the Interactions API and persists interaction IDs and conversation messages in PostgreSQL.
- OpenRouter uses Chat Completions, restricts selectable models to IDs ending in `:free`, and exposes a filtered free-model catalog endpoint.
- Provider discovery is available at authenticated `GET /api/providers`.
- Free OpenRouter model discovery is available at authenticated `GET /api/openrouter/models`.
- Task creation, continuation, message listing, and result retrieval are wired for Gemini and OpenRouter.
- PostgreSQL schema is in `migrations/001_provider_tasks.sql`; the runtime also creates the table idempotently at startup.

Required independent-host environment variables:

- `SYNORA_API_TOKEN`
- `DATABASE_URL`
- `MANUS_API_KEY` (when Manus is enabled)
- `GEMINI_API_KEY` (when Gemini is enabled)
- `GEMINI_MODEL` (optional; default follows the Worker configuration)
- `GEMINI_FALLBACK_MODELS` (optional)
- `OPENROUTER_API_KEY` (when OpenRouter is enabled)
- `OPENROUTER_MODEL` (optional; must be a free model ID ending in `:free`)

Important limitations before deployment:

- Attachments, ZIP analysis, generated image/video handling, APK build operations, GitHub bridge, monitoring, and usage reporting are not yet ported.
- Provider calls have not been tested against live credentials and no model/API calls were made during this code change.
- Gemini and OpenRouter require PostgreSQL; their provider cards report unavailable until both their API key and database are configured.
- The independent host has not been deployed or exposed publicly. The Cloudflare production Worker remains unchanged.


## First independent-host deployment target

The initial independent deployment target is **Vercel Hobby + Neon Free**. This is a separate test environment and does not replace the production Cloudflare Worker.

### Node.js API on Vercel

- Provider: Vercel Functions using the Node.js runtime.
- Git branch: `synora-independent-hosting`.
- Entry point: `api/index.js`, which forwards requests to the shared `handleRequest` function in `src/server.js`.
- `vercel.json` rewrites the frontend and API paths to the same handler so the existing same-origin UI can keep its API paths.
- Request body parsing is disabled for this function because the current handler reads the request stream itself.
- Maximum function duration is set to 300 seconds, the documented Hobby maximum.
- Vercel Hobby is limited to personal, non-commercial use. Its included monthly allowances are finite; if an allowance is exceeded, deployments can pause until the allowance resets. Do not treat this as guaranteed production capacity.

### PostgreSQL on Neon

- Create a Neon Free project in the Frankfurt region if available.
- Neon currently documents the Free plan as $0 with no credit card, 100 compute-unit hours per project per month, and 1 GB storage per project. Compute scales to zero after 5 minutes idle.
- Copy the pooled PostgreSQL connection string and add it as the `DATABASE_URL` environment variable in Vercel.
- Do not put database URLs or provider keys in GitHub files or chat messages.

### Vercel environment variables

Add these in the Vercel project's Settings → Environment Variables:

- `SYNORA_API_TOKEN`: a newly generated, strong API token for this independent runtime. Do not reuse the production token or paste it into source files.
- `DATABASE_URL`: Neon pooled PostgreSQL connection string.
- `MANUS_API_KEY`: only if Manus should be enabled on this host.
- `GEMINI_API_KEY`: only if Gemini should be enabled.
- `OPENROUTER_API_KEY`: only if OpenRouter should be enabled.

Optional model variables:

- `GEMINI_MODEL` (default: `gemini-3.8-flash`)
- `GEMINI_FALLBACK_MODELS` (default: `gemini-3.5-flash-lite`)
- `OPENROUTER_MODEL` (default: `baidu/ernie-5.5-flash-preview:free`)

### Manual deployment sequence

1. Sign in to Vercel using the GitHub account that owns this repository. Stay on the free Hobby plan; do not start a paid trial or upgrade.
2. Import `saeidsalimibh38-prog/SYNORA` and select the `synora-independent-hosting` branch.
3. Confirm Vercel detects the Node.js project and the root directory is the repository root.
4. Create a Neon Free project, preferably in Frankfurt, and copy its pooled connection string.
5. In Vercel project settings, add `DATABASE_URL` and a newly generated `SYNORA_API_TOKEN`. Add provider keys only when ready to test those providers.
6. Deploy and wait for the deployment to finish.
7. Test `/health`, then open the root URL. The current frontend can then be checked against the independent runtime.
8. Keep the Cloudflare production URL unchanged until all missing features and end-to-end checks are complete.

### Important limitations

- The current independent Node runtime still does not port attachments, ZIP analysis, generated image/video handling, APK build operations, GitHub bridge, monitoring, usage reporting, or full history synchronization.
- Provider calls have not been tested against live credentials. Routine health checks do not call AI providers.
- Vercel Functions are request-scoped serverless functions, not a continuously running Node server. Long-running background jobs and any behavior that assumes a persistent process need a separate design.
- Vercel Hobby is for personal, non-commercial use and is subject to monthly quotas and a 300-second maximum function duration.
- Neon Free has monthly compute, storage, and network-transfer limits. It is suitable for the initial validation stage, not a promise of unlimited storage or availability.
- Do not switch the existing production URL or disable the Cloudflare Worker during this test.

## Route parity audit — 2026-12-03

A direct comparison of the production Worker route dispatch and the independent Node handler confirms that the independent runtime is still a limited test build.

### Implemented in the independent Node handler

- `GET /` and `GET /health`
- `GET /api/verify`
- `GET /api/providers`
- `GET /api/openrouter/models`
- `POST /api/tasks`
- `POST /api/tasks/continue`
- `GET /api/tasks/:id/result`
- `GET/POST /api/tasks/:id/messages`

### Still missing from the independent Node handler

- Monitoring, diagnostics, usage reporting, and idempotency status
- Build creation, build status, build downloads, release history, and APK artifacts
- GitHub bridge tasks, bridge inbox, bridge files, build source/result routes
- File uploads and ZIP/file processing
- Image generation, editing, quota, and image retrieval
- Video creation, retrieval, media streaming, and Manus video playback
- Conversation history GET/POST and trash synchronization
- Portable object storage, signed file URLs, and upload lifecycle handling

### Deployment gate

Do not connect a public production domain or direct real work to this independent runtime yet. The next engineering phase is to port the missing route families behind portable storage and provider interfaces, then add route-level tests against the production request/response contracts. A green syntax/smoke workflow only proves that the limited Node server starts and responds; it does not prove feature parity or live provider correctness.

### Vercel runtime configuration check

The Vercel entry point is `api/index.js`, which exports the existing request handler and disables automatic body parsing. The current Hobby documentation lists a 300-second maximum for Node.js Functions with Fluid Compute, matching the current function configuration. This remains a request-scoped serverless runtime, not a persistent Node process.


## Full route-handler portability pass — 2026-12-03

The independent Node server now invokes the same shared request handler used by the Cloudflare Worker. This avoids maintaining a second, incomplete copy of the application routes and preserves the existing request/response contracts while the runtime bindings are replaced.

### Route families now routed through the shared handler

- Full conversation history read/write and trash synchronization.
- Provider discovery, free OpenRouter model discovery, Manus/Gemini/OpenRouter tasks, attachments, ZIP text extraction, task messages and result retrieval.
- Image generation/editing, image quota and image retrieval.
- Agnes video creation/status/playback and signed Manus video playback.
- APK build dispatch/status/download and GitHub Actions bridge task, inbox, file and build callbacks.
- Usage counters, idempotency inspection/replay, monitoring events and connectivity diagnostics.
- The existing RTL frontend, security headers, authentication, rate limiting, request validation and media range responses.

### Cloudflare binding replacements

- `SYNORA_HISTORY` is implemented as a PostgreSQL-backed KV-compatible adapter. Text and metadata live in PostgreSQL; binary values use the configured S3-compatible bucket when available, otherwise PostgreSQL BYTEA is used.
- `SYNORA_IDEMPOTENCY` is implemented with PostgreSQL transactions and advisory locks, including usage counters and daily image quota.
- `SYNORA_RATE_LIMITER` is implemented as a PostgreSQL fixed-window limiter.
- `AI.run` is bridged to the Cloudflare Workers AI REST API. This keeps the current FLUX generation/edit models working, but image generation/editing still requires optional Cloudflare AI account credentials. The website, Node API, task routing, history and primary storage do not run on Cloudflare.
- Video generation continues to use the existing Agnes API integration; APK building and bridge callbacks continue to use GitHub Actions.

### Independent runtime environment variables

Required for the full API:
- `DATABASE_URL`
- `SYNORA_API_TOKEN` (new independent token; do not reuse the production secret)

Provider integrations, when enabled:
- `MANUS_API_KEY`
- `GEMINI_API_KEY`
- `OPENROUTER_API_KEY`
- `AGNES_API_KEY` for video generation
- `GITHUB_ACTIONS_TOKEN` for APK builds and GitHub bridge operations
- `BRIDGE_API_SECRET` for the private bridge endpoints

Optional S3-compatible object storage:
- `S3_ENDPOINT`
- `S3_BUCKET`
- `S3_ACCESS_KEY_ID`
- `S3_SECRET_ACCESS_KEY`
- `S3_REGION` (defaults to `auto`)
- `S3_FORCE_PATH_STYLE` (defaults to `true`)

Optional image/edit engine bridge:
- `CF_ACCOUNT_ID`
- `CF_API_TOKEN`

Operational settings:
- `SYNORA_RATE_LIMIT_MAX` (requests per minute per limiter key; defaults to 100)
- `PGPOOL_MAX` (defaults to 8)
- `PGSSLMODE=disable` only for a trusted local PostgreSQL connection; otherwise TLS verification is used with the provider's standard hosted-database configuration.

### Validation status

- The shared-handler migration is committed only to `synora-independent-hosting`.
- The production branch and production Worker were not changed.
- CI is being used to verify package installation, syntax, server startup, frontend delivery and unauthenticated API rejection.
- Live database, S3, provider, image/video, GitHub Actions and APK workflows still require independent-host credentials and end-to-end testing. No real provider requests or paid model calls have been made by this code change.
- Do not cut over or treat the independent deployment as production-ready until `/ready` succeeds and each configured integration has been checked.


## Hosting-size gate before deployment

The first Vercel + Neon proposal is only a validation target, not yet approved as the full production host. SYNORA accepts uploads up to 20 MB and can return APK/video media larger than ordinary API payloads.

Vercel documents a 4.5 MB default request/response payload limit. A 20 MiB request-body public beta was announced on 2026-11-20 and requires `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1` plus Performance 4 GB memory; this must be verified against the actual project plan before relying on it. Large response delivery should use streaming or direct object-storage URLs, not buffer a media file inside a function response.

Therefore:
- Do not deploy the full app to Vercel and assume 20 MB upload/APK download parity automatically.
- Prefer S3-compatible object storage for uploads, images, video artifacts, build sources and APK delivery.
- If the selected host cannot accept the current 20 MB request limit, add direct-to-object-storage upload flow or select a Node host with suitable streaming limits before enabling those UI actions.
- The current PostgreSQL BYTEA fallback is a compatibility fallback for small deployments/tests, not the preferred long-term media store.
- The independent runtime remains in test status until these host-level limits and direct media paths are verified.
