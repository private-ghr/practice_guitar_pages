/**
 * 6-line Guitar TAB sheet music module:
 * - Built-in beginner arpeggio TAB songs (8th-note and 4-beat)
 * - Standard 6-line ASCII TAB parser & formatter (single notes + multi-string chords)
 * - Generic TAB target builder for normal playback and Wait Mode
 * - XSS-safe 6-line SVG TAB staff renderer with playhead and live hit/wait highlights
 */

import { CHROMATIC_PATTERNS, DEFAULT_BEGINNER_BPM, NURSERY_TAB_SONGS } from "./music.js";
import { clearElement } from "./ui-helpers.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const OPEN_STRING_MIDI = {
  6: 40, // E2
  5: 45, // A2
  4: 50, // D3
  3: 55, // G3
  2: 59, // B3
  1: 64, // E4
};
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const STRING_LABELS = ["e", "B", "G", "D", "A", "E"];
const SLOT_LABELS = ["1", "&", "2", "&", "3", "&", "4", "&"];

export const MAX_CUSTOM_TABS = 30;
export const MAX_CUSTOM_TAB_BARS = 64;

export const SAMPLE_ASCII_TAB = `e|--------0-------|--------3-------|--------0-------|------1---------|
B|------1---1-----|------0---0-----|------1---1-----|----1---1-------|
G|----0-------0---|----0-------0---|----2-------2---|--2-------2---2-|
D|--2-----------2-|--0-----------0-|--2-----------2-|3-----------3---|
A|3---------------|----------------|0---------------|----------------|
E|----------------|3---------------|----------------|----------------|`;

/**
 * Beginner-friendly arpeggio TAB presets (all at DEFAULT_BEGINNER_BPM = 60).
 */
export const ARPEGGIO_TAB_SONGS = [
  {
    id: "arp-pop4",
    category: "arpeggio",
    name: "アルペジオ: 王道4コード（C - G - Am - F）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    barChords: ["C", "G", "Am", "F"],
    bars: [
      [[5, 3], [4, 2], [3, 0], [2, 1], [1, 0], [2, 1], [3, 0], [4, 2]],
      [[6, 3], [4, 0], [3, 0], [2, 0], [1, 3], [2, 0], [3, 0], [4, 0]],
      [[5, 0], [4, 2], [3, 2], [2, 1], [1, 0], [2, 1], [3, 2], [4, 2]],
      [[4, 3], [3, 2], [2, 1], [1, 1], [2, 1], [3, 2], [4, 3], [3, 2]],
    ],
  },
  {
    id: "arp-canon",
    category: "arpeggio",
    name: "アルペジオ: カノン進行（4拍ゆっくり）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    barChords: ["C", "G", "Am", "Em", "F", "C", "F", "G"],
    bars: [
      [[5, 3], [3, 0], [2, 1], [1, 0]],
      [[6, 3], [3, 0], [2, 0], [1, 3]],
      [[5, 0], [3, 2], [2, 1], [1, 0]],
      [[6, 0], [3, 0], [2, 0], [1, 0]],
      [[4, 3], [3, 2], [2, 1], [1, 1]],
      [[5, 3], [3, 0], [2, 1], [1, 0]],
      [[4, 3], [3, 2], [2, 1], [1, 1]],
      [[6, 3], [3, 0], [2, 0], [1, 3]],
    ],
  },
  {
    id: "arp-open-roll",
    category: "arpeggio",
    name: "アルペジオ: 開放弦中心（Em - Am - C - G）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    barChords: ["Em", "Am", "C", "G"],
    bars: [
      [[6, 0], [4, 2], [3, 0], [2, 0], [1, 0], [2, 0], [3, 0], [4, 2]],
      [[5, 0], [4, 2], [3, 2], [2, 1], [1, 0], [2, 1], [3, 2], [4, 2]],
      [[5, 3], [4, 2], [3, 0], [2, 1], [1, 0], [2, 1], [3, 0], [4, 2]],
      [[6, 3], [4, 0], [3, 0], [2, 0], [1, 3], [2, 0], [3, 0], [4, 0]],
    ],
  },
  {
    id: "arp-greensleeves",
    category: "arpeggio",
    name: "アルペジオ: グリーンスリーブス（PD・Am）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    barChords: ["Am", "G", "F", "E7", "Am", "G", "E7", "Am"],
    bars: [
      [[5, 0], [3, 2], [2, 1], [1, 0]],
      [[6, 3], [3, 0], [2, 0], [1, 3]],
      [[4, 3], [3, 2], [2, 1], [1, 1]],
      [[6, 0], [3, 1], [2, 0], [1, 0]],
      [[5, 0], [3, 2], [2, 1], [1, 0]],
      [[6, 3], [3, 0], [2, 0], [1, 3]],
      [[6, 0], [3, 1], [2, 3], [1, 0]],
      [[5, 0], [3, 2], [2, 1], [1, 0]],
    ],
  },
  {
    id: "arp-amazing-grace",
    category: "arpeggio",
    name: "アルペジオ: アメイジング・グレイス（PD・C）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    barChords: ["C", "C", "F", "C", "C", "Am", "G", "G"],
    bars: [
      [[5, 3], [4, 2], [3, 0], [2, 1]],
      [[5, 3], [3, 0], [2, 1], [1, 0]],
      [[4, 3], [3, 2], [2, 1], [1, 1]],
      [[5, 3], [4, 2], [3, 0], [2, 1]],
      [[5, 3], [3, 0], [2, 1], [1, 0]],
      [[5, 0], [3, 2], [2, 1], [1, 0]],
      [[6, 3], [4, 0], [3, 0], [2, 0]],
      [[6, 3], [3, 0], [2, 0], [1, 3]],
    ],
  },
  {
    id: "arp-romance-anonimo",
    category: "arpeggio",
    name: "アルペジオ: 禁じられた遊び（入門Emパート・PD）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    barChords: ["Em", "Em", "Em", "E7", "Am", "Em", "E7", "Em"],
    bars: [
      [[6, 0], [1, 7], [2, 0], [3, 0], [1, 7], [2, 0], [3, 0], [1, 7]],
      [[6, 0], [1, 7], [2, 0], [3, 0], [1, 5], [2, 0], [3, 0], [1, 3]],
      [[6, 0], [1, 3], [2, 0], [3, 0], [1, 2], [2, 0], [3, 0], [1, 0]],
      [[6, 0], [1, 0], [2, 0], [3, 1], [1, 3], [2, 0], [3, 1], [1, 7]],
      [[5, 0], [1, 5], [2, 1], [3, 2], [1, 5], [2, 1], [3, 2], [1, 5]],
      [[6, 0], [1, 3], [2, 0], [3, 0], [1, 2], [2, 0], [3, 0], [1, 0]],
      [[6, 0], [1, 2], [2, 0], [3, 1], [1, 2], [2, 0], [3, 1], [1, 2]],
      [[6, 0], [1, 0], [2, 0], [3, 0], [1, 0], [2, 0], [3, 0], [1, 0]],
    ],
  },
  {
    id: "arp-scarborough-fair",
    category: "arpeggio",
    name: "アルペジオ: スカボロー・フェア（PD・Am）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    barChords: ["Am", "G", "Am", "Am", "C", "G", "Am", "G"],
    bars: [
      [[5, 0], [4, 2], [3, 2], [2, 1]],
      [[6, 3], [4, 0], [3, 0], [2, 0]],
      [[5, 0], [3, 2], [2, 1], [1, 0]],
      [[5, 0], [4, 2], [3, 2], [2, 1]],
      [[5, 3], [4, 2], [3, 0], [2, 1]],
      [[6, 3], [3, 0], [2, 0], [1, 3]],
      [[5, 0], [3, 2], [2, 1], [1, 0]],
      [[6, 3], [4, 0], [3, 0], [2, 0]],
    ],
  },
];

