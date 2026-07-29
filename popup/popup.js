const storage = chrome.storage.local;

const refs = {
  globalEnabled: document.getElementById("globalEnabled"),
  debugEnabled: document.getElementById("debugEnabled"),
  clearLogs: document.getElementById("clearLogs"),
  form: document.getElementById("ruleForm"),
  method: document.getElementById("method"),
  status: document.getElementById("status"),
  urlPattern: document.getElementById("urlPattern"),
  delayMs: document.getElementById("delayMs"),
  body: document.getElementById("body"),
  headers: document.getElementById("headers"),
  rules: document.getElementById("rules"),
  debugLogs: document.getElementById("debugLogs")
};

const defaultState = {
  enabled: true,
  debugEnabled: false,
  rules: [],
  debugLogs: []
};

function parseHeaders(text) {
  const headers = {};
  const lines = String(text || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  for (const line of lines) {
    const separator = line.indexOf(":");
    if (separator <= 0) {
      continue;
    }
    const key = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (key) {
      headers[key] = value;
    }
  }

  if (!headers["content-type"]) {
    headers["content-type"] = "application/json";
  }

  return headers;
}

function formatHeaders(headers) {
  return Object.entries(headers || {})
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
}

function normalizeRule(rule) {
  return {
    id: String(rule.id || `${Date.now()}-${Math.random().toString(16).slice(2)}`),
    enabled: rule.enabled !== false,
    method: String(rule.method || "*").toUpperCase(),
    urlPattern: String(rule.urlPattern || "").trim(),
    status: Number.isFinite(Number(rule.status)) ? Number(rule.status) : 200,
    delayMs: Number.isFinite(Number(rule.delayMs)) ? Math.max(0, Number(rule.delayMs)) : 0,
    body: typeof rule.body === "string" ? rule.body : "{}",
    headers: typeof rule.headers === "object" && rule.headers !== null ? rule.headers : { "content-type": "application/json" }
  };
}

function normalizeState(raw) {
  const safe = raw && typeof raw === "object" ? raw : defaultState;
  return {
    enabled: safe.enabled !== false,
    debugEnabled: safe.debugEnabled === true,
    rules: Array.isArray(safe.rules) ? safe.rules.map(normalizeRule) : [],
    debugLogs: Array.isArray(safe.debugLogs) ? safe.debugLogs : []
  };
}

async function getState() {
  const raw = await storage.get(defaultState);
  return normalizeState(raw);
}

async function saveState(state) {
  await storage.set(normalizeState(state));
}

function renderDebugLogs(logs) {
  refs.debugLogs.innerHTML = "";

  if (!logs.length) {
    const empty = document.createElement("p");
    empty.className = "rule-meta";
    empty.textContent = "No debug logs yet.";
    refs.debugLogs.appendChild(empty);
    return;
  }

  const sorted = [...logs].slice(-80).reverse();
  for (const log of sorted) {
    const item = document.createElement("article");
    item.className = "debug-log";

    const kind = document.createElement("div");
    kind.className = "debug-log-kind";
    kind.textContent = String(log.kind || "event");

    const ts = document.createElement("div");
    ts.className = "debug-log-meta";
    ts.textContent = new Date(Number(log.ts || Date.now())).toLocaleTimeString();

    const details = document.createElement("div");
    details.className = "debug-log-meta";
    details.textContent = JSON.stringify(log.details || {});

    const frame = document.createElement("div");
    frame.className = "debug-log-meta";
    frame.textContent = String(log.frameUrl || "");

    item.appendChild(kind);
    item.appendChild(ts);
    item.appendChild(details);
    if (log.frameUrl) {
      item.appendChild(frame);
    }

    refs.debugLogs.appendChild(item);
  }
}

function renderRule(rule) {
  const wrapper = document.createElement("article");
  wrapper.className = "rule";

  const head = document.createElement("div");
  head.className = "rule-head";

  const title = document.createElement("div");
  title.className = "rule-title";
  title.textContent = `${rule.method} ${rule.urlPattern}`;

  const toggle = document.createElement("input");
  toggle.type = "checkbox";
  toggle.checked = rule.enabled;

  head.appendChild(title);
  head.appendChild(toggle);

  const meta = document.createElement("div");
  meta.className = "rule-meta";
  meta.textContent = `status ${rule.status}, delay ${rule.delayMs}ms`;

  const actions = document.createElement("div");
  actions.className = "rule-actions";

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.textContent = "Copy";

  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "danger";
  removeBtn.textContent = "Delete";

  actions.appendChild(copyBtn);
  actions.appendChild(removeBtn);

  wrapper.appendChild(head);
  wrapper.appendChild(meta);
  wrapper.appendChild(actions);

  toggle.addEventListener("change", async () => {
    const state = await getState();
    state.rules = state.rules.map((item) =>
      item.id === rule.id ? { ...item, enabled: toggle.checked } : item
    );
    await saveState(state);
    await render();
  });

  removeBtn.addEventListener("click", async () => {
    const state = await getState();
    state.rules = state.rules.filter((item) => item.id !== rule.id);
    await saveState(state);
    await render();
  });

  copyBtn.addEventListener("click", () => {
    refs.method.value = rule.method;
    refs.status.value = String(rule.status);
    refs.urlPattern.value = rule.urlPattern;
    refs.delayMs.value = String(rule.delayMs);
    refs.body.value = rule.body;
    refs.headers.value = formatHeaders(rule.headers);
  });

  return wrapper;
}

async function render() {
  const state = await getState();
  refs.globalEnabled.checked = state.enabled;
  refs.debugEnabled.checked = state.debugEnabled;
  refs.rules.innerHTML = "";
  renderDebugLogs(state.debugLogs);

  if (!state.rules.length) {
    const empty = document.createElement("p");
    empty.className = "rule-meta";
    empty.textContent = "No rules yet. Add one above.";
    refs.rules.appendChild(empty);
    return;
  }

  for (const rule of state.rules) {
    refs.rules.appendChild(renderRule(rule));
  }
}

refs.globalEnabled.addEventListener("change", async () => {
  const state = await getState();
  state.enabled = refs.globalEnabled.checked;
  await saveState(state);
});

refs.debugEnabled.addEventListener("change", async () => {
  const state = await getState();
  state.debugEnabled = refs.debugEnabled.checked;
  await saveState(state);
  await render();
});

refs.clearLogs.addEventListener("click", async () => {
  await storage.set({ debugLogs: [] });
  await render();
});

refs.form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const rule = normalizeRule({
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    enabled: true,
    method: refs.method.value,
    status: Number(refs.status.value || 500),
    urlPattern: refs.urlPattern.value,
    delayMs: Number(refs.delayMs.value || 0),
    body: refs.body.value,
    headers: parseHeaders(refs.headers.value)
  });

  if (!rule.urlPattern) {
    return;
  }

  const state = await getState();
  state.rules.unshift(rule);
  await saveState(state);

  refs.urlPattern.value = "";
  refs.delayMs.value = "0";

  await render();
});

render();

storage.onChanged.addListener(async (changes, areaName) => {
  if (areaName !== "local") {
    return;
  }

  if (changes.debugLogs || changes.debugEnabled || changes.enabled || changes.rules) {
    await render();
  }
});
