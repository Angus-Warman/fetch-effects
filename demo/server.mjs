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

function send(res, status, message, headers = {}) {
    res.writeHead(status, { "Content-Type": TYPES[".txt"], ...headers });
    res.end(message);
}

function sendBody(res, body) {
    res.writeHead(200);
    res.end(body);
}

const server = createServer(async (req, res) => {
    if (req.url == "/ping") {
        return sendBody(res, "<div id='ping-response'>pong</div>");
        return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
        return send(res, 405, "Method Not Allowed", { Allow: "GET, HEAD" });
    }

    // Drop the query string before matching
    const path = req.url.split("?")[0];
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
