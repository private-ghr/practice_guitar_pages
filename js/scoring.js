import { CHORDS } from "./music.js";

const BASE_WINDOWS = {
  easy: { perfectMs: 85, goodMs: 150, offMs: 220, maxMs: 220 },
  normal: { perfectMs: 55, goodMs: 105, offMs: 160, maxMs: 160 },
};

const TIMING_POINTS = {
  PERFECT: 100,
  GOOD: 80,
  EARLY: 50,
  LATE: 50,
  MISS: 0,
};

const CHORD_POINTS = {
  OK: 100,
  CLOSE: 60,
  WRONG: 0,
  MISS: 0,
};

const BARRE_CHORD_TIPS = {
  F: "Fコードは人差し指の少し側面で1・2・6弦を押さえ、親指をネック裏の真ん中に下げると音が鳴りやすくなります。",
  Bm: "Bmは人差し指で2フレット全体を軽くセーハし、先に中指・薬指・小指の位置を決めてから押さえると安定します。",
  "F#m": "F#mは人差し指のすぐ上に中指を重ねて力を補うと、2フレットのセーハが押さえやすくなります。",
};

/**
 * Compute clamped timing windows so adjacent 8th-note slots at high BPM never steal hits.
 * @param {number} prevGapMs
 * @param {number} nextGapMs
 * @param {"easy"|"normal"} [difficulty="easy"]
 * @returns {{perfectMs: number, goodMs: number, offMs: number, maxMs: number}}
 */
export function computeTimingWindows(prevGapMs, nextGapMs, difficulty = "easy") {
  const base = BASE_WINDOWS[difficulty] ?? BASE_WINDOWS.easy;
  const validPrev = Number.isFinite(prevGapMs) && prevGapMs >= 0 ? prevGapMs : Infinity;
  const validNext = Number.isFinite(nextGapMs) && nextGapMs >= 0 ? nextGapMs : Infinity;
  const minGapMs = Math.min(validPrev, validNext);

  const maxMs = Number.isFinite(minGapMs)
    ? Math.min(base.maxMs, 0.45 * minGapMs)
    : base.maxMs;
  const scale = base.maxMs > 0 ? maxMs / base.maxMs : 1;

  return {
    perfectMs: base.perfectMs * scale,
    goodMs: base.goodMs * scale,
    offMs: maxMs,
    maxMs,
  };
}

/**
 * Grade a timing offset (detectedTimeMs - targetTimeMs) against timing windows.
 * @param {number} offsetMs
 * @param {{perfectMs: number, goodMs: number, offMs: number, maxMs: number}} windows
 * @returns {"PERFECT"|"GOOD"|"EARLY"|"LATE"|"MISS"}
 */
export function gradeTiming(offsetMs, windows) {
  if (!Number.isFinite(offsetMs) || !windows) {
    return "MISS";
  }
  const absOffset = Math.abs(offsetMs);
  if (absOffset <= windows.perfectMs) {
    return "PERFECT";
  }
  if (absOffset <= windows.goodMs) {
    return "GOOD";
  }
  if (absOffset <= windows.maxMs) {
    return offsetMs < 0 ? "EARLY" : "LATE";
  }
  return "MISS";
}

