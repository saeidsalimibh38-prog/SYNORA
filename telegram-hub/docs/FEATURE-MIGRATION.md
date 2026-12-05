# Legacy capability migration map

This document selects reusable behavior from the previous SYNORA project. It is not a plan to copy the old architecture.

| Capability from previous work | v1 decision | Destination |
|---|---|---|
| Manus task create/continue/messages/result | Keep behind one provider adapter; remove GitHub Issue as user-facing workflow | `src/providers/manus/` |
| Coordinator and execution planning | Keep the structured planning concept; simplify to one planner contract | `src/core/planner/` |
| Job lifecycle and stale-job recovery | Keep state machine and bounded recovery; one authoritative store | `src/core/jobs/` + `src/storage/` |
| Idempotency protection | Keep, redesign so failed downstream work is not marked permanently seen | `src/core/idempotency/` |
| Generic attachments and ZIP/TXT/JSON/LOG handling | Keep safe parsing and file-size limits; add explicit supported-type policy | `src/telegram/attachments/` |
| PDF and document intake | Keep only after adapter-specific contract tests; no unbounded file forwarding | `src/telegram/attachments/` |
| Image Studio / video generation | Keep as provider capabilities, not separate top-level apps in v1 | Provider capability registry |
| Result file delivery | Keep; one normalized delivery pipeline for text and files | `src/delivery/` |
| Monitoring and diagnostics | Keep safe status/error categories; do not expose secrets or full prompts | `src/observability/` |
| Web UI, mobile UI, APK build system | Do not port into Telegram-first v1 | Out of scope |
| Legacy Telegram Inbox → manual ChatGPT review → execution Issue | Do not port; it requires manual steps and split ownership | Replaced by direct job orchestration |
| Legacy production Worker bindings/secrets/webhooks | Do not copy or modify | Isolated deployment only |

## Migration rule

A capability is ported only when:
1. its behavior is understood,
2. it has a clear owner module,
3. it has deterministic tests,
4. it does not require legacy production resources, and
5. its failure/retry behavior is explicit.

No old branch is merged wholesale. No legacy Worker is renamed or deleted.
