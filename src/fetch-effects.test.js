import { test } from "node:test";
import { equal, notEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const source = readFileSync("./src/fetch-effects.js", "utf8");

function loadFx() {
    const document = /** @type {Document} */ (
        /** @type {unknown} */ ({
            readyState: "loading",
            addEventListener() {},
        })
    );
    const factory = new Function("document", `${source}\nreturn fx;`);
    return /** @type {typeof globalThis.fx} */ (factory(document));
}

function setupWindow(html = "") {
    const { window } = new JSDOM(html, {
        url: "http://fx.test/",
        runScripts: "outside-only",
    });
    window.eval(source);
    const fx = /** @type {typeof globalThis.fx} */ (window.fx);
    return { window, fx };
}

/**
 * @param {ReturnType<typeof setupWindow>["window"]} window
 */
function installMockWebSocket(window) {
    /** @type {MockSocket[]} */
    const sockets = [];

    class MockSocket extends window.EventTarget {
        /** @param {string} url */
        constructor(url) {
            super();
            this.url = url;
            this.readyState = 0;
            /** @type {string[]} */
            this.sent = [];
            sockets.push(this);
        }

        open() {
            this.readyState = 1;
            this.dispatchEvent(new window.Event("open"));
        }

        /** @param {string} data */
        send(data) {
            this.sent.push(data);
        }

        /** @param {string} data */
        receive(data) {
            this.dispatchEvent(new window.MessageEvent("message", { data }));
        }

        close() {
            if (this.readyState === 3) return;
            this.readyState = 3;
            this.dispatchEvent(new window.Event("close"));
        }

        fail() {
            this.readyState = 3;
            this.dispatchEvent(new window.Event("error"));
            this.dispatchEvent(new window.Event("close"));
        }
    }

    Object.assign(MockSocket, {
        CONNECTING: 0,
        OPEN: 1,
        CLOSING: 2,
        CLOSED: 3,
    });
    Object.defineProperty(window, "WebSocket", {
        value: MockSocket,
        configurable: true,
    });

    return { sockets };
}

/**
 * @param {string} fxString
 */
function setupForm(fxString) {
    const { window } = new JSDOM(
        `
    <form id="f" fx="${fxString}">
      <input name="title" value="milk & eggs">
      <button>Add</button>
    </form>
    <div id="result"></div>
  `,
        { url: "http://fx.test/", runScripts: "outside-only" },
    );

    /** @type {{ url: URL | RequestInfo, options?: RequestInit }[]} */
    const calls = [];
    window.fetch = /** @type {typeof fetch} */ (
        /** @unknown */ async (
            /** @type {URL | RequestInfo} */ url,
            /** @type {RequestInit | undefined} */ options,
        ) => {
            calls.push({ url, options });
            return /** @type {Response} */ ({
                status: 200,
                headers: new Headers(),
                text: async () => '<div id="result">saved</div>',
            });
        }
    );
    window.eval(source);
    window.fx.register(window.document);

    const form = /** @type {HTMLFormElement | null} */ (
        window.document.querySelector("form")
    );
    const button = /** @type {HTMLButtonElement | null} */ (
        window.document.querySelector("button")
    );
    const submit = () => {
        if (!form || !button) throw new Error("missing form/button");
        form.requestSubmit(button);
    };
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    return { window, calls, submit, settle };
}

test("GET form puts fields in the query string", async () => {
    const { window, calls, submit, settle } = setupForm("GET /todos");
    submit();
    await settle();

    equal(calls.length, 1);
    const call = calls[0];
    const url = call.url instanceof URL ? call.url : new URL(String(call.url));
    equal(url.searchParams.get("title"), "milk & eggs");
    equal(call.options?.body, undefined);
    const result = window.document.getElementById("result");
    equal(result?.textContent, "saved");
});

test("POST form sends a urlencoded body", async () => {
    const { calls, submit, settle } = setupForm("POST /todos");
    submit();
    await settle();

    const call = calls[0];
    const url = call.url instanceof URL ? call.url : new URL(String(call.url));
    equal(url.search, "");
    equal(call.options?.method, "POST");
    equal(call.options?.body?.toString(), "title=milk+%26+eggs");
});

test("POST form with json encodes the body as JSON", async () => {
    const { calls, submit, settle } = setupForm("POST /todos json");
    submit();
    await settle();

    const call = calls[0];
    const headers = new Headers(call.options?.headers);
    equal(headers.get("Content-Type"), "application/json");
    equal(call.options?.body, JSON.stringify({ title: "milk & eggs" }));
});

test("JSON form with a file input errors and returns null", async () => {
    const { window, calls, submit, settle } = setupForm("POST /todos json");
    window.document
        .querySelector("form")
        ?.insertAdjacentHTML("beforeend", `<input type="file" name="avatar">`);
    /** @type {string[]} */
    const errors = [];
    /** @type {(message: unknown) => number} */
    const capture = (message) => errors.push(String(message));
    window.console.error = /** @type {typeof console.error} */ (capture);
    submit();
    await settle();

    equal(calls.length, 0);
    equal(
        errors.some((error) => error.includes("avatar")),
        true,
    );
});

test("network errors are swapped into the target", async () => {
    const { window, submit, settle } = setupForm("GET /todos into #result");
    window.fetch = /** @type {typeof fetch} */ (
        /** @unknown */ async () => {
            throw new TypeError("Failed to fetch");
        }
    );
    /** @type {string[]} */
    const errors = [];
    /** @type {(message: unknown) => number} */
    const capture = (message) => errors.push(String(message));
    window.console.error = /** @type {typeof console.error} */ (capture);
    submit();
    await settle();

    equal(
        window.document.getElementById("result")?.textContent,
        "Failed to fetch",
    );
    equal(errors.length > 0, true);
});

test("a second submit is dropped while busy", async () => {
    const { calls, submit, settle } = setupForm("POST /todos");
    submit();
    submit();
    await settle();

    equal(calls.length, 1);
});

test("include #id adds fields from that element to the request", async () => {
    const { window, calls, submit, settle } = setupForm(
        "POST /todos include #option",
    );
    window.document.body.insertAdjacentHTML(
        "beforeend",
        `<div id="option"><input name="extra" value="yes"></div>`,
    );
    submit();
    await settle();

    const call = calls[0];
    equal(call.options?.body?.toString(), "title=milk+%26+eggs&extra=yes");
});

test("fx on input and textarea triggers after debounced input", async () => {
    for (const tag of ["input", "textarea"]) {
        const { window, fx } = setupWindow();
        equal(fx.options.onInputDebounceMs, 500);
        fx.options.onInputDebounceMs = 10;

        window.document.body.insertAdjacentHTML(
            "beforeend",
            `<${tag} name="q" fx="GET /search into #search-result"></${tag}>
             <div id="search-result"></div>`,
        );
        /** @type {{ url: URL | RequestInfo, options?: RequestInit }[]} */
        const calls = [];
        window.fetch = /** @type {typeof fetch} */ (
            /** @unknown */ async (
                /** @type {URL | RequestInfo} */ url,
                /** @type {RequestInit | undefined} */ options,
            ) => {
                calls.push({ url, options });
                return /** @type {Response} */ ({
                    status: 200,
                    headers: new Headers(),
                    text: async () => "<span>found</span>",
                });
            }
        );
        fx.register(window.document);

        const field = /** @type {HTMLInputElement | HTMLTextAreaElement} */ (
            window.document.querySelector(tag)
        );
        field.value = "m";
        field.dispatchEvent(new window.Event("input", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 5));
        field.value = "milk";
        field.dispatchEvent(new window.Event("input", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 30));

        equal(calls.length, 1);
        const url =
            calls[0].url instanceof URL
                ? calls[0].url
                : new URL(String(calls[0].url));
        equal(url.searchParams.get("q"), "milk");
        equal(
            window.document.getElementById("search-result")?.textContent,
            "found",
        );
    }
});

test("fx on checkbox triggers immediately on input", async () => {
    const { window, fx } = setupWindow();
    fx.options.onInputDebounceMs = 5000;
    window.document.body.insertAdjacentHTML(
        "beforeend",
        `<input type="checkbox" name="q" value="yes" fx="GET /search into #search-result">
         <div id="search-result"></div>`,
    );
    /** @type {{ url: URL | RequestInfo, options?: RequestInit }[]} */
    const calls = [];
    window.fetch = /** @type {typeof fetch} */ (
        /** @unknown */ async (
            /** @type {URL | RequestInfo} */ url,
            /** @type {RequestInit | undefined} */ options,
        ) => {
            calls.push({ url, options });
            return /** @type {Response} */ ({
                status: 200,
                headers: new Headers(),
                text: async () => "<span>found</span>",
            });
        }
    );
    fx.register(window.document);

    const checkbox = /** @type {HTMLInputElement} */ (
        window.document.querySelector('input[type="checkbox"]')
    );
    checkbox.checked = true;
    checkbox.dispatchEvent(new window.Event("input", { bubbles: true }));
    await new Promise((resolve) => setImmediate(resolve));

    equal(calls.length, 1);
    const url =
        calls[0].url instanceof URL
            ? calls[0].url
            : new URL(String(calls[0].url));
    equal(url.searchParams.get("q"), "yes");
});

test("fx on select triggers immediately on change", async () => {
    const { window, fx } = setupWindow();
    window.document.body.insertAdjacentHTML(
        "beforeend",
        `<select name="q" fx="GET /search into #search-result">
             <option value="m">m</option>
             <option value="milk">milk</option>
         </select>
         <div id="search-result"></div>`,
    );
    /** @type {{ url: URL | RequestInfo, options?: RequestInit }[]} */
    const calls = [];
    window.fetch = /** @type {typeof fetch} */ (
        /** @unknown */ async (
            /** @type {URL | RequestInfo} */ url,
            /** @type {RequestInit | undefined} */ options,
        ) => {
            calls.push({ url, options });
            return /** @type {Response} */ ({
                status: 200,
                headers: new Headers(),
                text: async () => "<span>found</span>",
            });
        }
    );
    fx.register(window.document);

    const select = /** @type {HTMLSelectElement} */ (
        window.document.querySelector("select")
    );
    const settle = () => new Promise((resolve) => setImmediate(resolve));

    select.value = "m";
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
    await settle();
    equal(calls.length, 1);
    const firstUrl =
        calls[0].url instanceof URL
            ? calls[0].url
            : new URL(String(calls[0].url));
    equal(firstUrl.searchParams.get("q"), "m");

    select.value = "milk";
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
    await settle();
    equal(calls.length, 2);
    const secondUrl =
        calls[1].url instanceof URL
            ? calls[1].url
            : new URL(String(calls[1].url));
    equal(secondUrl.searchParams.get("q"), "milk");
});

test("submit command submits the parent form after debounced input", async () => {
    const { window, fx } = setupWindow(`
        <form fx="POST /submit into #result">
            <input name="title" value="a" fx="submit">
            <select name="choice" fx="submit">
                <option value="one">one</option>
                <option value="two">two</option>
            </select>
        </form>
        <div id="result"></div>
    `);
    fx.options.onInputDebounceMs = 10;

    /** @type {{ url: URL | RequestInfo, options?: RequestInit }[]} */
    const calls = [];
    window.fetch = /** @type {typeof fetch} */ (
        /** @unknown */ async (
            /** @type {URL | RequestInfo} */ url,
            /** @type {RequestInit | undefined} */ options,
        ) => {
            calls.push({ url, options });
            return /** @type {Response} */ ({
                status: 200,
                headers: new Headers(),
                text: async () => "<span>submitted</span>",
            });
        }
    );
    fx.register(window.document);

    const input = /** @type {HTMLInputElement} */ (
        window.document.querySelector("input")
    );
    input.value = "milk";
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 30));

    equal(calls.length, 1);
    equal(calls[0].options?.body?.toString(), "title=milk&choice=one");
    equal(window.document.getElementById("result")?.textContent, "submitted");

    const select = /** @type {HTMLSelectElement} */ (
        window.document.querySelector("select")
    );
    select.value = "two";
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
    await new Promise((resolve) => setImmediate(resolve));

    equal(calls.length, 2);
    equal(calls[1].options?.body?.toString(), "title=milk&choice=two");
});

