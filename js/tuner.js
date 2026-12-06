const NOTE_NAMES_SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const NOTE_NAMES_FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

export const IN_TUNE_CENTS_TOLERANCE = 5;

export const TUNING_PRESETS = [
  {
    id: "standard",
    name: "レギュラー（標準 EADGBE）",
    preferFlats: false,
    strings: [
      { stringNumber: 6, midi: 40, label: "E" },
      { stringNumber: 5, midi: 45, label: "A" },
      { stringNumber: 4, midi: 50, label: "D" },
      { stringNumber: 3, midi: 55, label: "G" },
      { stringNumber: 2, midi: 59, label: "B" },
      { stringNumber: 1, midi: 64, label: "E" },
    ],
  },
  {
    id: "half-step-down",
    name: "半音下げ（Eb Ab Db Gb Bb Eb）",
    preferFlats: true,
    strings: [
      { stringNumber: 6, midi: 39, label: "Eb" },
      { stringNumber: 5, midi: 44, label: "Ab" },
      { stringNumber: 4, midi: 49, label: "Db" },
      { stringNumber: 3, midi: 54, label: "Gb" },
      { stringNumber: 2, midi: 58, label: "Bb" },
      { stringNumber: 1, midi: 63, label: "Eb" },
    ],
  },
  {
    id: "drop-d",
    name: "ドロップD（DADGBE）",
    preferFlats: false,
    strings: [
      { stringNumber: 6, midi: 38, label: "D" },
      { stringNumber: 5, midi: 45, label: "A" },
      { stringNumber: 4, midi: 50, label: "D" },
      { stringNumber: 3, midi: 55, label: "G" },
      { stringNumber: 2, midi: 59, label: "B" },
      { stringNumber: 1, midi: 64, label: "E" },
    ],
  },
];

/**
 * Convert MIDI note number to frequency in Hz for a given A4 reference.
 * @param {number} midi
 * @param {number} [a4Hz=440]
 * @returns {number}
 */
export function midiToFrequency(midi, a4Hz = 440) {
  const ref = Number.isFinite(a4Hz) && a4Hz > 0 ? a4Hz : 440;
  return ref * Math.pow(2, (midi - 69) / 12);
}

/**
 * Format MIDI note number into scientific pitch name (e.g., "E2", "Eb2").
 * @param {number} midi
 * @param {boolean} [preferFlats=false]
 * @returns {string}
 */
export function midiToNoteName(midi, preferFlats = false) {
  const rounded = Math.round(midi);
  const pc = ((rounded % 12) + 12) % 12;
  const octave = Math.floor(rounded / 12) - 1;
  const names = preferFlats ? NOTE_NAMES_FLAT : NOTE_NAMES_SHARP;
  return `${names[pc]}${octave}`;
}

/**
 * Resolve the 6 guitar strings for a tuning preset with computed frequencies.
 * @param {string} [presetId="standard"]
 * @param {number} [a4Hz=440]
 * @returns {Array<{stringNumber: number, midi: number, label: string, noteName: string, freqHz: number}>}
 */
export function getPresetStrings(presetId = "standard", a4Hz = 440) {
  const preset = TUNING_PRESETS.find((p) => p.id === presetId) ?? TUNING_PRESETS[0];
  return preset.strings.map((s) => ({
    stringNumber: s.stringNumber,
    midi: s.midi,
    label: s.label,
    noteName: midiToNoteName(s.midi, preset.preferFlats),
    freqHz: midiToFrequency(s.midi, a4Hz),
  }));
}

/**
 * Convert a detected frequency in Hz to nearest chromatic note info.
 * @param {number} freqHz
 * @param {number} [a4Hz=440]
 * @param {boolean} [preferFlats=false]
 * @returns {{frequency: number, midiFloat: number, midiNearest: number, noteName: string, pitchClassName: string, octave: number, targetFreqHz: number, cents: number}|null}
 */
