const INTERVAL_WEIGHTS = [1.0, 0.9, 0.85, 0.75];

/**
 * Build a unit L2-normalized 12-bin chroma template from chord pitch classes.
 * Pitch class indices follow 0=C .. 11=B, ordered [root, 3rd, 5th, (7th)].
 * @param {number[]} pitchClasses
 * @returns {number[]}
 */
function buildChroma(pitchClasses) {
  const chroma = new Array(12).fill(0);
  pitchClasses.forEach((pc, idx) => {
    const weight = INTERVAL_WEIGHTS[idx] ?? 0.7;
    const normalizedPc = ((pc % 12) + 12) % 12;
    chroma[normalizedPc] = weight;
  });

  const norm = Math.sqrt(chroma.reduce((sum, val) => sum + val * val, 0));
  if (norm === 0) {
    return chroma;
  }
  return chroma.map((val) => val / norm);
}

/**
 * Create a chord catalog entry with normalized chroma and beginner fret diagram.
 * @param {string} name
 * @param {number[]} pitchClasses
 * @param {(number|null)[]} frets 6-element array from low E (6) to high E (1)
 * @param {(number|null)[]} fingers 6-element array matching frets
 * @param {number} [baseFret=1]
 */
function defineChord(name, pitchClasses, frets, fingers, baseFret = 1) {
  return {
    name,
    pitchClasses: [...pitchClasses],
    chroma: buildChroma(pitchClasses),
    frets: [...frets],
    fingers: [...fingers],
    baseFret,
  };
}

/**
 * 16 beginner guitar chords with chroma templates and standard fingerings.
 */
export const CHORDS = {
  C: defineChord("C", [0, 4, 7], [null, 3, 2, 0, 1, 0], [null, 3, 2, null, 1, null], 1),
  D: defineChord("D", [2, 6, 9], [null, null, 0, 2, 3, 2], [null, null, null, 1, 3, 2], 1),
  E: defineChord("E", [4, 8, 11], [0, 2, 2, 1, 0, 0], [null, 2, 3, 1, null, null], 1),
  F: defineChord("F", [5, 9, 0], [1, 3, 3, 2, 1, 1], [1, 3, 4, 2, 1, 1], 1),
  G: defineChord("G", [7, 11, 2], [3, 2, 0, 0, 0, 3], [2, 1, null, null, null, 3], 1),
  A: defineChord("A", [9, 1, 4], [null, 0, 2, 2, 2, 0], [null, null, 1, 2, 3, null], 1),
  Am: defineChord("Am", [9, 0, 4], [null, 0, 2, 2, 1, 0], [null, null, 2, 3, 1, null], 1),
  Dm: defineChord("Dm", [2, 5, 9], [null, null, 0, 2, 3, 1], [null, null, null, 2, 3, 1], 1),
  Em: defineChord("Em", [4, 7, 11], [0, 2, 2, 0, 0, 0], [null, 2, 3, null, null, null], 1),
  Bm: defineChord("Bm", [11, 2, 6], [null, 2, 4, 4, 3, 2], [null, 1, 3, 4, 2, 1], 2),
  "F#m": defineChord("F#m", [6, 9, 1], [2, 4, 4, 2, 2, 2], [1, 3, 4, 1, 1, 1], 2),
  C7: defineChord("C7", [0, 4, 7, 10], [null, 3, 2, 3, 1, 0], [null, 3, 2, 4, 1, null], 1),
  D7: defineChord("D7", [2, 6, 9, 0], [null, null, 0, 2, 1, 2], [null, null, null, 2, 1, 3], 1),
  E7: defineChord("E7", [4, 8, 11, 2], [0, 2, 0, 1, 0, 0], [null, 2, null, 1, null, null], 1),
  G7: defineChord("G7", [7, 11, 2, 5], [3, 2, 0, 0, 0, 1], [3, 2, null, null, null, 1], 1),
  A7: defineChord("A7", [9, 1, 4, 7], [null, 0, 2, 0, 2, 0], [null, null, 2, null, 3, null], 1),
};