test("into #id swaps response into that element using innerHTML", async () => {
    const { window } = setupWindow();
    const button = window.document.createElement("button");
    button.setAttribute("fx", "GET /ping into #response");
    button.textContent = "Ping";
    window.document.body.append(button);
    window.document.body.insertAdjacentHTML(
        "beforeend",
        `<div id="response">old</div>`,
    );

    window.fetch = /** @type {typeof fetch} */ (
        /** @unknown */ async () =>
            /** @type {Response} */ ({
                status: 200,
                headers: new Headers(),
                text: async () => "<p>pong</p>",
            })
    );
    window.fx.register(window.document);
    button.click();
    await new Promise((resolve) => setImmediate(resolve));

    equal(window.document.getElementById("response")?.innerHTML, "<p>pong</p>");
});

test("spinner template is shown in the target while a request is in flight", async () => {
    const { window } = setupWindow(`
        <button id="go" fx="GET /slow into #result spinner #spinner">Go</button>
        <div id="result">old</div>
        <template id="spinner"><p>Loading...</p></template>
    `);
    /** @type {((response: Response) => void) | undefined} */
    let resolveFetch;
    window.fetch = /** @type {typeof fetch} */ (
        /** @unknown */ () =>
            new Promise((resolve) => {
                resolveFetch = resolve;
            })
    );
    window.fx.register(window.document);

    const button = /** @type {HTMLButtonElement} */ (
        window.document.getElementById("go")
    );
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    button.click();
    await settle();

    const result = window.document.getElementById("result");
    equal(result?.textContent, "Loading...");

    resolveFetch?.(
        /** @type {Response} */ ({
            status: 200,
            headers: new Headers(),
            text: async () => "<span>loaded</span>",
        }),
    );
    await settle();
    await settle();

    equal(result?.textContent, "loaded");
    equal(
        window.document.querySelector("template#spinner")?.innerHTML,
        "<p>Loading...</p>",
    );
});