export function frequencyToNoteInfo(freqHz, a4Hz = 440, preferFlats = false) {
  if (!Number.isFinite(freqHz) || freqHz <= 0) {
    return null;
  }
  const ref = Number.isFinite(a4Hz) && a4Hz > 0 ? a4Hz : 440;
  const midiFloat = 69 + 12 * Math.log2(freqHz / ref);
  if (!Number.isFinite(midiFloat)) {
    return null;
  }
  const midiNearest = Math.round(midiFloat);
  const cents = (midiFloat - midiNearest) * 100;
  const pc = ((midiNearest % 12) + 12) % 12;
  const octave = Math.floor(midiNearest / 12) - 1;
  const names = preferFlats ? NOTE_NAMES_FLAT : NOTE_NAMES_SHARP;
  const pitchClassName = names[pc];

  return {
    frequency: freqHz,
    midiFloat,
    midiNearest,
    noteName: `${pitchClassName}${octave}`,
    pitchClassName,
    octave,
    targetFreqHz: midiToFrequency(midiNearest, ref),
    cents,
  };
}

/**
 * YIN fundamental frequency estimator (cumulative mean normalized difference +
 * parabolic interpolation). Resilient against strong 2nd/3rd harmonics on low guitar strings.
 * @param {Float32Array|number[]} samples
 * @param {number} sampleRate
 * @param {{minFreqHz?: number, maxFreqHz?: number, threshold?: number, minRms?: number}} [options]
 * @returns {{frequency: number, confidence: number, rms: number}|null}
 */
