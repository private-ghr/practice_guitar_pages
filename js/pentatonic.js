/**
 * Movable Box 1 Minor / Relative Major Pentatonic Scale practice generator.
 * Produces standard TAB song objects compatible with the 6-line SVG TAB staff,
 * normal tempo scoring, and Wait Mode.
 */

import { DEFAULT_BEGINNER_BPM } from "./music.js";

/**
 * 6 essential guitar keys using movable Box 1 Minor Pentatonic (= Relative Major Pentatonic).
 */
export const PENTATONIC_KEYS = [
  {
    id: "am",
    name: "Am ペンタ（5F〜8F / Cメジャー・大定番）",
    shortLabel: "Am / C",
    rootFret: 5,
    rootNote: "A",
  },
  {
    id: "em",
    name: "Em ペンタ（開放 0F〜3F / Gメジャー・初心者向け）",
    shortLabel: "Em / G",
    rootFret: 0,
    rootNote: "E",
  },
  {
    id: "gm",
    name: "Gm ペンタ（3F〜6F / B♭メジャー）",
    shortLabel: "Gm / B♭",
    rootFret: 3,
    rootNote: "G",
  },
  {
    id: "bm",
    name: "Bm ペンタ（7F〜10F / Dメジャー）",
    shortLabel: "Bm / D",
    rootFret: 7,
    rootNote: "B",
  },
  {
    id: "cm",
    name: "Cm ペンタ（8F〜11F / E♭メジャー）",
    shortLabel: "Cm / E♭",
    rootFret: 8,
    rootNote: "C",
  },
  {
    id: "dm",
    name: "Dm ペンタ（10F〜13F / Fメジャー）",
    shortLabel: "Dm / F",
    rootFret: 10,
    rootNote: "D",
  },
];

/**
 * Practice patterns within Box 1 Pentatonic.
 */
export const PENTATONIC_PATTERNS = [
  {
    id: "asc-desc",
    name: "往復（6弦→1弦→6弦・4分音符）",
    description: "まずは定番の1往復でブロックの形とルート音（R）の位置を覚えましょう",
  },
  {
    id: "asc",
    name: "上昇（6弦→1弦・4分音符）",
    description: "低い弦から高い弦へ1音ずつ確実に鳴らします",
  },
  {
    id: "desc",
    name: "下降（1弦→6弦・4分音符）",
    description: "高い弦から低い弦へ戻る運指を練習します",
  },
  {
    id: "seq-3",
    name: "3音シーケンス上昇（1-2-3 / 2-3-4...）",
    description: "3音ずつ登りながら運指の独立性とフレーズ感を鍛えます",
  },
  {
    id: "eighth-run",
    name: "8分音符 往復（テンポアップ向け）",
    description: "オルタネイトピッキング（↓↑）で滑らかに往復します",
  },
  {
    id: "blues-lick",
    name: "定番リック入門（アドリブ風フレーズ）",
    description: "ブロック内の音を使ったロック／ブルース定番フレーズです",
  },
];

// Standard Box 1 Minor Pentatonic offsets from rootFret (6th string -> 1st string, 2 notes per string)
const BOX1_TEMPLATE = [
  { stringNumber: 6, offset: 0, degree: "R", isRoot: true },
  { stringNumber: 6, offset: 3, degree: "b3", isRoot: false },
  { stringNumber: 5, offset: 0, degree: "4", isRoot: false },
  { stringNumber: 5, offset: 2, degree: "5", isRoot: false },
  { stringNumber: 4, offset: 0, degree: "b7", isRoot: false },
  { stringNumber: 4, offset: 2, degree: "R", isRoot: true },
  { stringNumber: 3, offset: 0, degree: "b3", isRoot: false },
  { stringNumber: 3, offset: 2, degree: "4", isRoot: false },
  { stringNumber: 2, offset: 0, degree: "5", isRoot: false },
  { stringNumber: 2, offset: 3, degree: "b7", isRoot: false },
  { stringNumber: 1, offset: 0, degree: "R", isRoot: true },
  { stringNumber: 1, offset: 3, degree: "b3", isRoot: false },
];

