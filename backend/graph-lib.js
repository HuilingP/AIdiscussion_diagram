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
  const markers = [
    "回到",
    "继续上个",
    "继续之前",
    "回到刚才",
    "back to",
    "return to",
    "continue previous",
  ];
  const lower = String(text || "").toLowerCase();
  return markers.some((m) => lower.includes(m));
}

function summarize(nodeEvents) {
  const userTurns = nodeEvents.filter((e) => e.role === "user").map((e) => e.content);
  const assistantTurns = nodeEvents.filter((e) => e.role !== "user").map((e) => e.content);
  const question = userTurns[userTurns.length - 1] || userTurns[0] || "";
  const answer = assistantTurns[assistantTurns.length - 1] || "";
  return {
    question: question.slice(0, 180),
    answer: answer.slice(0, 220),
    highlights: [question, answer].filter(Boolean).map((x) => x.slice(0, 80)),
  };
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
      title: seedEvent.content.slice(0, 36) || `Node ${nodes.length + 1}`,
      sourceApp: seedEvent.sourceApp,
      startAt: seedEvent.timestamp,
      endAt: seedEvent.timestamp,
      eventIds: [seedEvent.eventId],
      events: [seedEvent],
      userQuestions: seedEvent.role === "user" ? [seedEvent.content] : [],
      summary: null,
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
      const base = node.userQuestions.join(" ");
      const sim = jaccard(queryTokens, tokenize(base));
      if (!best || sim > best.sim) best = { node, sim };
    }
    if (best && best.sim >= 0.06) return best.node;
    return nodes[nodes.length - 2];
  }

  const ordered = [...events].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  for (const event of ordered) {
    if (!currentNode) {
      currentNode = createNode(event);
      currentUserTokens = event.role === "user" ? tokenize(event.content) : [];
      continue;
    }

    const isUser = event.role === "user";
    const userSimilarity = isUser ? jaccard(currentUserTokens, tokenize(event.content)) : 1;
    const isBacktrack = isUser && detectBacktrack(event.content);
    const sourceChanged = event.sourceApp !== currentNode.sourceApp;
    const timeGapMin = minutesBetween(currentNode.endAt, event.timestamp);
    const shouldSplit = isUser && (userSimilarity < 0.22 || sourceChanged || timeGapMin > 8);

    if (isBacktrack && nodes.length >= 2 && isUser) {
      const target = bestBacktrackTarget(event.content);
      edges.push({
        fromNodeId: currentNode.nodeId,
        toNodeId: target.nodeId,
        edgeType: "backtrack",
        confidence: 0.8,
        triggerEventId: event.eventId,
      });
      currentNode = target;
      currentNode.events.push(event);
      currentNode.eventIds.push(event.eventId);
      currentNode.userQuestions.push(event.content);
      currentNode.endAt = event.timestamp;
      currentUserTokens = tokenize(currentNode.userQuestions.join(" "));
      continue;
    }

    if (shouldSplit) {
      const prevNode = currentNode;
      const newNode = createNode(event);
      const edgeType = sourceChanged ? "jump" : "branch";
      edges.push({
        fromNodeId: prevNode.nodeId,
        toNodeId: newNode.nodeId,
        edgeType,
        confidence: sourceChanged ? 0.75 : 0.62,
        triggerEventId: event.eventId,
      });
      currentNode = newNode;
      currentUserTokens = tokenize(newNode.userQuestions.join(" "));
    } else {
      currentNode.events.push(event);
      currentNode.eventIds.push(event.eventId);
      if (isUser) currentNode.userQuestions.push(event.content);
      currentNode.endAt = event.timestamp;
      currentUserTokens = tokenize(currentNode.userQuestions.join(" "));
    }
  }

  for (const node of nodes) {
    node.summary = summarize(node.events);
    node.searchableText = [
      node.title,
      node.summary?.question || "",
      node.summary?.answer || "",
      ...node.events.map((e) => e.content || ""),
    ]
      .join(" ")
      .slice(0, 6000);
    node.eventCount = node.events.length;
    delete node.userQuestions;
    delete node.events;
  }

  return {
    generatedAt: new Date().toISOString(),
    nodeCount: nodes.length,
    edgeCount: edges.length,
    nodes,
    edges,
  };
}

module.exports = { buildGraph };

