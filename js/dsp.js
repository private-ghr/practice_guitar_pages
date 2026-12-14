import { CHORDS } from "./music.js";

const GUITAR_MIDI_MIN = 40; // E2 (~82.41 Hz)
const GUITAR_MIDI_MAX = 76; // E5 (~659.25 Hz)
const PITCH_CLASS_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/**
 * Compute RMS amplitude of an audio frame, ignoring non-finite samples.
 * @param {Float32Array|number[]} samples
 * @returns {number}
 */
function computeRms(samples) {
  if (!samples || samples.length === 0) {
    return 0;
  }
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i];
    if (Number.isFinite(v)) {
      sumSq += v * v;
    }
  }
  return Math.sqrt(sumSq / samples.length);
}

/**
 * Convert linear RMS amplitude (0..1+) to decibels full-scale (dBFS).
 * Returns -Infinity for silence or non-finite inputs.
 * @param {number} rms
 * @returns {number}
 */
export function rmsToDbfs(rms) {
  if (!Number.isFinite(rms) || rms <= 0) {
    return -Infinity;
  }
  return 20 * Math.log10(rms);
}

/**
 * Map linear RMS amplitude to a logarithmic visual meter percentage (0..100)
 * over `[floorDb, 0]` dBFS (default `-60 dB` to `0 dB`) so normal acoustic mic
 * levels (-48 dB .. -12 dB) remain clearly visible.
 * @param {number} rms
 * @param {number} [floorDb=-60]
 * @returns {number}
 */
export function rmsToMeterPercent(rms, floorDb = -60) {
  const db = rmsToDbfs(rms);
  if (!Number.isFinite(db)) {
    return 0;
  }
  const floor = Number.isFinite(floorDb) && floorDb < 0 ? floorDb : -60;
  if (db <= floor) {
    return 0;
  }
  if (db >= 0) {
    return 100;
  }
  return Math.round(((db - floor) / -floor) * 100);
}

/**
 * Create a stateful strum onset detector using noise gate, half-wave rectified
 * RMS energy flux, and a debounce window to suppress secondary pick bounces.
 * When `fluxThreshold` is omitted, it scales proportionally with `noiseGate`
 * so lowering the gate also detects softer acoustic guitar mic levels.
 * @param {{noiseGate?: number, fluxThreshold?: number, debounceMs?: number}} [config]
 */
export function createOnsetDetector({
  noiseGate = 0.01,
  fluxThreshold,
  debounceMs = 75,
} = {}) {
  let gate = Number.isFinite(noiseGate) && noiseGate >= 0 ? noiseGate : 0.01;
  const hasExplicitFlux = Number.isFinite(fluxThreshold) && fluxThreshold >= 0;
  let fluxThresh = hasExplicitFlux ? fluxThreshold : Math.max(0.002, gate * 0.45);
  const debounce = Number.isFinite(debounceMs) && debounceMs >= 0 ? debounceMs : 75;

  let prevRms = 0;
  let lastOnsetMs = -Infinity;

  return {
    /**
     * Process one PCM frame at `timeMs`.
     * @param {Float32Array|number[]} samples
     * @param {number} timeMs
     * @returns {{isOnset: boolean, rms: number, flux: number}}
     */
    processFrame(samples, timeMs) {
      const rms = computeRms(samples);
      const flux = Math.max(0, rms - prevRms);
      prevRms = rms;

      const t = Number.isFinite(timeMs) ? timeMs : 0;
      const elapsed = t - lastOnsetMs;
      const isOnset = rms >= gate && flux >= fluxThresh && elapsed >= debounce;
      if (isOnset) {
        lastOnsetMs = t;
      }

      return { isOnset, rms, flux };
    },

    /**
     * Update the noise gate threshold without clearing debounce/envelope history.
     * @param {number} nextNoiseGate
     */
    setNoiseGate(nextNoiseGate) {
      if (Number.isFinite(nextNoiseGate) && nextNoiseGate >= 0) {
        gate = nextNoiseGate;
        if (!hasExplicitFlux) {
          fluxThresh = Math.max(0.002, gate * 0.45);
        }
      }
    },

    /**
     * Reset internal detector state.
     */
    reset() {
      prevRms = 0;
      lastOnsetMs = -Infinity;
    },
  };
}

