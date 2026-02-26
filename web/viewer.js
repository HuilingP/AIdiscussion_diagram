const svg = document.getElementById("graph");
const statsEl = document.getElementById("stats");
const detailEl = document.getElementById("detail");
const queryInput = document.getElementById("queryInput");
const recallBtn = document.getElementById("recallBtn");
const recallResultEl = document.getElementById("recallResult");
const RECALL_THRESHOLD = 0.15;
let graphData = null;

function edgeColor(type) {
  if (type === "backtrack") return "#f97316";
  if (type === "branch") return "#22c55e";
  return "#60a5fa";
}

function safe(text) {
  return String(text || "").replace(/[<>&]/g, (m) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[m]));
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

function nodeLayout(index, total) {
  const cols = Math.ceil(Math.sqrt(total));
  const col = index % cols;
  const row = Math.floor(index / cols);
  return { x: 130 + col * 260, y: 120 + row * 220 };
}

function drawGraph(graph, highlight = { nodeIds: new Set(), edgeKeys: new Set() }) {
  svg.innerHTML = "";
  const pos = new Map();

  graph.nodes.forEach((n, i) => {
    pos.set(n.nodeId, nodeLayout(i, graph.nodes.length));
  });

  for (const e of graph.edges) {
    const a = pos.get(e.fromNodeId);
    const b = pos.get(e.toNodeId);
    if (!a || !b) continue;
    const edgeKey = `${e.fromNodeId}->${e.toNodeId}:${e.edgeType}`;
    const focused = highlight.edgeKeys.has(edgeKey);

    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("x1", a.x);
    line.setAttribute("y1", a.y);
    line.setAttribute("x2", b.x);
    line.setAttribute("y2", b.y);
    line.setAttribute("stroke", edgeColor(e.edgeType));
    line.setAttribute("stroke-width", focused ? "5" : "3");
    line.setAttribute("opacity", focused ? "1" : "0.35");
    svg.appendChild(line);

    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
    label.setAttribute("x", String((a.x + b.x) / 2 + 8));
    label.setAttribute("y", String((a.y + b.y) / 2 - 8));
    label.setAttribute("fill", focused ? "#e2e8f0" : "#94a3b8");
    label.setAttribute("font-size", "12");
    label.textContent = e.edgeType;
    svg.appendChild(label);
  }

  for (const n of graph.nodes) {
    const p = pos.get(n.nodeId);
    if (!p) continue;
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.style.cursor = "pointer";
    g.dataset.nodeId = n.nodeId;
    const focused = highlight.nodeIds.size === 0 || highlight.nodeIds.has(n.nodeId);

    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    circle.setAttribute("cx", String(p.x));
    circle.setAttribute("cy", String(p.y));
    circle.setAttribute("r", "42");
    circle.setAttribute("fill", focused ? "#1d4ed8" : "#172554");
    circle.setAttribute("stroke", "#93c5fd");
    circle.setAttribute("stroke-width", "2");
    circle.setAttribute("opacity", focused ? "1" : "0.4");

    const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
    text.setAttribute("x", String(p.x));
    text.setAttribute("y", String(p.y + 4));
    text.setAttribute("fill", "#f8fafc");
    text.setAttribute("font-size", "11");
    text.setAttribute("text-anchor", "middle");
    text.textContent = n.nodeId;

    g.appendChild(circle);
    g.appendChild(text);
    g.addEventListener("click", () => {
      detailEl.innerHTML = `
        <div><b>${safe(n.nodeId)}</b></div>
        <div class="small">来源：${safe(n.sourceApp)}</div>
        <div class="small">时间：${safe(n.startAt)} ~ ${safe(n.endAt)}</div>
        <hr />
        <div><b>主题</b></div>
        <div>${safe(n.title)}</div>
        <div style="margin-top:8px;"><b>问题摘要</b></div>
        <div>${safe(n.summary?.question || "")}</div>
        <div style="margin-top:8px;"><b>回答摘要</b></div>
        <div>${safe(n.summary?.answer || "")}</div>
      `;
    });
    svg.appendChild(g);
  }

  statsEl.innerHTML = `
    <div><b>节点数：</b>${graph.nodeCount}</div>
    <div><b>边数：</b>${graph.edgeCount}</div>
    <div class="small">生成时间：${safe(graph.generatedAt)}</div>
    <div class="small" style="margin-top:6px;">边类型：jump(跨源跳转), branch(分支), backtrack(回溯)</div>
  `;
}

function nodeSearchText(node) {
  return [node.searchableText, node.title, node.summary?.question || "", node.summary?.answer || ""]
    .filter(Boolean)
    .join(" ");
}

function buildPathNeighborhood(graph, centerNodeId) {
  const nodeIds = new Set([centerNodeId]);
  const edgeKeys = new Set();
  for (const e of graph.edges) {
    const key = `${e.fromNodeId}->${e.toNodeId}:${e.edgeType}`;
    if (e.fromNodeId === centerNodeId || e.toNodeId === centerNodeId) {
      nodeIds.add(e.fromNodeId);
      nodeIds.add(e.toNodeId);
      edgeKeys.add(key);
    }
  }
  return { nodeIds, edgeKeys };
}

function recallPaths(question) {
  const qTokens = tokenize(question);
  const scored = graphData.nodes
    .map((n) => ({
      node: n,
      score: jaccard(qTokens, tokenize(nodeSearchText(n))),
    }))
    .sort((a, b) => b.score - a.score);

  const top = scored[0];
  if (!top || top.score < RECALL_THRESHOLD) {
    recallResultEl.innerHTML = `未发现足够相似的历史路径（阈值 ${RECALL_THRESHOLD}）`;
    drawGraph(graphData);
    return;
  }

  const neighborhood = buildPathNeighborhood(graphData, top.node.nodeId);
  drawGraph(graphData, neighborhood);

  const top3 = scored
    .slice(0, 3)
    .map((x) => `${safe(x.node.nodeId)}(${x.score.toFixed(2)})`)
    .join("、");

  recallResultEl.innerHTML = `
    召回节点：<b>${safe(top.node.nodeId)}</b>（相似度 ${top.score.toFixed(2)}）<br/>
    主题：${safe(top.node.title)}<br/>
    候选：${top3}
  `;

  detailEl.innerHTML = `
    <div><b>${safe(top.node.nodeId)} · 历史路径召回</b></div>
    <div class="small">来源：${safe(top.node.sourceApp)}</div>
    <div style="margin-top:8px;"><b>历史问题摘要</b></div>
    <div>${safe(top.node.summary?.question || "")}</div>
    <div style="margin-top:8px;"><b>历史回答摘要</b></div>
    <div>${safe(top.node.summary?.answer || "")}</div>
  `;
}

function bindRecall() {
  recallBtn.addEventListener("click", () => {
    const question = queryInput.value.trim();
    if (!question) {
      recallResultEl.textContent = "请先输入一个新问题";
      return;
    }
    recallPaths(question);
  });
}

async function bootstrap() {
  try {
    const res = await fetch("./graph.json");
    if (!res.ok) throw new Error(`Failed to load graph.json: ${res.status}`);
    graphData = await res.json();
    drawGraph(graphData);
    bindRecall();
  } catch (err) {
    statsEl.textContent = err.message;
  }
}

bootstrap();

