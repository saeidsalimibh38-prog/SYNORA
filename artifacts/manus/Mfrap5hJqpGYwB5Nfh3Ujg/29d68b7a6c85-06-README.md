# Synora Calculator

A dependency-free, responsive web calculator built with standalone HTML, CSS, and modern JavaScript. It is isolated under `experiments/calculator/` and does not change the SYNORA production application.

## Features

- Addition, subtraction, multiplication, and division.
- Decimal input and explicit positive/negative sign toggle.
- Expression and result display, including the completed expression after `=`.
- Clear (`AC`), delete-last-digit (`⌫`), and equals controls.
- Graceful `Cannot divide by zero` handling without `Infinity` or `NaN`.
- Mouse/touch controls plus keyboard shortcuts: numbers, operators, `Enter`, `Backspace`, `Escape`, and `F9` for sign toggle.
- Responsive mobile-first layout with accessible labels and visible focus states.
- No external dependencies or build step.

## Run locally

Serve this directory with any static HTTP server:

```bash
cd experiments/calculator
python3 -m http.server 8080
```

Open `http://localhost:8080` in a modern browser. Serving over HTTP is recommended because the JavaScript is an ES module.

## Test

Run the Node unit tests:

```bash
npm test
```

Open `http://localhost:8080/test.html` for the lightweight browser test page. It exercises the same exported calculation helpers used by the application and reports a visible pass/fail summary.

## Project scope

This is a client-side experiment only. It has no backend, database, secret, deployment, or production configuration.