/**
 * Extract an L2-normalized 12-bin pitch-class chroma vector (0=C .. 11=B)
 * using a multi-octave Hann-windowed Goertzel filterbank across guitar range MIDI 40–76
 * (optionally extensible via `minMidi`/`maxMidi` for high-fret TAB targets).
 * @param {Float32Array|number[]} samples
 * @param {number} sampleRate
 * @param {{minMidi?: number, maxMidi?: number}} [options]
 * @returns {Float32Array}
 */
export function extractChroma(
  samples,
  sampleRate,
  { minMidi = GUITAR_MIDI_MIN, maxMidi = GUITAR_MIDI_MAX } = {}
) {
  const chroma = new Float32Array(12);
  if (!samples || samples.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return chroma;
  }

  const startMidi = Number.isFinite(minMidi) ? Math.max(24, Math.floor(minMidi)) : GUITAR_MIDI_MIN;
  const endMidi = Number.isFinite(maxMidi)
    ? Math.min(96, Math.max(startMidi, Math.ceil(maxMidi)))
    : GUITAR_MIDI_MAX;

  const n = samples.length;
  const windowed = new Float32Array(n);
  const denom = n > 1 ? n - 1 : 1;
  let energy = 0;
  for (let i = 0; i < n; i += 1) {
    const raw = samples[i];
    const safe = Number.isFinite(raw) ? raw : 0;
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
    const val = safe * w;
    windowed[i] = val;
    energy += val * val;
  }

  if (energy <= 1e-18) {
    return chroma;
  }

  const nyquist = sampleRate * 0.5;
  for (let midi = startMidi; midi <= endMidi; midi += 1) {
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    if (freq >= nyquist) {
      continue;
    }

    const omega = (2 * Math.PI * freq) / sampleRate;
    const coeff = 2 * Math.cos(omega);
    let s1 = 0;
    let s2 = 0;
    for (let i = 0; i < n; i += 1) {
      const s0 = windowed[i] + coeff * s1 - s2;
      s2 = s1;
      s1 = s0;
    }

    const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
    const mag = power > 0 ? Math.sqrt(power) : 0;
    chroma[midi % 12] += mag;
  }

  let normSq = 0;
  for (let i = 0; i < 12; i += 1) {
    normSq += chroma[i] * chroma[i];
  }
  const norm = Math.sqrt(normSq);
  if (norm > 1e-12) {
    for (let i = 0; i < 12; i += 1) {
      chroma[i] /= norm;
    }
  } else {
    chroma.fill(0);
  }

  return chroma;
}

/**
 * Compute cosine similarity between two 12-bin chroma vectors.
 * @param {Float32Array|number[]} a
 * @param {Float32Array|number[]} b
 * @returns {number}
 */
