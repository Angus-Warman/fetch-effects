import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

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
    res.writeHead(status, {
        "Content-Type": "text/plain; charset=utf-8",
        ...headers,
    });
    res.end(message);
}

function html(res, body, status = 200, headers = {}) {
    res.writeHead(status, {
        "Content-Type": "text/html; charset=utf-8",
        ...headers,
    });
    res.end(body);
}

async function file(res, path, type) {
    try {
        const body = await readFile(resolve(import.meta.dirname, path));
        res.writeHead(200, { "Content-Type": type });
        res.end(body);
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
    const reqUrl = new URL(req.url ?? "/", "http://localhost");
    const path = reqUrl.pathname;
    const methodPath = `${req.method} ${path}`;

    switch (methodPath) {
        case "GET /":
            return file(res, "index.html", "text/html; charset=utf-8");

        case "GET /redirect.html":
            return file(res, "redirect.html", "text/html; charset=utf-8");

        case "GET /redirect":
            return html(res, "Redirecting...", 200, {
                "FX-Redirect": "/redirect.html",
            });

        case "GET /trigger":
            return html(res, "Triggering...", 200, {
                "FX-Trigger": "#trigger-target",
            });

        case "GET /triggered":
            return html(
                res,
                `<span id="triggered-result">triggered at ${new Date().toLocaleTimeString()}</span>`,
            );

        case "GET /data":
            return html(
                res,
                `<span>loaded at ${new Date().toLocaleTimeString()}</span>`,
            );

        case "GET /slow":
            await new Promise((resolve) => setTimeout(resolve, 1000));
            return html(
                res,
                `<span>slow response at ${new Date().toLocaleTimeString()}</span>`,
            );

        case "GET /fetch-effects.js":
            return file(
                res,
                "../src/fetch-effects.js",
                "text/javascript; charset=utf-8",
            );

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

        case "POST /filter": {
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
            return html(
                res,
                `<p>Showing results matching:</p><ul>${items}</ul>`,
            );
        }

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

            return html(
                res,
                `<p>Received JSON (Content-Type: <code>${escapeHtml(
                    req.headers["content-type"] ?? "(none)",
                )}</code>):</p>
                 <pre>${escapeHtml(JSON.stringify(data, null, 2))}</pre>`,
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

        case "GET /search": {
            const searched = reqUrl.searchParams.get("search");
            return html(
                res,
                `<div id="search-result">Searched for: ${searched}`,
            );
        }

        case "PUT /choice": {
            const choice = JSON.parse(await readBody(req)).choice;
            return html(res, `<div id="search-result">Chose: ${choice}`);
        }

        case "GET /sse": {
            res.writeHead(200, {
                "Content-Type": "text/event-stream",
                "Cache-Control": "no-cache",
                Connection: "keep-alive",
            });

            let count = 0;
            const sendMessage = () => {
                count++;
                const time = new Date().toLocaleTimeString();
                res.write(
                    `data: <span>SSE message ${count} at ${time}</span>\n\n`,
                );
            };
            sendMessage();
            const timer = setInterval(sendMessage, 1000);
            res.on("close", () => clearInterval(timer));
            return;
        }

        default:
            return send(res, 404, "Not Found");
    }
});

server.listen(PORT, () => console.log(`Listening on http://localhost:${PORT}`));