export function findPentatonicKey(keyId) {
  return PENTATONIC_KEYS.find((k) => k.id === keyId) ?? PENTATONIC_KEYS[0];
}

export function findPentatonicPattern(patternId) {
  return PENTATONIC_PATTERNS.find((p) => p.id === patternId) ?? PENTATONIC_PATTERNS[0];
}

/**
 * Return the 12 ascending Box 1 notes for the requested pentatonic key.
 * @param {string} keyId
 * @returns {Array<{ stringNumber: number, fret: number, degree: string, isRoot: boolean }>}
 */
export function getPentatonicBoxNotes(keyId) {
  const key = findPentatonicKey(keyId);
  return BOX1_TEMPLATE.map((item) => ({
    stringNumber: item.stringNumber,
    fret: key.rootFret + item.offset,
    degree: item.degree,
    isRoot: item.isRoot,
  }));
}

function chunkIntoBars(noteTuples, slotsPerBar) {
  const bars = [];
  for (let i = 0; i < noteTuples.length; i += slotsPerBar) {
    const bar = noteTuples.slice(i, i + slotsPerBar);
    while (bar.length < slotsPerBar) {
      bar.push(null);
    }
    bars.push(bar);
  }
  return bars;
}

/**
 * Build a playable TAB song object for a Pentatonic Scale key & practice pattern.
 * @param {string} keyId
 * @param {string} patternId
 */
export function buildPentatonicSong(keyId = "am", patternId = "asc-desc") {
  const key = findPentatonicKey(keyId);
  const pattern = findPentatonicPattern(patternId);
  const boxNotes = getPentatonicBoxNotes(key.id);
  const toTuple = (n) => [n.stringNumber, n.fret];
  const asc = boxNotes.map(toTuple);
  const desc = [...asc].reverse();

  let bars;
  let barChords;

  if (pattern.id === "asc") {
    bars = chunkIntoBars(asc, 4);
    barChords = ["6〜5弦", "4〜3弦", "2〜1弦"];
  } else if (pattern.id === "desc") {
    bars = chunkIntoBars(desc, 4);
    barChords = ["1〜2弦", "3〜4弦", "5〜6弦"];
  } else if (pattern.id === "seq-3") {
    // 8 groups of 3-note ascending sequences = 24 notes -> 6 bars x 4 quarter notes
    const seq = [];
    for (let start = 0; start < 8; start += 1) {
      seq.push(asc[start], asc[start + 1], asc[start + 2]);
    }
    bars = chunkIntoBars(seq, 4);
    barChords = bars.map((_, i) => `${key.shortLabel} (${i + 1}/6)`);
  } else if (pattern.id === "eighth-run") {
    // Full ascending (12) + descending (12) = 24 eighth notes -> 3 bars x 8 slots
    bars = chunkIntoBars([...asc, ...desc], 8);
    barChords = ["上昇 6〜3弦", "折り返し 2〜1弦", "下降 3〜6弦"];
  } else if (pattern.id === "blues-lick") {
    const lickIndices = [
      5, 6, 7, 8,
      10, 9, 8, 7,
      6, 7, 8, 10,
      9, 7, 6, 5,
    ];
    bars = chunkIntoBars(
      lickIndices.map((idx) => asc[idx]),
      4
    );
    barChords = ["導入フレーズ", "高音からの下降", "サビへ駆け上がり", "ルートへ着地"];
  } else {
    // Default: "asc-desc" (6 bars x 4 quarter notes)
    bars = chunkIntoBars([...asc, ...desc], 4);
    barChords = ["上昇 6〜5弦", "上昇 4〜3弦", "上昇 2〜1弦", "下降 1〜2弦", "下降 3〜4弦", "下降 5〜6弦"];
  }

  return {
    id: `penta:${key.id}:${pattern.id}`,
    category: "pentatonic",
    name: `${key.shortLabel} ペンタトニック（${pattern.name}）`,
    keyId: key.id,
    patternId: pattern.id,
    keyLabel: key.shortLabel,
    rootFret: key.rootFret,
    defaultBpm: DEFAULT_BEGINNER_BPM,
    barChords,
    bars,
    boxNotes,
  };
}
