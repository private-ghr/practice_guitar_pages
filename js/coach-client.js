/**
 * HTTP API client for Go backend endpoints:
 * - GET  /api/health
 * - GET  /api/history?limit=...
 * - POST /api/history
 * - POST /api/coach
 */

async function safeParseJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function errorMessageOf(err, fallback = "通信エラーが発生しました") {
  if (err && typeof err.message === "string" && err.message.trim()) {
    return err.message;
  }
  return fallback;
}

/**
 * Fetch backend health & local `agy` availability.
 * @param {typeof fetch} [fetchImpl=globalThis.fetch]
 * @returns {Promise<{ok: boolean, status: string, agyEnabled: boolean, agyAvailable: boolean, error?: string}>}
 */
export async function fetchHealth(fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== "function") {
    return {
      ok: false,
      status: "offline",
      agyEnabled: false,
      agyAvailable: false,
      error: "fetch API is unavailable",
    };
  }

  try {
    const res = await fetchImpl("/api/health", {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    const data = await safeParseJson(res);
    if (!res.ok || !data) {
      return {
        ok: false,
        status: "error",
        agyEnabled: false,
        agyAvailable: false,
        error: data?.error || `HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      status: String(data.status ?? "ok"),
      agyEnabled: Boolean(data.agyEnabled),
      agyAvailable: Boolean(data.agyAvailable),
    };
  } catch (err) {
    return {
      ok: false,
      status: "offline",
      agyEnabled: false,
      agyAvailable: false,
      error: errorMessageOf(err),
    };
  }
}

/**
 * Load recent practice history from the Go backend.
 * @param {number} [limit=20]
 * @param {typeof fetch} [fetchImpl=globalThis.fetch]
 * @returns {Promise<{ok: boolean, items: Array<object>, error?: string}>}
 */
export async function fetchHistory(limit = 20, fetchImpl = globalThis.fetch) {
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.min(200, Math.floor(limit)) : 20;
  if (typeof fetchImpl !== "function") {
    return { ok: false, items: [], error: "fetch API is unavailable" };
  }

  try {
    const res = await fetchImpl(`/api/history?limit=${encodeURIComponent(safeLimit)}`, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    const data = await safeParseJson(res);
    if (!res.ok || !data || !Array.isArray(data.items)) {
      return {
        ok: false,
        items: [],
        error: data?.error || `HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      items: data.items,
    };
  } catch (err) {
    return {
      ok: false,
      items: [],
      error: errorMessageOf(err),
    };
  }
}

/**
 * Save a finished practice session summary to the Go backend.
 * @param {object} session
 * @param {typeof fetch} [fetchImpl=globalThis.fetch]
 * @returns {Promise<{ok: boolean, item: object|null, error?: string}>}
 */
export async function saveSession(session, fetchImpl = globalThis.fetch) {
  if (!session || typeof session !== "object") {
    return { ok: false, item: null, error: "Invalid session payload" };
  }
  if (typeof fetchImpl !== "function") {
    return { ok: false, item: null, error: "fetch API is unavailable" };
  }

  try {
    const res = await fetchImpl("/api/history", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(session),
    });
    const data = await safeParseJson(res);
    if (!res.ok || !data) {
      return {
        ok: false,
        item: null,
        error: data?.error || `HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      item: data.item ?? null,
    };
  } catch (err) {
    return {
      ok: false,
      item: null,
      error: errorMessageOf(err),
    };
  }
}

/**
 * Request personalized beginner guitar coaching from local `agy` via POST /api/coach.
 * Never throws; returns a structured fallback object on network/HTTP failures.
 * @param {object} session
 * @param {string} [question=""]
 * @param {typeof fetch} [fetchImpl=globalThis.fetch]
 * @returns {Promise<{ok: boolean, source: string, advice?: string, code?: string, error?: string}>}
 */
export async function askAgyCoach(session, question = "", fetchImpl = globalThis.fetch) {
  let actualQuestion = question;
  let actualFetch = fetchImpl;
  if (typeof question === "function") {
    actualFetch = question;
    actualQuestion = "";
  }

  if (typeof actualFetch !== "function") {
    return {
      ok: false,
      source: "fallback",
      code: "network_error",
      error: "fetch API is unavailable",
    };
  }

  try {
    const payload = {
      session: session ?? {},
      question: typeof actualQuestion === "string" ? actualQuestion.trim() : "",
    };

    const res = await actualFetch("/api/coach", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
    });

    const data = await safeParseJson(res);
    if (!res.ok) {
      return {
        ok: false,
        source: "fallback",
        code: "http_error",
        error: data?.error || `HTTP ${res.status}`,
      };
    }

    if (!data || typeof data !== "object") {
      return {
        ok: false,
        source: "fallback",
        code: "invalid_response",
        error: "コーチAPIから不正なレスポンスが返りました",
      };
    }

    const result = {
      ok: Boolean(data.ok),
      source: typeof data.source === "string" ? data.source : data.ok ? "agy" : "fallback",
    };
    if (typeof data.advice === "string" && data.advice.length > 0) {
      result.advice = data.advice;
    }
    if (typeof data.code === "string" && data.code.length > 0) {
      result.code = data.code;
    }
    if (typeof data.error === "string" && data.error.length > 0) {
      result.error = data.error;
    }
    return result;
  } catch (err) {
    return {
      ok: false,
      source: "fallback",
      code: "network_error",
      error: errorMessageOf(err),
    };
  }
}

/**
 * Generate a unique client-side session ID preserved by Go history.Store.Append.
 * @param {number} [nowMs=Date.now()]
 * @returns {string}
 */
export function createSessionId(nowMs = Date.now()) {
  let suffix = "";
  if (typeof globalThis.crypto?.randomUUID === "function") {
    suffix = globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  } else if (typeof globalThis.crypto?.getRandomValues === "function") {
    const bytes = new Uint8Array(6);
    globalThis.crypto.getRandomValues(bytes);
    suffix = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  } else {
    suffix = Math.random().toString(16).slice(2, 14).padEnd(12, "0");
  }
  return `sess-${nowMs}-${suffix}`;
}

/**
 * Extract the canonical timestamp string from a session record
 * (supports client `timestamp`, server `recordedAt`, and legacy `createdAt`).
 * @param {object|null|undefined} item
 * @returns {string}
 */
export function getSessionTimestamp(item) {
  if (!item || typeof item !== "object") {
    return "";
  }
  for (const field of ["timestamp", "recordedAt", "createdAt"]) {
    const val = item[field];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  return "";
}

/**
 * Merge and deduplicate remote (/api/history) and local (localStorage) sessions,
 * ordered newest-first up to `limit`.
 * Deduplicates by session `id` as well as fallback timestamp+progression+score signature
 * so legacy local entries without an `id` never duplicate server entries.
 * @param {Array<object>} [remoteItems=[]]
 * @param {Array<object>} [localItems=[]]
 * @param {number} [limit=20]
 * @returns {Array<object>}
 */
export function mergeHistories(remoteItems = [], localItems = [], limit = 20) {
  const safeRemote = Array.isArray(remoteItems) ? remoteItems : [];
  const safeLocal = Array.isArray(localItems) ? localItems : [];
  const seenIds = new Set();
  const seenSigs = new Set();
  const seenIdlessSigs = new Set();
  const combined = [];

  for (const item of [...safeRemote, ...safeLocal]) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const ts = getSessionTimestamp(item);
    const sig = ts
      ? `${ts}|${item.progressionName || ""}|${item.overallScore ?? ""}`
      : "";

    if (id) {
      if (seenIds.has(id) || (sig && seenIdlessSigs.has(sig))) {
        continue;
      }
      seenIds.add(id);
      if (sig) {
        seenSigs.add(sig);
      }
    } else {
      if (sig && (seenSigs.has(sig) || seenIdlessSigs.has(sig))) {
        continue;
      }
      if (sig) {
        seenIdlessSigs.add(sig);
      }
    }
    combined.push(item);
  }

  combined.sort((a, b) => {
    const ta = new Date(getSessionTimestamp(a) || 0).getTime() || 0;
    const tb = new Date(getSessionTimestamp(b) || 0).getTime() || 0;
    return tb - ta;
  });

  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 20;
  return combined.slice(0, safeLimit);
}

/**
 * Fetch local-only private TAB/chord songs from `/api/private-tabs`.
 * Returns `{ ok: false, items: [] }` cleanly on static hosting (e.g., GitHub Pages) or offline.
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl=globalThis.fetch]
 */
export async function fetchPrivateTabs({ fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== "function") {
    return { ok: false, items: [] };
  }
  try {
    const resp = await fetchImpl("/api/private-tabs", {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!resp.ok) {
      return { ok: false, items: [] };
    }
    const data = await resp.json();
    const items = Array.isArray(data?.items)
      ? data.items.filter((x) => x && typeof x === "object" && typeof x.id === "string")
      : [];
    return { ok: true, items };
  } catch {
    return { ok: false, items: [] };
  }
}
