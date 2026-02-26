const http = require("http");
const fs = require("fs");
const path = require("path");
const { buildGraph } = require("./graph-lib");

const PORT = Number(process.env.PORT || 4010);
const DATA_DIR = path.join(__dirname, "..", "data");
const EVENT_FILE = path.join(DATA_DIR, "events.ndjson");

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function sendJson(res, code, payload) {
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
  });
  res.end(JSON.stringify(payload));
}

function normalizeEvent(raw) {
  return {
    eventId: raw.eventId || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    sourceApp: raw.sourceApp || "unknown",
    sourceConversationId: raw.sourceConversationId || "unknown-conversation",
    role: raw.role || "user",
    content: String(raw.content || ""),
    timestamp: raw.timestamp || new Date().toISOString(),
    url: raw.url || "",
    metadata: raw.metadata || {},
  };
}

function appendEvent(event) {
  ensureDataDir();
  fs.appendFileSync(EVENT_FILE, `${JSON.stringify(event)}\n`, "utf8");
}

function readAllEvents() {
  if (!fs.existsSync(EVENT_FILE)) return [];
  const text = fs.readFileSync(EVENT_FILE, "utf8");
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

const server = http.createServer((req, res) => {
  if (req.method === "OPTIONS") {
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === "GET" && req.url === "/health") {
    return sendJson(res, 200, { ok: true, service: "ingest-server" });
  }

  if (req.method === "GET" && req.url === "/graph") {
    try {
      const events = readAllEvents();
      const graph = buildGraph(events);
      return sendJson(res, 200, { ok: true, graph });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (req.method === "POST" && req.url === "/events") {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString("utf8");
    });
    req.on("end", () => {
      try {
        const payload = JSON.parse(body || "{}");
        const events = Array.isArray(payload) ? payload : [payload];
        const written = [];
        for (const item of events) {
          const event = normalizeEvent(item);
          appendEvent(event);
          written.push(event.eventId);
        }
        return sendJson(res, 200, { ok: true, written });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    });
    return;
  }

  return sendJson(res, 404, { ok: false, error: "Not Found" });
});

server.listen(PORT, () => {
  console.log(`Ingest server listening on http://localhost:${PORT}`);
  console.log(`Writing events to ${EVENT_FILE}`);
});

