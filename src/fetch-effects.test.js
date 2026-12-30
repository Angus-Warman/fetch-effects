import { test } from "node:test";
import { equal, notEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const source = readFileSync("./src/fetch-effects.js", "utf8");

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
 * @param {string} fxString
 */
function setupForm(fxString) {
    const { window } = new JSDOM(
        `
    <form id="f" fx="${fxString}">
      <input name="title" value="milk & eggs">
      <button name="action" value="add">Add</button>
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

test("GET form puts fields and submitter in the query string", async () => {
    const { window, calls, submit, settle } = setupForm("GET /todos");
    submit();
    await settle();

    equal(calls.length, 1);
    const call = calls[0];
    const url = call.url instanceof URL ? call.url : new URL(String(call.url));
    equal(url.searchParams.get("title"), "milk & eggs");
    equal(url.searchParams.get("action"), "add");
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
    equal(call.options?.body?.toString(), "title=milk+%26+eggs&action=add");
});

test("POST form with json encodes the body as JSON", async () => {
    const { calls, submit, settle } = setupForm("POST /todos json");
    submit();
    await settle();

    const call = calls[0];
    const headers = new Headers(call.options?.headers);
    equal(headers.get("Content-Type"), "application/json");
    equal(
        call.options?.body,
        JSON.stringify({ title: "milk & eggs", action: "add" }),
    );
});

test("a second submit is dropped while busy", async () => {
    const { calls, submit, settle } = setupForm("POST /todos");
    submit();
    submit();
    await settle();

    equal(calls.length, 1);
});

test("parse simple 'close' command", () => {
    const { fx } = setupWindow();
    const action = fx._internal.parse("close");
    notEqual(action, null);
});
