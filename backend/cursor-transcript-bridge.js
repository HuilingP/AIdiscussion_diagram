const fs = require("fs");
const path = require("path");
const os = require("os");
const http = require("http");

const INGEST_HOST = process.env.INGEST_HOST || "127.0.0.1";
const INGEST_PORT = Number(process.env.INGEST_PORT || 4010);
const POLL_MS = Number(process.env.POLL_MS || 2000);
const MAX_CONTENT = 4000;

function guessDefaultTranscriptDir() {
  const home = os.homedir();
  return path.join(home, ".cursor");
}

function usage() {
  console.log("Usage:");
  console.log("  node backend/cursor-transcript-bridge.js <cursor_base_dir>");
  console.log("");
  console.log("Example:");
  console.log("  node backend/cursor-transcript-bridge.js ~/.cursor");
}

function normalizeTranscriptRoot(input) {
  if (!input) return guessDefaultTranscriptDir();
  if (input.startsWith("~")) return path.join(os.homedir(), input.slice(1));
  return path.resolve(process.cwd(), input);
}

function listTranscriptFiles(root) {
  const out = [];
  function walk(dir, depth = 0) {
    if (depth > 6) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        out.push(full);
      } else if (entry.isFile() && entry.name.endsWith(".txt") && full.includes(`${path.sep}agent-transcripts${path.sep}`)) {
        out.push(full);
      }
    }
  }
  walk(root, 0);
  return out;
}

function truncate(text) {
  return String(text || "").replace(/\s+/g, " ").trim().slice(0, MAX_CONTENT);
}

function stringFromUnknown(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part.text === "string") return part.text;
        if (part && typeof part.content === "string") return part.content;
        return "";
      })
      .filter(Boolean)
      .join(" ");
  }
  if (content && typeof content.text === "string") return content.text;
  if (content && typeof content.content === "string") return content.content;
  return "";
}

function toRole(rawRole) {
  const role = String(rawRole || "").toLowerCase();
  if (!role) return null;
  if (role.includes("user") || role === "human") return "user";
  if (role.includes("assistant") || role.includes("ai")) return "assistant";
  if (role.includes("system")) return "system";
  return null;
}

function extractTurns(node, turns = []) {
  if (!node) return turns;
  if (Array.isArray(node)) {
    node.forEach((x) => extractTurns(x, turns));
    return turns;
  }
  if (typeof node !== "object") return turns;

  const role = toRole(node.role || node.author || node.type);
  const content = stringFromUnknown(node.content || node.text || node.message || node.value);
  const ts = node.timestamp || node.createdAt || node.created_at || node.time || null;
  if (role && content) {
    turns.push({ role, content: truncate(content), timestamp: ts });
  }

  for (const value of Object.values(node)) {
    if (value && typeof value === "object") extractTurns(value, turns);
  }
  return turns;
}

function postEvents(events) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(events);
    const req = http.request(
      {
        host: INGEST_HOST,
        port: INGEST_PORT,
        method: "POST",
        path: "/events",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => {
          data += chunk.toString("utf8");
        });
        res.on("end", () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(data);
          } else {
            reject(new Error(`Ingest failed: ${res.statusCode} ${data}`));
          }
        });
      }
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

function toConversationId(filePath) {
  return path.basename(filePath).replace(/\.(jsonl|txt)$/, "");
}

function toIsoOrNow(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return new Date().toISOString();
  return d.toISOString();
}