export const DEFAULT_BEGINNER_BPM = 60;

/**
 * 4 preset chord progressions tailored for beginner practice.
 */
export const PRESET_PROGRESSIONS = [
  {
    id: "canon-c",
    name: "カノン進行（キーC）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    chords: ["C", "G", "Am", "Em", "F", "C", "F", "G"],
  },
  {
    id: "canon-d",
    name: "カノン進行（キーD）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    chords: ["D", "A", "Bm", "F#m", "G", "D", "G", "A"],
  },
  {
    id: "pop-4",
    name: "王道4コード（Pop）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    chords: ["C", "G", "Am", "F"],
  },
  {
    id: "em-f-drill",
    name: "コードチェンジ特訓（Em ↔ F）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    chords: ["Em", "F"],
  },
];

/**
 * 4 strumming patterns on an 8-slot (8th-note) 4/4 grid.
 */
export const STRUM_PATTERNS = [
  {
    id: "beat-1",
    name: "1拍目だけ（コードチェンジ専念）",
    label: "↓ ・ ・ ・ ・ ・ ・ ・",
    slots: ["D", null, null, null, null, null, null, null],
  },
  {
    id: "four-down",
    name: "4つ打ち（4拍ダウン）",
    label: "↓ ・ ↓ ・ ↓ ・ ↓ ・",
    slots: ["D", null, "D", null, "D", null, "D", null],
  },
  {
    id: "eight-a",
    name: "8ビート定番A（ジャン・ジャカ・ジャン・ジャン）",
    label: "↓ ・ ↓ ↑ ↓ ・ ↓ ・",
    slots: ["D", null, "D", "U", "D", null, "D", null],
  },
  {
    id: "eight-b",
    name: "8ビート定番B（ジャン・ジャカ・ウジャカ）",
    label: "↓ ・ ↓ ↑ ・ ↑ ↓ ↑",
    slots: ["D", null, "D", "U", null, "U", "D", "U"],
  },
];

export const STROKE_ONLY_PATTERNS = [
  {
    id: "eight-all",
    name: "8ビート連続（オルタネイト ↓↑↓↑）",
    label: "↓ ↑ ↓ ↑ ↓ ↑ ↓ ↑",
    slots: ["D", "U", "D", "U", "D", "U", "D", "U"],
  },
  {
    id: "eight-sync",
    name: "空振り強化（ジャン・ジャカ・ウジャ・）",
    label: "↓ ・ ↓ ↑ ・ ↑ ↓ ・",
    slots: ["D", null, "D", "U", null, "U", "D", null],
  },
];

const OPEN_STRING_MIDI = {
  6: 40, // E2
  5: 45, // A2
  4: 50, // D3
  3: 55, // G3
  2: 59, // B3
  1: 64, // E4
};

const CHROMATIC_NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

