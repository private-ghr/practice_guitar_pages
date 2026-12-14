import { getSessionTimestamp } from "./coach-client.js";

/**
 * Format a Date object into a local calendar key ("YYYY-MM-DD").
 * @param {Date} date
 * @returns {string}
 */
export function toLocalDayKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Extract a local day key ("YYYY-MM-DD") from a history session item, or null if invalid.
 * @param {object} item
 * @returns {string|null}
 */
export function getSessionDayKey(item) {
  if (!item || typeof item !== "object") {
    return null;
  }
  const ts = getSessionTimestamp(item);
  if (!ts) {
    return null;
  }
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) {
    return null;
  }
  return toLocalDayKey(d);
}

/**
 * Return a session's practice duration in seconds.
 * Uses recorded `durationSec` when present, or estimates from `completedBars` and `bpm`
 * for legacy history entries saved before duration tracking was added.
 * @param {object} item
 * @returns {number}
 */
export function estimateSessionDurationSec(item) {
  if (!item || typeof item !== "object") {
    return 0;
  }
  if (Number.isFinite(item.durationSec) && item.durationSec > 0) {
    return Math.round(item.durationSec);
  }
  if (
    Number.isFinite(item.completedBars) &&
    item.completedBars > 0 &&
    Number.isFinite(item.bpm) &&
    item.bpm > 0
  ) {
    return Math.max(1, Math.round(item.completedBars * 4 * (60 / item.bpm)));
  }
  return 0;
}

/**
 * Format practice duration in seconds into a readable Japanese string (e.g., "45秒", "3分", "1時間15分").
 * @param {number} totalSeconds
 * @returns {string}
 */
export function formatPracticeTime(totalSeconds) {
  const sec = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.round(totalSeconds) : 0;
  if (sec === 0) {
    return "0分";
  }
  if (sec < 60) {
    return `${sec}秒`;
  }
  const totalMin = Math.round(sec / 60);
  if (totalMin < 60) {
    return `${totalMin}分`;
  }
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `${hours}時間${mins}分` : `${hours}時間`;
}

/**
 * Format practice duration compactly for small calendar cells (e.g., "45秒", "5分", "1.2h").
 * @param {number} totalSeconds
 * @returns {string}
 */
export function formatCompactPracticeTime(totalSeconds) {
  const sec = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.round(totalSeconds) : 0;
  if (sec === 0) {
    return "";
  }
  if (sec < 60) {
    return `${sec}秒`;
  }
  const mins = Math.round(sec / 60);
  if (mins < 60) {
    return `${mins}分`;
  }
  return `${(sec / 3600).toFixed(1)}h`;
}

/**
 * Group practice history items by local calendar day ("YYYY-MM-DD").
 * @param {Array<object>} items
 * @returns {Map<string, { dayKey: string, count: number, totalDurationSec: number, bestScore: number|null, avgScore: number|null, items: Array<object> }>}
 */
export function groupHistoryByDay(items) {
  const byDay = new Map();
  if (!Array.isArray(items)) {
    return byDay;
  }

  for (const item of items) {
    const dayKey = getSessionDayKey(item);
    if (!dayKey) continue;
    let bucket = byDay.get(dayKey);
    if (!bucket) {
      bucket = {
        dayKey,
        count: 0,
        totalDurationSec: 0,
        bestScore: null,
        avgScore: null,
        _scoreSum: 0,
        _scoreCount: 0,
        items: [],
      };
      byDay.set(dayKey, bucket);
    }
    bucket.count += 1;
    bucket.totalDurationSec += estimateSessionDurationSec(item);
    bucket.items.push(item);
    if (Number.isFinite(item.overallScore)) {
      bucket._scoreSum += item.overallScore;
      bucket._scoreCount += 1;
      if (bucket.bestScore === null || item.overallScore > bucket.bestScore) {
        bucket.bestScore = item.overallScore;
      }
    }
  }

  for (const bucket of byDay.values()) {
    bucket.avgScore =
      bucket._scoreCount > 0 ? Math.round(bucket._scoreSum / bucket._scoreCount) : null;
    delete bucket._scoreSum;
    delete bucket._scoreCount;
  }

  return byDay;
}

/**
 * Build a Sunday-to-Saturday monthly calendar matrix populated with practice time, counts, and intensities.
 * @param {number} year
 * @param {number} monthIndex - 0-based month (0 = Jan, 11 = Dec)
 * @param {Array<object>} items
 * @param {Date} [today=new Date()]
 */