function formatMidiNote(midi) {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[pc]}${octave}`;
}

function isValidNoteTuple(entry) {
  return (
    Array.isArray(entry) &&
    entry.length >= 2 &&
    Number.isInteger(entry[0]) &&
    entry[0] >= 1 &&
    entry[0] <= 6 &&
    Number.isInteger(entry[1]) &&
    entry[1] >= 0 &&
    entry[1] <= 24
  );
}

/**
 * Convert an array of `[stringNumber, fret]` TAB note tuples into MIDI note numbers.
 * @param {Array<[number, number]>} notes
 * @returns {number[]}
 */
export function tabNotesToMidis(notes) {
  if (!Array.isArray(notes)) {
    return [];
  }
  const midis = [];
  for (const entry of notes) {
    if (!isValidNoteTuple(entry)) continue;
    const openMidi = OPEN_STRING_MIDI[entry[0]];
    if (Number.isFinite(openMidi)) {
      midis.push(openMidi + entry[1]);
    }
  }
  return midis;
}

/**
 * Normalize a single slot value (`null`, `[string, fret]`, or `[[string, fret], ...]`)
 * into `Array<[number, number]> | null`.
 * @param {any} slot
 * @returns {Array<[number, number]>|null}
 */
export function normalizeSlotNotes(slot) {
  if (!slot) {
    return null;
  }
  if (isValidNoteTuple(slot)) {
    return [[slot[0], slot[1]]];
  }
  if (Array.isArray(slot)) {
    const valid = slot
      .filter((item) => isValidNoteTuple(item))
      .map((item) => [item[0], item[1]]);
    if (valid.length === 0) {
      return null;
    }
    // Deduplicate by string number (keep first) and sort top string (1) to bottom (6)
    const seen = new Set();
    const deduped = [];
    for (const tuple of valid) {
      if (!seen.has(tuple[0])) {
        seen.add(tuple[0]);
        deduped.push(tuple);
      }
    }
    deduped.sort((a, b) => a[0] - b[0]);
    return deduped;
  }
  return null;
}

/**
 * Normalize a 4-beat or 8-slot bar array into an 8-slot array of `Array<[string, fret]> | null`.
 * @param {Array<any>} bar
 * @returns {Array<Array<[number, number]>|null>}
 */
export function normalizeBarSlots(bar) {
  const out = new Array(8).fill(null);
  if (!Array.isArray(bar) || bar.length === 0) {
    return out;
  }
  if (bar.length <= 4) {
    for (let beat = 0; beat < bar.length; beat += 1) {
      out[beat * 2] = normalizeSlotNotes(bar[beat]);
    }
    return out;
  }
  for (let s = 0; s < Math.min(8, bar.length); s += 1) {
    out[s] = normalizeSlotNotes(bar[s]);
  }
  return out;
}

/**
 * Find a TAB song across built-in arpeggios, built-in nursery TABs, and user custom TABs.
 * @param {string} songId
 * @param {Array<object>} [customTabs=[]]
 */
export function findTabSong(songId, customTabs = []) {
  return (
    ARPEGGIO_TAB_SONGS.find((s) => s.id === songId) ??
    NURSERY_TAB_SONGS.find((s) => s.id === songId) ??
    (Array.isArray(customTabs) ? customTabs.find((s) => s.id === songId) : null) ??
    ARPEGGIO_TAB_SONGS[0]
  );
}

/**
 * Build an 8-slot bar note matrix for a chromatic pattern bar so chromatic mode
 * can render on the same 6-line SVG TAB staff.
 * @param {string} patternId
 * @param {number} startFret
 * @param {number} barIndex
 */
export function buildChromaticBarSlots(patternId, startFret, barIndex) {
  const pattern = CHROMATIC_PATTERNS.find((p) => p.id === patternId) ?? CHROMATIC_PATTERNS[0];
  const baseFret = Number.isFinite(startFret) ? Math.max(1, Math.min(12, Math.round(startFret))) : 1;
  const barDef = pattern.bars[barIndex % pattern.bars.length];
  const out = new Array(8).fill(null);
  barDef.offsets.forEach((offset, beat) => {
    if (beat < 4) {
      out[beat * 2] = [[barDef.stringNumber, baseFret + offset]];
    }
  });
  return out;
}

/**
 * Build target slots for a single bar of any TAB song object (4-slot or 8-slot, single or stacked notes).
 * @param {object} song
 * @param {number} bpm
 * @param {number} barIndex
 * @param {number} [totalBars=Infinity]
 */
export function buildTabBarTargetsFromSong(song, bpm, barIndex, totalBars = Infinity) {
  if (!song || !Array.isArray(song.bars) || song.bars.length === 0) {
    return [];
  }
  const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : DEFAULT_BEGINNER_BPM;
  const slotMs = 30000 / safeBpm;
  const barDurationMs = 8 * slotMs;
  const slots = normalizeBarSlots(song.bars[barIndex % song.bars.length]);
  const activeSlots = [];
  for (let s = 0; s < 8; s += 1) {
    if (slots[s] && slots[s].length > 0) {
      activeSlots.push({ slotInBar: s, notes: slots[s] });
    }
  }
  if (activeSlots.length === 0) {
    return [];
  }

  const isFinalBar = Number.isFinite(totalBars) && barIndex === totalBars - 1;

  return activeSlots.map((entry, idx) => {
    // Use highest-pitched note (lowest string number / highest MIDI) as primary pitch target
    let primary = entry.notes[0];
    let bestMidi = OPEN_STRING_MIDI[primary[0]] + primary[1];
    for (let i = 1; i < entry.notes.length; i += 1) {
      const m = OPEN_STRING_MIDI[entry.notes[i][0]] + entry.notes[i][1];
      if (m > bestMidi) {
        bestMidi = m;
        primary = entry.notes[i];
      }
    }

    const [stringNumber, fret] = primary;
    const noteName = formatMidiNote(bestMidi);
    const label =
      entry.notes.length > 1
        ? `${entry.notes.map(([s, f]) => `${s}弦${f}F`).join("+")} (${noteName})`
        : `${stringNumber}弦 ${fret}F (${noteName})`;

    const isFirstOverall = barIndex === 0 && idx === 0;
    const isLastOverall = isFinalBar && idx === activeSlots.length - 1;
    const prevSlot = idx > 0 ? activeSlots[idx - 1].slotInBar : activeSlots[activeSlots.length - 1].slotInBar - 8;
    const nextSlot = idx < activeSlots.length - 1 ? activeSlots[idx + 1].slotInBar : activeSlots[0].slotInBar + 8;

    return {
      barIndex,
      slotInBar: entry.slotInBar,
      chord: label,
      stringNumber,
      fret,
      notes: entry.notes,
      targetMidi: bestMidi,
      noteName,
      targetFreqHz: 440 * Math.pow(2, (bestMidi - 69) / 12),
      direction: "D",
      timeMs: (barIndex * 8 + entry.slotInBar) * slotMs,
      prevGapMs: isFirstOverall ? barDurationMs : (entry.slotInBar - prevSlot) * slotMs,
      nextGapMs: isLastOverall ? barDurationMs : (nextSlot - entry.slotInBar) * slotMs,
    };
  });
}

/**
 * Build chronological target slots across all bars and loops of any TAB song object.
 * @param {object} song
 * @param {number} bpm
 * @param {number} [loops=1]
 */
export function buildTabTargetsFromSong(song, bpm, loops = 1) {
  if (!song || !Array.isArray(song.bars) || song.bars.length === 0) {
    return [];
  }
  if (!Number.isFinite(bpm) || bpm <= 0) {
    throw new Error(`Invalid BPM: ${bpm}`);
  }
  if (!Number.isFinite(loops) || loops <= 0) {
    return [];
  }

  const totalBars = song.bars.length * loops;
  const targets = [];
  for (let b = 0; b < totalBars; b += 1) {
    const barTargets = buildTabBarTargetsFromSong(song, bpm, b, totalBars);
    for (const t of barTargets) {
      targets.push({ ...t, index: targets.length });
    }
  }
  const slotMs = 30000 / bpm;
  const barDurationMs = 8 * slotMs;
  for (let i = 0; i < targets.length; i += 1) {
    targets[i].prevGapMs = i > 0 ? targets[i].timeMs - targets[i - 1].timeMs : barDurationMs;
    targets[i].nextGapMs =
      i < targets.length - 1 ? targets[i + 1].timeMs - targets[i].timeMs : barDurationMs;
  }
  return targets;
}

/**
 * Detect whether a text line looks like one string row of a 6-line ASCII guitar TAB.
 * @param {string} line
 * @returns {string|null} normalized TAB body without leading string label, or null
 */
function extractAsciiTabLineBody(line) {
  const trimmed = line.trim();
  if (trimmed.length < 5) {
    return null;
  }
  // Optional prefix like "e|", "B |", "1|", "E#|", "Eb|"
  const prefixMatch = trimmed.match(/^(?:[eBGDAE1-6][#b]?\s*)?(\|.*|[-0-9hHpP/\\~bBxX| ]+)$/);
  if (!prefixMatch) {
    return null;
  }
  const body = prefixMatch[1];
  const dashCount = (body.match(/-/g) || []).length;
  if (dashCount < 2) {
    return null;
  }
  // Reject normal prose or chord-name lines
  if (/[^-0-9hHpP/\\~bBxX|\s()^]/.test(body)) {
    return null;
  }
  return body;
}

/**
 * Parse a 6-string bar segment (array of 6 strings, top=1st string to bottom=6th string)
 * into one or more 8-slot bars.
 * @param {string[]} sixLines
 * @returns {Array<Array<Array<[number, number]>|null>>}
 */
function parseSixLineSegmentToBars(sixLines) {
  const maxLen = Math.max(...sixLines.map((l) => l.length));
  if (maxLen === 0) {
    return [];
  }

  const events = [];
  const consumed = Array.from({ length: 6 }, () => new Set());

  for (let col = 0; col < maxLen; col += 1) {
    const notesAtCol = [];
    for (let sIdx = 0; sIdx < 6; sIdx += 1) {
      if (consumed[sIdx].has(col)) continue;
      const line = sixLines[sIdx];
      const ch = line[col];
      if (!ch || ch < "0" || ch > "9") continue;

      let digits = ch;
      const nextCh = line[col + 1];
      if (nextCh && nextCh >= "0" && nextCh <= "9") {
        const twoDigit = Number(ch + nextCh);
        if (twoDigit <= 24) {
          digits = ch + nextCh;
          consumed[sIdx].add(col + 1);
        }
      }
      const fret = Number(digits);
      if (Number.isInteger(fret) && fret >= 0 && fret <= 24) {
        notesAtCol.push([sIdx + 1, fret]);
      }
    }
    if (notesAtCol.length > 0) {
      events.push({ col, notes: notesAtCol });
    }
  }

  if (events.length === 0) {
    return [];
  }

  // If > 8 events in a single un-barred segment, pack into consecutive 8-slot bars
  if (events.length > 8) {
    const bars = [];
    for (let i = 0; i < events.length; i += 8) {
      const bar = new Array(8).fill(null);
      const slice = events.slice(i, i + 8);
      slice.forEach((ev, idx) => {
        bar[idx] = ev.notes.length === 1 ? ev.notes[0] : ev.notes;
      });
      bars.push(bar);
    }
    return bars;
  }

  // Quantize <= 8 events proportionally across slots 0..7 while preserving order and avoiding collisions
  const bar = new Array(8).fill(null);
  const denom = Math.max(1, maxLen - 1);
  let minSlot = 0;
  for (let i = 0; i < events.length; i += 1) {
    const remaining = events.length - i - 1;
    const maxAllowedSlot = 7 - remaining;
    const proportional = Math.round((events[i].col / denom) * 7);
    const slot = Math.max(minSlot, Math.min(maxAllowedSlot, proportional));
    bar[slot] = events[i].notes.length === 1 ? events[i].notes[0] : events[i].notes;
    minSlot = slot + 1;
  }

  return [bar];
}

/**
 * Parse standard 6-line ASCII guitar TAB text into a playable TAB song object.
 * @param {string} rawText
 * @param {{ id?: string, name?: string, defaultBpm?: number }} [options]
 * @returns {{ ok: boolean, song?: object, noteCount?: number, barCount?: number, error?: string }}
 */
export function parseAsciiTab(rawText, options = {}) {
  if (typeof rawText !== "string" || rawText.trim().length === 0) {
    return { ok: false, error: "TABテキストが空です。6行のASCII TABを貼り付けてください。" };
  }

  const lines = rawText.replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let currentBlock = [];

  for (const line of lines) {
    const body = extractAsciiTabLineBody(line);
    if (body !== null) {
      currentBlock.push(body);
      if (currentBlock.length === 6) {
        blocks.push(currentBlock);
        currentBlock = [];
      }
    } else if (currentBlock.length > 0 && line.trim().length > 0) {
      // Non-TAB text interrupted an incomplete block
      currentBlock = [];
    }
  }

  if (blocks.length === 0) {
    return {
      ok: false,
      error: "6行のTAB譜面を認識できませんでした（例: e|--0--1--3--| の形式で6弦分入力してください）。",
    };
  }

  const bars = [];
  for (const block of blocks) {
    const splitLines = block.map((row) =>
      row
        .replace(/^\|+/, "")
        .replace(/\|+$/, "")
        .split("|")
        .map((seg) => seg.trimEnd())
    );
    const segmentCount = Math.max(...splitLines.map((s) => s.length));

    for (let segIdx = 0; segIdx < segmentCount; segIdx += 1) {
      const sixSeg = splitLines.map((s) => s[segIdx] ?? "");
      const parsedBars = parseSixLineSegmentToBars(sixSeg);
      for (const b of parsedBars) {
        bars.push(b);
        if (bars.length >= MAX_CUSTOM_TAB_BARS) break;
      }
      if (bars.length >= MAX_CUSTOM_TAB_BARS) break;
    }
    if (bars.length >= MAX_CUSTOM_TAB_BARS) break;
  }

  let noteCount = 0;
  for (const bar of bars) {
    for (const slot of bar) {
      const notes = normalizeSlotNotes(slot);
      if (notes) {
        noteCount += notes.length;
      }
    }
  }

  if (bars.length === 0 || noteCount === 0) {
    return {
      ok: false,
      error: "フレット番号（0〜24）が見つかりませんでした。",
    };
  }

  const safeName = String(options.name || "カスタムTAB").trim().slice(0, 40) || "カスタムTAB";
  const safeId =
    typeof options.id === "string" && options.id.trim()
      ? options.id.trim()
      : `custom-tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const safeBpm =
    Number.isFinite(options.defaultBpm) && options.defaultBpm >= 40 && options.defaultBpm <= 160
      ? Math.round(options.defaultBpm)
      : DEFAULT_BEGINNER_BPM;

  return {
    ok: true,
    song: {
      id: safeId,
      name: safeName,
      category: "custom",
      custom: true,
      defaultBpm: safeBpm,
      bars,
    },
    noteCount,
    barCount: bars.length,
  };
}

