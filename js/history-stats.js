import { getSessionTimestamp } from "./coach-client.js";

function toLocalDayKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Compute compact summary statistics from practice history items.
 * @param {Array<object>} items
 * @param {Date} [now=new Date()]
 */
export function computeHistoryStats(items, now = new Date()) {
  if (!Array.isArray(items) || items.length === 0) {
    return {
      totalSessions: 0,
      avgScore: null,
      bestScore: null,
      streakDays: 0,
    };
  }

  let scoreSum = 0;
  let scoreCount = 0;
  let bestScore = null;
  const dayKeys = new Set();

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    if (Number.isFinite(item.overallScore)) {
      scoreSum += item.overallScore;
      scoreCount += 1;
      if (bestScore === null || item.overallScore > bestScore) {
        bestScore = item.overallScore;
      }
    }
    const ts = getSessionTimestamp(item);
    if (ts) {
      const d = new Date(ts);
      if (!Number.isNaN(d.getTime())) {
        dayKeys.add(toLocalDayKey(d));
      }
    }
  }

  let streakDays = 0;
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!dayKeys.has(toLocalDayKey(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (dayKeys.has(toLocalDayKey(cursor))) {
    streakDays += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  return {
    totalSessions: items.length,
    avgScore: scoreCount > 0 ? Math.round(scoreSum / scoreCount) : null,
    bestScore,
    streakDays,
  };
}

/**
 * Build a portable JSON export payload for practice history.
 * @param {Array<object>} items
 * @param {Date} [now=new Date()]
 */
export function buildHistoryExportPayload(items, now = new Date()) {
  return {
    version: 1,
    exportedAt: now.toISOString(),
    items: Array.isArray(items) ? items : [],
  };
}

function sanitizePlainObject(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return null;
  }
  const clean = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") {
      continue;
    }
    clean[k] = v;
  }
  return Object.keys(clean).length > 0 ? clean : null;
}

/**
 * Parse and validate an imported JSON history file (supports `{ items: [...] }` or `[...]`).
 * @param {string} rawText
 * @param {number} [maxItems=200]
 * @returns {{ ok: boolean, items: Array<object>, error?: string }}
 */
export function parseImportedHistory(rawText, maxItems = 200) {
  if (typeof rawText !== "string" || rawText.trim().length === 0) {
    return { ok: false, items: [], error: "ファイルが空です" };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, items: [], error: "JSON の形式が正しくありません" };
  }

  const rawList = Array.isArray(parsed) ? parsed : parsed?.items;
  if (!Array.isArray(rawList)) {
    return { ok: false, items: [], error: "履歴配列が見つかりませんでした" };
  }

  const items = [];
  for (const entry of rawList) {
    const clean = sanitizePlainObject(entry);
    if (clean) {
      items.push(clean);
      if (items.length >= maxItems) break;
    }
  }
  if (items.length === 0) {
    return { ok: false, items: [], error: "有効な練習履歴レコードが含まれていません" };
  }

  return { ok: true, items };
}
