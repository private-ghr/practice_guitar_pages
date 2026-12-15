/**
 * Wait Mode ("待ってあげるモード") step-by-step practice controller.
 * Supports:
 * - Chord mode ("step": 1 chord per bar, or "bar-strum": full strumming pattern strokes per bar)
 * - Stroke-only mode (waits for each strum attack in the strumming pattern)
 * - Chromatic & Nursery TAB modes (waits for each target single note pitch)
 */

import { extractChroma, matchTargetChord, matchTargetNotes } from "./dsp.js";
import {
  STRUM_PATTERNS,
  buildChromaticTargets,
  buildTabTargets,
  findStrumPattern,
} from "./music.js";
import { buildTabTargetsFromSong, findTabSong, tabNotesToMidis } from "./tab-sheet.js";
import { buildPentatonicSong } from "./pentatonic.js";
import { detectPitchYin, frequencyToNoteInfo } from "./tuner.js";

const CHORD_HOLD_MS = 110;
const NOTE_HOLD_MS = 80;
const STRUM_COOLDOWN_MS = 180;
const ADVANCE_COOLDOWN_MS = 380;
const SAME_TARGET_COOLDOWN_MS = 460;

function extractActivePatternSlots(patternId) {
  const pattern = findStrumPattern(patternId) ?? STRUM_PATTERNS[0];
  const active = [];
  if (pattern && Array.isArray(pattern.slots)) {
    for (let slotInBar = 0; slotInBar < pattern.slots.length; slotInBar += 1) {
      const dir = pattern.slots[slotInBar];
      if (dir === "D" || dir === "U") {
        active.push({ slotInBar, dir });
      }
    }
  }
  return active.length > 0 ? active : [{ slotInBar: 0, dir: "D" }];
}

/**
 * Build the ordered list of Wait Mode targets for the chosen practice mode.
 * @param {{
 *   practiceMode: string,
 *   chords?: string[],
 *   loops?: string|number,
 *   patternId?: string,
 *   strokeBars?: number,
 *   waitStyle?: "step"|"bar-strum",
 *   chromaticPatternId?: string,
 *   chromaticStartFret?: number,
 *   tabSongId?: string,
 * }} config
 */
