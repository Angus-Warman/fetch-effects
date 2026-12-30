// @ts-check

/** @typedef {'get'|'head'|'post'|'put'|'delete'|'connect'|'options'|'trace'|'patch'} HttpVerb */

/**
 * @typedef {Object} FxAction
 * @property {string} command
 * @property {HttpVerb} method
 * @property {string} url
 */

var fx = (() => {
    "use strict";

    const SELECTOR = "button[fx], form[fx]";
    const bound = new WeakSet();

    function parseElement(el) {
        const fxString = el.getAttribute("fx");

        if (!fxString) return parse(fxString);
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
        const parts = fxString.split(" ");

        if (parts.length < 1) {
            console.warn("fx: empty string");
            return null;
        }

        if (parts.length < 2) {
            const command = isCommand(parts[0]);
            if (command) {
                return {
                    command,
                    method: "get", // TODO: Remove
                    url: "",
                };
            }
        }

        const method = /** @type HttpVerb */ (parts[0].toLowerCase());
        const url = parts[1];

        if (!method || !url) {
            console.warn('fx: expected "METHOD /url"', fxString);
            return null;
        }

        return { command: "", method, url };
    }

    // Register root itself and any matching descendants
    function process(root) {
        const els = [...root.querySelectorAll(SELECTOR)];
        if (root.matches?.(SELECTOR)) els.unshift(root);

        for (const el of els) {
            if (bound.has(el)) continue;
            bound.add(el);
            el.addEventListener(
                el.tagName === "FORM" ? "submit" : "click",
                handle,
            );
        }
    }

    async function handle(event) {
        const el = event.currentTarget;
        const config = parseElement(el);
        if (!config) return;

        event.preventDefault();
        if (el.hasAttribute("fx-busy")) return; // drop double clicks/submits
        el.setAttribute("fx-busy", "");

        try {
            await request(el, config, event.submitter);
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

    async function request(el, { method, url }, submitter) {
        const target = new URL(url, document.baseURI);
        const options = { method, headers: { "FX-Request": "true" } };

        // A form sends its own fields; a button sends its name/value, if any
        let data;
        if (el.tagName === "FORM") {
            data = new FormData(el, submitter);
        } else {
            data = new FormData();
            if (el.name) data.append(el.name, el.value);
        }

        if (method === "GET" || method === "DELETE") {
            for (const [key, value] of data) {
                if (typeof value === "string")
                    target.searchParams.append(key, value);
            }
        } else {
            options.body =
                el.enctype === "multipart/form-data"
                    ? data
                    : new URLSearchParams(data);
        }

        const response = await fetch(target, options);
        if (response.status === 204 || response.status === 304) return;

        // Like htmx 4, error responses are swapped too (e.g. validation messages)
        swap(await response.text());
    }

    function swap(html) {
        const template = document.createElement("template");
        template.innerHTML = html;

        for (const incoming of [...template.content.children]) {
            const current = incoming.id && document.getElementById(incoming.id);
            if (!current) {
                console.warn("fx: no element to swap for", incoming);
                continue;
            }
            current.replaceWith(incoming);
            process(incoming);
            openDialogs(incoming);
        }
    }

    function openDialogs(root) {
        const dialogs = [...root.querySelectorAll("dialog")];
        if (root.matches("dialog")) dialogs.unshift(root);

        for (const dialog of dialogs) {
            // showModal() throws on a dialog that is already open non-modally
            dialog.removeAttribute("open");
            dialog.showModal();
        }
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => process(document));
    } else {
        process(document);
    }

    const foo = () => {
        console.log("bar");
    };

    var api = {
        foo,
        process,
    };
    return api;
})();