function formatMidiNote(midi) {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${CHROMATIC_NOTE_NAMES[pc]}${octave}`;
}

export const CHROMATIC_PATTERNS = [
  {
    id: "asc-6to1",
    name: "基本 1-2-3-4（6弦→1弦 昇り）",
    bars: [
      { stringNumber: 6, offsets: [0, 1, 2, 3] },
      { stringNumber: 5, offsets: [0, 1, 2, 3] },
      { stringNumber: 4, offsets: [0, 1, 2, 3] },
      { stringNumber: 3, offsets: [0, 1, 2, 3] },
      { stringNumber: 2, offsets: [0, 1, 2, 3] },
      { stringNumber: 1, offsets: [0, 1, 2, 3] },
    ],
  },
  {
    id: "roundtrip",
    name: "往復 1-2-3-4 / 4-3-2-1（6弦↔1弦）",
    bars: [
      { stringNumber: 6, offsets: [0, 1, 2, 3] },
      { stringNumber: 5, offsets: [0, 1, 2, 3] },
      { stringNumber: 4, offsets: [0, 1, 2, 3] },
      { stringNumber: 3, offsets: [0, 1, 2, 3] },
      { stringNumber: 2, offsets: [0, 1, 2, 3] },
      { stringNumber: 1, offsets: [0, 1, 2, 3] },
      { stringNumber: 1, offsets: [3, 2, 1, 0] },
      { stringNumber: 2, offsets: [3, 2, 1, 0] },
      { stringNumber: 3, offsets: [3, 2, 1, 0] },
      { stringNumber: 4, offsets: [3, 2, 1, 0] },
      { stringNumber: 5, offsets: [3, 2, 1, 0] },
      { stringNumber: 6, offsets: [3, 2, 1, 0] },
    ],
  },
  {
    id: "spider-1324",
    name: "スパイダー 1-3-2-4（指の独立）",
    bars: [
      { stringNumber: 6, offsets: [0, 2, 1, 3] },
      { stringNumber: 5, offsets: [0, 2, 1, 3] },
      { stringNumber: 4, offsets: [0, 2, 1, 3] },
      { stringNumber: 3, offsets: [0, 2, 1, 3] },
      { stringNumber: 2, offsets: [0, 2, 1, 3] },
      { stringNumber: 1, offsets: [0, 2, 1, 3] },
    ],
  },
];

/**
 * Find a strumming pattern across chord and stroke-only pattern catalogs.
 * @param {string} patternId
 */
export function findStrumPattern(patternId) {
  return (
    STRUM_PATTERNS.find((p) => p.id === patternId) ??
    STROKE_ONLY_PATTERNS.find((p) => p.id === patternId) ??
    null
  );
}

/**
 * Build chronological quarter-note target slots for chromatic finger-independence drills.
 * @param {{patternId?: string, startFret?: number, bpm: number, loops?: number}} params
 */
export function buildChromaticTargets({
  patternId = "asc-6to1",
  startFret = 1,
  bpm,
  loops = 1,
}) {
  const pattern = CHROMATIC_PATTERNS.find((p) => p.id === patternId);
  if (!pattern) {
    throw new Error(`Unknown chromatic pattern: ${patternId}`);
  }
  if (!Number.isFinite(bpm) || bpm <= 0) {
    throw new Error(`Invalid BPM: ${bpm}`);
  }
  if (!Number.isFinite(loops) || loops <= 0) {
    return [];
  }

  const baseFret = Number.isFinite(startFret) ? Math.max(1, Math.min(12, Math.round(startFret))) : 1;
  const slotMs = 30000 / bpm;
  const barDurationMs = 8 * slotMs;
  const targets = [];

  for (let loop = 0; loop < loops; loop += 1) {
    for (let barOffset = 0; barOffset < pattern.bars.length; barOffset += 1) {
      const barIndex = loop * pattern.bars.length + barOffset;
      const barDef = pattern.bars[barOffset];
      const openMidi = OPEN_STRING_MIDI[barDef.stringNumber];

      for (let beat = 0; beat < 4; beat += 1) {
        const slotInBar = beat * 2;
        const fretOffset = barDef.offsets[beat];
        const fret = baseFret + fretOffset;
        const targetMidi = openMidi + fret;
        const noteName = formatMidiNote(targetMidi);
        targets.push({
          index: targets.length,
          barIndex,
          slotInBar,
          chord: `${barDef.stringNumber}弦 ${fret}F (${noteName})`,
          stringNumber: barDef.stringNumber,
          fret,
          finger: fretOffset + 1,
          targetMidi,
          noteName,
          targetFreqHz: 440 * Math.pow(2, (targetMidi - 69) / 12),
          direction: "D",
          timeMs: (barIndex * 8 + slotInBar) * slotMs,
          prevGapMs: barDurationMs,
          nextGapMs: barDurationMs,
        });
      }
    }
  }

  for (let i = 0; i < targets.length; i += 1) {
    targets[i].prevGapMs = i > 0 ? targets[i].timeMs - targets[i - 1].timeMs : barDurationMs;
    targets[i].nextGapMs =
      i < targets.length - 1 ? targets[i + 1].timeMs - targets[i].timeMs : barDurationMs;
  }

  return targets;
}

export const NURSERY_CHORD_SONGS = [
  {
    id: "nursery-twinkle-chords",
    name: "童謡: きらきら星（3コード）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    chords: ["C", "C", "F", "C", "G", "C", "G", "C"],
  },
  {
    id: "nursery-butterfly-chords",
    name: "童謡: ちょうちょう（2コード）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    chords: ["C", "G", "C", "G", "C", "G", "C", "C"],
  },
  {
    id: "nursery-funiculi-chords",
    name: "童謡: フニクリ・フニクラ（鬼のパンツ・PD）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    chords: [
      "Am",
      "E7",
      "E7",
      "Am",
      "Am",
      "E7",
      "E7",
      "Am",
      "C",
      "G7",
      "G7",
      "C",
      "C",
      "F",
      "G7",
      "C",
    ],
  },
  {
    id: "pd-saints-chords",
    name: "民謡: 聖者の行進（3コード・PD）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    chords: [
      "C",
      "C",
      "C",
      "G7",
      "G7",
      "G7",
      "G7",
      "C",
      "C",
      "C",
      "F",
      "F",
      "C",
      "G7",
      "C",
      "C",
    ],
  },
  {
    id: "pd-aura-lee-chords",
    name: "民謡: オーラ・リー（PD）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    chords: [
      "C",
      "D7",
      "G7",
      "C",
      "C",
      "D7",
      "G7",
      "C",
      "C",
      "E7",
      "Am",
      "F",
      "C",
      "D7",
      "G7",
      "C",
    ],
  },
  {
    id: "pd-red-river-chords",
    name: "民謡: レッド・リバー・バレー（PD）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    chords: [
      "C",
      "C",
      "F",
      "C",
      "C",
      "Am",
      "G7",
      "G7",
      "C",
      "C",
      "F",
      "C",
      "C",
      "G7",
      "C",
      "C",
    ],
  },
  {
    id: "pd-auld-lang-syne-chords",
    name: "民謡: 蛍の光（PD）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    chords: [
      "C",
      "G7",
      "C",
      "F",
      "C",
      "G7",
      "Am",
      "G7",
      "C",
      "G7",
      "C",
      "F",
      "C",
      "G7",
      "C",
      "C",
    ],
  },
];

// Public-domain nursery rhyme single-note TAB melodies in C major / A minor (low position 0F–5F)
// Each note entry is [stringNumber, fret] or null (rest / sustain of preceding half note).
const G3 = [3, 0];
const A3 = [3, 2];
const B3 = [2, 0];
const C4 = [2, 1];
const D4 = [2, 3];
const E4 = [1, 0];
const F4 = [1, 1];
const G4 = [1, 3];
const A4 = [1, 5];

export const NURSERY_TAB_SONGS = [
  {
    id: "twinkle",
    name: "きらきら星（フランス民謡・PD）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    bars: [
      [C4, C4, G4, G4],
      [A4, A4, G4, null],
      [F4, F4, E4, E4],
      [D4, D4, C4, null],
      [G4, G4, F4, F4],
      [E4, E4, D4, null],
      [G4, G4, F4, F4],
      [E4, E4, D4, null],
      [C4, C4, G4, G4],
      [A4, A4, G4, null],
      [F4, F4, E4, E4],
      [D4, D4, C4, null],
    ],
  },
  {
    id: "frog",
    name: "かえるの合唱（ドイツ民謡・PD）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    bars: [
      [C4, D4, E4, F4],
      [E4, D4, C4, null],
      [E4, F4, G4, A4],
      [G4, F4, E4, null],
      [C4, null, C4, null],
      [C4, null, C4, null],
      [C4, D4, E4, F4],
      [E4, D4, C4, null],
    ],
  },
  {
    id: "mary",
    name: "メリーさんの羊（アメリカ民謡・PD）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    bars: [
      [E4, D4, C4, D4],
      [E4, E4, E4, null],
      [D4, D4, D4, null],
      [E4, G4, G4, null],
      [E4, D4, C4, D4],
      [E4, E4, E4, C4],
      [D4, D4, E4, D4],
      [C4, null, null, null],
    ],
  },
  {
    id: "butterfly",
    name: "ちょうちょう（民謡・PD）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    bars: [
      [G4, E4, E4, null],
      [F4, D4, D4, null],
      [C4, D4, E4, F4],
      [G4, G4, G4, null],
      [G4, E4, E4, null],
      [F4, D4, D4, null],
      [C4, E4, G4, G4],
      [C4, null, null, null],
    ],
  },
  {
    id: "funiculi",
    name: "フニクリ・フニクラ（鬼のパンツ・PD）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    bars: [
      [E4, E4, E4, E4],
      [F4, E4, D4, C4],
      [B3, C4, D4, E4],
      [C4, A3, A3, null],
      [E4, E4, E4, E4],
      [F4, E4, D4, C4],
      [B3, C4, D4, E4],
      [C4, A3, A3, null],
      [G4, E4, G4, E4],
      [F4, D4, B3, null],
      [G4, F4, D4, B3],
      [E4, C4, C4, null],
      [G4, G4, A4, G4],
      [F4, F4, G4, F4],
      [E4, D4, C4, D4],
      [C4, null, null, null],
    ],
  },
  {
    id: "ode-to-joy",
    name: "歓びの歌（ベートーヴェン・PD）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    bars: [
      [E4, E4, F4, G4],
      [G4, F4, E4, D4],
      [C4, C4, D4, E4],
      [E4, D4, D4, null],
      [E4, E4, F4, G4],
      [G4, F4, E4, D4],
      [C4, C4, D4, E4],
      [D4, C4, C4, null],
      [D4, D4, E4, C4],
      [D4, E4, F4, E4],
      [C4, D4, E4, F4],
      [E4, D4, C4, D4],
      [G3, E4, F4, G4],
      [G4, F4, E4, D4],
      [C4, C4, D4, E4],
      [D4, C4, C4, null],
    ],
  },
  {
    id: "grandfathers-clock",
    name: "大きな古時計（PD）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    bars: [
      [G3, C4, B3, C4],
      [D4, C4, D4, E4],
      [F4, E4, A3, D4],
      [D4, C4, C4, null],
      [G3, C4, B3, C4],
      [D4, C4, D4, E4],
      [F4, E4, A3, D4],
      [C4, null, null, null],
      [C4, E4, G4, E4],
      [D4, C4, B3, C4],
      [D4, C4, B3, A3],
      [G3, null, null, null],
      [G3, C4, B3, C4],
      [D4, C4, D4, E4],
      [F4, E4, A3, D4],
      [C4, null, null, null],
    ],
  },
  {
    id: "camptown-races",
    name: "草競馬（フォスター・PD）",
    defaultBpm: DEFAULT_BEGINNER_BPM,
    bars: [
      [G4, G4, E4, G4],
      [A4, G4, E4, null],
      [E4, D4, null, null],
      [E4, D4, null, null],
      [G4, G4, E4, G4],
      [A4, G4, E4, null],
      [D4, E4, D4, C4],
      [C4, null, null, null],
    ],
  },
];

/**
 * Find any chord progression preset (standard presets + public-domain nursery chord songs).
 * @param {string} id
 */
export function findChordPreset(id) {
  return (
    PRESET_PROGRESSIONS.find((p) => p.id === id) ??
    NURSERY_CHORD_SONGS.find((p) => p.id === id) ??
    null
  );
}

/**
 * Build target slots for a single bar of a public-domain TAB melody song.
 * @param {string} songId
 * @param {number} bpm
 * @param {number} barIndex
 * @param {number} [totalBars=Infinity]
 */
export function buildSingleTabBarTargets(songId, bpm, barIndex, totalBars = Infinity) {
  const song = NURSERY_TAB_SONGS.find((s) => s.id === songId) ?? NURSERY_TAB_SONGS[0];
  const slotMs = 30000 / bpm;
  const barDurationMs = 8 * slotMs;
  const barNotes = song.bars[barIndex % song.bars.length];
  const activeBeats = [];
  for (let beat = 0; beat < 4; beat += 1) {
    if (barNotes[beat]) {
      activeBeats.push(beat);
    }
  }
  const isFinalBar = Number.isFinite(totalBars) && barIndex === totalBars - 1;

  return activeBeats.map((beat, idx) => {
    const [stringNumber, fret] = barNotes[beat];
    const slotInBar = beat * 2;
    const targetMidi = OPEN_STRING_MIDI[stringNumber] + fret;
    const noteName = formatMidiNote(targetMidi);
    const isFirstOverall = barIndex === 0 && idx === 0;
    const isLastOverall = isFinalBar && idx === activeBeats.length - 1;
    const prevBeat = idx > 0 ? activeBeats[idx - 1] : activeBeats[activeBeats.length - 1] - 4;
    const nextBeat = idx < activeBeats.length - 1 ? activeBeats[idx + 1] : activeBeats[0] + 4;
    return {
      barIndex,
      slotInBar,
      chord: `${stringNumber}弦 ${fret}F (${noteName})`,
      stringNumber,
      fret,
      targetMidi,
      noteName,
      targetFreqHz: 440 * Math.pow(2, (targetMidi - 69) / 12),
      direction: "D",
      timeMs: (barIndex * 8 + slotInBar) * slotMs,
      prevGapMs: isFirstOverall ? barDurationMs : (beat - prevBeat) * 2 * slotMs,
      nextGapMs: isLastOverall ? barDurationMs : (nextBeat - beat) * 2 * slotMs,
    };
  });
}

/**
 * Build chronological single-note TAB target slots for a public-domain nursery rhyme song.
 * @param {{songId?: string, bpm: number, loops?: number}} params
 */
export function buildTabTargets({ songId = "twinkle", bpm, loops = 1 }) {
  const song = NURSERY_TAB_SONGS.find((s) => s.id === songId);
  if (!song) {
    throw new Error(`Unknown TAB song: ${songId}`);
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
    const barTargets = buildSingleTabBarTargets(songId, bpm, b, totalBars);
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
 * Build chronological target strum slots for a progression, pattern, BPM, and loop count.
 * @param {string[]} chords
 * @param {string} patternId
 * @param {number} bpm
 * @param {number} [loops=1]
 * @returns {Array<{index: number, barIndex: number, slotInBar: number, chord: string, direction: "D"|"U", timeMs: number, prevGapMs: number, nextGapMs: number}>}
 */
export function buildTargetSlots(chords, patternId, bpm, loops = 1) {
  const pattern = findStrumPattern(patternId);
  if (!pattern) {
    throw new Error(`Unknown strum pattern: ${patternId}`);
  }
  if (!Number.isFinite(bpm) || bpm <= 0) {
    throw new Error(`Invalid BPM: ${bpm}`);
  }
  if (!Array.isArray(chords) || chords.length === 0 || !Number.isFinite(loops) || loops <= 0) {
    return [];
  }

  const slotMs = 30000 / bpm;
  const barDurationMs = 8 * slotMs;
  const targets = [];

  for (let loop = 0; loop < loops; loop += 1) {
    for (let barOffset = 0; barOffset < chords.length; barOffset += 1) {
      const barIndex = loop * chords.length + barOffset;
      const chord = chords[barOffset];

      for (let slotInBar = 0; slotInBar < 8; slotInBar += 1) {
        const direction = pattern.slots[slotInBar];
        if (!direction) {
          continue;
        }
        targets.push({
          index: targets.length,
          barIndex,
          slotInBar,
          chord,
          direction,
          timeMs: (barIndex * 8 + slotInBar) * slotMs,
          prevGapMs: barDurationMs,
          nextGapMs: barDurationMs,
        });
      }
    }
  }

  for (let i = 0; i < targets.length; i += 1) {
    targets[i].prevGapMs = i > 0 ? targets[i].timeMs - targets[i - 1].timeMs : barDurationMs;
    targets[i].nextGapMs =
      i < targets.length - 1 ? targets[i + 1].timeMs - targets[i].timeMs : barDurationMs;
  }

  return targets;
}
