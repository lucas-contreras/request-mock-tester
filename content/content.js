const STATE_MESSAGE_TYPE = "request-mock-tester:state-message";
const STATE_REQUEST_MESSAGE_TYPE = "request-mock-tester:state-request";
const DEBUG_LOG_MESSAGE_TYPE = "request-mock-tester:debug-log";
const READY_MESSAGE_TYPE = "request-mock-tester:ready";
const MAX_DEBUG_LOGS = 200;

let injectedReady = false;
let latestState = { enabled: true, debugEnabled: false, rules: [] };

function toBoolean(value, fallback) {
  if (typeof value === "boolean") {
    return value;
  }
  return fallback;
}

function normalizeRule(rule) {
  return {
    id: String(rule.id || `${Date.now()}-${Math.random().toString(16).slice(2)}`),
    enabled: toBoolean(rule.enabled, true),
    method: String(rule.method || "*").toUpperCase(),
    urlPattern: String(rule.urlPattern || "").trim(),
    status: Number.isFinite(Number(rule.status)) ? Number(rule.status) : 200,
    delayMs: Number.isFinite(Number(rule.delayMs)) ? Number(rule.delayMs) : 0,
    body: typeof rule.body === "string" ? rule.body : "{}",
    headers: typeof rule.headers === "object" && rule.headers !== null ? rule.headers : {}
  };
}

function normalizeState(raw) {
  const rules = Array.isArray(raw.rules) ? raw.rules.map(normalizeRule) : [];
  return {
    enabled: toBoolean(raw.enabled, true),
    debugEnabled: toBoolean(raw.debugEnabled, false),
    rules
  };
}

function dispatchState(state) {
  latestState = state;

  if (!injectedReady) {
    return;
  }

  const message = {
    type: STATE_MESSAGE_TYPE,
    payload: state
  };

  // Retry a few times to avoid timing gaps during page bootstrap.
  window.postMessage(message, "*");
  setTimeout(() => window.postMessage(message, "*"), 50);
  setTimeout(() => window.postMessage(message, "*"), 250);
}

async function loadState() {
  const raw = await chrome.storage.local.get({ enabled: true, debugEnabled: false, rules: [], debugLogs: [] });
  return normalizeState(raw);
}

async function appendDebugLog(entry) {
  const current = await chrome.storage.local.get({ debugLogs: [] });
  const existing = Array.isArray(current.debugLogs) ? current.debugLogs : [];
  const next = [...existing, entry].slice(-MAX_DEBUG_LOGS);
  await chrome.storage.local.set({ debugLogs: next });
}

function injectPageScript() {
  const script = document.createElement("script");
  script.src = chrome.runtime.getURL("content/injected.js");
  script.async = false;
  script.dataset.source = "request-mock-tester";
  (document.documentElement || document.head || document.body).appendChild(script);
  script.remove();
}

injectPageScript();

loadState()
  .then((state) => {
    latestState = state;
    dispatchState(state);
  })
  .catch(() => {
    const fallback = { enabled: true, debugEnabled: false, rules: [] };
    latestState = fallback;
    dispatchState(fallback);
  });

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") {
    return;
  }

  if (!changes.enabled && !changes.rules) {
    return;
  }

  loadState().then(dispatchState).catch(() => {
    const fallback = { enabled: true, debugEnabled: false, rules: [] };
    latestState = fallback;
    dispatchState(fallback);
  });
});

window.addEventListener("message", (event) => {
  if (event.source !== window || !event.data || typeof event.data !== "object") {
    return;
  }

  if (event.data.type === READY_MESSAGE_TYPE) {
    injectedReady = true;
    dispatchState(latestState);
    return;
  }

  if (event.data.type === STATE_REQUEST_MESSAGE_TYPE) {
    loadState()
      .then((state) => {
        dispatchState(state);
      })
      .catch(() => {
        dispatchState({ enabled: true, debugEnabled: false, rules: [] });
      });
    return;
  }

  if (event.data.type === DEBUG_LOG_MESSAGE_TYPE) {
    loadState()
      .then((state) => {
        if (!state.debugEnabled) {
          return;
        }

        const payload = event.data.payload && typeof event.data.payload === "object" ? event.data.payload : {};
        return appendDebugLog({
          ts: Date.now(),
          frameUrl: window.location.href,
          ...payload
        });
      })
      .catch(() => {
        // Ignore logging failures.
      });
  }
});