export function buildCalendarMonth(year, monthIndex, items, today = new Date()) {
  const normalized = new Date(year, monthIndex, 1);
  const targetYear = normalized.getFullYear();
  const targetMonth = normalized.getMonth();
  const todayKey = toLocalDayKey(today);

  const byDay = groupHistoryByDay(items);
  const firstDow = normalized.getDay(); // 0 (Sun) .. 6 (Sat)
  const daysInMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
  const totalCells = Math.ceil((firstDow + daysInMonth) / 7) * 7;

  const cells = [];
  let practicedDaysInMonth = 0;
  let sessionsInMonth = 0;
  let totalDurationSecInMonth = 0;

  for (let i = 0; i < totalCells; i += 1) {
    const cellDate = new Date(targetYear, targetMonth, 1 - firstDow + i);
    const inCurrentMonth =
      cellDate.getFullYear() === targetYear && cellDate.getMonth() === targetMonth;
    const dateKey = toLocalDayKey(cellDate);
    const bucket = byDay.get(dateKey) || null;
    const count = bucket ? bucket.count : 0;
    const totalDurationSec = bucket ? bucket.totalDurationSec : 0;

    let intensity = 0;
    if (count > 0) {
      if (totalDurationSec >= 600 || count >= 4) {
        intensity = 3;
      } else if (totalDurationSec >= 180 || count >= 2) {
        intensity = 2;
      } else {
        intensity = 1;
      }
    }

    if (inCurrentMonth && count > 0) {
      practicedDaysInMonth += 1;
      sessionsInMonth += count;
      totalDurationSecInMonth += totalDurationSec;
    }

    cells.push({
      dateKey,
      year: cellDate.getFullYear(),
      monthIndex: cellDate.getMonth(),
      day: cellDate.getDate(),
      inCurrentMonth,
      isToday: dateKey === todayKey,
      count,
      totalDurationSec,
      intensity,
      bestScore: bucket ? bucket.bestScore : null,
      items: bucket ? bucket.items : [],
    });
  }

  return {
    year: targetYear,
    monthIndex: targetMonth,
    label: `${targetYear}年${targetMonth + 1}月`,
    practicedDaysInMonth,
    sessionsInMonth,
    totalDurationSecInMonth,
    cells,
  };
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
      practicedDays: 0,
      totalDurationSec: 0,
      avgScore: null,
      bestScore: null,
      streakDays: 0,
    };
  }

  let scoreSum = 0;
  let scoreCount = 0;
  let bestScore = null;
  let totalDurationSec = 0;
  const dayKeys = new Set();

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    totalDurationSec += estimateSessionDurationSec(item);
    if (Number.isFinite(item.overallScore)) {
      scoreSum += item.overallScore;
      scoreCount += 1;
      if (bestScore === null || item.overallScore > bestScore) {
        bestScore = item.overallScore;
      }
    }
    const dayKey = getSessionDayKey(item);
    if (dayKey) {
      dayKeys.add(dayKey);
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
    practicedDays: dayKeys.size,
    totalDurationSec,
    avgScore: scoreCount > 0 ? Math.round(scoreSum / scoreCount) : null,
    bestScore,
    streakDays,
  };
}

/**
 * Build a portable JSON export payload for practice history (and optional custom TABs).
 * @param {Array<object>} items
 * @param {Date} [now=new Date()]
 * @param {{ customTabs?: Array<object> }} [extra]
 */
export function buildHistoryExportPayload(items, now = new Date(), extra = {}) {
  const normalizedItems = Array.isArray(items) ? items : [];
  const payload = {
    version: 1,
    exportedAt: now.toISOString(),
    summary: computeHistoryStats(normalizedItems, now),
    items: normalizedItems,
  };
  if (Array.isArray(extra?.customTabs) && extra.customTabs.length > 0) {
    payload.customTabs = extra.customTabs;
  }
  return payload;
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
 * Parse and validate an imported JSON history file (supports `{ items: [...] }`, `{ practiceHistory: [...] }`, or `[...]`).
 * @param {string} rawText
 * @param {number} [maxItems=300]
 * @returns {{ ok: boolean, items: Array<object>, error?: string }}
 */
export function parseImportedHistory(rawText, maxItems = 300) {
  if (typeof rawText !== "string" || rawText.trim().length === 0) {
    return { ok: false, items: [], error: "ファイルが空です" };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, items: [], error: "JSON の形式が正しくありません" };
  }

  const rawList = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.items)
      ? parsed.items
      : parsed?.practiceHistory;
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
  const customTabs = Array.isArray(parsed?.customTabs) ? parsed.customTabs : [];
  if (items.length === 0 && customTabs.length === 0) {
    return { ok: false, items: [], error: "有効な練習履歴レコードが含まれていません" };
  }

  return { ok: true, items, customTabs };
}