export function detectPitchYin(
  samples,
  sampleRate,
  {
    minFreqHz = 60,
    maxFreqHz = 1000,
    threshold = 0.15,
    minRms = 0.008,
  } = {}
) {
  if (!samples || samples.length < 512 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return null;
  }

  const n = samples.length;
  // Remove DC offset and sanitize non-finite values
  let mean = 0;
  let validCount = 0;
  for (let i = 0; i < n; i += 1) {
    const v = samples[i];
    if (Number.isFinite(v)) {
      mean += v;
      validCount += 1;
    }
  }
  if (validCount < 512) {
    return null;
  }
  mean /= validCount;

  const clean = new Float32Array(n);
  let sumSq = 0;
  for (let i = 0; i < n; i += 1) {
    const raw = samples[i];
    const centered = Number.isFinite(raw) ? raw - mean : 0;
    clean[i] = centered;
    sumSq += centered * centered;
  }

  const rms = Math.sqrt(sumSq / n);
  if (!Number.isFinite(rms) || rms < minRms) {
    return null;
  }

  const minTau = Math.max(2, Math.floor(sampleRate / maxFreqHz));
  const maxTau = Math.min(Math.floor(n / 2) - 1, Math.ceil(sampleRate / minFreqHz));
  if (maxTau <= minTau + 2) {
    return null;
  }

  const windowSize = n - maxTau;
  const diff = new Float32Array(maxTau + 1);
  for (let tau = 1; tau <= maxTau; tau += 1) {
    let sum = 0;
    for (let j = 0; j < windowSize; j += 1) {
      const d = clean[j] - clean[j + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  // Cumulative mean normalized difference function (CMNDF)
  const cmndf = new Float32Array(maxTau + 1);
  cmndf[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxTau; tau += 1) {
    runningSum += diff[tau];
    cmndf[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
  }

  // Find the first local minimum below threshold (avoids octave-doubling)
  let bestTau = -1;
  for (let tau = minTau; tau <= maxTau; tau += 1) {
    if (cmndf[tau] < threshold) {
      while (tau + 1 <= maxTau && cmndf[tau + 1] < cmndf[tau]) {
        tau += 1;
      }
      bestTau = tau;
      break;
    }
  }

  // Fallback to global minimum if slightly above threshold yet clearly periodic
  if (bestTau === -1) {
    let minVal = Infinity;
    for (let tau = minTau; tau <= maxTau; tau += 1) {
      if (cmndf[tau] < minVal) {
        minVal = cmndf[tau];
        bestTau = tau;
      }
    }
    if (bestTau === -1 || minVal > 0.28) {
      return null;
    }
  }

  // Parabolic interpolation around bestTau for sub-sample precision
  let refinedTau = bestTau;
  if (bestTau > 1 && bestTau < maxTau) {
    const s0 = cmndf[bestTau - 1];
    const s1 = cmndf[bestTau];
    const s2 = cmndf[bestTau + 1];
    const denom = 2 * (s0 - 2 * s1 + s2);
    if (Math.abs(denom) > 1e-12) {
      const delta = (s0 - s2) / denom;
      if (Number.isFinite(delta) && Math.abs(delta) <= 1) {
        refinedTau = bestTau + delta;
      }
    }
  }

  const frequency = sampleRate / refinedTau;
  if (!Number.isFinite(frequency) || frequency < minFreqHz || frequency > maxFreqHz) {
    return null;
  }

  const confidence = Math.max(0, Math.min(1, 1 - cmndf[bestTau]));
  return { frequency, confidence, rms };
}

/**
 * Analyze a detected pitch against the active guitar tuning preset (or a locked string).
 * @param {number} freqHz
 * @param {{presetId?: string, a4Hz?: number, lockedStringNumber?: number|null, toleranceCents?: number}} [options]
 */
export function analyzeTuning(
  freqHz,
  {
    presetId = "standard",
    a4Hz = 440,
    lockedStringNumber = null,
    toleranceCents = IN_TUNE_CENTS_TOLERANCE,
  } = {}
) {
  const preset = TUNING_PRESETS.find((p) => p.id === presetId) ?? TUNING_PRESETS[0];
  const strings = getPresetStrings(preset.id, a4Hz);
  const chromatic = frequencyToNoteInfo(freqHz, a4Hz, preset.preferFlats);
  if (!chromatic) {
    return null;
  }

  let targetString = null;
  if (lockedStringNumber !== null && lockedStringNumber !== undefined) {
    targetString =
      strings.find((s) => s.stringNumber === Number(lockedStringNumber)) ?? null;
  }

  if (!targetString) {
    // Choose nearest open string in cents
    let minAbsCents = Infinity;
    for (const s of strings) {
      const c = Math.abs(1200 * Math.log2(freqHz / s.freqHz));
      if (c < minAbsCents) {
        minAbsCents = c;
        targetString = s;
      }
    }
  }

  const centsToTarget = 1200 * Math.log2(freqHz / targetString.freqHz);
  const absCents = Math.abs(centsToTarget);
  const isLocked = lockedStringNumber !== null && lockedStringNumber !== undefined;

  let status = "in-tune";
  let guidanceText = "ぴったり OK！";
  if (centsToTarget < -toleranceCents) {
    status = "flat";
    guidanceText =
      absCents > 35
        ? "かなり低い → ペグをしっかり締める（高くする）"
        : "少し低い → ペグを少し締める（高くする）";
  } else if (centsToTarget > toleranceCents) {
    status = "sharp";
    guidanceText =
      absCents > 35
        ? "かなり高い → ペグをしっかり緩める（低くする）"
        : "少し高い → ペグを少し緩める（低くする）";
  }

  return {
    frequency: freqHz,
    noteName: isLocked ? targetString.noteName : chromatic.noteName,
    detectedNoteName: chromatic.noteName,
    targetString,
    cents: centsToTarget,
    clampedCents: Math.max(-50, Math.min(50, centsToTarget)),
    status,
    guidanceText,
    isLocked,
  };
}

/**
 * Create a jitter-smoothing pitch filter for responsive yet steady needle display.
 * Snaps immediately on large string changes (> 1.5 semitones) and clears after `maxSilentFrames`.
 * @param {{windowSize?: number, maxSilentFrames?: number, jumpSemitones?: number}} [options]
 */
export function createTunerSmoother({
  windowSize = 5,
  maxSilentFrames = 6,
  jumpSemitones = 1.5,
} = {}) {
  const history = [];
  let silentFrames = 0;
  let lastSmoothed = null;

  return {
    /**
     * Push a new detected frequency in Hz (or null on silence) and get smoothed Hz or null.
     * @param {number|null} freqHz
     * @returns {number|null}
     */
    push(freqHz) {
      if (!Number.isFinite(freqHz) || freqHz <= 0) {
        silentFrames += 1;
        if (silentFrames >= maxSilentFrames) {
          history.length = 0;
          lastSmoothed = null;
          return null;
        }
        return lastSmoothed;
      }

      silentFrames = 0;
      if (lastSmoothed !== null) {
        const semitoneDiff = Math.abs(12 * Math.log2(freqHz / lastSmoothed));
        if (semitoneDiff > jumpSemitones) {
          history.length = 0;
        }
      }

      history.push(freqHz);
      if (history.length > windowSize) {
        history.shift();
      }

      const sorted = [...history].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      const med =
        sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5;
      lastSmoothed = med;
      return lastSmoothed;
    },

    reset() {
      history.length = 0;
      silentFrames = 0;
      lastSmoothed = null;
    },
  };
}