test("spinner is removed when a 204 response does not swap", async () => {
    const { window } = setupWindow(`
        <button id="go" fx="GET /slow into #result spinner #spinner">Go</button>
        <div id="result">old</div>
        <template id="spinner"><p>Loading...</p></template>
    `);
    window.fetch = /** @type {typeof fetch} */ (
        /** @unknown */ async () =>
            /** @type {Response} */ ({
                status: 204,
                headers: new Headers(),
                text: async () => "",
            })
    );
    window.fx.register(window.document);

    const button = /** @type {HTMLButtonElement} */ (
        window.document.getElementById("go")
    );
    button.click();
    await new Promise((resolve) => setImmediate(resolve));

    equal(window.document.getElementById("result")?.textContent, "old");
});

test("cancel command aborts in-flight requests for the enclosing form", async () => {
    const { window } = setupWindow(`
        <form id="f" fx="GET /slow into #result spinner #spinner">
            <button id="go" type="submit">Go</button>
            <button id="cancel" type="button" fx="cancel">Cancel</button>
        </form>
        <div id="result">old</div>
        <template id="spinner"><p>Loading...</p></template>
    `);
    /** @type {AbortSignal | undefined} */
    let signal;
    /** @type {string[]} */
    const errors = [];
    /** @type {(message: unknown) => number} */
    const capture = (message) => errors.push(String(message));
    window.console.error = /** @type {typeof console.error} */ (capture);
    window.fetch = /** @type {typeof fetch} */ (
        /** @unknown */ (
            /** @type {URL | RequestInfo} */ _url,
            /** @type {RequestInit | undefined} */ options,
        ) => {
            signal = options?.signal ?? undefined;
            return new Promise((_resolve, reject) => {
                options?.signal?.addEventListener("abort", () => {
                    const error = new Error("Aborted");
                    error.name = "AbortError";
                    reject(error);
                });
            });
        }
    );
    window.fx.register(window.document);

    const form = /** @type {HTMLFormElement} */ (
        window.document.getElementById("f")
    );
    const result = window.document.getElementById("result");
    const settle = () => new Promise((resolve) => setImmediate(resolve));

    form.requestSubmit();
    await settle();
    equal(result?.textContent, "Loading...");
    equal(signal?.aborted, false);

    const cancel = /** @type {HTMLButtonElement} */ (
        window.document.getElementById("cancel")
    );
    cancel.click();
    await settle();
    await settle();

    equal(signal?.aborted, true);
    equal(result?.textContent, "old");
    equal(errors.length, 0);
});

