# Synora Calculator

A dependency-free, responsive web calculator experiment. It is intentionally isolated under `experiments/calculator/` and does not change the SYNORA production application.

## Features

- Addition, subtraction, multiplication, and division.
- Percentage conversion, clear, backspace, decimal input, and divide-by-zero handling.
- Mouse/touch controls plus keyboard shortcuts.
- The selected arithmetic operator stays highlighted and exposes its state to assistive technology.
- Responsive layout with accessible labels, focus states, and live display updates.

## Run locally

No build step or package installation is required. Serve this directory with any static HTTP server, for example:

```bash
cd experiments/calculator
python3 -m http.server 8080
```

Open `http://localhost:8080` in a browser. ES modules are used, so opening `index.html` directly via `file://` may be blocked by browser module security; use a local server instead.

## Test

From this directory:

```bash
npm test
```

The test suite uses Node's built-in test runner and has no external dependencies.