/**
 * Format any TAB song's bars into standard 6-line ASCII TAB text (2 bars per staff row).
 * @param {Array<Array<any>>} bars
 * @param {number} [barsPerRow=2]
 * @returns {string}
 */
export function formatBarsToAsciiTab(bars, barsPerRow = 2) {
  if (!Array.isArray(bars) || bars.length === 0) {
    return "";
  }
  const perRow = Math.max(1, Math.min(4, Math.floor(barsPerRow) || 2));
  const rowBlocks = [];

  for (let start = 0; start < bars.length; start += perRow) {
    const chunk = bars.slice(start, start + perRow);
    const lines = STRING_LABELS.map((lbl) => `${lbl}|`);

    for (const rawBar of chunk) {
      const slots = normalizeBarSlots(rawBar);
      for (let s = 0; s < 8; s += 1) {
        const notes = slots[s];
        const mapByStr = new Map();
        if (notes) {
          for (const [strNum, fret] of notes) {
            mapByStr.set(strNum, String(fret));
          }
        }
        for (let strNum = 1; strNum <= 6; strNum += 1) {
          const val = mapByStr.get(strNum);
          if (val !== undefined) {
            lines[strNum - 1] += val.length === 1 ? `-${val}-` : `-${val}`;
          } else {
            lines[strNum - 1] += "---";
          }
        }
      }
      for (let strNum = 1; strNum <= 6; strNum += 1) {
        lines[strNum - 1] += "|";
      }
    }
    rowBlocks.push(lines.join("\n"));
  }

  return rowBlocks.join("\n\n");
}