test("cancel command stops an SSE stream", async () => {
    const { window } = setupWindow(`
        <form id="f" fx="GET /events into #stream-result">
            <button type="submit">Start</button>
            <button id="cancel" type="button" fx="cancel">Cancel</button>
        </form>
        <div id="stream-result">old</div>
    `);
    /** @type {ReadableStreamDefaultController<Uint8Array> | undefined} */
    let controller;
    let cancelled = false;
    const stream = new ReadableStream({
        start(c) {
            controller = c;
        },
        cancel() {
            cancelled = true;
        },
    });
    window.fetch = /** @type {typeof fetch} */ (
        /** @unknown */ async () =>
            /** @type {Response} */ ({
                status: 200,
                headers: new Headers({
                    "Content-Type": "text/event-stream; charset=utf-8",
                }),
                body: stream,
                text: async () => "",
            })
    );
    window.fx.register(window.document);

    const form = /** @type {HTMLFormElement} */ (
        window.document.getElementById("f")
    );
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    const encoder = new TextEncoder();
    form.requestSubmit();
    await settle();

    controller?.enqueue(encoder.encode("data: <p>first</p>\n\n"));
    await settle();
    const target = window.document.getElementById("stream-result");
    equal(target?.innerHTML, "<p>first</p>");

    const cancel = /** @type {HTMLButtonElement} */ (
        window.document.getElementById("cancel")
    );
    cancel.click();
    await settle();
    await settle();

    equal(cancelled, true);
    equal(target?.innerHTML, "<p>first</p>");
});