function cosineSimilarity(a, b) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < 12; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) {
    return 0;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function resolveChordStatus(strum, targetChordName) {
  if (strum?.chordStatus === "OK" || strum?.chordStatus === "CLOSE" || strum?.chordStatus === "WRONG") {
    return strum.chordStatus;
  }
  const template = CHORDS[targetChordName]?.chroma;
  if (strum?.chroma && template) {
    const sim = cosineSimilarity(strum.chroma, template);
    if (sim >= 0.78) {
      return "OK";
    }
    if (sim >= 0.58) {
      return "CLOSE";
    }
    return "WRONG";
  }
  return "OK";
}

function findNearestTarget(targets, timeMs) {
  if (!targets.length) {
    return null;
  }
  let best = targets[0];
  let bestDiff = Math.abs(timeMs - best.timeMs);
  for (let i = 1; i < targets.length; i += 1) {
    const diff = Math.abs(timeMs - targets[i].timeMs);
    if (diff < bestDiff) {
      best = targets[i];
      bestDiff = diff;
    }
  }
  return best;
}

function computeBarSummaries(slotResults, extraStrums) {
  const byBar = new Map();
  for (const slot of slotResults) {
    if (!byBar.has(slot.barIndex)) {
      byBar.set(slot.barIndex, []);
    }
    byBar.get(slot.barIndex).push(slot);
  }

  const extraCountByBar = new Map();
  for (const extra of extraStrums) {
    if (extra.nearestBarIndex !== null && extra.nearestBarIndex !== undefined) {
      extraCountByBar.set(
        extra.nearestBarIndex,
        (extraCountByBar.get(extra.nearestBarIndex) ?? 0) + 1
      );
    }
  }

  const sortedBarIndices = [...byBar.keys()].sort((a, b) => a - b);
  return sortedBarIndices.map((barIndex) => {
    const slots = byBar.get(barIndex);
    const chord = slots[0]?.chord ?? "";
    const totalSlots = slots.length;
    const matched = slots.filter((s) => s.timingGrade !== "MISS");
    const hitCount = matched.length;
    const perfectCount = slots.filter((s) => s.timingGrade === "PERFECT").length;
    const goodCount = slots.filter((s) => s.timingGrade === "GOOD").length;
    const missCount = totalSlots - hitCount;
    const extraStrumCount = extraCountByBar.get(barIndex) ?? 0;

    const avgOffsetMs =
      matched.length > 0
        ? Math.round(matched.reduce((sum, s) => sum + s.offsetMs, 0) / matched.length)
        : null;

    const rawRhythm =
      totalSlots > 0
        ? slots.reduce((sum, s) => sum + s.timingScore, 0) / totalSlots
        : 0;
    const rhythmAccuracy = Math.max(0, Math.round(rawRhythm));
    const chordAccuracy =
      totalSlots > 0
        ? Math.round(slots.reduce((sum, s) => sum + s.chordScore, 0) / totalSlots)
        : 0;
    const score = Math.round(0.5 * rhythmAccuracy + 0.5 * chordAccuracy);
    const grade = score >= 80 ? "○" : score >= 50 ? "△" : "×";

    return {
      barIndex,
      chord,
      slots,
      totalSlots,
      hitCount,
      perfectCount,
      goodCount,
      missCount,
      extraStrumCount,
      avgOffsetMs,
      rhythmAccuracy,
      chordAccuracy,
      score,
      grade,
    };
  });
}

function computeWeakestTransition(bars) {
  if (bars.length < 2) {
    return null;
  }

  const statsByPair = new Map();

  for (let i = 1; i < bars.length; i += 1) {
    const from = bars[i - 1].chord;
    const to = bars[i].chord;
    if (!from || !to || from === to) {
      continue;
    }

    const entrySlot = bars[i].slots[0];
    if (!entrySlot) {
      continue;
    }

    const matchedInBar = bars[i].slots.filter((s) => s.offsetMs !== null);
    const transitionOffset =
      entrySlot.offsetMs !== null
        ? entrySlot.offsetMs
        : matchedInBar.length > 0
          ? matchedInBar.reduce((sum, s) => sum + s.offsetMs, 0) / matchedInBar.length
          : null;

    const quality = 0.5 * entrySlot.timingScore + 0.5 * entrySlot.chordScore;
    const key = `${from}->${to}`;

    if (!statsByPair.has(key)) {
      statsByPair.set(key, {
        from,
        to,
        count: 0,
        qualitySum: 0,
        chordAccuracySum: 0,
        offsets: [],
      });
    }
    const entry = statsByPair.get(key);
    entry.count += 1;
    entry.qualitySum += quality;
    entry.chordAccuracySum += entrySlot.chordScore;
    if (transitionOffset !== null) {
      entry.offsets.push(transitionOffset);
    }
  }

  let weakest = null;
  let lowestQuality = 100;
  let highestAbsOffset = -1;

  for (const item of statsByPair.values()) {
    const avgQuality = item.qualitySum / item.count;
    if (avgQuality >= 100) {
      continue;
    }
    const avgOffsetMs =
      item.offsets.length > 0
        ? Math.round(item.offsets.reduce((sum, v) => sum + v, 0) / item.offsets.length)
        : 0;
    const avgAbsOffset =
      item.offsets.length > 0
        ? item.offsets.reduce((sum, v) => sum + Math.abs(v), 0) / item.offsets.length
        : 0;

    if (
      weakest === null ||
      avgQuality < lowestQuality - 1e-6 ||
      (Math.abs(avgQuality - lowestQuality) <= 1e-6 && avgAbsOffset > highestAbsOffset)
    ) {
      lowestQuality = avgQuality;
      highestAbsOffset = avgAbsOffset;
      weakest = {
        from: item.from,
        to: item.to,
        avgOffsetMs,
        chordAccuracy: Math.round(item.chordAccuracySum / item.count),
        count: item.count,
      };
    }
  }

  return weakest;
}

/**
 * Evaluate detected strums against target slots using greedy nearest-unclaimed matching.
 * @param {Array} targets
 * @param {Array} detectedStrums
 * @param {"easy"|"normal"} [difficulty="easy"]
 */
export function evaluateSession(
  targets = [],
  detectedStrums = [],
  difficulty = "easy",
  { mode = "chord" } = {}
) {
  const safeMode =
    mode === "stroke" || mode === "chromatic" || mode === "pentatonic" || mode === "tab"
      ? mode
      : "chord";
  const safeTargets = Array.isArray(targets) ? targets : [];
  const safeStrums = Array.isArray(detectedStrums) ? detectedStrums : [];

  const targetWindows = safeTargets.map((t) =>
    computeTimingWindows(t.prevGapMs, t.nextGapMs, difficulty)
  );

  const candidates = [];
  for (let tIdx = 0; tIdx < safeTargets.length; tIdx += 1) {
    const target = safeTargets[tIdx];
    const windows = targetWindows[tIdx];
    for (let sIdx = 0; sIdx < safeStrums.length; sIdx += 1) {
      const strum = safeStrums[sIdx];
      if (!strum || !Number.isFinite(strum.timeMs)) {
        continue;
      }
      const offsetMs = strum.timeMs - target.timeMs;
      const absOffsetMs = Math.abs(offsetMs);
      if (absOffsetMs <= windows.maxMs) {
        candidates.push({ tIdx, sIdx, offsetMs, absOffsetMs });
      }
    }
  }

  candidates.sort((a, b) => {
    if (a.absOffsetMs !== b.absOffsetMs) {
      return a.absOffsetMs - b.absOffsetMs;
    }
    if (a.tIdx !== b.tIdx) {
      return a.tIdx - b.tIdx;
    }
    return a.sIdx - b.sIdx;
  });

  const claimedTargets = new Array(safeTargets.length).fill(null);
  const claimedStrums = new Array(safeStrums.length).fill(false);

  for (const pair of candidates) {
    if (claimedTargets[pair.tIdx] !== null || claimedStrums[pair.sIdx]) {
      continue;
    }
    claimedTargets[pair.tIdx] = pair;
    claimedStrums[pair.sIdx] = true;
  }

  const slotResults = safeTargets.map((target, tIdx) => {
    const windows = targetWindows[tIdx];
    const match = claimedTargets[tIdx];
    if (!match) {
      return {
        index: target.index,
        barIndex: target.barIndex,
        slotInBar: target.slotInBar,
        chord: target.chord,
        direction: target.direction,
        targetTimeMs: target.timeMs,
        detectedTimeMs: null,
        offsetMs: null,
        timingGrade: "MISS",
        timingScore: TIMING_POINTS.MISS,
        chordStatus: "MISS",
        chordScore: CHORD_POINTS.MISS,
        bestChord: null,
        windows,
      };
    }

    const strum = safeStrums[match.sIdx];
    const timingGrade = gradeTiming(match.offsetMs, windows);
    const chordStatus =
      safeMode === "stroke"
        ? "OK"
        : safeMode === "chromatic" || safeMode === "pentatonic" || safeMode === "tab"
          ? strum.chordStatus === "OK" || strum.chordStatus === "CLOSE" || strum.chordStatus === "WRONG"
            ? strum.chordStatus
            : "WRONG"
          : resolveChordStatus(strum, target.chord);

    return {
      index: target.index,
      barIndex: target.barIndex,
      slotInBar: target.slotInBar,
      chord: target.chord,
      direction: target.direction,
      targetTimeMs: target.timeMs,
      detectedTimeMs: strum.timeMs,
      offsetMs: match.offsetMs,
      timingGrade,
      timingScore: TIMING_POINTS[timingGrade],
      chordStatus,
      chordScore: CHORD_POINTS[chordStatus],
      bestChord: strum.bestChord ?? strum.detectedChord ?? null,
      windows,
    };
  });

  const extraStrums = [];
  for (let sIdx = 0; sIdx < safeStrums.length; sIdx += 1) {
    if (claimedStrums[sIdx]) {
      continue;
    }
    const strum = safeStrums[sIdx];
    if (!strum || !Number.isFinite(strum.timeMs)) {
      continue;
    }
    const nearest = findNearestTarget(safeTargets, strum.timeMs);
    extraStrums.push({
      timeMs: strum.timeMs,
      nearestBarIndex: nearest ? nearest.barIndex : null,
      nearestSlotInBar: nearest ? nearest.slotInBar : null,
      nearestChord: nearest ? nearest.chord : null,
      offsetMs: nearest ? strum.timeMs - nearest.timeMs : null,
    });
  }
  extraStrums.sort((a, b) => a.timeMs - b.timeMs);

  const totalTargets = slotResults.length;
  const matchedSlots = slotResults.filter((s) => s.timingGrade !== "MISS");
  const matchedCount = matchedSlots.length;
  const missCount = totalTargets - matchedCount;

  const baseRhythm =
    totalTargets > 0
      ? slotResults.reduce((sum, s) => sum + s.timingScore, 0) / totalTargets
      : 0;
  // Acoustic guitar sustain/ring-out often triggers extra onsets on rest slots;
  // do not penalize beginners for rest-slot strums.
  const rhythmScore = totalTargets > 0 ? Math.max(0, Math.round(baseRhythm)) : 0;

  let chordScore = null;
  let overallScore = rhythmScore;
  if (safeMode !== "stroke") {
    let chordWeightSum = 0;
    let chordWeightedPoints = 0;
    for (const slot of slotResults) {
      const weight = safeMode === "chord" && slot.slotInBar === 0 ? 1.5 : 1.0;
      chordWeightSum += weight;
      chordWeightedPoints += slot.chordScore * weight;
    }
    chordScore = chordWeightSum > 0 ? Math.round(chordWeightedPoints / chordWeightSum) : 0;
    overallScore = Math.round(0.5 * rhythmScore + 0.5 * chordScore);
  }

  const avgOffsetMs =
    matchedCount > 0
      ? Math.round(matchedSlots.reduce((sum, s) => sum + s.offsetMs, 0) / matchedCount)
      : 0;

  const barsWithSlots = computeBarSummaries(slotResults, extraStrums);
  const weakestTransition = safeMode === "chord" ? computeWeakestTransition(barsWithSlots) : null;
  const bars = barsWithSlots.map(({ slots: _slots, ...rest }) => rest);

  return {
    mode: safeMode,
    overallScore,
    rhythmScore,
    chordScore,
    avgOffsetMs,
    matchedCount,
    totalTargets,
    missCount,
    extraStrums,
    slotResults,
    bars,
    weakestTransition,
  };
}

/**
 * Return the lowest-scoring bar summary (tie-broken by missCount desc, then barIndex asc).
 * Returns null if bars is empty or every bar achieved a perfect 100 score.
 * @param {Array<{barIndex: number, chord: string, score: number, missCount?: number}>} bars
 */
export function findWeakestBar(bars) {
  if (!Array.isArray(bars) || bars.length === 0) {
    return null;
  }
  let weakest = null;
  for (const bar of bars) {
    if (!bar || !Number.isFinite(bar.score)) continue;
    if (bar.score >= 100 && (bar.missCount ?? 0) === 0) continue;
    if (
      !weakest ||
      bar.score < weakest.score ||
      (bar.score === weakest.score && (bar.missCount ?? 0) > (weakest.missCount ?? 0)) ||
      (bar.score === weakest.score &&
        (bar.missCount ?? 0) === (weakest.missCount ?? 0) &&
        bar.barIndex < weakest.barIndex)
    ) {
      weakest = bar;
    }
  }
  return weakest;
}

/**
 * Generate immediate beginner-friendly Japanese coaching tips from a SessionScorecard.
 * @param {ReturnType<typeof evaluateSession>} scorecard
 * @param {{mode?: "chord"|"stroke"|"chromatic"}} [options]
 * @returns {string[]}
 */
export function generateBuiltInCoach(scorecard, { mode = "chord" } = {}) {
  const safeMode = scorecard?.mode || mode || "chord";
  if (!scorecard || scorecard.totalTargets === 0) {
    return ["まずは1小節だけでもゆっくり弾いて、リズムと音を確認してみましょう。"];
  }

  const tips = [];

  if (scorecard.overallScore >= 85) {
    tips.push(
      `総合${scorecard.overallScore}点！とても安定した演奏です。この調子で少しずつBPMを上げてみましょう。`
    );
  } else if (scorecard.overallScore >= 65) {
    tips.push(
      `総合${scorecard.overallScore}点！基本のリズムは掴めています。気になる箇所を1つずつ整えていきましょう。`
    );
  } else {
    tips.push(
      `総合${scorecard.overallScore}点でした。まずは今よりBPMを10ほど下げて、1拍目から丁寧に鳴らす練習がおすすめです。`
    );
  }

  if (safeMode === "stroke") {
    if (scorecard.matchedCount > 0) {
      if (scorecard.avgOffsetMs >= 35) {
        tips.push(
          `右手のストロークが少し遅れ気味（平均 +${scorecard.avgOffsetMs}ms）です。手首の力を抜いて、拍の少し手前から振り下ろす意識を持ってみましょう。`
        );
      } else if (scorecard.avgOffsetMs <= -35) {
        tips.push(
          `右手のストロークが少し走り気味（平均 ${scorecard.avgOffsetMs}ms）です。メトロノームやビート光に合わせて一定の振り幅で腕を振りましょう。`
        );
      } else {
        tips.push("右手のストロークタイミングが安定しています！空振りのときも同じ速さで腕を振り続けるのがポイントです。");
      }
    }
  } else if (safeMode === "chromatic" || safeMode === "pentatonic" || safeMode === "tab") {
    if (scorecard.chordScore !== null && scorecard.chordScore < 80) {
      tips.push(
        `音程の一致度は ${scorecard.chordScore}% でした。フレットの金属線のすぐ左側を押さえ、開放弦（0F）では他の指が触れないよう意識するときれいに鳴ります。`
      );
    } else if (safeMode === "pentatonic") {
      tips.push(
        "ペンタトニックの各音が正確に鳴っています！ルート音（R）の位置を意識しながらBPMを少しずつ上げてみましょう。"
      );
    } else {
      tips.push("各音のピッチが正確に鳴っています！次の音へ移るときもリズムを一定に保てています。");
    }
  } else if (scorecard.matchedCount > 0) {
    if (scorecard.avgOffsetMs >= 35) {
      tips.push(
        `全体的にタイミングが少し遅れ気味（平均 +${scorecard.avgOffsetMs}ms）です。次のコードの形を1拍前から頭の中で準備してみましょう。`
      );
    } else if (scorecard.avgOffsetMs <= -35) {
      tips.push(
        `全体的に少し走り気味（平均 ${scorecard.avgOffsetMs}ms）です。メトロノームや拍のガイドをよく聴きながら落ち着いて振り下ろしましょう。`
      );
    }
  }

  if (safeMode === "chord" && scorecard.weakestTransition) {
    const wt = scorecard.weakestTransition;
    const offsetNote =
      Math.abs(wt.avgOffsetMs) >= 35
        ? `、タイミング平均 ${wt.avgOffsetMs > 0 ? `+${wt.avgOffsetMs}` : wt.avgOffsetMs}ms`
        : "";
    tips.push(
      `「${wt.from} → ${wt.to}」のコードチェンジが苦手ポイントです（コード一致率 ${wt.chordAccuracy}%${offsetNote}）。この2つのコードだけをゆっくり往復練習してみましょう。`
    );
    if (wt.chordAccuracy < 85 && BARRE_CHORD_TIPS[wt.to]) {
      tips.push(BARRE_CHORD_TIPS[wt.to]);
    }
  }

  if (scorecard.missCount > 0 && tips.length < 4) {
    tips.push(
      `判定されなかった拍（MISS）が${scorecard.missCount}回ありました。弦にしっかりピックを当てて発音させるか、入力ゲインを少し上げて試してみてください。`
    );
  }

  return tips;
}
