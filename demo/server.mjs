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

const routes = new Map();

/** Map an endpoint to a file. Relative paths resolve from this script's folder. */
function route(endpoint, file, type) {
    routes.set(endpoint, {
        file: resolve(import.meta.dirname, file),
        type:
            type ??
            TYPES[extname(file).toLowerCase()] ??
            "application/octet-stream",
    });
}

route("/", "index.html");
route("/fetch-effects.js", "../src/fetch-effects.js");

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

async function readBody(req) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8");
}

const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;

    if (path === "/ping" && req.method === "GET") {
        return html(
            res,
            `<span id="ping-result">pong at ${new Date().toLocaleTimeString()}</span>`,
        );
    }

    if (path == "/foo") {
        return html(
            res,
            `<span id="foo-result">bar at ${new Date().toLocaleTimeString()}</span>`,
        );
    }

    if (path === "/todos" && req.method === "POST") {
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

        const token = req.headers["requestverificationtoken"] ?? "(missing)";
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
            `<p>Saved todo from form body:</p><p>${items || "(no fields)"}</p>
             <p>RequestVerificationToken: <code>${escapeHtml(token)}</code></p>`,
        );
    }

    if (path === "/echo" && req.method === "POST") {
        const body = await readBody(req);
        let data;
        try {
            data = JSON.parse(body);
        } catch {
            return html(res, "<p>Invalid JSON body</p>", 400);
        }
        const token = req.headers["requestverificationtoken"] ?? "(missing)";
        return html(
            res,
            `<p>Received JSON (Content-Type: <code>${escapeHtml(
                req.headers["content-type"] ?? "(none)",
            )}</code>):</p>
             <pre>${escapeHtml(JSON.stringify(data, null, 2))}</pre>
             <p>RequestVerificationToken: <code>${escapeHtml(token)}</code></p>`,
        );
    }

    if (path === "/modal" && req.method === "GET") {
        return html(
            res,
            `<dialog id="demo-dialog">
                <h2>Demo modal</h2>
                <p>This dialog was opened automatically by <code>fx</code>.</p>
                <form method="dialog">
                    <button fx="close">Close</button>
                </form>
            </dialog>`,
        );
    }

    if (path === "/fragment" && req.method === "GET") {
        return html(
            res,
            `<div id="fragment-target" class="output">
                Replaced by matching <code>id</code> at ${new Date().toLocaleTimeString()}.
            </div>`,
        );
    }

    if (path === "/replace" && req.method === "GET") {
        return html(
            res,
            `<div id="replace-me" class="output">
                Replaced with <code>outerHTML</code> at ${new Date().toLocaleTimeString()}.
            </div>`,
        );
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
        return send(res, 405, "Method Not Allowed", { Allow: "GET, HEAD" });
    }

    // Drop the query string before matching
    const match = routes.get(path);
    if (!match) return send(res, 404, "Not Found");

    try {
        const info = await stat(match.file);
        if (!info.isFile()) return send(res, 404, "Not Found");

        res.writeHead(200, {
            "Content-Type": match.type,
            "Content-Length": info.size,
        });
        if (req.method === "HEAD") return res.end();

        pipeline(createReadStream(match.file), res, (err) => {
            if (err && err.code !== "ERR_STREAM_PREMATURE_CLOSE")
                console.error(err);
        });
    } catch (err) {
        if (err.code === "ENOENT") return send(res, 404, "Not Found");
        console.error(err);
        send(res, 500, "Internal Server Error");
    }
});

server.listen(PORT, () => console.log(`Listening on http://localhost:${PORT}`));
