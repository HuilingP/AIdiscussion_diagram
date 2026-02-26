const INGEST_URL = "http://localhost:4010/events";

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== "THOUGHT_PATH_EVENT") return;

  const payload = {
    ...msg.payload,
    metadata: {
      ...(msg.payload?.metadata || {}),
      tabUrl: sender?.tab?.url || "",
      tabId: sender?.tab?.id || null,
    },
  };

  fetch(INGEST_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
    .then(() => sendResponse({ ok: true }))
    .catch((err) => sendResponse({ ok: false, error: err.message }));

  return true;
});

