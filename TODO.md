- Add a "load" command that runs when registered
- WebSocket support.
    - Reconnect with jitter, based on https://github.com/bigskysoftware/htmx/blob/four/src/ext/hx-ws.js
    -

- SSE probably needs reconnection loops https://github.com/bigskysoftware/htmx/blob/four/src/ext/hx-sse.js
- div, onload, demo should have different response times
- "on load", "on scroll", "on whatever"

Done

- "FX-Redirect"

- "GET /ping into #response" should check for an element with the ID "response", and place it there, default innerHTML. This overrides the
- "POST /submit include #option" finds a element with ID "option" and adds all to request
- "POST /submit json" where an included element is a file should be a warning
- If zero elements are fx-parsed, print a warning to console
- fx.includeHeader() for tokens etc
- "close" local command
- SSE: Every response is a replacement
- fx directly on input, textarea or select elements, auto-submit with debounce
- "submit"
    - single word fx command, like "close"
    - on interaction, submit the parent form, which has the actual command string
    - e.g. a form with a bunch of different inputs, automatically updating when any input changes
    - debounced for textual inputs