export function buildWaitTargets({
  practiceMode,
  chords = [],
  loops = 1,
  patternId = STRUM_PATTERNS[0].id,
  strokeBars = 4,
  waitStyle = "step",
  chromaticPatternId = "asc-6to1",
  chromaticStartFret = 1,
  pentatonicKeyId = "am",
  pentatonicPatternId = "asc-desc",
  tabSongId = "twinkle",
  tabSong = null,
} = {}) {
  const infinite = loops === "infinite";
  const loopCount = infinite ? 1 : Math.max(1, Math.min(8, Math.floor(Number(loops) || 1)));

  if (practiceMode === "chord") {
    const safeChords = Array.isArray(chords) ? chords.filter(Boolean) : [];
    const activeSlots =
      waitStyle === "bar-strum" ? extractActivePatternSlots(patternId) : [{ slotInBar: 0, dir: "D" }];
    const out = [];
    for (let loop = 0; loop < loopCount; loop += 1) {
      for (let i = 0; i < safeChords.length; i += 1) {
        const barIndex = loop * safeChords.length + i;
        const chordName = safeChords[i];
        activeSlots.forEach((slotDef, strumIdx) => {
          const isFirst = strumIdx === 0;
          const arrow = slotDef.dir === "U" ? "↑" : "↓";
          out.push({
            index: out.length,
            barIndex,
            slotInBar: slotDef.slotInBar,
            kind: isFirst ? "chord" : "strum",
            direction: slotDef.dir,
            chord: chordName,
            label:
              activeSlots.length > 1
                ? `${chordName} ${arrow} (${strumIdx + 1}/${activeSlots.length})`
                : chordName,
            strumIndexInBar: strumIdx + 1,
            totalStrumsInBar: activeSlots.length,
            targetFreqHz: null,
            targetMidi: null,
            stringNumber: null,
            fret: null,
          });
        });
      }
    }
    return out;
  }

  if (practiceMode === "stroke") {
    const activeSlots = extractActivePatternSlots(patternId);
    const barsPerLoop = Math.max(1, Math.min(16, Math.floor(Number(strokeBars) || 4)));
    const totalBars = barsPerLoop * loopCount;
    const out = [];
    for (let barIndex = 0; barIndex < totalBars; barIndex += 1) {
      activeSlots.forEach((slotDef, strumIdx) => {
        const arrow = slotDef.dir === "U" ? "↑" : "↓";
        out.push({
          index: out.length,
          barIndex,
          slotInBar: slotDef.slotInBar,
          kind: "strum",
          direction: slotDef.dir,
          chord: `${arrow} (${strumIdx + 1}/${activeSlots.length})`,
          label: `${arrow} ストローク (${strumIdx + 1}/${activeSlots.length})`,
          strumIndexInBar: strumIdx + 1,
          totalStrumsInBar: activeSlots.length,
          targetFreqHz: null,
          targetMidi: null,
          stringNumber: null,
          fret: null,
        });
      });
    }
    return out;
  }

  if (practiceMode === "chromatic") {
    const raw = buildChromaticTargets({
      patternId: chromaticPatternId,
      startFret: chromaticStartFret,
      bpm: 60,
      loops: loopCount,
    });
    return raw.map((t, index) => ({
      index,
      barIndex: t.barIndex,
      slotInBar: t.slotInBar,
      kind: "note",
      direction: null,
      chord: t.chord,
      label: t.chord,
      strumIndexInBar: 1,
      totalStrumsInBar: 1,
      targetFreqHz: t.targetFreqHz,
      targetMidi: t.targetMidi,
      stringNumber: t.stringNumber,
      fret: t.fret,
    }));
  }

  if (practiceMode === "pentatonic") {
    const resolvedSong =
      tabSong && Array.isArray(tabSong.bars)
        ? tabSong
        : buildPentatonicSong(pentatonicKeyId, pentatonicPatternId);
    const raw = buildTabTargetsFromSong(resolvedSong, 60, loopCount);
    return raw.map((t, index) => ({
      index,
      barIndex: t.barIndex,
      slotInBar: t.slotInBar,
      kind: "note",
      direction: null,
      chord: t.chord,
      label: t.chord,
      notes: t.notes ?? [[t.stringNumber, t.fret]],
      strumIndexInBar: 1,
      totalStrumsInBar: 1,
      targetFreqHz: t.targetFreqHz,
      targetMidi: t.targetMidi,
      stringNumber: t.stringNumber,
      fret: t.fret,
    }));
  }

  if (practiceMode === "tab") {
    const resolvedSong =
      tabSong && Array.isArray(tabSong.bars) ? tabSong : findTabSong(tabSongId);
    const raw =
      resolvedSong && Array.isArray(resolvedSong.bars)
        ? buildTabTargetsFromSong(resolvedSong, 60, loopCount)
        : buildTabTargets({
            songId: tabSongId,
            bpm: 60,
            loops: loopCount,
          });
    return raw.map((t, index) => ({
      index,
      barIndex: t.barIndex,
      slotInBar: t.slotInBar,
      kind: "note",
      direction: null,
      chord: t.chord,
      label: t.chord,
      notes: t.notes ?? [[t.stringNumber, t.fret]],
      strumIndexInBar: 1,
      totalStrumsInBar: 1,
      targetFreqHz: t.targetFreqHz,
      targetMidi: t.targetMidi,
      stringNumber: t.stringNumber,
      fret: t.fret,
    }));
  }

  return [];
}

function getTargetMidiSet(target) {
  if (!target) {
    return null;
  }
  if (Array.isArray(target.notes) && target.notes.length > 0) {
    const midis = tabNotesToMidis(target.notes);
    if (midis.length > 0) {
      return midis.sort((x, y) => x - y);
    }
  }
  if (target.targetMidi !== null && Number.isFinite(target.targetMidi)) {
    return [Math.round(target.targetMidi)];
  }
  return null;
}

/**
 * Evaluate mono audio against a simultaneous multi-note TAB target (stacked chord or double-stop).
 * Uses polyphonic chroma template matching with an optional YIN fallback for 2-note double-stops.
 * @param {Float32Array|number[]} samples
 * @param {number} sampleRate
 * @param {Array<[number, number]>} targetNotes
 * @param {{ minRms?: number, toleranceCents?: number }} [options]
 * @returns {{ status: "OK"|"CLOSE"|"WRONG", detectedLabel: string, targetScore: number }}
 */