test("Server Sent Events replace the target on every message", async () => {
    const { window } = setupWindow();
    const button = window.document.createElement("button");
    button.setAttribute("fx", "GET /events into #stream-result");
    window.document.body.append(button);
    window.document.body.insertAdjacentHTML(
        "beforeend",
        `<div id="stream-result">old</div>`,
    );

    /** @type {ReadableStreamDefaultController<Uint8Array> | undefined} */
    let controller;
    const stream = new ReadableStream({
        start(c) {
            controller = c;
        },
    });
    window.fetch = /** @type {typeof fetch} */ (
        /** @unknown */ async () =>
            /** @type {Response} */ ({
                status: 200,
                headers: new Headers({
                    "Content-Type": "text/event-stream; charset=utf-8",
                }),
                body: stream,
                text: async () => "",
            })
    );
    window.fx.register(window.document);

    const settle = () => new Promise((resolve) => setImmediate(resolve));
    const encoder = new TextEncoder();
    button.click();
    await settle();

    controller?.enqueue(encoder.encode("data: <p>first</p>\n\n"));
    await settle();
    const target = window.document.getElementById("stream-result");
    equal(target?.innerHTML, "<p>first</p>");

    controller?.enqueue(encoder.encode("data: <p>second</p>\n\n"));
    await settle();
    equal(target?.innerHTML, "<p>second</p>");
});