function toEventsFromTurns(turns, filePath, sentSignatures) {
  const events = [];
  for (let t = 0; t < turns.length; t += 1) {
    const turn = turns[t];
    if (!turn.content || turn.content.length < 4) continue;
    const signature = turnSignature(filePath, turn);
    if (sentSignatures.has(signature)) continue;
    sentSignatures.add(signature);
    events.push({
      eventId: `cursor-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      sourceApp: "cursor-ide",
      sourceConversationId: toConversationId(filePath),
      role: turn.role,
      content: turn.content,
      timestamp: turn.timestamp ? toIsoOrNow(turn.timestamp) : new Date().toISOString(),
      url: "cursor://chat",
      metadata: {
        transcriptFile: filePath,
      },
    });
  }
  return events;
}

function turnSignature(filePath, turn) {
  return `${filePath}:${turn.role}:${turn.content.slice(0, 220)}`;
}

function cleanAgentText(text) {
  const lines = String(text || "")
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean)
    .filter((line) => !/^<\/?user_query>$/i.test(line))
    .filter((line) => !/^\[(Thinking|Tool call|Tool result)/i.test(line))
    .filter((line) => !/^target_mode_id:/i.test(line))
    .filter((line) => !/^explanation:/i.test(line))
    .filter((line) => !/^questions:/i.test(line))
    .filter((line) => !/^title:/i.test(line));
  return truncate(lines.join("\n"));
}

function parseTurnsFromText(text) {
  const state = {
    currentRole: null,
    currentLines: [],
  };
  const turns = [];

  const flushCurrent = () => {
    if (!state.currentRole || state.currentLines.length === 0) return;
    const content = cleanAgentText(state.currentLines.join("\n"));
    if (content.length >= 4) {
      turns.push({ role: state.currentRole, content, timestamp: null });
    }
    state.currentLines = [];
  };

  const lines = String(text || "").split("\n");

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^user:\s*$/i.test(line)) {
      flushCurrent();
      state.currentRole = "user";
      continue;
    }
    if (/^assistant:\s*$/i.test(line)) {
      flushCurrent();
      state.currentRole = "assistant";
      continue;
    }
    if (!state.currentRole) continue;
    state.currentLines.push(line);
  }
  flushCurrent();

  return turns;
}

function parseTurnsFromJsonlChunk(text) {
  const lines = text
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
  const turns = [];
  for (let i = 0; i < lines.length; i += 1) {
    let obj = null;
    try {
      obj = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    extractTurns(obj, turns);
  }
  return turns;
}

function seedSignaturesForFile(filePath, sentSignatures) {
  let fullText = "";
  try {
    fullText = fs.readFileSync(filePath, "utf8");
  } catch {
    return;
  }
  const turns = filePath.endsWith(".jsonl") ? parseTurnsFromJsonlChunk(fullText) : parseTurnsFromText(fullText);
  for (const turn of turns) {
    if (!turn.content || turn.content.length < 4) continue;
    sentSignatures.add(turnSignature(filePath, turn));
  }
}

async function processFile(filePath, cursorState, sentSignatures) {
  const stat = fs.statSync(filePath);
  const prev = cursorState.get(filePath) || 0;
  if (stat.size <= prev) return { added: 0 };

  const fullText = fs.readFileSync(filePath, "utf8");
  cursorState.set(filePath, stat.size);

  const turns = filePath.endsWith(".jsonl") ? parseTurnsFromJsonlChunk(fullText) : parseTurnsFromText(fullText);
  const events = toEventsFromTurns(turns, filePath, sentSignatures);

  if (events.length > 0) {
    await postEvents(events);
  }
  return { added: events.length };
}

async function main() {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    usage();
    process.exit(0);
  }

  const inputRoot = process.argv[2];

  const root = normalizeTranscriptRoot(inputRoot);
  if (!fs.existsSync(root)) {
    console.error(`Path not found: ${root}`);
    console.error("Please pass your Cursor directory explicitly.");
    process.exit(1);
  }

  console.log(`[bridge] scanning transcripts under: ${root}`);
  console.log(`[bridge] ingest target: http://${INGEST_HOST}:${INGEST_PORT}/events`);

  const cursorState = new Map();
  const sentSignatures = new Set();

  for (const file of listTranscriptFiles(root)) {
    try {
      const size = fs.statSync(file).size;
      cursorState.set(file, size);
      seedSignaturesForFile(file, sentSignatures);
    } catch {}
  }
  console.log(`[bridge] initialized with ${cursorState.size} existing transcript files`);
  console.log("[bridge] waiting for new chat lines...");

  setInterval(async () => {
    const files = listTranscriptFiles(root);
    let total = 0;
    for (const file of files) {
      try {
        const result = await processFile(file, cursorState, sentSignatures);
        total += result.added;
      } catch (err) {
        console.error(`[bridge] failed: ${path.basename(file)}: ${err.message}`);
      }
    }
    if (total > 0) {
      console.log(`[bridge] forwarded ${total} cursor events`);
    }
  }, POLL_MS);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