export function evaluateMultiNoteTarget(
  samples,
  sampleRate,
  targetNotes,
  { minRms = 0.006, toleranceCents = 55 } = {}
) {
  const targetMidis = tabNotesToMidis(targetNotes);
  if (targetMidis.length === 0 || !samples || samples.length === 0) {
    return { status: "WRONG", detectedLabel: "音程不明", targetScore: 0 };
  }

  const maxMidi = Math.max(76, ...targetMidis);
  const chroma = extractChroma(samples, sampleRate, { maxMidi });
  const match = matchTargetNotes(chroma, targetMidis);

  let status = match.status;
  let detectedLabel = match.detectedLabel || match.bestChord || "不明";

  // Optional YIN fallback for 2-note double-stops when chroma alone is inconclusive
  if (status === "WRONG" && targetMidis.length === 2) {
    const pitch = detectPitchYin(samples, sampleRate, { minRms });
    if (pitch) {
      const noteInfo = frequencyToNoteInfo(pitch.frequency, 440, false);
      for (const midi of targetMidis) {
        const freqHz = 440 * Math.pow(2, (midi - 69) / 12);
        const centsDiff = Math.abs(1200 * Math.log2(pitch.frequency / freqHz));
        if (centsDiff <= toleranceCents) {
          status = "CLOSE";
          detectedLabel = noteInfo ? noteInfo.noteName : `${Math.round(pitch.frequency)}Hz`;
          break;
        }
      }
    }
  }

  return {
    status,
    detectedLabel,
    targetScore: match.targetScore,
  };
}

function isSameTarget(a, b) {
  if (!a || !b) {
    return false;
  }
  if (a.kind === "strum" && b.kind === "chord") {
    return Boolean(a.chord) && a.chord === b.chord;
  }
  if (a.kind !== b.kind) {
    return false;
  }
  if (a.kind === "strum") {
    return true;
  }
  if (a.kind === "note") {
    const midisA = getTargetMidiSet(a);
    const midisB = getTargetMidiSet(b);
    if (!midisA || !midisB || midisA.length !== midisB.length) {
      return false;
    }
    for (let i = 0; i < midisA.length; i += 1) {
      if (midisA[i] !== midisB[i]) {
        return false;
      }
    }
    return true;
  }
  return a.chord === b.chord;
}

/**
 * Create a Wait Mode state machine that evaluates live audio buffers against the active target.
 * @param {{
 *   targets: Array<object>,
 *   difficulty?: "easy"|"normal",
 *   infiniteLoop?: boolean,
 *   noiseGate?: number,
 *   startTimeMs?: number,
 * }} options
 */