/**
 * Validate and sanitize a list of saved/imported custom TAB songs.
 * @param {any} rawList
 * @param {number} [maxItems=MAX_CUSTOM_TABS]
 */
export function sanitizeCustomTabList(rawList, maxItems = MAX_CUSTOM_TABS) {
  if (!Array.isArray(rawList)) {
    return [];
  }
  const out = [];
  const seenIds = new Set();

  for (const item of rawList) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const id = typeof item.id === "string" ? item.id.trim().slice(0, 64) : "";
    const name = typeof item.name === "string" ? item.name.trim().slice(0, 40) : "";
    if (!id || !name || seenIds.has(id) || !Array.isArray(item.bars) || item.bars.length === 0) {
      continue;
    }

    const cleanBars = [];
    for (const rawBar of item.bars.slice(0, MAX_CUSTOM_TAB_BARS)) {
      if (!Array.isArray(rawBar)) continue;
      const slots = normalizeBarSlots(rawBar);
      cleanBars.push(
        slots.map((notes) => (!notes ? null : notes.length === 1 ? notes[0] : notes))
      );
    }
    if (cleanBars.length === 0) continue;

    seenIds.add(id);
    out.push({
      id,
      name,
      category: "custom",
      custom: true,
      defaultBpm:
        Number.isFinite(item.defaultBpm) && item.defaultBpm >= 40 && item.defaultBpm <= 160
          ? Math.round(item.defaultBpm)
          : DEFAULT_BEGINNER_BPM,
      bars: cleanBars,
    });
    if (out.length >= maxItems) break;
  }

  return out;
}

