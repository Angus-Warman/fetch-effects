## fetch-effects

You should use [htmx](https://four.htmx.org/) instead.

...

Still here?

Like htmx (which you should be using instead) this is a client library for interacting with a server. All server responses are expected to be HTML, in some form or another.

### Installation

`<script src="jsdelivr/fetch-effects.js"></script>`

or

`npm i whatever`

### Getting started

Given an endpoint "/ping" that returns some HTML, you could write the following:

```
<button fx="GET /ping into #result">Ping</button>
<div id="result"></div>
```

When the user clicks ping, it does... exactly what it says.

### Features

One attribute: `fx`. This is a command string that defines the behaviour. Supported terms:

- `GET /endpoint`
- The other HTTP verbs, including the weird ones
- `#id`, any string that starts with # is read as an ID, same as htmx
- `into #id` does an innerHTML swap
- `json` encodes form data as JSON. Using <input type=file> with `json` is an error
- `include #id` adds that element to the request data
- `after load` triggers the request when the element is registered
- `spinner #id` searches for a <template> with the matching ID, and loads it into the target while a request is running
- `socket` starts a WebSocket on page load, submitting data goes into the socket, messages from the socket are swapped into the target element

Out-of-band swaps: If the top-level server response has an ID, and the ID exists on the page, that element is replaced, outerHTML.

Response headers:

- `FX-Redirect`, changes the page by setting `location.href`
- `FX-Trigger`, header value is an `#id`. If that element has an `fx` attribute, trigger it

A modest JS API, accessed on the global "fx" object:

- `fx.includeHeader(key, value)`, adds that header to all requests, useful for anti-CSRF tokens etc.

### Error responses

Status codes 204 and 304 result in no-swap.

Every other request results in a swap. This includes all error responses, as well as network failures. Error responses are wrapped in <div class="error">

### Server-side

All fetch-effect requests have `FX-Request` header.

Server-sent events are streamed into the page, continuing to replace (by default) the initial swap target.

### Demo

Run "pnpm demo"