function cosineSimilarity(a, b) {
  if (!a || !b) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < 12; i += 1) {
    const va = Number.isFinite(a[i]) ? a[i] : 0;
    const vb = Number.isFinite(b[i]) ? b[i] : 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA <= 1e-12 || normB <= 1e-12) {
    return 0;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Match a 12-bin chroma vector against all chord templates and evaluate against the target chord.
 * @param {Float32Array|number[]} chroma
 * @param {string} targetChordName
 * @returns {{status: "OK"|"CLOSE"|"WRONG", bestChord: string, targetScore: number, bestScore: number}}
 */
export function matchTargetChord(chroma, targetChordName) {
  if (!chroma || chroma.length < 12) {
    return { status: "WRONG", bestChord: "", targetScore: 0, bestScore: 0 };
  }

  let chromaNormSq = 0;
  for (let i = 0; i < 12; i += 1) {
    const v = Number.isFinite(chroma[i]) ? chroma[i] : 0;
    chromaNormSq += v * v;
  }
  if (chromaNormSq <= 1e-12) {
    return { status: "WRONG", bestChord: "", targetScore: 0, bestScore: 0 };
  }

  let bestChord = "";
  let bestScore = -1;
  let targetScore = 0;

  for (const [name, chord] of Object.entries(CHORDS)) {
    const score = cosineSimilarity(chroma, chord.chroma);
    if (score > bestScore) {
      bestScore = score;
      bestChord = name;
    }
    if (name === targetChordName) {
      targetScore = score;
    }
  }

  if (bestScore < 0) {
    bestScore = 0;
  }

  let status = "WRONG";
  if (targetScore >= 0.78 || (bestChord === targetChordName && targetScore >= 0.72)) {
    status = "OK";
  } else if (targetScore >= 0.58) {
    status = "CLOSE";
  }

  return {
    status,
    bestChord,
    targetScore,
    bestScore,
  };
}

/**
 * Match a 12-bin chroma vector against a normalized pitch-class template built from target MIDI notes.
 * Used for polyphonic TAB targets (multi-string stacked chords and double-stops).
 * @param {Float32Array|number[]} chroma
 * @param {number[]} targetMidis
 * @returns {{status: "OK"|"CLOSE"|"WRONG", detectedLabel: string, targetScore: number, bestChord: string, bestScore: number}}
 */
export function matchTargetNotes(chroma, targetMidis) {
  if (!chroma || chroma.length < 12 || !Array.isArray(targetMidis) || targetMidis.length === 0) {
    return { status: "WRONG", detectedLabel: "", targetScore: 0, bestChord: "", bestScore: 0 };
  }

  let chromaNormSq = 0;
  for (let i = 0; i < 12; i += 1) {
    const v = Number.isFinite(chroma[i]) ? chroma[i] : 0;
    chromaNormSq += v * v;
  }
  if (chromaNormSq <= 1e-12) {
    return { status: "WRONG", detectedLabel: "", targetScore: 0, bestChord: "", bestScore: 0 };
  }

  const template = new Float32Array(12);
  const targetPcs = [];
  const seenPcs = new Set();
  for (const rawMidi of targetMidis) {
    if (!Number.isFinite(rawMidi)) continue;
    const pc = ((Math.round(rawMidi) % 12) + 12) % 12;
    if (!seenPcs.has(pc)) {
      seenPcs.add(pc);
      targetPcs.push(pc);
    }
    template[pc] = 1;
  }
  if (targetPcs.length === 0) {
    return { status: "WRONG", detectedLabel: "", targetScore: 0, bestChord: "", bestScore: 0 };
  }

  const targetScore = cosineSimilarity(chroma, template);

  let bestChord = "";
  let bestScore = 0;
  for (const [name, chord] of Object.entries(CHORDS)) {
    const score = cosineSimilarity(chroma, chord.chroma);
    if (score > bestScore) {
      bestScore = score;
      bestChord = name;
    }
  }

  const ranked = [];
  for (let pc = 0; pc < 12; pc += 1) {
    const val = Number.isFinite(chroma[pc]) ? chroma[pc] : 0;
    ranked.push({ pc, val });
  }
  ranked.sort((a, b) => b.val - a.val);

  let allDyadPcsDominant = false;
  if (targetPcs.length === 2) {
    const top2 = new Set([ranked[0].pc, ranked[1].pc]);
    allDyadPcsDominant =
      top2.has(targetPcs[0]) &&
      top2.has(targetPcs[1]) &&
      ranked[1].val >= 0.3;
  }

  let status = "WRONG";
  if (targetScore >= 0.74 || (allDyadPcsDominant && targetScore >= 0.68)) {
    status = "OK";
  } else if (targetScore >= 0.58) {
    status = "CLOSE";
  }

  let detectedLabel = "";
  if (targetPcs.length >= 3 && bestChord && bestScore >= 0.72) {
    detectedLabel = bestChord;
  } else {
    const topPeak = ranked[0]?.val ?? 0;
    const activeNames = ranked
      .slice(0, Math.min(3, Math.max(2, targetPcs.length)))
      .filter((entry) => entry.val >= Math.max(0.25, topPeak * 0.45))
      .map((entry) => PITCH_CLASS_NAMES[entry.pc]);
    detectedLabel = activeNames.length > 0 ? activeNames.join("+") : bestChord || "";
  }

  return {
    status,
    detectedLabel,
    targetScore,
    bestChord,
    bestScore,
  };
}

/**
 * Estimate round-trip acoustic/interface latency in milliseconds via normalized cross-correlation.
 * @param {Float32Array|number[]} reference
 * @param {Float32Array|number[]} recorded
 * @param {number} sampleRate
 * @param {number} [maxLagMs=300]
 * @returns {{latencyMs: number, confidence: number}}
 */
export function estimateLoopbackLatencyMs(reference, recorded, sampleRate, maxLagMs = 300) {
  if (
    !reference ||
    !recorded ||
    reference.length === 0 ||
    recorded.length < reference.length ||
    !Number.isFinite(sampleRate) ||
    sampleRate <= 0
  ) {
    return { latencyMs: 0, confidence: 0 };
  }

  const refLen = reference.length;
  const recLen = recorded.length;
  const maxLagLimit = Math.floor((Math.max(0, maxLagMs) / 1000) * sampleRate);
  const maxLag = Math.min(maxLagLimit, recLen - refLen);
  if (maxLag < 0) {
    return { latencyMs: 0, confidence: 0 };
  }

  const ref = new Float64Array(refLen);
  let refEnergy = 0;
  for (let i = 0; i < refLen; i += 1) {
    const v = Number.isFinite(reference[i]) ? reference[i] : 0;
    ref[i] = v;
    refEnergy += v * v;
  }
  if (refEnergy <= 1e-12) {
    return { latencyMs: 0, confidence: 0 };
  }

  const rec = new Float64Array(recLen);
  const prefixSq = new Float64Array(recLen + 1);
  for (let i = 0; i < recLen; i += 1) {
    const v = Number.isFinite(recorded[i]) ? recorded[i] : 0;
    rec[i] = v;
    prefixSq[i + 1] = prefixSq[i] + v * v;
  }

  let bestLag = 0;
  let bestCorr = 0;

  for (let lag = 0; lag <= maxLag; lag += 1) {
    const segEnergy = prefixSq[lag + refLen] - prefixSq[lag];
    if (segEnergy <= 1e-12) {
      continue;
    }

    let dot = 0;
    for (let i = 0; i < refLen; i += 1) {
      dot += ref[i] * rec[lag + i];
    }

    const corr = Math.abs(dot) / Math.sqrt(refEnergy * segEnergy);
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  return {
    latencyMs: (bestLag * 1000) / sampleRate,
    confidence: Math.min(1, Math.max(0, bestCorr)),
  };
}

/**
 * Select or mix mono PCM samples from multi-channel input buffers safely without NaN.
 * Falls back to channel 1 when only a single channel is present.
 * @param {Array<Float32Array|number[]>} channels
 * @param {"mix"|"ch1"|"ch2"} [mode="mix"]
 * @returns {Float32Array}
 */
export function selectInputChannel(channels, mode = "mix") {
  if (!Array.isArray(channels) || channels.length === 0 || !channels[0]) {
    return new Float32Array(0);
  }

  const ch0 = channels[0];
  const ch1 = channels.length >= 2 && channels[1] ? channels[1] : null;
  const len = ch0.length;
  const out = new Float32Array(len);

  if (mode === "ch2" && ch1 && ch1.length > 0) {
    const n = Math.min(len, ch1.length);
    for (let i = 0; i < n; i += 1) {
      const v = ch1[i];
      out[i] = Number.isFinite(v) ? v : 0;
    }
    return out;
  }

  if (mode === "mix" && ch1 && ch1.length > 0) {
    const n = Math.min(len, ch1.length);
    for (let i = 0; i < n; i += 1) {
      const v0 = Number.isFinite(ch0[i]) ? ch0[i] : 0;
      const v1 = Number.isFinite(ch1[i]) ? ch1[i] : 0;
      out[i] = (v0 + v1) * 0.5;
    }
    for (let i = n; i < len; i += 1) {
      const v0 = ch0[i];
      out[i] = Number.isFinite(v0) ? v0 : 0;
    }
    return out;
  }

  // "ch1", or safe fallback when stream is single-channel
  for (let i = 0; i < len; i += 1) {
    const v = ch0[i];
    out[i] = Number.isFinite(v) ? v : 0;
  }
  return out;
}

/**
 * Resolve default audible metronome state by input mode.
 * Mic mode defaults to OFF to prevent acoustic feedback / false onset triggers.
 * Interface mode defaults to ON.
 * @param {"mic"|"interface"} inputMode
 * @returns {boolean}
 */
export function resolveMetronomeDefault(inputMode) {
  return inputMode === "interface";
}
