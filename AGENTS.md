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
