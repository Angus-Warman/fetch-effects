import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import express from "express";
import { WebSocketServer } from "ws";

const PORT = process.env.PORT || 3000;

function escapeHtml(value) {
    return String(value).replace(
        /[&<>"']/g,
        (char) =>
            ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;",
            })[char] ?? char,
    );
}

function send(res, status, message, headers = {}) {
    res.status(status).set(headers).type("text").send(message);
}

function html(res, body, status = 200, headers = {}) {
    res.status(status).set(headers).type("html").send(body);
}

async function file(res, path, type) {
    try {
        const body = await readFile(resolve(import.meta.dirname, path));
        res.set("Content-Type", type).send(body);
    } catch (err) {
        if (err.code === "ENOENT") return send(res, 404, "Not Found");
        console.error(err);
        send(res, 500, "Internal Server Error");
    }
}

async function readBody(req) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8");
}

const app = express();

app.get("/", (req, res) =>
    file(res, "index.html", "text/html; charset=utf-8"),
);

app.get("/redirect.html", (req, res) =>
    file(res, "redirect.html", "text/html; charset=utf-8"),
);

app.get("/redirect", (req, res) =>
    html(res, "Redirecting...", 200, {
        "FX-Redirect": "/redirect.html",
    }),
);

app.get("/trigger", (req, res) =>
    html(res, "Triggering...", 200, {
        "FX-Trigger": "#trigger-target",
    }),
);

app.get("/triggered", (req, res) =>
    html(
        res,
        `<span id="triggered-result">triggered at ${new Date().toLocaleTimeString()}</span>`,
    ),
);

app.get("/data", (req, res) =>
    html(
        res,
        `<span>loaded at ${new Date().toLocaleTimeString()}</span>`,
    ),
);

app.get("/slow", async (req, res) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return html(
        res,
        `<span>slow response at ${new Date().toLocaleTimeString()}</span>`,
    );
});

app.get("/fetch-effects.js", (req, res) =>
    file(res, "../src/fetch-effects.js", "text/javascript; charset=utf-8"),
);

app.get("/ping", (req, res) =>
    html(
        res,
        `<span id="ping-result">pong at ${new Date().toLocaleTimeString()}</span>`,
    ),
);

app.get("/foo", (req, res) =>
    html(
        res,
        `<span id="foo-result">bar at ${new Date().toLocaleTimeString()}</span>`,
    ),
);

app.post("/filter", async (req, res) => {
    const params = new URLSearchParams(await readBody(req));
    const filters = {
        Search: params.get("q") || "(all)",
        Category: params.get("category") || "(all)",
        "Max price": params.get("maxPrice") || "(any)",
        Availability:
            params.get("inStock") === "yes" ? "in stock only" : "any",
    };
    const items = Object.entries(filters)
        .map(
            ([label, value]) =>
                `<li><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</li>`,
        )
        .join("");
    return html(res, `<p>Showing results matching:</p><ul>${items}</ul>`);
});

app.post("/todos", async (req, res) => {
    const body = await readBody(req);
    const type = (req.headers["content-type"] ?? "").split(";")[0];
    /** @type {Record<string, unknown>} */
    let fields = {};
    if (type === "application/json") {
        try {
            fields = JSON.parse(body);
        } catch {
            return html(res, "<p>Invalid JSON body</p>", 400);
        }
    } else {
        for (const [key, value] of new URLSearchParams(body)) {
            fields[key] = value;
        }
    }

    const items = Object.entries(fields)
        .map(
            ([key, value]) =>
                `<code>${escapeHtml(key)}</code> = ${escapeHtml(
                    JSON.stringify(value),
                )}`,
        )
        .join("<br />");
    return html(
        res,
        `<p>Saved todo from form body:</p><p>${items || "(no fields)"}</p>`,
    );
});

app.post("/echo", async (req, res) => {
    const body = await readBody(req);
    let data;
    try {
        data = JSON.parse(body);
    } catch {
        return html(res, "<p>Invalid JSON body</p>", 400);
    }

    return html(
        res,
        `<p>Received JSON (Content-Type: <code>${escapeHtml(
            req.headers["content-type"] ?? "(none)",
        )}</code>):</p>
         <pre>${escapeHtml(JSON.stringify(data, null, 2))}</pre>`,
    );
});

app.get("/modal", (req, res) =>
    html(
        res,
        `<dialog id="demo-dialog">
            <h3>Hello World</h3>
            <button fx="close">fx="close"</button>
        </dialog>`,
    ),
);

app.get("/search", (req, res) => {
    const searched = req.query.search ?? null;
    return html(
        res,
        `<div id="search-result">Searched for: ${escapeHtml(searched)}`,
    );
});

app.put("/choice", async (req, res) => {
    const choice = JSON.parse(await readBody(req)).choice;
    return html(res, `<div id="search-result">Chose: ${escapeHtml(choice)}`);
});

app.get("/sse", (req, res) => {
    res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
    });

    let count = 0;
    const sendMessage = () => {
        count++;
        const time = new Date().toLocaleTimeString();
        res.write(`data: <span>SSE message ${count} at ${time}</span>\n\n`);
    };
    sendMessage();
    const timer = setInterval(sendMessage, 1000);
    res.on("close", () => clearInterval(timer));
});

app.use((req, res) => send(res, 404, "Not Found"));

const server = createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });

wss.on("connection", (ws) => {
    ws.send(
        `<span>WebSocket connected at ${new Date().toLocaleTimeString()}</span>`,
    );

    ws.on("message", (data) => {
        let fields;
        try {
            fields = JSON.parse(data.toString());
        } catch {
            ws.send(`<p>Invalid JSON message</p>`);
            return;
        }

        if (
            typeof fields !== "object" ||
            fields === null ||
            Array.isArray(fields)
        ) {
            ws.send(`<p>Invalid JSON message</p>`);
            return;
        }

        const items = Object.entries(fields)
            .map(
                ([key, value]) =>
                    `<code>${escapeHtml(key)}</code> = ${escapeHtml(
                        JSON.stringify(value),
                    )}`,
            )
            .join("<br />");
        ws.send(
            `<p>Received over WebSocket at ${new Date().toLocaleTimeString()}:</p><p>${items || "(no fields)"}</p>`,
        );
    });
});

server.listen(PORT, () => console.log(`Listening on http://localhost:${PORT}`));
