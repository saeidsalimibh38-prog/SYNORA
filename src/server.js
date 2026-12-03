import { createServer } from "node:http";
import { Readable } from "node:stream";
import { handle } from "./worker.js";
import { createIndependentBindings, checkIndependentStorage } from "./independent-adapters.js";

const HOST = process.env.HOST || "0.0.0.0";
const PORT = Number(process.env.PORT || 3000);
const bindings = createIndependentBindings();

function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(JSON.stringify(body));
}

function webRequestFromNode(req) {
  const protocol = String(req.headers["x-forwarded-proto"] || (process.env.VERCEL ? "https" : "http")).split(",")[0].trim();
  const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost";
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) headers.set(key, value.join(", "));
    else if (value !== undefined) headers.set(key, String(value));
  }
  const hasBody = !["GET", "HEAD"].includes(req.method || "GET");
  const init = { method: req.method || "GET", headers };
  if (hasBody) {
    init.body = Readable.toWeb(req);
    init.duplex = "half";
  }
  return new Request(protocol + "://" + host + (req.url || "/"), init);
}

async function handleRequest(req, res) {
  const url = new URL(req.url || "/", "http://" + (req.headers.host || "localhost"));
  if (req.method === "GET" && url.pathname === "/ready") {
    try {
      const storage = await checkIndependentStorage();
      return sendJson(res, 200, { ok: true, service: "SYNORA", runtime: "nodejs-independent", storage });
    } catch (error) {
      return sendJson(res, 503, { ok: false, service: "SYNORA", runtime: "nodejs-independent", error: error.message || "Storage is not ready." });
    }
  }
  try {
    const request = webRequestFromNode(req);
    const response = await handle(request, bindings);
    res.statusCode = response.status;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    if (!response.body) return res.end();
    Readable.fromWeb(response.body).on("error", () => res.destroy()).pipe(res);
  } catch (error) {
    if (!res.headersSent) sendJson(res, Number.isInteger(error.status) ? error.status : 500, { ok: false, error: error.message || "Unexpected server error." });
    else res.destroy();
  }
}

if (!process.env.VERCEL) {
  createServer(handleRequest).listen(PORT, HOST, () => {
    console.log("SYNORA independent runtime listening on " + HOST + ":" + PORT);
  });
}

export { handleRequest };
