# SYNORA Workspace Rules

This repository uses one persistent project workspace branch:

- **Target branch:** `synora-workspace`
- **Project root:** `experiments/<project-name>/`

## Required workflow

1. Always work on the existing `synora-workspace` branch. Do not create a new branch for an ordinary project request.
2. Before editing, fetch the latest `synora-workspace` and inspect its current contents. Preserve all existing projects.
3. Put each independent project in its own descriptive folder under `experiments/`. Reuse an existing project folder only when the request is clearly an update to that project.
4. Commit and push completed work to `synora-workspace`.
5. Do not commit project work to `main`; do not merge branches or open/merge pull requests unless the user explicitly asks.
6. Do not deploy to Cloudflare, change production services, secrets, bindings, KV, Durable Objects, or webhook configuration unless the user explicitly authorizes that exact change.
7. Do not run overlapping write tasks against this branch. Finish one task's edits, tests, and push before starting another write task.
8. Run relevant tests and validation. Report the exact branch, commit SHA, changed paths, test results, and any artifact links. Never claim an artifact exists unless it was actually created and verified.

## Existing work

The calculator experiment already exists under `experiments/calculator/`. Keep it intact. New projects belong beside it, not inside it.

## Project memory and continuity

1. Treat `experiments/PROJECT_INDEX.md` as the workspace project registry. Read it before starting any request that may create, update, or continue a project.
2. Before deciding to create a new project, inspect the likely existing project folder, its README, its `SYNORA_PROJECT.json` manifest (if present), and recent Git history. Reuse an existing project only when the user's request clearly refers to it; otherwise create a separate descriptive folder.
3. Every project folder must contain a `SYNORA_PROJECT.json` manifest. Keep it factual and update it whenever project scope, status, latest commit, tests, or deliverables change.
4. Update `experiments/PROJECT_INDEX.md` in the same commit as the project changes. The index is a concise map; the project manifest is the detailed record.
5. A project may be marked `completed` only when its requested work is committed, relevant tests pass, and claimed deliverables are verified. Otherwise use `in_progress`, `blocked`, or `needs_verification`.
6. Record test commands and exact results. Never carry forward an old passing test result as if it were run during the current task.
7. Record artifact paths as repository-relative paths and include a verified flag. A local temporary path or an unverified download URL is not a delivered artifact.
8. Preserve project history. Do not overwrite another project’s manifest, delete old project folders, or silently repurpose an existing project.
9. Never put API keys, passwords, access tokens, private user data, or other secrets in project manifests, the project index, commit messages, or reports.
