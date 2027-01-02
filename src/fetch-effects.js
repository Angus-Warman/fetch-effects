// @ts-check

/** @typedef {'GET'|'HEAD'|'POST'|'PUT'|'DELETE'|'CONNECT'|'OPTIONS'|'TRACE'|'PATCH'|'QUERY'} HttpVerb */
/** @typedef {'none'|'local'|'fetch'} ActionType */
/** @typedef {'none'|'innerHTML'|'outerHTML'} SwapStyle */

/**
 * @typedef {Object} ReconnectOptions
 * @property {number} delayMs
 * @property {number} maxDelay
 * @property {number} jitter
 */

/**
 * @typedef {Object} FxAction
 * @property {ActionType} actionType
 * @property {SwapStyle} swapStyle
 * @property {string} command
 * @property {HttpVerb} method
 * @property {string} url
 * @property {boolean} jsonEncode
 * @property {string} intoID
 * @property {string} spinnerID
 * @property {string[]} includeFrom
 * @property {boolean} fireAfterLoad
 * @property {boolean} useSocket
 */

var fx = (() => {
    "use strict";

    const fxAttrSelector = "[fx]";

    /** @type {Record<string, string>} */
    const includedHeaders = {};

    /** @type {WeakMap<HTMLFormElement, Set<AbortController>>} */
    const activeRequestsByForm = new WeakMap();

    /**
     * Add a header to every fx request.
     * @param {string} key
     * @param {string} value
     */
    function includeHeader(key, value) {
        includedHeaders[key] = value;
    }

    /**
     * @param {HTMLElement} el
     * @returns {FxAction | null}
     */
    function parseAction(el) {
        const fxString = el.getAttribute("fx");

        if (!fxString) return null; // error?

        return parse(fxString);
    }

    /**
     * @param {string} part
     */
    function isCommand(part) {
        switch (part) {
            case "close":
            case "submit":
            case "cancel":
                return part;
        }

        return "";
    }

    /**
     *
     * @param {string} fxString
     * @returns {FxAction | null}
     */
    function parse(fxString) {
        /** @type {FxAction} */
        const action = {
            actionType: /** @type ActionType */ ("none"),
            swapStyle: /** @type SwapStyle */ ("none"),
            method: /** @type HttpVerb */ ("GET"),
            command: "",
            url: "",
            jsonEncode: false,
            intoID: "",
            spinnerID: "",
            includeFrom: [],
            fireAfterLoad: false,
            useSocket: false,
        };

        const parts = fxString.split(" ");

        if (parts.length < 1) {
            console.warn("fx: empty string");
            return null;
        }

        if (parts.length < 2) {
            const command = isCommand(parts[0]);
            if (command) {
                action.actionType = "local";
                action.command = command;
                return action;
            }
        }

        const method = parseMethod(parts[0].toUpperCase());
        const url = parts[1];

        if (!method || !url) {
            console.warn('fx: expected "METHOD /url"', fxString);
            return null;
        }

        action.actionType = "fetch";
        action.method = method;
        action.url = url;

        for (let i = 2; i < parts.length; i++) {
            const part = parts[i];
            const lower = part.toLowerCase();

            if (lower === "json") {
                action.jsonEncode = true;
            } else if (lower === "after") {
                const next = parts[++i]?.toLowerCase();
                if (next === "load") {
                    action.fireAfterLoad = true;
                } else {
                    console.warn('fx: expected "after load"', fxString);
                }
            } else if (lower === "innerhtml") {
                action.swapStyle = "innerHTML";
            } else if (lower === "outerhtml") {
                action.swapStyle = "outerHTML";
            } else if (lower === "into") {
                const target = parts[++i];
                if (target?.startsWith("#") && target.length > 1) {
                    action.intoID = target.slice(1);
                } else {
                    console.warn('fx: expected "into #id"', fxString);
                }
            } else if (lower === "spinner") {
                const target = parts[++i];
                if (target?.startsWith("#") && target.length > 1) {
                    action.spinnerID = target.slice(1);
                } else {
                    console.warn('fx: expected "spinner #id"', fxString);
                }
            } else if (lower === "include") {
                let found = false;
                while (
                    parts[i + 1]?.startsWith("#") &&
                    parts[i + 1].length > 1
                ) {
                    action.includeFrom.push(parts[++i].slice(1));
                    found = true;
                }
                if (!found)
                    console.warn('fx: expected "include #id"', fxString);
            } else if (lower == "socket") {
                action.useSocket = true;
                action.jsonEncode = true; // implicit
            }
        }

        if (action.intoID && action.swapStyle === "none") {
            action.swapStyle = "innerHTML";
        }

        return action;
    }

    /**
     * @param {string} part
     */
    function parseMethod(part) {
        switch (part) {
            case "GET":
            case "HEAD":
            case "POST":
            case "PUT":
            case "DELETE":
            case "CONNECT":
            case "OPTIONS":
            case "TRACE":
            case "PATCH":
            case "QUERY":
                return /** @type HttpVerb */ (part);
        }

        return null;
    }

    // Register root itself and any matching descendants
    /**
     * @param {Document | Element} root
     */
    function register(root) {
        const els = /** @type {HTMLElement[]} */ ([
            ...root.querySelectorAll(fxAttrSelector),
        ]);
        if (root instanceof Element && root.matches(fxAttrSelector)) {
            els.unshift(/** @type {HTMLElement} */ (root));
        }

        for (const el of els) {
            if (el.hasAttribute("fx-registered")) continue;
            el.setAttribute("fx-registered", "");

            const action = parseAction(el);

            if (!action) {
                continue;
            }

            if (action.useSocket) {
                registerSocket(el, action);
                continue;
            }

            registerElement(el, action);

            if (action.fireAfterLoad) {
                runAction(el, action);
            }
        }
    }

    /**
     * Convert an HTTP(S) or relative URL to a WebSocket URL.
     * @param {string} url
     * @returns {string}
     */
    function webSocketUrl(url) {
        const target = new URL(url, document.baseURI);
        if (target.protocol === "http:") target.protocol = "ws:";
        else if (target.protocol === "https:") target.protocol = "wss:";
        return target.toString();
    }

    /**
     * Collect form data for a socket message, including any `include #id`
     * sources, as a plain object ready for JSON encoding.
     * @param {HTMLElement} el
     * @param {FxAction} action
     * @returns {Record<string, string> | null}
     */
    function collectSocketData(el, action) {
        /** @type {FormData} */
        let data = new FormData();
        if (el instanceof HTMLFormElement) {
            data = new FormData(el);
        } else if (
            el instanceof HTMLInputElement ||
            el instanceof HTMLTextAreaElement ||
            el instanceof HTMLSelectElement
        ) {
            for (const [key, value] of collectData(el)) {
                data.append(key, value);
            }
        }

        for (const id of action.includeFrom) {
            const source = document.getElementById(id);
            if (!source) {
                console.warn(`fx: no element to include for #${id}`);
                continue;
            }
            for (const [key, value] of collectData(source)) {
                data.append(key, value);
            }
        }

        /** @type {Record<string, string>} */
        const body = {};
        for (const [key, value] of data) {
            if (typeof value === "string") {
                body[key] = value;
            } else {
                console.error(
                    `fx: cannot include file "${key}" in a JSON request`,
                );
                return null;
            }
        }
        return body;
    }

    /**
     * Open one WebSocket and resolve when it closes or the signal is aborted.
     * @param {string} url
     * @param {FxAction} action
     * @param {AbortSignal} signal
     * @param {number} reconnectAttempts
     * @param {(socket: WebSocket) => void} onOpen
     * @param {(data: unknown) => void} onMessage
     * @returns {Promise<void>}
     */
    function openSocket(
        url,
        action,
        signal,
        reconnectAttempts,
        onOpen,
        onMessage,
    ) {
        return new Promise((resolve) => {
            if (signal.aborted) {
                resolve();
                return;
            }

            /** @type {WebSocket} */
            let socket;
            try {
                socket = new WebSocket(url);
            } catch (error) {
                console.error("fx:", error);
                showReconnectError(
                    errorMessage(error),
                    Math.max(1, reconnectAttempts),
                    action,
                );
                resolve();
                return;
            }

            let finished = false;
            const finish = () => {
                if (finished) return;
                finished = true;
                signal.removeEventListener("abort", onAbort);
                resolve();
            };
            const onAbort = () => {
                try {
                    if (
                        socket.readyState === WebSocket.CONNECTING ||
                        socket.readyState === WebSocket.OPEN
                    ) {
                        socket.close();
                    }
                } catch {
                    // Socket may already be closed
                }
                finish();
            };
            signal.addEventListener("abort", onAbort, { once: true });

            socket.addEventListener("open", () => {
                if (signal.aborted) {
                    onAbort();
                    return;
                }
                onOpen(socket);
            });
            socket.addEventListener("message", (event) => {
                if (!signal.aborted) onMessage(event.data);
            });
            socket.addEventListener("error", () => {
                if (!signal.aborted) {
                    console.error("fx: WebSocket error");
                    showReconnectError(
                        "WebSocket error",
                        Math.max(1, reconnectAttempts),
                        action,
                    );
                }
            });
            socket.addEventListener("close", finish);
        });
    }

    /**
     * @param {HTMLElement} el
     * @param {FxAction} action
     */
    function registerSocket(el, action) {
        const url = webSocketUrl(action.url);
        const controller = new AbortController();
        const form = el instanceof HTMLFormElement ? el : el.closest("form");
        if (form) {
            let controllers = activeRequestsByForm.get(form);
            if (!controllers) {
                controllers = new Set();
                activeRequestsByForm.set(form, controllers);
            }
            controllers.add(controller);
        }

        /** @type {WebSocket | null} */
        let socket = null;
        /** @type {string[]} */
        const queue = [];

        const sendMessage = () => {
            const body = collectSocketData(el, action);
            if (!body) return;
            const message = JSON.stringify(body);
            if (socket && socket.readyState === WebSocket.OPEN) {
                socket.send(message);
            } else if (queue.length < 100) {
                queue.push(message);
            } else {
                console.warn("fx: WebSocket message queue is full");
            }
        };

        /** @type {ReturnType<typeof setTimeout> | undefined} */
        let timer;
        const debouncedSend = () => {
            clearTimeout(timer);
            timer = setTimeout(sendMessage, options.onInputDebounceMs);
        };
        const onTrigger = (/** @type {Event} */ event) => {
            event.preventDefault();
            sendMessage();
        };

        // NOTE: These trigger events must match registerElement() above.
        switch (el.tagName) {
            case "FORM":
                el.addEventListener("submit", onTrigger);
                break;
            case "BUTTON":
                el.addEventListener("click", onTrigger);
                break;
            case "INPUT":
                if (shouldDebounce(el)) {
                    el.addEventListener("input", debouncedSend);
                } else {
                    el.addEventListener("input", onTrigger);
                }
                break;
            case "TEXTAREA":
                el.addEventListener("input", debouncedSend);
                break;
            case "SELECT":
                el.addEventListener("change", onTrigger);
                break;
            default:
                break;
        }

        const onMessage = (/** @type {unknown} */ data) => {
            if (typeof data === "string") {
                swap(data, action);
            } else if (data instanceof Blob) {
                void data.text().then((text) => {
                    if (!controller.signal.aborted) swap(text, action);
                });
            } else if (data instanceof ArrayBuffer) {
                swap(new TextDecoder().decode(data), action);
            } else {
                swap(String(data), action);
            }
        };

        void (async () => {
            let reconnectAttempts = 0;
            try {
                while (!controller.signal.aborted) {
                    await openSocket(
                        url,
                        action,
                        controller.signal,
                        reconnectAttempts,
                        (nextSocket) => {
                            socket = nextSocket;
                            for (const message of queue.splice(0)) {
                                if (nextSocket.readyState === WebSocket.OPEN) {
                                    nextSocket.send(message);
                                } else {
                                    queue.push(message);
                                }
                            }
                        },
                        onMessage,
                    );

                    if (controller.signal.aborted) return;

                    await waitForReconnect(
                        options.wsReconnect,
                        reconnectAttempts,
                        controller.signal,
                    );
                    if (controller.signal.aborted) return;
                    reconnectAttempts++;
                }
            } finally {
                socket = null;
                if (form) {
                    const controllers = activeRequestsByForm.get(form);
                    if (controllers) {
                        controllers.delete(controller);
                        if (controllers.size === 0)
                            activeRequestsByForm.delete(form);
                    }
                }
            }
        })();
    }

    /**
     * @param {HTMLElement} el
     * @returns {boolean}
     */
    function shouldDebounce(el) {
        if (el instanceof HTMLTextAreaElement) return true;
        if (!(el instanceof HTMLInputElement)) return false;

        switch (el.type) {
            case "checkbox":
            case "radio":
            case "file":
            case "button":
            case "submit":
            case "reset":
            case "image":
                return false;
            default:
                return true;
        }
    }

    /**
     * @param {HTMLElement} el
     * @param {FxAction} action
     */
    function registerElement(el, action) {
        /** @type {ReturnType<typeof setTimeout> | undefined} */
        let timer;
        const debouncedOnInput = () => {
            clearTimeout(timer);
            timer = setTimeout(() => {
                runAction(el, action);
            }, options.onInputDebounceMs);
        };

        const onInput = () => {
            runAction(el, action);
        };

        switch (el.tagName) {
            case "FORM":
                el.addEventListener("submit", handleInput);
                break;
            case "BUTTON":
                el.addEventListener("click", handleInput);
                break;
            case "INPUT":
                if (shouldDebounce(el)) {
                    el.addEventListener("input", debouncedOnInput);
                } else {
                    el.addEventListener("input", onInput);
                }
                break;
            case "TEXTAREA":
                el.addEventListener("input", debouncedOnInput);
                break;
            case "SELECT":
                el.addEventListener("change", onInput);
                break;
            default:
                // Do nothing?
                break;
        }
    }

    /**
     * @param {FxAction} action
     * @param {HTMLElement} el
     */
    function runCommand(action, el) {
        switch (action.command) {
            case "close": {
                const dialog =
                    el.closest("dialog") ??
                    document.querySelector("dialog[open]");
                if (!dialog) {
                    console.warn("fx: no open dialog to close");
                    return;
                }
                if (typeof dialog.close === "function") dialog.close();
                else dialog.removeAttribute("open");
                return;
            }
            case "submit": {
                const form = el.closest("form");
                if (!form) {
                    console.warn("fx: no parent form to submit");
                    return;
                }
                if (typeof form.requestSubmit === "function") {
                    form.requestSubmit();
                } else {
                    form.dispatchEvent(
                        new Event("submit", {
                            bubbles: true,
                            cancelable: true,
                        }),
                    );
                }
                return;
            }
            case "cancel": {
                const form = el.closest("form");
                if (!form) {
                    console.warn("fx: no parent form to cancel");
                    return;
                }
                const controllers = activeRequestsByForm.get(form);
                if (!controllers) return;
                for (const controller of [...controllers]) controller.abort();
                return;
            }
        }
    }

    /**
     * @param {HTMLElement} el
     * @param {FxAction} action
     */
    function runAction(el, action) {
        if (action.actionType == "local") {
            runCommand(action, el);
            return;
        }
        void performRequest(el, action);
    }

    /**
     * @param {HTMLElement} el
     * @param {FxAction} action
     */
    async function performRequest(el, action) {
        if (el.hasAttribute("fx-busy")) return; // drop double clicks/submits
        el.setAttribute("fx-busy", "");
        await request(el, action);
        el.removeAttribute("fx-busy");
    }

    /**
     * @param {Event} event
     */
    function handleInput(event) {
        const el = event.currentTarget;
        if (!(el instanceof HTMLElement)) return;

        const action = parseAction(el);
        if (!action) return;

        event.preventDefault();
        runAction(el, action);
    }

    /**
     * Collect form controls from an element into FormData.
     * @param {HTMLElement} source
     * @returns {FormData}
     */
    function collectData(source) {
        if (source instanceof HTMLFormElement) return new FormData(source);

        const data = new FormData();
        /** @type {(HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[]} */
        const controls = [];
        if (
            source instanceof HTMLInputElement ||
            source instanceof HTMLSelectElement ||
            source instanceof HTMLTextAreaElement
        ) {
            controls.push(source);
        } else {
            controls.push(
                .../** @type {(HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[]} */ ([
                    ...source.querySelectorAll("input, select, textarea"),
                ]),
            );
        }

        for (const control of controls) {
            if (!control.name || control.disabled) continue;

            if (control instanceof HTMLInputElement) {
                if (
                    (control.type === "checkbox" || control.type === "radio") &&
                    !control.checked
                ) {
                    continue;
                }
                if (control.type === "file") {
                    if (control.files) {
                        for (const file of control.files)
                            data.append(control.name, file);
                    }
                } else {
                    data.append(control.name, control.value);
                }
            } else if (control instanceof HTMLSelectElement) {
                for (const option of control.selectedOptions)
                    data.append(control.name, option.value);
            } else {
                data.append(control.name, control.value);
            }
        }

        return data;
    }

    /**
     * @typedef {Object} FxRequest
     * @property {URL} url
     * @property {RequestInit} options
     */

    /**
     * @param {HTMLElement} el
     * @param {FxAction} action
     * @returns {FxRequest | null} request
     */
    function buildRequest(el, action) {
        const { method, url, jsonEncode, includeFrom } = action;

        const target = new URL(url, document.baseURI);
        /** @type {RequestInit} */
        const options = {
            method,
            headers: { "FX-Request": "true", ...includedHeaders },
        };

        /** @type {FormData} */
        let data = new FormData();
        if (el instanceof HTMLFormElement) {
            data = new FormData(el);
        } else if (
            el instanceof HTMLInputElement ||
            el instanceof HTMLTextAreaElement ||
            el instanceof HTMLSelectElement
        ) {
            for (const [key, value] of collectData(el)) {
                data.append(key, value);
            }
        }

        for (const id of includeFrom) {
            const source = document.getElementById(id);
            if (!source) {
                console.warn(`fx: no element to include for #${id}`);
                continue;
            }
            for (const [key, value] of collectData(source)) {
                data.append(key, value);
            }
        }

        if (method === "GET" || method === "DELETE") {
            for (const [key, value] of data) {
                if (typeof value === "string")
                    target.searchParams.append(key, value);
            }
        } else if (jsonEncode) {
            /** @type {Record<string, string>} */
            const body = {};
            for (const [key, value] of data) {
                if (typeof value === "string") {
                    body[key] = value;
                } else {
                    console.error(
                        `fx: cannot include file "${key}" in a JSON request`,
                    );
                    return null;
                }
            }
            options.headers = /** @type {HeadersInit} */ ({
                ...options.headers,
                "Content-Type": "application/json",
            });
            options.body = JSON.stringify(body);
        } else {
            options.body =
                el instanceof HTMLFormElement &&
                el.enctype === "multipart/form-data"
                    ? data
                    : new URLSearchParams(
                          /** @type {[string, string][]} */ (
                              [...data].filter(
                                  ([, value]) => typeof value === "string",
                              )
                          ),
                      );
        }

        return { url: target, options };
    }

    /**
     * @param {Response} response
     * @returns {boolean}
     */
    function isEventStream(response) {
        const contentType = response.headers.get("content-type");
        return (
            contentType !== null &&
            contentType.split(";")[0].trim().toLowerCase() ===
                "text/event-stream"
        );
    }

    /**
     * @param {Response} response
     * @param {FxAction} action
     * @param {AbortSignal} signal
     */
    async function handleEventStream(response, action, signal) {
        const body = response.body;
        if (!body) return;

        const reader = body.getReader();
        const cancelReader = () => {
            void reader.cancel().catch(() => {});
        };
        if (signal.aborted) {
            cancelReader();
            return;
        }
        signal.addEventListener("abort", cancelReader, { once: true });

        const decoder = new TextDecoder();
        let buffer = "";
        /** @type {string[]} */
        let dataLines = [];

        /** @param {string} line */
        const processLine = (line) => {
            if (line === "") {
                if (dataLines.length > 0) {
                    swap(dataLines.join("\n"), action);
                    dataLines = [];
                }
                return;
            }
            if (line.startsWith(":")) return;

            const colon = line.indexOf(":");
            const field = colon === -1 ? line : line.slice(0, colon);
            let value = colon === -1 ? "" : line.slice(colon + 1);
            if (value.startsWith(" ")) value = value.slice(1);
            if (field === "data") dataLines.push(value);
        };

        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done || signal.aborted) break;
                if (value !== undefined) {
                    buffer +=
                        typeof value === "string"
                            ? value
                            : decoder.decode(value, { stream: true });
                }

                const lines = buffer.split("\n");
                buffer = /** @type {string} */ (lines.pop());
                for (let line of lines) {
                    if (signal.aborted) break;
                    if (line.endsWith("\r")) line = line.slice(0, -1);
                    processLine(line);
                }
                if (signal.aborted) break;
            }

            if (!signal.aborted) {
                buffer += decoder.decode();
                if (buffer) {
                    processLine(
                        buffer.endsWith("\r") ? buffer.slice(0, -1) : buffer,
                    );
                }
                if (dataLines.length > 0) {
                    swap(dataLines.join("\n"), action);
                }
            }
        } catch (error) {
            if (!signal.aborted) throw error;
        } finally {
            signal.removeEventListener("abort", cancelReader);
        }
    }

    /**
     * @param {string} idString
     */
    function triggerByID(idString) {
        const id = idString.startsWith("#") ? idString.slice(1) : idString;
        const el = document.getElementById(id);
        if (!el) {
            console.error(`fx: no element found for FX-Trigger #${id}`);
            return;
        }
        const action = parseAction(el);
        if (!action) return;
        runAction(el, action);
    }

    /**
     * @param {Response} response
     * @param {FxAction} action
     * @param {AbortSignal} signal
     */
    async function handleResponse(response, action, signal) {
        const noSwap = response.status === 204 || response.status === 304;

        if (!noSwap) {
            const html = await response.text();
            if (signal.aborted) return;
            swap(html, action);
        }

        if (signal.aborted) return;

        const trigger = response.headers.get("FX-Trigger");
        if (trigger) triggerByID(trigger);

        const redirect = response.headers.get("FX-Redirect");
        if (redirect) {
            location.href = redirect;
        }
    }

    /**
     * Exponential backoff with jitter
     * @param {ReconnectOptions} opts
     * @param {number} reconnectAttempts
     * @param {AbortSignal} signal
     * @returns {Promise<void>}
     */
    function waitForReconnect(opts, reconnectAttempts, signal) {
        if (reconnectAttempts == 0) {
            // Immediate
            return new Promise((resolve) => resolve());
        }

        const baseDelay = opts.delayMs;
        let delay = Math.min(
            baseDelay * Math.pow(2, reconnectAttempts - 1),
            opts.maxDelay,
        );
        if (opts.jitter > 0) {
            const jitterRange = delay * opts.jitter;
            delay = Math.max(0, delay + (Math.random() * 2 - 1) * jitterRange);
        }

        return new Promise((resolve) => {
            if (signal.aborted) {
                resolve();
                return;
            }
            const done = () => {
                clearTimeout(timer);
                signal.removeEventListener("abort", done);
                resolve();
            };
            const timer = setTimeout(done, delay);
            signal.addEventListener("abort", done, { once: true });
        });
    }

    /**
     * @param {unknown} error
     * @returns {string}
     */
    function errorMessage(error) {
        if (
            typeof error === "object" &&
            error !== null &&
            "message" in error &&
            typeof error.message === "string"
        ) {
            return error.message;
        }
        return String(error);
    }

    /**
     * @param {string} message
     * @param {number} attempts
     * @param {FxAction} action
     */
    function showReconnectError(message, attempts, action) {
        swap(`Reconnection attempt ${attempts}: ${message}`, action);
    }

    /**
     * Consume an event stream, reconnecting if the connection drops. The first
     * reconnect is immediate; further reconnects wait for the configured delay.
     * @param {Response} firstResponse
     * @param {URL} url
     * @param {RequestInit} requestOptions
     * @param {FxAction} action
     * @param {AbortSignal} signal
     */
    async function handleEventStreamReconnects(
        firstResponse,
        url,
        requestOptions,
        action,
        signal,
    ) {
        /** @type {Response | undefined} */
        let response = firstResponse;
        let reconnectAttempts = 0;

        while (!signal.aborted) {
            if (response) {
                if (isEventStream(response)) {
                    try {
                        await handleEventStream(response, action, signal);
                    } catch (error) {
                        if (signal.aborted) return;
                        console.error("fx:", error);
                        showReconnectError(
                            errorMessage(error),
                            Math.max(1, reconnectAttempts),
                            action,
                        );
                    }
                } else {
                    await handleResponse(response, action, signal);
                    return;
                }
            }

            if (signal.aborted) return;

            await waitForReconnect(
                options.sseReconnect,
                reconnectAttempts,
                signal,
            );
            if (signal.aborted) return;

            response = undefined;
            reconnectAttempts++;
            try {
                const next = await fetch(url, requestOptions);
                if (signal.aborted) return;
                response = next;
            } catch (error) {
                if (signal.aborted) return;
                console.error("fx:", error);
                showReconnectError(
                    errorMessage(error),
                    reconnectAttempts,
                    action,
                );
            }
        }
    }

    /**
     * Show the requested spinner template in the swap target while a request is
     * in flight. Returns a cleanup function that restores the target if the
     * response did not replace it (e.g. 204/304).
     * @param {FxAction} action
     * @returns {() => void}
     */
    function showSpinner(action) {
        if (!action.spinnerID || !action.intoID) return () => {};

        const template = document.getElementById(action.spinnerID);
        if (!(template instanceof HTMLTemplateElement)) {
            console.warn(
                `fx: no template found for spinner #${action.spinnerID}`,
            );
            return () => {};
        }

        const target = document.getElementById(action.intoID);
        if (!target) return () => {};

        const original = [...target.childNodes];
        const fragment = /** @type {DocumentFragment} */ (
            template.content.cloneNode(true)
        );
        const stamped = [...fragment.childNodes];
        target.replaceChildren(fragment);

        return () => {
            if (stamped.some((node) => node.parentNode === target)) {
                target.replaceChildren(...original);
            }
        };
    }

    /**
     * @param {HTMLFormElement | HTMLButtonElement | HTMLElement} el
     * @param {FxAction} action
     */
    async function request(el, action) {
        const built = buildRequest(el, action);
        if (!built) return;

        const controller = new AbortController();
        const form = el instanceof HTMLFormElement ? el : el.closest("form");
        if (form) {
            let controllers = activeRequestsByForm.get(form);
            if (!controllers) {
                controllers = new Set();
                activeRequestsByForm.set(form, controllers);
            }
            controllers.add(controller);
        }

        const restoreSpinner = showSpinner(action);
        const { url, options } = built;
        options.signal = controller.signal;
        try {
            const response = await fetch(url, options);
            if (controller.signal.aborted) return;
            if (isEventStream(response)) {
                await handleEventStreamReconnects(
                    response,
                    url,
                    options,
                    action,
                    controller.signal,
                );
            } else {
                await handleResponse(response, action, controller.signal);
            }
        } catch (error) {
            if (controller.signal.aborted) return;
            console.error("fx:", error);
            swap(errorMessage(error), action);
        } finally {
            restoreSpinner();
            if (form) {
                const controllers = activeRequestsByForm.get(form);
                if (controllers) {
                    controllers.delete(controller);
                    if (controllers.size === 0)
                        activeRequestsByForm.delete(form);
                }
            }
        }
    }

    /**
     * @param {string} html
     * @param {FxAction} action
     */
    function swap(html, action) {
        const template = document.createElement("template");
        template.innerHTML = html;

        // TODO: Should this go after?
        if (action.intoID) {
            const target = document.getElementById(action.intoID);
            if (!target) {
                console.warn(
                    `fx: no element to swap into for #${action.intoID}`,
                );
                return;
            }

            const incoming = [...template.content.children];
            if (action.swapStyle === "outerHTML") {
                target.replaceWith(template.content);
            } else {
                target.replaceChildren(template.content);
            }
            for (const el of incoming) {
                register(el);
                openDialogs(el);
            }
            return;
        }

        for (const incoming of [...template.content.children]) {
            const current = incoming.id
                ? document.getElementById(incoming.id)
                : null;
            if (!current) {
                console.warn("fx: no element to swap for", incoming);
                continue;
            }
            current.replaceWith(incoming);
            register(incoming);
            openDialogs(incoming);
        }
    }

    /**
     * @param {Document | Element} root
     */
    function openDialogs(root) {
        const dialogs = /** @type {HTMLDialogElement[]} */ ([
            ...root.querySelectorAll("dialog"),
        ]);
        if (root instanceof HTMLDialogElement) dialogs.unshift(root);

        for (const dialog of dialogs) {
            // showModal() throws on a dialog that is already open non-modally
            dialog.removeAttribute("open");
            dialog.showModal();
        }
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => register(document));
    } else {
        register(document);
    }

    const _internal = {
        parse,
    };

    const options = {
        onInputDebounceMs: 500,
        sseReconnect: {
            delayMs: 500,
            maxDelay: 5000,
            jitter: 0.3,
        },
        wsReconnect: {
            delayMs: 500,
            maxDelay: 5000,
            jitter: 0.3,
        },
    };

    var api = {
        register,
        includeHeader,
        options,
        _internal,
    };

    return api;
})();