test("SSE reconnects immediately once, then waits options.sseReconnectOptions.delayMs", async () => {
    const { window, fx } = setupWindow(`
        <form id="f" fx="GET /events into #stream-result">
            <button type="submit">Start</button>
            <button id="cancel" type="button" fx="cancel">Stop</button>
        </form>
        <div id="stream-result">old</div>
    `);
    fx.options.sseReconnect.jitter = 0;
    fx.options.sseReconnect.delayMs = 30;
    let calls = 0;
    /** @type {ReadableStreamDefaultController<Uint8Array>[]} */
    const controllers = [];
    window.fetch = /** @type {typeof fetch} */ (
        /** @unknown */ async () => {
            calls++;
            /** @type {ReadableStreamDefaultController<Uint8Array> | undefined} */
            let controller;
            const stream = new ReadableStream({
                start(c) {
                    controller = c;
                },
            });
            if (controller) controllers.push(controller);
            return /** @type {Response} */ ({
                status: 200,
                headers: new Headers({
                    "Content-Type": "text/event-stream; charset=utf-8",
                }),
                body: stream,
                text: async () => "",
            });
        }
    );
    window.fx.register(window.document);

    const form = /** @type {HTMLFormElement} */ (
        window.document.getElementById("f")
    );
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    form.requestSubmit();
    await settle();
    equal(calls, 1);

    controllers[0]?.close();
    await settle();
    await settle();
    equal(calls, 2);

    controllers[1]?.close();
    await settle();
    await settle();
    equal(calls, 2);

    await new Promise((resolve) => setTimeout(resolve, 50));
    await settle();
    equal(calls, 3);

    const cancel = /** @type {HTMLButtonElement} */ (
        window.document.getElementById("cancel")
    );
    cancel.click();
    await settle();
});

test("socket form sends JSON messages and swaps incoming messages", () => {
    const { window, fx } = setupWindow();
    const { sockets } = installMockWebSocket(window);
    window.document.body.insertAdjacentHTML(
        "beforeend",
        `
        <form id="f" fx="GET /ws socket into #stream-result">
            <input name="title" value="milk & eggs">
            <button type="submit">Send</button>
        </form>
        <div id="stream-result">old</div>
        `,
    );
    fx.register(window.document);

    equal(sockets.length, 1);
    equal(sockets[0].url, "ws://fx.test/ws");
    sockets[0].open();

    const form = /** @type {HTMLFormElement} */ (
        window.document.getElementById("f")
    );
    form.requestSubmit();

    equal(sockets[0].sent.length, 1);
    equal(sockets[0].sent[0], JSON.stringify({ title: "milk & eggs" }));

    sockets[0].receive("<p>hello</p>");
    equal(
        window.document.getElementById("stream-result")?.innerHTML,
        "<p>hello</p>",
    );
});

test("socket reconnects immediately once, then waits options.wsReconnect.delayMs", async () => {
    const { window, fx } = setupWindow();
    const { sockets } = installMockWebSocket(window);
    fx.options.wsReconnect.jitter = 0;
    fx.options.wsReconnect.delayMs = 30;
    window.document.body.insertAdjacentHTML(
        "beforeend",
        `
        <form id="f" fx="GET /ws socket into #stream-result">
            <button type="submit">Send</button>
            <button id="cancel" type="button" fx="cancel">Cancel</button>
        </form>
        <div id="stream-result">old</div>
        `,
    );
    fx.register(window.document);
    const settle = () => new Promise((resolve) => setImmediate(resolve));

    equal(sockets.length, 1);
    sockets[0].open();

    sockets[0].close();
    await settle();
    await settle();
    equal(sockets.length, 2);

    sockets[1].open();
    sockets[1].close();
    await settle();
    await settle();
    equal(sockets.length, 2);

    await new Promise((resolve) => setTimeout(resolve, 50));
    await settle();
    equal(sockets.length, 3);

    const cancel = /** @type {HTMLButtonElement} */ (
        window.document.getElementById("cancel")
    );
    cancel.click();
    await settle();
    await settle();
    equal(sockets[2].readyState, 3);
    equal(sockets.length, 3);
});

