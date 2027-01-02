import { createServer } from "node:http";
import { resolve } from "node:path";
import express from "express";
import { WebSocket, WebSocketServer } from "ws";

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

function html(res, body, status = 200, headers = {}) {
    res.status(status).set(headers).type("html").send(body);
}

const app = express();

app.use(express.static(import.meta.dirname));
app.use(express.static(resolve(import.meta.dirname, "../src")));
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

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
    html(res, `<span>loaded at ${new Date().toLocaleTimeString()}</span>`),
);

app.get("/slow", async (req, res) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return html(
        res,
        `<span>slow response at ${new Date().toLocaleTimeString()}</span>`,
    );
});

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

app.post("/filter", (req, res) => {
    const filters = {
        Search: req.body.q || "(all)",
        Category: req.body.category || "(all)",
        "Max price": req.body.maxPrice || "(any)",
        Availability:
            req.body.inStock === "yes" ? "in stock only" : "any",
    };
    const items = Object.entries(filters)
        .map(
            ([label, value]) =>
                `<li><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</li>`,
        )
        .join("");
    return html(res, `<p>Showing results matching:</p><ul>${items}</ul>`);
});

app.post("/todos", (req, res) => {
    const fields = req.body || {};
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

app.post("/echo", (req, res) =>
    html(
        res,
        `<p>Received JSON (Content-Type: <code>${escapeHtml(
            req.headers["content-type"] ?? "(none)",
        )}</code>):</p>
         <pre>${escapeHtml(JSON.stringify(req.body, null, 2))}</pre>`,
    ),
);

app.get("/modal", (req, res) =>
    html(
        res,
        `<dialog id="demo-dialog">
            <h3>Hello World</h3>
            <button fx="close">fx="close"</button>
        </dialog>`,
    ),
);

app.get("/search", (req, res) =>
    html(
        res,
        `<div id="search-result">Searched for: ${escapeHtml(req.query.search ?? null)}`,
    ),
);

app.put("/choice", (req, res) =>
    html(res, `<div id="search-result">Chose: ${escapeHtml(req.body.choice)}`),
);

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

app.use((req, res) => res.status(404).type("text").send("Not Found"));

app.use((err, req, res, next) => {
    if (err.type === "entity.parse.failed") {
        return html(res, "<p>Invalid JSON body</p>", 400);
    }
    next(err);
});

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
        const message = `<p>Received over WebSocket at ${new Date().toLocaleTimeString()}:</p><p>${items || "(no fields)"}</p>`;
        for (const client of wss.clients) {
            if (client.readyState === WebSocket.OPEN) client.send(message);
        }
    });
});

server.listen(PORT, () => console.log(`Listening on http://localhost:${PORT}`));
