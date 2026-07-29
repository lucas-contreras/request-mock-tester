(() => {
  const STATE_MESSAGE_TYPE = "request-mock-tester:state-message";
  const STATE_REQUEST_MESSAGE_TYPE = "request-mock-tester:state-request";
  const DEBUG_LOG_MESSAGE_TYPE = "request-mock-tester:debug-log";
  const READY_MESSAGE_TYPE = "request-mock-tester:ready";

  const defaultState = {
    enabled: true,
    rules: []
  };

  let runtimeState = { ...defaultState };
  let lastStateRequestTs = 0;

  function emitDebug(kind, details) {
    if (!runtimeState.debugEnabled && kind !== "bootstrap") {
      return;
    }

    window.postMessage(
      {
        type: DEBUG_LOG_MESSAGE_TYPE,
        payload: {
          kind,
          details: details && typeof details === "object" ? details : {}
        }
      },
      "*"
    );
  }

  function requestState(reason) {
    const now = Date.now();
    if (now - lastStateRequestTs < 150) {
      return;
    }

    lastStateRequestTs = now;
    window.postMessage(
      {
        type: STATE_REQUEST_MESSAGE_TYPE,
        payload: { reason: String(reason || "unknown") }
      },
      "*"
    );
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function normalizeHeaders(headers) {
    if (!headers || typeof headers !== "object") {
      return { "content-type": "application/json" };
    }

    const normalized = {};
    for (const [key, value] of Object.entries(headers)) {
      if (!key) {
        continue;
      }
      normalized[String(key).toLowerCase()] = String(value);
    }

    if (!normalized["content-type"]) {
      normalized["content-type"] = "application/json";
    }

    return normalized;
  }

  function normalizeRule(rule) {
    return {
      id: String(rule.id || ""),
      enabled: rule.enabled !== false,
      method: String(rule.method || "*").toUpperCase(),
      urlPattern: String(rule.urlPattern || "").trim(),
      status: Number.isFinite(Number(rule.status)) ? Number(rule.status) : 200,
      delayMs: Number.isFinite(Number(rule.delayMs)) ? Math.max(0, Number(rule.delayMs)) : 0,
      body: typeof rule.body === "string" ? rule.body : "{}",
      headers: normalizeHeaders(rule.headers)
    };
  }

  function normalizeState(raw) {
    const safe = raw && typeof raw === "object" ? raw : defaultState;
    const rules = Array.isArray(safe.rules) ? safe.rules.map(normalizeRule) : [];

    return {
      enabled: safe.enabled !== false,
      debugEnabled: safe.debugEnabled === true,
      rules
    };
  }

  function toComparable(value) {
    return String(value || "").trim().toLowerCase();
  }

  function buildUrlCandidates(url) {
    const source = String(url || "");
    const candidates = new Set();
    candidates.add(source);

    try {
      const parsed = new URL(source, window.location.href);
      candidates.add(parsed.href);
      candidates.add(parsed.pathname);
      candidates.add(`${parsed.pathname}${parsed.search}`);

      if (parsed.pathname.endsWith("/")) {
        candidates.add(parsed.pathname.slice(0, -1));
      }
    } catch (_err) {
      // Keep fallback candidate only.
    }

    return Array.from(candidates)
      .map((entry) => toComparable(entry))
      .filter(Boolean);
  }

  function matchesRulePattern(url, rulePattern) {
    const pattern = toComparable(rulePattern);
    if (!pattern) {
      return false;
    }

    const candidates = buildUrlCandidates(url);
    for (const candidate of candidates) {
      if (candidate.includes(pattern)) {
        return true;
      }
    }

    return false;
  }

  function findRule(url, method) {
    if (!runtimeState.rules.length) {
      requestState("empty-rules-on-request");
    }

    if (!runtimeState.enabled) {
      emitDebug("request-skipped", {
        reason: "global-disabled",
        method,
        url
      });
      return null;
    }

    const requestMethod = String(method || "GET").toUpperCase();

    for (const rule of runtimeState.rules) {
      if (!rule.enabled || !rule.urlPattern) {
        continue;
      }

      const methodMatch = rule.method === "*" || rule.method === requestMethod;
      const urlMatch = matchesRulePattern(url, rule.urlPattern);

      if (methodMatch && urlMatch) {
        emitDebug("rule-matched", {
          ruleId: rule.id,
          ruleMethod: rule.method,
          rulePattern: rule.urlPattern,
          method: requestMethod,
          url
        });
        return rule;
      }
    }

    emitDebug("request-not-matched", {
      method: requestMethod,
      url,
      activeRules: runtimeState.rules.filter((rule) => rule.enabled).length
    });

    return null;
  }

  function createFetchResponse(rule) {
    return new Response(rule.body, {
      status: rule.status,
      statusText: "Mocked",
      headers: rule.headers
    });
  }

  function overrideFetch() {
    const originalFetch = window.fetch.bind(window);

    window.fetch = async function mockableFetch(input, init) {
      const request = input instanceof Request ? input : null;
      const url = request
        ? request.url
        : input instanceof URL
          ? input.href
          : String(input);
      const method = (init && init.method) || (request && request.method) || "GET";

      emitDebug("request-seen", {
        source: "fetch",
        method: String(method || "GET").toUpperCase(),
        url
      });

      const rule = findRule(url, method);
      if (!rule) {
        return originalFetch(input, init);
      }

      emitDebug("fetch-mocked", {
        method: String(method || "GET").toUpperCase(),
        url,
        status: rule.status,
        delayMs: rule.delayMs,
        ruleId: rule.id
      });

      if (rule.delayMs > 0) {
        await sleep(rule.delayMs);
      }

      return createFetchResponse(rule);
    };
  }

  function defineReadonly(xhr, key, value) {
    try {
      Object.defineProperty(xhr, key, {
        configurable: true,
        enumerable: true,
        get() {
          return value;
        }
      });
    } catch (_err) {
      // Ignore readonly property assignment failures.
    }
  }

  function emitXhrEvent(xhr, type) {
    xhr.dispatchEvent(new Event(type));
    const handler = xhr[`on${type}`];
    if (typeof handler === "function") {
      handler.call(xhr, new Event(type));
    }
  }

  function overrideXhr() {
    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;
    const originalSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;

    XMLHttpRequest.prototype.open = function patchedOpen(method, url, ...rest) {
      this.__requestMockMeta = {
        method: String(method || "GET"),
        url: String(url || "")
      };
      return originalOpen.call(this, method, url, ...rest);
    };

    XMLHttpRequest.prototype.setRequestHeader = function patchedSetHeader(name, value) {
      if (!this.__requestHeaders) {
        this.__requestHeaders = {};
      }
      this.__requestHeaders[String(name).toLowerCase()] = String(value);
      return originalSetRequestHeader.call(this, name, value);
    };

    XMLHttpRequest.prototype.send = function patchedSend(body) {
      const meta = this.__requestMockMeta || { method: "GET", url: "" };

       emitDebug("request-seen", {
        source: "xhr",
        method: String(meta.method || "GET").toUpperCase(),
        url: String(meta.url || "")
      });

      const rule = findRule(meta.url, meta.method);

      if (!rule) {
        return originalSend.call(this, body);
      }

      emitDebug("xhr-mocked", {
        method: String(meta.method || "GET").toUpperCase(),
        url: String(meta.url || ""),
        status: rule.status,
        delayMs: rule.delayMs,
        ruleId: rule.id
      });

      const xhr = this;
      const run = async () => {
        if (rule.delayMs > 0) {
          await sleep(rule.delayMs);
        }

        defineReadonly(xhr, "readyState", 4);
        defineReadonly(xhr, "status", rule.status);
        defineReadonly(xhr, "statusText", "Mocked");
        defineReadonly(xhr, "responseURL", meta.url);

        const contentType = (rule.headers && rule.headers["content-type"]) || "application/json";
        const payload = rule.body;

        defineReadonly(xhr, "responseText", payload);

        if (xhr.responseType === "arraybuffer") {
          const encoder = new TextEncoder();
          defineReadonly(xhr, "response", encoder.encode(payload).buffer);
        } else if (xhr.responseType === "blob") {
          defineReadonly(xhr, "response", new Blob([payload], { type: contentType }));
        } else if (xhr.responseType === "json") {
          try {
            defineReadonly(xhr, "response", JSON.parse(payload));
          } catch (_err) {
            defineReadonly(xhr, "response", null);
          }
        } else {
          defineReadonly(xhr, "response", payload);
        }

        xhr.getResponseHeader = function getResponseHeader(headerName) {
          const key = String(headerName || "").toLowerCase();
          return (rule.headers && rule.headers[key]) || null;
        };

        xhr.getAllResponseHeaders = function getAllResponseHeaders() {
          return Object.entries(rule.headers || {})
            .map(([k, v]) => `${k}: ${v}`)
            .join("\r\n");
        };

        emitXhrEvent(xhr, "readystatechange");
        emitXhrEvent(xhr, "load");
        emitXhrEvent(xhr, "loadend");
      };

      run();
      return undefined;
    };
  }

  window.addEventListener("message", (event) => {
    if (!event.data || typeof event.data !== "object") {
      return;
    }

    if (event.data.type !== STATE_MESSAGE_TYPE) {
      return;
    }

    runtimeState = normalizeState(event.data.payload);
    emitDebug("state-updated", {
      enabled: runtimeState.enabled,
      debugEnabled: runtimeState.debugEnabled,
      rulesCount: runtimeState.rules.length
    });
  });

  overrideFetch();
  overrideXhr();

  window.postMessage(
    {
      type: READY_MESSAGE_TYPE
    },
    "*"
  );
  requestState("bootstrap");

  emitDebug("bootstrap", {
    href: window.location.href,
    readyState: document.readyState
  });
})();