test("SSE reconnect errors display the message and attempt count", async () => {
    const { window, fx } = setupWindow(`
        <form id="f" fx="GET /events into #stream-result">
            <button type="submit">Start</button>
            <button id="cancel" type="button" fx="cancel">Stop</button>
        </form>
        <div id="stream-result">old</div>
    `);
    fx.options.sseReconnect.jitter = 0;
    fx.options.sseReconnect.delayMs = 30;
    /** @type {string[]} */
    const errors = [];
    /** @type {(message: unknown) => number} */
    const capture = (message) => errors.push(String(message));
    window.console.error = /** @type {typeof console.error} */ (capture);

    let calls = 0;
    /** @type {ReadableStreamDefaultController<Uint8Array> | undefined} */
    let controller;
    window.fetch = /** @type {typeof fetch} */ (
        /** @unknown */ async () => {
            calls++;
            if (calls > 1) throw new Error("connection down");
            const stream = new ReadableStream({
                start(c) {
                    controller = c;
                },
            });
            return /** @type {Response} */ ({
                status: 200,
                headers: new Headers({
                    "Content-Type": "text/event-stream; charset=utf-8",
                }),
                body: stream,
                text: async () => "",
            });
        }
    );
    window.fx.register(window.document);

    const form = /** @type {HTMLFormElement} */ (
        window.document.getElementById("f")
    );
    const target = window.document.getElementById("stream-result");
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    form.requestSubmit();
    await settle();

    controller?.close();
    await settle();
    await settle();
    equal(calls, 2);
    equal(target?.textContent?.includes("connection down"), true);
    equal(target?.textContent?.includes("1"), true);

    await new Promise((resolve) => setTimeout(resolve, 50));
    await settle();
    equal(calls, 3);
    equal(target?.textContent?.includes("connection down"), true);
    equal(target?.textContent?.includes("2"), true);

    const cancel = /** @type {HTMLButtonElement} */ (
        window.document.getElementById("cancel")
    );
    cancel.click();
    await settle();
    equal(errors.length > 0, true);
});

test("after load triggers the request when registered", async () => {
    const { window } = setupWindow();
    window.document.body.insertAdjacentHTML(
        "beforeend",
        `<button id="auto" fx="GET /auto into #result after load">Auto</button>
         <div id="result"></div>`,
    );
    /** @type {{ url: URL | RequestInfo, options?: RequestInit }[]} */
    const calls = [];
    window.fetch = /** @type {typeof fetch} */ (
        /** @unknown */ async (
            /** @type {URL | RequestInfo} */ url,
            /** @type {RequestInit | undefined} */ options,
        ) => {
            calls.push({ url, options });
            return /** @type {Response} */ ({
                status: 200,
                headers: new Headers(),
                text: async () => "<span>loaded</span>",
            });
        }
    );
    window.fx.register(window.document);
    await new Promise((resolve) => setImmediate(resolve));

    equal(calls.length, 1);
    const url =
        calls[0].url instanceof URL
            ? calls[0].url
            : new URL(String(calls[0].url));
    equal(url.pathname, "/auto");
    equal(window.document.getElementById("result")?.textContent, "loaded");
});

test("FX-Trigger triggers the element matching the ID", async () => {
    const { window } = setupWindow(`
        <button id="go" fx="GET /start into #result">Go</button>
        <div id="result"></div>
        <button id="follow" fx="GET /follow into #result">Follow</button>
    `);
    /** @type {{ url: URL | RequestInfo, options?: RequestInit }[]} */
    const calls = [];
    window.fetch = /** @type {typeof fetch} */ (
        /** @unknown */ async (
            /** @type {URL | RequestInfo} */ url,
            /** @type {RequestInit | undefined} */ options,
        ) => {
            calls.push({ url, options });
            const target = url instanceof URL ? url : new URL(String(url));
            if (target.pathname === "/start") {
                return /** @type {Response} */ ({
                    status: 200,
                    headers: new Headers({ "FX-Trigger": "#follow" }),
                    text: async () => "",
                });
            }
            return /** @type {Response} */ ({
                status: 200,
                headers: new Headers(),
                text: async () => "<span>triggered</span>",
            });
        }
    );
    window.fx.register(window.document);

    const go = /** @type {HTMLButtonElement} */ (
        window.document.getElementById("go")
    );
    go.click();
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    equal(calls.length, 2);
    const second = calls[1].url;
    const secondUrl = second instanceof URL ? second : new URL(String(second));
    equal(secondUrl.pathname, "/follow");
    equal(window.document.getElementById("result")?.textContent, "triggered");
});

