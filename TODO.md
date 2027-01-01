- Add a "load" command that runs when registered
- WebSocket support.
    - Reconnect with jitter, based on https://github.com/bigskysoftware/htmx/blob/four/src/ext/hx-ws.js
    -

- SSE probably needs reconnection loops https://github.com/bigskysoftware/htmx/blob/four/src/ext/hx-sse.js

Done

- "GET /ping into #response" should check for an element with the ID "response", and place it there, default innerHTML. This overrides the
- "POST /submit include #option" finds a element with ID "option" and adds all to request
- "POST /submit json" where an included element is a file should be a warning
- If zero elements are fx-parsed, print a warning to console
- fx.includeHeader() for tokens etc
- "close" local command
- SSE: Every response is a replacement
