(function initThoughtPathCollector() {
  const sourceApp = detectSourceApp();
  const localEvents = [];
  const state = { minimized: false };
  const ui = createOverlay();
  const emittedByKey = new Map();
  const pendingTimers = new Map();
  const MIN_TEXT_LEN = 8;
  const EMIT_DEBOUNCE_MS = 900;
  const MAX_EVENTS = 300;

  function detectSourceApp() {
    const host = location.hostname;
    if (host.includes("openai.com") || host.includes("chatgpt.com")) return "chatgpt-web";
    if (host.includes("claude.ai")) return "claude-web";
    if (host.includes("gemini.google.com")) return "gemini-web";
    return "unknown-web";
  }

  function getConversationId() {
    const path = location.pathname || "/";
    const parts = path.split("/").filter(Boolean);
    return parts[parts.length - 1] || "default";
  }

  function getCandidateNodes() {
    const selectors = ["[data-message-author-role]", "[data-testid*='message']"];
    const all = [];
    for (const sel of selectors) {
      document.querySelectorAll(sel).forEach((el) => all.push(el));
    }
    return all;
  }

  function inferRole(el) {
    const explicit = el.getAttribute("data-message-author-role");
    if (explicit) return explicit === "assistant" ? "assistant" : "user";
    const testid = (el.getAttribute("data-testid") || "").toLowerCase();
    if (testid.includes("user")) return "user";
    if (testid.includes("assistant")) return "assistant";
    return "unknown";
  }

  function extractText(el) {
    const cloned = el.cloneNode(true);
    cloned.querySelectorAll("button, svg, img, nav, footer, style, script").forEach((n) => n.remove());
    return (cloned.textContent || "").replace(/\s+/g, " ").trim();
  }

  function messageKey(el, role) {
    const id =
      el.getAttribute("data-message-id") ||
      el.getAttribute("data-testid") ||
      el.id ||
      `${role}-${Array.from(document.querySelectorAll("[data-message-author-role]")).indexOf(el)}`;
    return `${sourceApp}:${getConversationId()}:${id}`;
  }

  function commitEvent(messageKeyValue, role, content) {
    const text = String(content || "").trim();
    if (!text || text.length < MIN_TEXT_LEN) return;
    const previous = emittedByKey.get(messageKeyValue);
    if (previous && previous === text) return;
    emittedByKey.set(messageKeyValue, text);

    const payload = {
      eventId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      sourceApp,
      sourceConversationId: getConversationId(),
      role,
      content: text.slice(0, 4000),
      timestamp: new Date().toISOString(),
      url: location.href,
    };

    chrome.runtime.sendMessage({ type: "THOUGHT_PATH_EVENT", payload });
    localEvents.push(payload);
    if (localEvents.length > MAX_EVENTS) localEvents.shift();
    renderGraph(buildGraph(localEvents));
  }

  function scheduleEmit(el) {
    const role = inferRole(el);
    if (role === "unknown") return;
    const text = extractText(el);
    if (text.length < MIN_TEXT_LEN) return;
    const key = messageKey(el, role);
    if (pendingTimers.has(key)) clearTimeout(pendingTimers.get(key));
    const timer = setTimeout(() => {
      commitEvent(key, role, text);
      pendingTimers.delete(key);
    }, EMIT_DEBOUNCE_MS);
    pendingTimers.set(key, timer);
  }

  function scanAndEmit() {
    const nodes = getCandidateNodes();
    for (const el of nodes) {
      scheduleEmit(el);
    }
  }

  function tokenize(text) {
    const raw = String(text || "").toLowerCase();
    const latinTokens = raw
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((x) => x.length >= 2);
    const cjkChars = Array.from(raw.replace(/[^\p{Script=Han}]/gu, ""));
    const cjkBigrams = [];
    for (let i = 0; i < cjkChars.length - 1; i += 1) {
      cjkBigrams.push(`${cjkChars[i]}${cjkChars[i + 1]}`);
    }
    return [...latinTokens, ...cjkBigrams];
  }

  function jaccard(aTokens, bTokens) {
    const a = new Set(aTokens);
    const b = new Set(bTokens);
    if (a.size === 0 && b.size === 0) return 1;
    let inter = 0;
    for (const t of a) {
      if (b.has(t)) inter += 1;
    }
    const union = a.size + b.size - inter;
    return union === 0 ? 0 : inter / union;
  }

  function detectBacktrack(text) {
    const markers = ["回到", "继续上个", "继续之前", "回到刚才", "back to", "return to"];
    const lower = String(text || "").toLowerCase();
    return markers.some((m) => lower.includes(m));
  }

  function buildGraph(events) {
    const nodes = [];
    const edges = [];
    let currentNode = null;
    let currentUserTokens = [];

    function createNode(seedEvent) {
      const nodeId = `node_${nodes.length + 1}`;
      const node = {
        nodeId,
        title: seedEvent.content.slice(0, 24),
        sourceApp: seedEvent.sourceApp,
        startAt: seedEvent.timestamp,
        endAt: seedEvent.timestamp,
        count: 1,
        userQuestions: seedEvent.role === "user" ? [seedEvent.content] : [],
      };
      nodes.push(node);
      return node;
    }

    function minutesBetween(a, b) {
      return Math.abs(new Date(b).getTime() - new Date(a).getTime()) / (1000 * 60);
    }

    function bestBacktrackTarget(userText) {
      if (nodes.length < 2) return null;
      const queryTokens = tokenize(userText);
      let best = null;
      for (const node of nodes.slice(0, -1)) {
        const sim = jaccard(queryTokens, tokenize(node.userQuestions.join(" ")));
        if (!best || sim > best.sim) best = { node, sim };
      }
      if (best && best.sim >= 0.06) return best.node;
      return nodes[nodes.length - 2];
    }

    for (const event of events) {
      if (!currentNode) {
        currentNode = createNode(event);
        currentUserTokens = event.role === "user" ? tokenize(event.content) : [];
        continue;
      }

      const isUser = event.role === "user";
      const sim = isUser ? jaccard(currentUserTokens, tokenize(event.content)) : 1;
      const sourceChanged = event.sourceApp !== currentNode.sourceApp;
      const shouldSplit = isUser && (sim < 0.22 || sourceChanged || minutesBetween(currentNode.endAt, event.timestamp) > 8);
      const isBack = isUser && detectBacktrack(event.content);

      if (isBack && nodes.length >= 2) {
        const target = bestBacktrackTarget(event.content);
        edges.push({ fromNodeId: currentNode.nodeId, toNodeId: target.nodeId, edgeType: "backtrack" });
        currentNode = target;
        currentNode.endAt = event.timestamp;
        currentNode.count += 1;
        currentNode.userQuestions.push(event.content);
        currentUserTokens = tokenize(currentNode.userQuestions.join(" "));
        continue;
      }

      if (shouldSplit) {
        const prev = currentNode;
        const next = createNode(event);
        edges.push({
          fromNodeId: prev.nodeId,
          toNodeId: next.nodeId,
          edgeType: sourceChanged ? "jump" : "branch",
        });
        currentNode = next;
        currentUserTokens = tokenize(currentNode.userQuestions.join(" "));
      } else {
        currentNode.endAt = event.timestamp;
        currentNode.count += 1;
        if (isUser) currentNode.userQuestions.push(event.content);
        currentUserTokens = tokenize(currentNode.userQuestions.join(" "));
      }
    }

    return { nodes, edges };
  }

  function createOverlay() {
    const wrap = document.createElement("div");
    wrap.id = "thought-path-overlay";
    wrap.style.cssText = [
      "position:fixed",
      "right:12px",
      "bottom:12px",
      "width:380px",
      "height:320px",
      "z-index:2147483647",
      "background:#0b1220",
      "border:1px solid #334155",
      "border-radius:10px",
      "box-shadow:0 8px 24px rgba(0,0,0,.35)",
      "display:flex",
      "flex-direction:column",
      "font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Arial,sans-serif",
      "color:#e2e8f0",
    ].join(";");

    const head = document.createElement("div");
    head.style.cssText =
      "padding:8px 10px;border-bottom:1px solid #334155;display:flex;align-items:center;justify-content:space-between;font-size:12px;";
    head.innerHTML = "<span>思考路径插件（实时）</span>";

    const btn = document.createElement("button");
    btn.textContent = "最小化";
    btn.style.cssText =
      "background:#1e293b;color:#e2e8f0;border:1px solid #475569;border-radius:6px;padding:2px 6px;cursor:pointer;font-size:12px;";

    const body = document.createElement("div");
    body.style.cssText =
      "flex:1;min-height:0;position:relative;padding:6px;display:flex;flex-direction:column;gap:6px;overflow:hidden;";

    const legend = document.createElement("div");
    legend.style.cssText = "font-size:11px;color:#94a3b8;padding:0 2px;";
    legend.textContent = "点击节点查看该节点的讨论摘要";

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 360 160");
    svg.style.width = "100%";
    svg.style.height = "160px";
    svg.style.background = "#0a1020";
    svg.style.border = "1px solid #243041";
    svg.style.borderRadius = "8px";

    const detail = document.createElement("div");
    detail.style.cssText =
      "flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;word-break:break-word;background:#0a1020;border:1px solid #243041;border-radius:8px;padding:8px;font-size:12px;line-height:1.5;";
    detail.innerHTML = "<span style='color:#94a3b8;'>等待聊天消息...</span>";

    body.appendChild(legend);
    body.appendChild(svg);
    body.appendChild(detail);

    btn.addEventListener("click", () => {
      state.minimized = !state.minimized;
      body.style.display = state.minimized ? "none" : "flex";
      wrap.style.height = state.minimized ? "40px" : "320px";
      btn.textContent = state.minimized ? "展开" : "最小化";
    });

    head.appendChild(btn);
    wrap.appendChild(head);
    wrap.appendChild(body);
    document.body.appendChild(wrap);
    return { wrap, body, svg, detail };
  }

  function edgeColor(type) {
    if (type === "backtrack") return "#f97316";
    if (type === "branch") return "#22c55e";
    return "#60a5fa";
  }

  function renderGraph(graph) {
    const svg = ui.svg;
    svg.innerHTML = "";

    function shortLabel(text, max = 10) {
      const clean = String(text || "").replace(/\s+/g, " ").trim();
      if (!clean) return "未命名";
      return clean.length > max ? `${clean.slice(0, max)}…` : clean;
    }

    function renderNodeDetail(node) {
      ui.detail.innerHTML = `
        <div style="font-weight:600;color:#e2e8f0;">${shortLabel(node.title, 30)}</div>
        <div style="font-size:11px;color:#94a3b8;margin-top:3px;">${node.sourceApp} · ${node.nodeId}</div>
        <div style="font-size:11px;color:#94a3b8;">消息数：${node.count || 0}</div>
        <div style="margin-top:8px;color:#cbd5e1;">最近问题</div>
        <div style="margin-top:2px;">${shortLabel((node.userQuestions && node.userQuestions[node.userQuestions.length - 1]) || node.title, 120)}</div>
      `;
    }

    const total = graph.nodes.length || 1;
    const cols = Math.ceil(Math.sqrt(total));
    const pos = new Map();
    graph.nodes.forEach((n, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      pos.set(n.nodeId, { x: 45 + col * 85, y: 35 + row * 60 });
    });

    for (const e of graph.edges) {
      const a = pos.get(e.fromNodeId);
      const b = pos.get(e.toNodeId);
      if (!a || !b) continue;
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", String(a.x));
      line.setAttribute("y1", String(a.y));
      line.setAttribute("x2", String(b.x));
      line.setAttribute("y2", String(b.y));
      line.setAttribute("stroke", edgeColor(e.edgeType));
      line.setAttribute("stroke-width", "2.5");
      svg.appendChild(line);
    }

    for (const n of graph.nodes) {
      const p = pos.get(n.nodeId);
      if (!p) continue;
      const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
      group.style.cursor = "pointer";

      const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("cx", String(p.x));
      c.setAttribute("cy", String(p.y));
      c.setAttribute("r", "14");
      c.setAttribute("fill", "#1d4ed8");
      c.setAttribute("stroke", "#93c5fd");
      c.setAttribute("stroke-width", "1.5");
      group.appendChild(c);

      const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
      t.setAttribute("x", String(p.x));
      t.setAttribute("y", String(p.y + 4));
      t.setAttribute("fill", "#f8fafc");
      t.setAttribute("font-size", "7");
      t.setAttribute("text-anchor", "middle");
      t.textContent = shortLabel(n.title, 3);
      group.appendChild(t);

      const caption = document.createElementNS("http://www.w3.org/2000/svg", "text");
      caption.setAttribute("x", String(p.x));
      caption.setAttribute("y", String(p.y + 22));
      caption.setAttribute("fill", "#94a3b8");
      caption.setAttribute("font-size", "7");
      caption.setAttribute("text-anchor", "middle");
      caption.textContent = shortLabel(n.title, 9);
      group.appendChild(caption);

      group.addEventListener("click", () => renderNodeDetail(n));
      svg.appendChild(group);
    }

    if (graph.nodes.length > 0) {
      renderNodeDetail(graph.nodes[graph.nodes.length - 1]);
    } else {
      ui.detail.innerHTML = "<span style='color:#94a3b8;'>等待聊天消息...</span>";
    }

    ui.wrap.title = `节点 ${graph.nodes.length} / 边 ${graph.edges.length}`;
  }

  const observer = new MutationObserver(() => {
    scanAndEmit();
  });

  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
  });

  scanAndEmit();
})();

