import {
  STRUM_PATTERNS,
  CHROMATIC_PATTERNS,
  findStrumPattern,
  buildTargetSlots,
} from "./music.js";
import { CHORD_WINDOW_END_MS } from "./audio-engine.js";

/**
 * Build target slots for an arbitrary exact number of bars (supports infinite-loop stops mid-cycle).
 */
export function buildTargetsForBarCount(chords, patternId, bpm, barCount) {
  if (!Array.isArray(chords) || chords.length === 0 || barCount <= 0) {
    return [];
  }
  const neededLoops = Math.ceil(barCount / chords.length);
  const allTargets = buildTargetSlots(chords, patternId, bpm, neededLoops);
  const trimmed = allTargets.filter((t) => t.barIndex < barCount);
  const barDurationMs = (60 / bpm) * 4 * 1000;
  for (let i = 0; i < trimmed.length; i += 1) {
    trimmed[i] = {
      ...trimmed[i],
      index: i,
      prevGapMs: i > 0 ? trimmed[i].timeMs - trimmed[i - 1].timeMs : barDurationMs,
      nextGapMs:
        i < trimmed.length - 1 ? trimmed[i + 1].timeMs - trimmed[i].timeMs : barDurationMs,
    };
  }
  return trimmed;
}

/**
 * Compute target slots for a single bar index (used for live playhead & infinite-loop judgment).
 * Matches `buildTargetSlots()` boundary gaps on bar 0 and the final bar of a finite session.
 * @param {string[]} chords
 * @param {string} patternId
 * @param {number} bpm
 * @param {number} barIndex
 * @param {number} [totalBars=Infinity]
 */
export function buildSingleBarTargets(chords, patternId, bpm, barIndex, totalBars = Infinity) {
  const pattern = findStrumPattern(patternId) ?? STRUM_PATTERNS[0];
  const slotMs = 30000 / bpm;
  const barDurationMs = 8 * slotMs;
  const chord = chords[barIndex % chords.length];

  const activeIndices = [];
  for (let s = 0; s < 8; s += 1) {
    if (pattern.slots[s]) {
      activeIndices.push(s);
    }
  }

  const isFinalBar = Number.isFinite(totalBars) && barIndex === totalBars - 1;

  return activeIndices.map((slotInBar, idx) => {
    const isFirstOverall = barIndex === 0 && idx === 0;
    const isLastOverall = isFinalBar && idx === activeIndices.length - 1;
    const prevSlot = idx > 0 ? activeIndices[idx - 1] : activeIndices[activeIndices.length - 1] - 8;
    const nextSlot = idx < activeIndices.length - 1 ? activeIndices[idx + 1] : activeIndices[0] + 8;
    const prevGapMs = isFirstOverall ? barDurationMs : (slotInBar - prevSlot) * slotMs;
    const nextGapMs = isLastOverall ? barDurationMs : (nextSlot - slotInBar) * slotMs;
    return {
      barIndex,
      slotInBar,
      chord,
      direction: pattern.slots[slotInBar],
      timeMs: (barIndex * 8 + slotInBar) * slotMs,
      prevGapMs,
      nextGapMs,
    };
  });
}

export function buildSingleChromaticBarTargets(
  patternId,
  startFret,
  bpm,
  barIndex,
  totalBars = Infinity
) {
  const pattern = CHROMATIC_PATTERNS.find((p) => p.id === patternId) ?? CHROMATIC_PATTERNS[0];
  const baseFret = Number.isFinite(startFret) ? Math.max(1, Math.min(12, Math.round(startFret))) : 1;
  const slotMs = 30000 / bpm;
  const barDurationMs = 8 * slotMs;
  const barDef = pattern.bars[barIndex % pattern.bars.length];
  const openMidiMap = { 6: 40, 5: 45, 4: 50, 3: 55, 2: 59, 1: 64 };
  const noteNames = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const openMidi = openMidiMap[barDef.stringNumber];
  const isFinalBar = Number.isFinite(totalBars) && barIndex === totalBars - 1;

  return barDef.offsets.map((fretOffset, beat) => {
    const slotInBar = beat * 2;
    const fret = baseFret + fretOffset;
    const targetMidi = openMidi + fret;
    const pc = ((targetMidi % 12) + 12) % 12;
    const octave = Math.floor(targetMidi / 12) - 1;
    const noteName = `${noteNames[pc]}${octave}`;
    const isFirstOverall = barIndex === 0 && beat === 0;
    const isLastOverall = isFinalBar && beat === 3;
    return {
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
      prevGapMs: isFirstOverall ? barDurationMs : 2 * slotMs,
      nextGapMs: isLastOverall ? barDurationMs : 2 * slotMs,
    };
  });
}

/**
 * Compute the elapsed session time (ms) after which an unclaimed target slot can safely
 * be marked live-MISS without racing the post-onset chord capture window and audio latency.
 * @param {number} targetTimeMs
 * @param {number} windowMaxMs
 * @param {number} [strumReportDelayMs=CHORD_WINDOW_END_MS + 40]
 * @returns {number}
 */
export function computeLiveMissDeadlineMs(
  targetTimeMs,
  windowMaxMs,
  strumReportDelayMs = CHORD_WINDOW_END_MS + 40
) {
  const safeDelayMs = Number.isFinite(strumReportDelayMs)
    ? Math.max(CHORD_WINDOW_END_MS + 40, strumReportDelayMs)
    : CHORD_WINDOW_END_MS + 40;
  return targetTimeMs + windowMaxMs + safeDelayMs;
}