export function createWaitModeController({
  targets = [],
  difficulty = "easy",
  infiniteLoop = false,
  noiseGate = 0.01,
  startTimeMs = 0,
} = {}) {
  const safeTargets = Array.isArray(targets) ? targets : [];
  const isEasy = difficulty === "easy";
  const safeGate = Number.isFinite(noiseGate) ? Math.max(0.002, Math.min(1, noiseGate)) : 0.01;
  const noteToleranceCents = isEasy ? 65 : 45;

  let currentIndex = 0;
  let cycleOffset = 0;
  let stepStartMs = startTimeMs;
  let sessionStartMs = startTimeMs;
  let cooldownUntilMs = startTimeMs;
  let requireReattack = false;
  let reattackMinRms = 0;
  let lastRms = 0;
  let matchStartMs = null;
  let finished = safeTargets.length === 0;
  let activeNoiseGate = safeGate;
  const completedSteps = [];

  function getCurrentTarget() {
    if (finished || safeTargets.length === 0) {
      return null;
    }
    const base = safeTargets[currentIndex];
    if (!infiniteLoop || cycleOffset === 0) {
      return base;
    }
    const maxBar =
      safeTargets.reduce((m, t) => (t.barIndex > m ? t.barIndex : m), 0) + 1;
    return {
      ...base,
      index: completedSteps.length,
      barIndex: base.barIndex + cycleOffset * maxBar,
    };
  }

  function advanceToNext(status, nowMs, detectedLabel = "") {
    const prev = getCurrentTarget();
    if (!prev) {
      return { event: "completed", completedStep: null, nextTarget: null };
    }

    const waitMs = Math.max(0, Math.round(nowMs - stepStartMs));
    const stepRecord = {
      target: prev,
      status, // "CLEARED" | "SKIPPED"
      waitMs,
      detectedLabel,
    };
    completedSteps.push(stepRecord);

    matchStartMs = null;
    const nextIdx = currentIndex + 1;
    if (nextIdx >= safeTargets.length) {
      if (infiniteLoop && safeTargets.length > 0) {
        currentIndex = 0;
        cycleOffset += 1;
      } else {
        finished = true;
        return {
          event: "completed",
          completedStep: stepRecord,
          nextTarget: null,
        };
      }
    } else {
      currentIndex = nextIdx;
    }

    const nextTarget = getCurrentTarget();
    const nextIsStrum = nextTarget?.kind === "strum";
    const sameAsPrev = isSameTarget(prev, nextTarget);
    stepStartMs = nowMs;
    cooldownUntilMs =
      nowMs +
      (nextIsStrum
        ? STRUM_COOLDOWN_MS
        : sameAsPrev
          ? SAME_TARGET_COOLDOWN_MS
          : ADVANCE_COOLDOWN_MS);
    requireReattack = status === "CLEARED" && (nextIsStrum || sameAsPrev);
    reattackMinRms = lastRms;

    return {
      event: "advanced",
      completedStep: stepRecord,
      nextTarget,
    };
  }

  return {
    getCurrentTarget,

    getProgress() {
      return {
        currentStepNumber: completedSteps.length + (finished ? 0 : 1),
        totalSteps: infiniteLoop ? null : safeTargets.length,
        clearedCount: completedSteps.filter((s) => s.status === "CLEARED").length,
        skippedCount: completedSteps.filter((s) => s.status === "SKIPPED").length,
        finished,
      };
    },

    setNoiseGate(nextGate) {
      if (Number.isFinite(nextGate)) {
        activeNoiseGate = Math.max(0.002, Math.min(1, nextGate));
      }
    },

    skipCurrent(nowMs) {
      if (finished) {
        return { event: "completed", completedStep: null, nextTarget: null };
      }
      return advanceToNext("SKIPPED", nowMs, "スキップ");
    },

    /**
     * Evaluate the latest mono audio window against the current Wait Mode target.
     * @param {{
     *   samples: Float32Array|null,
     *   sampleRate: number,
     *   rms: number,
     *   nowMs: number,
     * }} frame
     */
    processAudio({ samples, sampleRate, rms, nowMs }) {
      const target = getCurrentTarget();
      if (!target || finished) {
        return { event: "completed", target: null, detectedLabel: null, guidance: null };
      }

      const safeRms = Number.isFinite(rms) ? rms : 0;
      const isStrumTarget = target.kind === "strum";

      // Prevent ringing sustain from double-triggering on strums or consecutive identical targets.
      if (requireReattack) {
        const quietThreshold = activeNoiseGate * 0.75;
        const attackRatio = isStrumTarget ? 1.35 : 1.45;
        const minRef =
          reattackMinRms > 0 && lastRms > 0
            ? Math.min(reattackMinRms, lastRms)
            : Math.max(reattackMinRms, lastRms);
        const reattacked =
          nowMs >= cooldownUntilMs &&
          safeRms >= activeNoiseGate &&
          minRef > 0 &&
          safeRms > lastRms &&
          safeRms > minRef * attackRatio;

        if (safeRms < quietThreshold || reattacked) {
          requireReattack = false;
        } else {
          if (nowMs < cooldownUntilMs || reattackMinRms <= 0 || safeRms < reattackMinRms) {
            reattackMinRms = safeRms;
          }
          lastRms = safeRms;
          return {
            event: "cooldown",
            target,
            detectedLabel: null,
            guidance: isStrumTarget
              ? `次のストローク「${target.direction === "U" ? "↑" : "↓"}」を弾きましょう`
              : `もう一度「${target.label}」を弾きましょう`,
          };
        }
      }

      lastRms = safeRms;

      if (nowMs < cooldownUntilMs) {
        return { event: "cooldown", target, detectedLabel: null, guidance: null };
      }

      if (isStrumTarget) {
        if (safeRms < activeNoiseGate) {
          return { event: "waiting", target, detectedLabel: null, guidance: null };
        }
        const arrow = target.direction === "U" ? "↑" : "↓";
        return {
          ...advanceToNext("CLEARED", nowMs, arrow),
          detectedLabel: arrow,
        };
      }

      if (!samples || samples.length < 2048 || safeRms < activeNoiseGate) {
        matchStartMs = null;
        return { event: "waiting", target, detectedLabel: null, guidance: null };
      }

      if (target.kind === "note" && Array.isArray(target.notes) && target.notes.length > 1) {
        const minRms = Math.min(0.008, Math.max(0.003, activeNoiseGate * 0.35));
        const multiMatch = evaluateMultiNoteTarget(samples, sampleRate, target.notes, {
          minRms,
          toleranceCents: noteToleranceCents,
        });
        const matched = isEasy
          ? multiMatch.status === "OK" || multiMatch.status === "CLOSE"
          : multiMatch.status === "OK";

        if (matched) {
          if (matchStartMs === null) {
            matchStartMs = nowMs;
          }
          const clearedLabel = multiMatch.detectedLabel || target.label;
          if (nowMs - matchStartMs >= CHORD_HOLD_MS) {
            return {
              ...advanceToNext("CLEARED", nowMs, clearedLabel),
              detectedLabel: clearedLabel,
            };
          }
          return {
            event: "matching",
            target,
            detectedLabel: clearedLabel,
            guidance: `いい音です！「${target.label}」をキープ...`,
          };
        }

        matchStartMs = null;
        const detectedLabel = multiMatch.detectedLabel || "不明";
        return {
          event: "mismatch",
          target,
          detectedLabel,
          guidance: `いま検出: ${detectedLabel}（目標: ${target.label} — 複数弦を同時に鳴らしましょう）`,
        };
      }

      if (target.kind === "note" && Number.isFinite(target.targetFreqHz)) {
        const minRms = Math.min(0.008, Math.max(0.003, activeNoiseGate * 0.35));
        const pitch = detectPitchYin(samples, sampleRate, { minRms });
        if (!pitch) {
          matchStartMs = null;
          return { event: "waiting", target, detectedLabel: null, guidance: null };
        }

        const noteInfo = frequencyToNoteInfo(pitch.frequency, 440, false);
        const detectedLabel = noteInfo ? noteInfo.noteName : `${Math.round(pitch.frequency)}Hz`;
        const centsDiff = 1200 * Math.log2(pitch.frequency / target.targetFreqHz);

        if (Math.abs(centsDiff) <= noteToleranceCents) {
          if (matchStartMs === null) {
            matchStartMs = nowMs;
          }
          if (nowMs - matchStartMs >= NOTE_HOLD_MS) {
            return {
              ...advanceToNext("CLEARED", nowMs, detectedLabel),
              detectedLabel,
            };
          }
          return {
            event: "matching",
            target,
            detectedLabel,
            guidance: `OK! 「${target.label}」をキープ...`,
          };
        }

        matchStartMs = null;
        const semitoneDiff = Math.round(centsDiff / 100);
        let guidance;
        if (semitoneDiff < 0) {
          guidance = `いま検出: ${detectedLabel}（目標より低いです・約${Math.abs(
            semitoneDiff
          )}フレット右へ）`;
        } else if (semitoneDiff > 0) {
          guidance = `いま検出: ${detectedLabel}（目標より高いです・約${semitoneDiff}フレット左へ）`;
        } else {
          guidance = `あと少し！（いま ${detectedLabel} / 目標 ${target.label}）`;
        }
        return {
          event: "mismatch",
          target,
          detectedLabel,
          guidance,
        };
      }

      // Chord target evaluation
      const chroma = extractChroma(samples, sampleRate);
      const match = matchTargetChord(chroma, target.chord);
      const matched = isEasy
        ? match.status === "OK" || match.status === "CLOSE"
        : match.status === "OK";

      if (matched) {
        if (matchStartMs === null) {
          matchStartMs = nowMs;
        }
        if (nowMs - matchStartMs >= CHORD_HOLD_MS) {
          return {
            ...advanceToNext("CLEARED", nowMs, match.bestChord || target.chord),
            detectedLabel: match.bestChord || target.chord,
          };
        }
        return {
          event: "matching",
          target,
          detectedLabel: match.bestChord || target.chord,
          guidance: `いい音です！「${target.chord}」を確認中...`,
        };
      }

      matchStartMs = null;
      const detectedChord = match.bestChord || "不明";
      return {
        event: "mismatch",
        target,
        detectedLabel: detectedChord,
        guidance: `いま検出: ${detectedChord}（目標: ${target.chord} — 押さえ方を確認してもう一度弾きましょう）`,
      };
    },

    /**
     * Build a practice summary & per-bar heatmap compatible with the scorecard and history log.
     * @param {number} [nowMs]
     */
    getSummary(nowMs = stepStartMs) {
      const totalCount = completedSteps.length;
      const clearedSteps = completedSteps.filter((s) => s.status === "CLEARED");
      const clearedCount = clearedSteps.length;
      const skippedCount = totalCount - clearedCount;
      const overallScore = totalCount > 0 ? Math.round((clearedCount / totalCount) * 100) : 0;
      const totalElapsedMs = Math.max(0, Math.round(nowMs - sessionStartMs));
      const avgWaitMs =
        clearedCount > 0
          ? Math.round(clearedSteps.reduce((sum, s) => sum + s.waitMs, 0) / clearedCount)
          : 0;

      let slowestStep = null;
      for (const step of clearedSteps) {
        if (!slowestStep || step.waitMs > slowestStep.waitMs) {
          slowestStep = {
            label: step.target.label,
            barIndex: step.target.barIndex,
            waitMs: step.waitMs,
          };
        }
      }

      // Group steps by barIndex for the scorecard heatmap
      const byBar = new Map();
      for (const step of completedSteps) {
        const b = step.target.barIndex;
        let bucket = byBar.get(b);
        if (!bucket) {
          bucket = {
            barIndex: b,
            chord: step.target.chord || step.target.label,
            cleared: 0,
            total: 0,
            waitSum: 0,
          };
          byBar.set(b, bucket);
        }
        bucket.total += 1;
        if (step.status === "CLEARED") {
          bucket.cleared += 1;
          bucket.waitSum += step.waitMs;
        }
      }

      const bars = Array.from(byBar.values())
        .sort((a, b) => a.barIndex - b.barIndex)
        .map((b) => {
          const acc = b.total > 0 ? Math.round((b.cleared / b.total) * 100) : 0;
          const avgBarWait = b.cleared > 0 ? Math.round(b.waitSum / b.cleared) : null;
          const grade =
            acc === 100 && (avgBarWait === null || avgBarWait <= 4500)
              ? "○"
              : acc >= 50
                ? "△"
                : "×";
          return {
            barIndex: b.barIndex,
            chord: b.chord,
            score: acc,
            grade,
            rhythmAccuracy: acc,
            chordAccuracy: acc,
            avgOffsetMs: avgBarWait,
            missCount: b.total - b.cleared,
            extraStrumCount: 0,
          };
        });

      const advice = [];
      if (totalCount === 0) {
        advice.push("まだクリアしたステップがありません。1音ずつゆっくり鳴らしてみましょう。");
      } else if (skippedCount === 0) {
        advice.push(
          `全${totalCount}ステップをすべてクリアしました！（平均 ${(avgWaitMs / 1000).toFixed(
            1
          )}秒 / ステップ）`
        );
      } else {
        advice.push(
          `${totalCount}ステップ中 ${clearedCount}ステップをクリアしました（スキップ ${skippedCount}件）。`
        );
      }

      if (slowestStep && slowestStep.waitMs >= 2500) {
        advice.push(
          `いちばん時間がかかったのは「${slowestStep.label}」（${(
            slowestStep.waitMs / 1000
          ).toFixed(1)}秒）です。押さえ方の形をゆっくり反復するとスムーズになります。`
        );
      }
      if (clearedCount > 0 && skippedCount === 0 && avgWaitMs <= 2500) {
        advice.push(
          "とてもスムーズに弾けています！次は通常モード（BPM 60）でテンポに合わせて挑戦してみましょう。"
        );
      }

      return {
        totalCount,
        clearedCount,
        skippedCount,
        overallScore,
        avgWaitMs,
        totalElapsedMs,
        slowestStep,
        bars,
        advice,
      };
    },
  };
}