function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

/**
 * Render a genuine 6-line guitar TAB notation SVG showing the current bar (and optional next bar preview).
 * @param {HTMLElement} container
 * @param {{
 *   currentBarSlots: Array<Array<[number, number]>|null>,
 *   nextBarSlots?: Array<Array<[number, number]>|null>|null,
 *   currentBarNumber?: number,
 *   nextBarNumber?: number|null,
 *   currentChordLabel?: string,
 *   nextChordLabel?: string,
 *   activeSlot?: number|null,
 *   slotGrades?: Map<number, string>|null,
 *   playheadRatio?: number|null,
 * }} options
 */
export const TAB_STAFF_SCROLL_BAR_WIDTH = 340;

export function renderTabStaffSvg(
  container,
  {
    currentBarSlots,
    nextBarSlots = null,
    followingBarSlots = null,
    currentBarNumber = 1,
    nextBarNumber = null,
    followingBarNumber = null,
    currentChordLabel = "",
    nextChordLabel = "",
    followingChordLabel = "",
    activeSlot = null,
    slotGrades = null,
    playheadRatio = null,
    scrollOffsetRatio = null,
  } = {}
) {
  if (!container) return;
  clearElement(container);

  const smoothScroll = Number.isFinite(scrollOffsetRatio) && scrollOffsetRatio >= 0 && scrollOffsetRatio <= 1;
  const hasNext = Array.isArray(nextBarSlots);
  const hasFollowing = smoothScroll && Array.isArray(followingBarSlots);
  const width = hasNext ? 760 : 460;
  const height = 188;
  const topY = 44;
  const stringGap = 20;
  const bottomY = topY + stringGap * 5;
  const staffLeft = 58;
  const bar1Start = smoothScroll ? staffLeft + 24 : staffLeft + 18;
  const bar1Width = smoothScroll ? TAB_STAFF_SCROLL_BAR_WIDTH : hasNext ? 350 : 374;
  const bar1End = bar1Start + bar1Width;
  const bar2Start = smoothScroll ? bar1End : bar1End + 16;
  const bar2Width = smoothScroll ? TAB_STAFF_SCROLL_BAR_WIDTH : 304;
  const bar2End = hasNext ? bar2Start + bar2Width : bar1End;
  const bar3Start = bar2End;
  const bar3Width = TAB_STAFF_SCROLL_BAR_WIDTH;

  const svg = createSvgEl("svg", {
    viewBox: `0 0 ${width} ${height}`,
    class: "tab-staff-svg",
    role: "img",
    "aria-label": `${currentBarNumber}小節目の6弦TAB譜面`,
  });

  // Left vertical "TAB" clef letters (always fixed)
  ["T", "A", "B"].forEach((letter, idx) => {
    const txt = createSvgEl("text", {
      x: 16,
      y: topY + 18 + idx * 36,
      "text-anchor": "middle",
      fill: "#64748b",
      "font-size": 14,
      "font-weight": 900,
      "font-family": "ui-monospace, SFMono-Regular, Menlo, monospace",
    });
    txt.textContent = letter;
    svg.appendChild(txt);
  });

  // 6 horizontal guitar strings (always fixed)
  for (let s = 0; s < 6; s += 1) {
    const y = topY + s * stringGap;
    const lbl = createSvgEl("text", {
      x: 42,
      y: y + 4,
      "text-anchor": "middle",
      fill: "#94a3b8",
      "font-size": 11,
      "font-weight": 700,
      "font-family": "ui-monospace, SFMono-Regular, Menlo, monospace",
    });
    lbl.textContent = STRING_LABELS[s];
    svg.appendChild(lbl);

    svg.appendChild(
      createSvgEl("line", {
        x1: staffLeft,
        y1: y,
        x2: smoothScroll ? width - 8 : bar2End + 8,
        y2: y,
        stroke: "rgba(148, 163, 184, 0.38)",
        "stroke-width": (1.0 + s * 0.16).toFixed(2),
      })
    );
  }

  // Left fixed nut/barline
  svg.appendChild(
    createSvgEl("line", {
      x1: staffLeft,
      y1: topY,
      x2: staffLeft,
      y2: bottomY,
      stroke: "rgba(148, 163, 184, 0.65)",
      "stroke-width": 2,
    })
  );

  let targetParent = svg;
  if (smoothScroll) {
    const defs = createSvgEl("defs");
    const clip = createSvgEl("clipPath", { id: "tab-staff-scroll-clip" });
    clip.appendChild(
      createSvgEl("rect", {
        x: staffLeft,
        y: 0,
        width: width - staffLeft,
        height,
      })
    );
    defs.appendChild(clip);
    svg.appendChild(defs);

    const clipGroup = createSvgEl("g", { "clip-path": "url(#tab-staff-scroll-clip)" });
    const track = createSvgEl("g", {
      class: "tab-staff-scroll-track",
      "data-bar-width": String(TAB_STAFF_SCROLL_BAR_WIDTH),
      transform: `translate(${-(scrollOffsetRatio * TAB_STAFF_SCROLL_BAR_WIDTH).toFixed(2)}, 0)`,
    });
    clipGroup.appendChild(track);
    svg.appendChild(clipGroup);
    targetParent = track;
  }

  // Subtle background highlight for current bar
  targetParent.appendChild(
    createSvgEl("rect", {
      x: bar1Start - (smoothScroll ? 0 : 10),
      y: topY - 12,
      width: bar1Width + (smoothScroll ? 0 : 16),
      height: bottomY - topY + 24,
      rx: 8,
      fill: "rgba(56, 189, 248, 0.06)",
    })
  );

  // Header labels (bar number + chord name)
  const bar1Title = createSvgEl("text", {
    x: bar1Start + (smoothScroll ? 6 : 0),
    y: 22,
    fill: "#7dd3fc",
    "font-size": 12,
    "font-weight": 800,
  });
  bar1Title.textContent = currentChordLabel
    ? `${currentBarNumber}小節目（${currentChordLabel}）`
    : `${currentBarNumber}小節目`;
  targetParent.appendChild(bar1Title);

  if (hasNext && nextBarNumber !== null) {
    const bar2Title = createSvgEl("text", {
      x: bar2Start + (smoothScroll ? 6 : 0),
      y: 22,
      fill: "#94a3b8",
      "font-size": 11,
      "font-weight": 700,
    });
    bar2Title.textContent = nextChordLabel
      ? `次: ${nextBarNumber}小節目（${nextChordLabel}）`
      : `次: ${nextBarNumber}小節目`;
    targetParent.appendChild(bar2Title);
  }

  if (hasFollowing && followingBarNumber !== null) {
    const bar3Title = createSvgEl("text", {
      x: bar3Start + 6,
      y: 22,
      fill: "#64748b",
      "font-size": 11,
      "font-weight": 700,
    });
    bar3Title.textContent = followingChordLabel
      ? `${followingBarNumber}小節目（${followingChordLabel}）`
      : `${followingBarNumber}小節目`;
    targetParent.appendChild(bar3Title);
  }

  // Vertical barlines (inside scrolling track when smoothScroll is active)
  const barlines = smoothScroll
    ? [bar1Start, bar1End, ...(hasNext ? [bar2End] : []), ...(hasFollowing ? [bar3Start + bar3Width] : [])]
    : hasNext
      ? [bar1End + 6, bar2End + 8]
      : [bar1End + 6];
  for (const bx of barlines) {
    targetParent.appendChild(
      createSvgEl("line", {
        x1: bx,
        y1: topY,
        x2: bx,
        y2: bottomY,
        stroke: "rgba(148, 163, 184, 0.65)",
        "stroke-width": 2,
      })
    );
  }

  // Playhead vertical cursor (fixed when scrolling smoothly, moving across bar 1 otherwise)
  if (smoothScroll) {
    svg.appendChild(
      createSvgEl("line", {
        x1: bar1Start,
        y1: topY - 12,
        x2: bar1Start,
        y2: bottomY + 12,
        stroke: "#f59e0b",
        "stroke-width": 3,
        "stroke-linecap": "round",
        class: "tab-staff-playhead",
      })
    );
  } else if (Number.isFinite(playheadRatio) && playheadRatio >= 0 && playheadRatio <= 1) {
    const px = bar1Start + playheadRatio * (bar1Width - 16);
    svg.appendChild(
      createSvgEl("line", {
        x1: px,
        y1: topY - 10,
        x2: px,
        y2: bottomY + 10,
        stroke: "#f59e0b",
        "stroke-width": 2.5,
        "stroke-linecap": "round",
        class: "tab-staff-playhead",
      })
    );
  }

  function drawBarNotes(slots, startX, barWidth, isPreview) {
    const stepX = barWidth / 8;
    const safeSlots = Array.isArray(slots) ? slots : [];
    for (let slot = 0; slot < 8; slot += 1) {
      const cx = startX + stepX * (slot + 0.5);

      const ruler = createSvgEl("text", {
        x: cx,
        y: bottomY + 24,
        "text-anchor": "middle",
        fill: !isPreview && activeSlot === slot ? "#fbbf24" : "#64748b",
        "font-size": 10,
        "font-weight": !isPreview && activeSlot === slot ? 800 : 600,
        "font-family": "ui-monospace, SFMono-Regular, Menlo, monospace",
      });
      ruler.textContent = SLOT_LABELS[slot];
      targetParent.appendChild(ruler);

      const notes = normalizeSlotNotes(safeSlots[slot]);
      if (!notes) continue;

      const isActive = !isPreview && activeSlot === slot;
      const grade = !isPreview && slotGrades instanceof Map ? slotGrades.get(slot) : null;

      let fill = isPreview ? "#1e293b" : "#0f172a";
      let stroke = isPreview ? "rgba(148, 163, 184, 0.45)" : "#38bdf8";
      let textFill = isPreview ? "#94a3b8" : "#f8fafc";

      if (grade === "PERFECT" || grade === "GOOD") {
        fill = "rgba(34, 197, 94, 0.28)";
        stroke = "#4ade80";
        textFill = "#dcfce7";
      } else if (grade === "EARLY" || grade === "LATE") {
        fill = "rgba(245, 158, 11, 0.28)";
        stroke = "#fbbf24";
        textFill = "#fef3c7";
      } else if (grade === "MISS") {
        fill = "rgba(244, 63, 94, 0.25)";
        stroke = "#fb7185";
        textFill = "#ffe4e6";
      }

      if (isActive) {
        fill = "#f59e0b";
        stroke = "#fef3c7";
        textFill = "#0f172a";
      }

      for (const [strNum, fret] of notes) {
        const cy = topY + (strNum - 1) * stringGap;
        const fretStr = String(fret);
        const pillW = fretStr.length > 1 ? 26 : 22;

        if (isActive) {
          targetParent.appendChild(
            createSvgEl("rect", {
              x: cx - pillW / 2 - 3,
              y: cy - 12,
              width: pillW + 6,
              height: 24,
              rx: 8,
              fill: "rgba(245, 158, 11, 0.24)",
            })
          );
        }

        targetParent.appendChild(
          createSvgEl("rect", {
            x: cx - pillW / 2,
            y: cy - 9.5,
            width: pillW,
            height: 19,
            rx: 6,
            fill,
            stroke,
            "stroke-width": isActive ? 2 : 1.4,
          })
        );

        const numEl = createSvgEl("text", {
          x: cx,
          y: cy + 4,
          "text-anchor": "middle",
          fill: textFill,
          "font-size": 12,
          "font-weight": 800,
          "font-family": "ui-monospace, SFMono-Regular, Menlo, monospace",
        });
        numEl.textContent = fretStr;
        targetParent.appendChild(numEl);
      }
    }
  }

  drawBarNotes(currentBarSlots, bar1Start, bar1Width, false);
  if (hasNext) {
    drawBarNotes(nextBarSlots, bar2Start, bar2Width, true);
  }
  if (hasFollowing) {
    drawBarNotes(followingBarSlots, bar3Start, bar3Width, true);
  }

  container.appendChild(svg);
}
