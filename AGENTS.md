# AGENTS.md

- `src/fetch-effects.js` is a dependency-free browser IIFE exposing global `fx`. Do not add imports/exports: tests load the raw source with `readFileSync` and `window.eval`.
- Code is JSDoc-typed plain JS checked with strict `checkJs`/`noEmit` (`pnpm tsc`). Keep typedefs and annotations accurate.
- Tests use `node:test` + JSDOM (`pnpm test`). Run `pnpm check` to run `pnpm tsc` then `pnpm test`.
- `fx="METHOD /url ..."` supports `into #id` (default `innerHTML`; `outerHTML` also supported), `include #id` (repeatable/multiple IDs), and `json`. Without `into`, response elements replace page elements with matching IDs.
- `fx.includeHeader(key, value)` sets global headers added to every fx request; `fx="close"` closes the enclosing dialog; `fx="submit"` submits the parent form (local command, with debounced input/textarea handling).
- Elements with `fx` trigger on submit (forms) or click; direct `<input>`/`<textarea>` `fx` triggers on debounced `input` using `fx.options.onInputDebounceMs` (default 500), except non-text inputs (checkbox/radio/file/buttons), while `<select>` triggers immediately on `change`.
- Demo: `pnpm demo` serves `demo/index.html` at `/` and `src/fetch-effects.js` at `/fetch-effects.js` via `demo/server.mjs`.
- In `demo/server.mjs`, add endpoints as exact `"METHOD /path"` cases in the `switch (methodPath)`; use the `html()` / `file()` response helpers. Keep `demo/index.html` in sync with demo endpoints.
- When completing a `TODO.md` item, keep it and move it under the `Done` heading; do not delete entries.
- When removing a feature, do not add a unit test asserting that the removed feature is gone.
