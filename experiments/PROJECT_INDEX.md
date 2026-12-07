# SYNORA Project Index

This file is the concise registry for independent projects in this workspace. Detailed state belongs in each project's `SYNORA_PROJECT.json`.

| Project | Path | Status | Notes |
|---|---|---|---|
| Calculator experiment | `experiments/calculator/` | `completed` | Standalone responsive calculator with decimal/negative input, expression/result display, divide-by-zero handling, and passing Node/browser checks. |
| ماشین‌حساب هوشمند | `experiments/smart-calculator/` | `completed` | Dependency-free responsive calculator with Persian UI, decimal/negative input, keyboard support, error handling, and passing Node unit tests. |

## Registry rules

- Add a row only after the project folder and its manifest are committed to `synora-workspace`.
- Use the exact project slug and repository-relative path.
- Update the row when project status changes; keep test details and artifacts in the project manifest.
- Do not infer persistence from a Manus completion message or a local filesystem path.

## Unverified reports

- `experiments/mini-calculator/`: a completion report referenced this path and commit prefix `1d98185`, but the path and manifest were not found on `synora-workspace` during the registry setup. It is not registered as a persisted project. Reconcile the branch/commit before treating it as available.

| برای آزمایش تحویل فایل در SYNORA یک فایل ZIP واقعی بساز و به‌عنوان پیو | `experiments/synora-zip/` | `needs_verification` | Manus task QgRp2wuAN38av58tq7XstH deliverables archived. |

| یک آزمایش واقعی تحویل فایل برای SYNORA انجام بده. سه فایل مستقل و معتب | `experiments/synora/` | `needs_verification` | Manus task ZqJYZ6tQEFSxkcVfc4dyAj deliverables archived. |

| یک پروژه ساده بساز: یک فایل ZIP معتبر شامل README.txt و test.json ایجا | `experiments/zip-readme-txt-test-json/` | `needs_verification` | Manus task VQ9bV8QZMJ7JPifMpsAJrB deliverables archived. |
