import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { pipeline } from "node:stream";

const PORT = process.env.PORT || 3000;

const TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".ico": "image/x-icon",
};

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
    res.writeHead(status, { "Content-Type": TYPES[".txt"], ...headers });
    res.end(message);
}

function html(res, body, status = 200) {
    res.writeHead(status, { "Content-Type": TYPES[".html"] });
    res.end(body);
}

async function file(res, path, type) {
    const fullPath = resolve(import.meta.dirname, path);
    try {
        const info = await stat(fullPath);
        if (!info.isFile()) return send(res, 404, "Not Found");

        res.writeHead(200, {
            "Content-Type":
                type ??
                TYPES[extname(path).toLowerCase()] ??
                "application/octet-stream",
            "Content-Length": info.size,
        });
        pipeline(createReadStream(fullPath), res, (err) => {
            if (err && err.code !== "ERR_STREAM_PREMATURE_CLOSE")
                console.error(err);
        });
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

const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    const methodPath = `${req.method} ${path}`;

    switch (methodPath) {
        case "GET /":
            return file(res, "index.html");

        case "GET /fetch-effects.js":
            return file(res, "../src/fetch-effects.js");

        case "GET /ping":
            return html(
                res,
                `<span id="ping-result">pong at ${new Date().toLocaleTimeString()}</span>`,
            );

        case "GET /foo":
            return html(
                res,
                `<span id="foo-result">bar at ${new Date().toLocaleTimeString()}</span>`,
            );

        case "POST /todos": {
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
        }

        case "POST /echo": {
            const body = await readBody(req);
            let data;
            try {
                data = JSON.parse(body);
            } catch {
                return html(res, "<p>Invalid JSON body</p>", 400);
            }
            const token =
                req.headers["requestverificationtoken"] ?? "(missing)";
            return html(
                res,
                `<p>Received JSON (Content-Type: <code>${escapeHtml(
                    req.headers["content-type"] ?? "(none)",
                )}</code>):</p>
                 <pre>${escapeHtml(JSON.stringify(data, null, 2))}</pre>
                 <p>RequestVerificationToken: <code>${escapeHtml(token)}</code></p>`,
            );
        }

        case "GET /modal":
            return html(
                res,
                `<dialog id="demo-dialog">
                    <h3>Hello World</h3>
                    <button fx="close">fx="close"</button>
                </dialog>`,
            );

        default:
            return send(res, 404, "Not Found");
    }
});

server.listen(PORT, () => console.log(`Listening on http://localhost:${PORT}`));
