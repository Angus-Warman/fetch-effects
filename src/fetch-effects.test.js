import { test } from "node:test";
import { equal } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const source = readFileSync("./src/fetch-effects.js", "utf8");

function setup(method) {
    const { window } = new JSDOM(
        `
    <form id="f" fx="${method} /todos">
      <input name="title" value="milk & eggs">
      <button name="action" value="add">Add</button>
    </form>
    <div id="result"></div>
  `,
        { url: "http://fx.test/", runScripts: "outside-only" },
    );

    const calls = [];
    window.fetch = async (url, options) => {
        calls.push({ url, options });
        return {
            status: 200,
            text: async () => '<div id="result">saved</div>',
        };
    };
    window.eval(source);
    // process now rather than waiting for DOMContentLoaded
    window.fx.process(window.document);

    const form = window.document.querySelector("form");
    const submit = () => form.requestSubmit(form.querySelector("button"));
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    return { window, calls, submit, settle };
}

test("GET form puts fields and submitter in the query string", async () => {
    const { window, calls, submit, settle } = setup("GET");
    submit();
    await settle();

    equal(calls.length, 1);
    equal(calls[0].url.searchParams.get("title"), "milk & eggs");
    equal(calls[0].url.searchParams.get("action"), "add");
    equal(calls[0].options.body, undefined);
    equal(window.document.getElementById("result").textContent, "saved");
});

test("POST form sends a urlencoded body", async () => {
    const { calls, submit, settle } = setup("POST");
    submit();
    await settle();

    equal(calls[0].url.search, "");
    equal(calls[0].options.method, "POST");
    equal(calls[0].options.body.toString(), "title=milk+%26+eggs&action=add");
});

test("a second submit is dropped while busy", async () => {
    const { calls, submit, settle } = setup("POST");
    submit();
    submit();
    await settle();

    equal(calls.length, 1);
});
