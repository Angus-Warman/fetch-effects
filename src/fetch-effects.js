// @ts-check

/** @typedef {'GET'|'HEAD'|'POST'|'PUT'|'DELETE'|'CONNECT'|'OPTIONS'|'TRACE'|'PATCH'} HttpVerb */
/** @typedef {'none'|'local'|'fetch'} ActionType */
/** @typedef {'none'|'innerHTML'|'outerHTML'} SwapStyle */

/**
 * @typedef {Object} FxAction
 * @property {ActionType} actionType
 * @property {SwapStyle} swapStyle
 * @property {string} command
 * @property {HttpVerb} method
 * @property {string} url
 * @property {boolean} jsonEncode
 * @property {string} intoID
 * @property {string[]} includeFrom
 */

var fx = (() => {
    "use strict";

    const fxAttrSelector = "[fx]";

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
        const action = {
            actionType: /** @type ActionType */ ("none"),
            swapStyle: /** @type SwapStyle */ ("none"),
            method: /** @type HttpVerb */ ("GET"),
            command: "",
            url: "",
            jsonEncode: false,
            intoID: "",
            includeFrom: [],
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

        const method = /** @type HttpVerb */ (parts[0].toUpperCase()); // TODO: check for type assertion
        const url = parts[1];

        if (!method || !url) {
            console.warn('fx: expected "METHOD /url"', fxString);
            return null;
        }

        action.actionType = "fetch";
        action.method = method;
        action.url = url;
        action.jsonEncode = parts.some((part) => part.toLowerCase() === "json");

        return action;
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

            el.addEventListener(
                el.tagName === "FORM" ? "submit" : "click",
                handle,
            );
        }
    }

    /**
     * @param {FxAction} action
     */
    function runCommand(action) {
        switch (action.command) {
            case "close":
                // TODO: Close open modal
                return;
        }
    }

    /**
     * @param {Event} event
     */
    async function handle(event) {
        const el = event.currentTarget;
        if (!(el instanceof HTMLElement)) return;

        const action = parseAction(el);
        if (!action) return;

        if (action.actionType == "local") {
            runCommand(action);
            return;
        }

        event.preventDefault();
        if (el.hasAttribute("fx-busy")) return; // drop double clicks/submits
        el.setAttribute("fx-busy", "");

        const submitter =
            event instanceof SubmitEvent &&
            event.submitter instanceof HTMLElement
                ? event.submitter
                : null;

        try {
            await request(el, action, submitter);
        } catch (error) {
            console.error("fx:", error);
            el.dispatchEvent(
                new CustomEvent("fx:error", {
                    bubbles: true,
                    detail: { error },
                }),
            );
        } finally {
            el.removeAttribute("fx-busy");
        }
    }

    /**
     * @typedef {Object} FxRequest
     * @property {URL} url
     * @property {RequestInit} options
     */

    /**
     * @param {HTMLElement} el
     * @param {FxAction} action
     * @param {HTMLElement | null} submitter
     * @returns {FxRequest} request
     */
    function buildRequest(el, action, submitter) {
        const { method, url, jsonEncode } = action;

        const target = new URL(url, document.baseURI);
        /** @type {RequestInit} */
        const options = {
            method,
            headers: { "FX-Request": "true" },
        };

        /** @type {FormData} */
        let data = new FormData();
        if (el instanceof HTMLFormElement) {
            data = new FormData(el, submitter);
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
                if (typeof value === "string") body[key] = value;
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
     * @param {HTMLFormElement | HTMLButtonElement | HTMLElement} el
     * @param {FxAction} action
     * @param {HTMLElement | null} submitter
     */
    async function request(el, action, submitter) {
        const { url, options } = buildRequest(el, action, submitter);

        // TODO: Add try/catch
        const response = await fetch(url, options);
        if (response.status === 204 || response.status === 304) return;

        // Like htmx 4, error responses are swapped too (e.g. validation messages)
        swap(await response.text());
    }

    /**
     * @param {string} html
     */
    function swap(html) {
        const template = document.createElement("template");
        template.innerHTML = html;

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

    var api = {
        register,
        _internal,
    };

    return api;
})();
