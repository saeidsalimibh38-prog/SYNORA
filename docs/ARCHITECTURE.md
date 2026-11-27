# SYNORA — Initial Architecture

## Purpose

SYNORA coordinates multi-step work across AI providers. It must remain general-purpose and must not be coupled to one product or task category.

## Logical components

- **User interface:** receives requests and shows plans, progress, and results.
- **Orchestrator:** coordinates execution and maintains provider-neutral task records.
- **Provider adapters:** translate internal tasks into each provider's API format. Manus is the first planned adapter.
- **Task store:** tracks task identifiers, status, timestamps, messages, outputs, and review history.
- **Review loop:** lets ChatGPT assess returned work and prepare focused follow-ups when corrections are needed.
- **Secrets/configuration:** supplies credentials securely at runtime; secrets never belong in Git.

## High-level flow

User → ChatGPT planning → SYNORA orchestrator → provider adapter → AI provider → SYNORA result → ChatGPT review → accepted result or follow-up.

## Design rules

1. Keep provider-specific API details inside adapters.
2. Use a stable internal task model so providers can be added without redesigning the system.
3. Treat webhooks as notifications; verify task state with the provider when appropriate.
4. Preserve task history so review and correction steps remain traceable.
5. Require explicit user approval before consequential external actions or paid operations.
6. Never expose provider credentials to a browser or mobile client.

## Implementation sequence

1. Verify current Manus API v2 endpoints, authentication, request bodies, and response formats from official documentation.
2. Implement and test a minimal Manus adapter.
3. Add task creation, status retrieval, and result retrieval.
4. Add follow-up messages and review history.
5. Add a minimal interface and deployment configuration.
6. Add other providers after the core workflow is reliable.

## Open questions

- Which deployment environment will host the backend?
- Which ChatGPT integration mechanism will invoke SYNORA?
- Which Manus API operations and webhook event formats are currently supported?
