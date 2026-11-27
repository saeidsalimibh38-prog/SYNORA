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

## Principles

- **Provider-independent:** Manus is the first planned integration, not the only one.
- **Secure by default:** API keys stay on the server and are never committed to Git.
- **User-controlled:** the user remains in control of task submission and consequential actions.
- **Traceable:** task status, outputs, and review notes should be easy to follow.
- **Incremental:** build a small reliable foundation before advanced features.

## Project status

Early foundation. Verify the current Manus API contract before implementation.

## Security

Never place real API keys, passwords, access tokens, or private credentials in source files, issues, logs, or chat messages. Use deployment secrets or environment variables. See `.env.example` for variable names only.