test("FX-Trigger logs an error when the ID is missing", async () => {
    const { window } = setupWindow(`
        <button id="go" fx="GET /start">Go</button>
    `);
    window.fetch = /** @type {typeof fetch} */ (
        /** @unknown */ async () =>
            /** @type {Response} */ ({
                status: 200,
                headers: new Headers({ "FX-Trigger": "#missing" }),
                text: async () => "",
            })
    );
    /** @type {string[]} */
    const errors = [];
    /** @type {(message: unknown) => number} */
    const capture = (message) => errors.push(String(message));
    window.console.error = /** @type {typeof console.error} */ (capture);
    window.fx.register(window.document);

    const go = /** @type {HTMLButtonElement} */ (
        window.document.getElementById("go")
    );
    go.click();
    await new Promise((resolve) => setImmediate(resolve));

    equal(
        errors.some((error) => error.includes("missing")),
        true,
    );
});

test("JSON request errors and returns null when a file is included", async () => {
    const { window, calls, submit, settle } = setupForm(
        "POST /todos include #option json",
    );
    window.document.body.insertAdjacentHTML(
        "beforeend",
        `<div id="option"><input type="file" name="upload"></div>`,
    );
    const fileInput = /** @type {HTMLInputElement} */ (
        window.document.querySelector('input[type="file"]')
    );
    Object.defineProperty(fileInput, "files", {
        value: [new window.File(["data"], "test.txt")],
    });
    /** @type {string[]} */
    const errors = [];
    /** @type {(message: unknown) => number} */
    const capture = (message) => errors.push(String(message));
    window.console.error = /** @type {typeof console.error} */ (capture);
    submit();
    await settle();

    equal(calls.length, 0);
    equal(
        errors.some((error) => error.includes("upload")),
        true,
    );
});

test("includeHeader adds headers to every request", async () => {
    const { window, calls, submit, settle } = setupForm("POST /todos");
    window.fx.includeHeader("RequestVerificationToken", "secret");
    submit();
    await settle();

    const headers = new Headers(calls[0].options?.headers);
    equal(headers.get("FX-Request"), "true");
    equal(headers.get("RequestVerificationToken"), "secret");
});

test("parse into and include options", () => {
    const fx = loadFx();
    const action = fx._internal.parse(
        "POST /submit into #response outerHTML include #option json",
    );
    notEqual(action, null);
    equal(action?.intoID, "response");
    equal(action?.swapStyle, "outerHTML");
    equal(action?.includeFrom[0], "option");
    equal(action?.jsonEncode, true);
});

test("parse spinner option", () => {
    const fx = loadFx();
    const action = fx._internal.parse(
        "GET /slow into #result spinner #spinner",
    );
    notEqual(action, null);
    equal(action?.intoID, "result");
    equal(action?.spinnerID, "spinner");
});

test("parse simple 'close' command", () => {
    const fx = loadFx();
    const action = fx._internal.parse("close");
    notEqual(action, null);
});

test("parse simple 'cancel' command", () => {
    const fx = loadFx();
    const action = fx._internal.parse("cancel");
    notEqual(action, null);
    equal(action?.actionType, "local");
    equal(action?.command, "cancel");
});

test("close command closes the enclosing dialog", () => {
    const { window, fx } = setupWindow(`
        <dialog id="modal">
            <button id="close" fx="close">Close</button>
        </dialog>
    `);
    const dialog = /** @type {HTMLDialogElement} */ (
        window.document.getElementById("modal")
    );
    dialog.setAttribute("open", "");
    fx.register(window.document);

    const button = /** @type {HTMLButtonElement} */ (
        window.document.getElementById("close")
    );
    button.click();

    equal(dialog.hasAttribute("open"), false);
});
