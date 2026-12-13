import {
  createOnsetDetector,
  extractChroma,
  matchTargetChord,
  estimateLoopbackLatencyMs,
  resolveMetronomeDefault,
  rmsToDbfs,
} from "./dsp.js";

const CHORD_WINDOW_START_MS = 60;
export const CHORD_WINDOW_END_MS = 220;
const STRUM_REPORT_JITTER_MARGIN_MS = 40;
const RESUME_TIMEOUT_MS = 1500;
const LOOKAHEAD_INTERVAL_MS = 25;
const SCHEDULE_AHEAD_SEC = 0.12;
const BEATS_PER_BAR = 4;
const ANALYSER_FFT_SIZE = 4096;
const ANALYSER_FRAME_SIZE = 1024;
const ANALYSER_POLL_INTERVAL_MS = 20;
const WORKLET_WATCHDOG_MS = 600;

/**
 * Race a promise against a timeout so hung AudioContext.resume() calls never block startup forever.
 * @param {Promise<unknown>} promise
 * @param {number} [timeoutMs=1500]
 * @returns {Promise<void>}
 */
async function raceWithTimeout(promise, timeoutMs = RESUME_TIMEOUT_MS) {
  let timerId = null;
  try {
    await Promise.race([
      Promise.resolve(promise).catch(() => {}),
      new Promise((resolve) => {
        timerId = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

/**
 * Generate a 1kHz–2.2kHz linear swept sine chirp with smooth cosine fade edges.
 * @param {number} sampleRate
 * @param {number} [durationSec=0.045]
 * @returns {Float32Array}
 */
function createCalibrationChirp(sampleRate, durationSec = 0.045) {
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const samples = new Float32Array(length);
  const fStart = 1000;
  const fEnd = 2200;
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.003), Math.floor(length / 4));

  for (let i = 0; i < length; i += 1) {
    const t = i / sampleRate;
    const phase = 2 * Math.PI * (fStart * t + 0.5 * ((fEnd - fStart) / durationSec) * t * t);
    let env = 1;
    if (i < fadeSamples && fadeSamples > 0) {
      env = 0.5 * (1 - Math.cos((Math.PI * i) / fadeSamples));
    } else if (i >= length - fadeSamples && fadeSamples > 0) {
      env = 0.5 * (1 - Math.cos((Math.PI * (length - 1 - i)) / fadeSamples));
    }
    samples[i] = 0.65 * env * Math.sin(phase);
  }
  return samples;
}

/**
 * Compute median of a non-empty numeric array.
 * @param {number[]} values
 * @returns {number}
 */
function median(values) {
  if (!values.length) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) * 0.5;
}

/**
 * Concatenate an array of Float32Array chunks into one Float32Array.
 * @param {Float32Array[]} chunks
 * @returns {Float32Array}
 */
function concatFloat32(chunks) {
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.length;
  }
  const out = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * Real-time Web Audio engine for guitar capture, mic/interface routing,
 * lookahead metronome scheduling, onset & chord detection, and loopback calibration.
 */
export class GuitarAudioEngine {
  /**
   * @param {{inputMode?: "mic"|"interface", channelMode?: "mix"|"ch1"|"ch2", gain?: number, noiseGate?: number, onLevel?: ((rms: number) => void)|null}} [options]
   */
  constructor(options = {}) {
    this.inputMode = options.inputMode === "interface" ? "interface" : "mic";
    this.deviceId = typeof options.deviceId === "string" ? options.deviceId : "";
    this.channelMode = options.channelMode ?? "mix";
    this.gain = Number.isFinite(options.gain) ? options.gain : 1.0;
    this.noiseGate = Number.isFinite(options.noiseGate) ? options.noiseGate : 0.01;
    this.metronomeEnabled = resolveMetronomeDefault(this.inputMode);
    this.manualOffsetMs = 0;
    this.calibratedLatencyMs = null;
    this.onLevel = typeof options.onLevel === "function" ? options.onLevel : null;

    this.audioContext = null;
    this.mediaStream = null;
    this.sourceNode = null;
    this.gainNode = null;
    this.analyserNode = null;
    this.workletNode = null;
    this.sinkGainNode = null;

    this._onsetDetector = createOnsetDetector({ noiseGate: this.noiseGate });
    this._session = null;
    this._schedulerTimer = null;
    this._visualTimers = new Set();
    this._calibrationCapture = null;
    this._calibrationRunId = 0;
    this._frameListener = null;
    this._recordingListener = null;
    this._activeRefTone = null;
    this._refToneSeq = 0;
    this._fallbackToneCtx = null;
    this._captureBackend = "none";
    this._frameCount = 0;
    this._lastRms = 0;
    this._analyserTimer = null;
    this._analyserConnectedToSink = false;
    this._workletWatchdogTimer = null;
    this._workletStateChangeCleanup = null;
  }

  /**
   * Enumerate available audio input devices.
   * @returns {Promise<MediaDeviceInfo[]>}
   */
  async enumerateAudioInputs() {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.enumerateDevices !== "function"
    ) {
      return [];
    }
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((device) => device.kind === "audioinput");
  }

  /**
   * Start live audio capture with browser voice DSP disabled and AudioWorklet capture.
   * @param {{deviceId?: string, inputMode?: "mic"|"interface", channelMode?: "mix"|"ch1"|"ch2", gain?: number, noiseGate?: number}} [config]
   * @returns {Promise<{sampleRate: number, hardwareLatencyMs: number, metronomeEnabled: boolean}>}
   */
  async startInput({
    deviceId,
    inputMode = this.inputMode,
    channelMode = this.channelMode,
    gain = this.gain,
    noiseGate = this.noiseGate,
  } = {}) {
    this.stopInput();

    const nextInputMode = inputMode === "interface" ? "interface" : "mic";
    const nextDeviceId = typeof deviceId === "string" ? deviceId : "";
    if (nextInputMode !== this.inputMode || nextDeviceId !== this.deviceId) {
      this.calibratedLatencyMs = null;
    }

    this.inputMode = nextInputMode;
    this.deviceId = nextDeviceId;
    this.channelMode =
      channelMode === "ch1" || channelMode === "ch2" || channelMode === "mix"
        ? channelMode
        : "mix";
    this.gain = Number.isFinite(gain) ? Math.max(0, Math.min(8, gain)) : 1.0;
    this.noiseGate = Number.isFinite(noiseGate) ? Math.max(0, Math.min(1, noiseGate)) : 0.01;
    this.metronomeEnabled = resolveMetronomeDefault(this.inputMode);

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      throw new Error("Microphone capture API (getUserMedia) is unavailable in this browser.");
    }

    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioCtx) {
      throw new Error("Web Audio API (AudioContext) is unavailable in this browser.");
    }

    const audioConstraints = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    };
    if (nextInputMode === "interface") {
      audioConstraints.channelCount = { ideal: 2 };
    }
    if (nextDeviceId) {
      audioConstraints.deviceId = { exact: nextDeviceId };
    }

    try {
      // Create AudioContext and trigger resume() synchronously inside the user gesture
      // BEFORE awaiting getUserMedia(), so iPadOS/iOS Safari unlocks audio playback.
      this.audioContext = new AudioCtx({ latencyHint: "interactive" });
      let initialResumePromise = null;
      if (
        this.audioContext.state === "suspended" &&
        typeof this.audioContext.resume === "function"
      ) {
        initialResumePromise = Promise.resolve(this.audioContext.resume()).catch(() => {});
      }

      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
        video: false,
      });

      if (initialResumePromise && this.audioContext?.state === "suspended") {
        await raceWithTimeout(initialResumePromise, RESUME_TIMEOUT_MS);
      }
      if (this.audioContext?.state === "suspended") {
        await this.resumeAudioContext(RESUME_TIMEOUT_MS);
      }

      this.sourceNode = this.audioContext.createMediaStreamSource(this.mediaStream);

      this.gainNode = this.audioContext.createGain();
      this.gainNode.channelCountMode = "max";
      this.gainNode.channelInterpretation = "discrete";
      this.gainNode.gain.value = this.gain;
      this.sourceNode.connect(this.gainNode);

      if (typeof this.audioContext.createAnalyser === "function") {
        this.analyserNode = this.audioContext.createAnalyser();
        this.analyserNode.fftSize = ANALYSER_FFT_SIZE;
        this.analyserNode.smoothingTimeConstant = 0;
        this.gainNode.connect(this.analyserNode);
      }

      this._frameCount = 0;
      this._lastRms = 0;
      this._analyserConnectedToSink = false;
      this._onsetDetector = createOnsetDetector({ noiseGate: this.noiseGate });

      let workletReady = false;
      if (this.audioContext.audioWorklet && typeof globalThis.AudioWorkletNode === "function") {
        try {
          const workletUrl = new URL("./audio-worklet.js", import.meta.url);
          await this.audioContext.audioWorklet.addModule(workletUrl);

          this.workletNode = new AudioWorkletNode(this.audioContext, "guitar-capture-processor", {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            channelCountMode: "max",
            channelInterpretation: "discrete",
          });

          this.sinkGainNode = this.audioContext.createGain();
          this.sinkGainNode.gain.value = 0;

          this.gainNode.connect(this.workletNode);
          this.workletNode.connect(this.sinkGainNode);
          this.sinkGainNode.connect(this.audioContext.destination);

          this.workletNode.port.postMessage({
            type: "setChannelMode",
            channelMode: this.channelMode,
          });
          this.workletNode.port.onmessage = (event) => {
            this._handleWorkletMessage(event.data);
          };
          this._captureBackend = "worklet";
          workletReady = true;

          // If AudioWorklet stalls and emits zero frames within 600ms while running,
          // seamlessly fall back to AnalyserNode.
          if (this.analyserNode) {
            this._armWorkletWatchdog(this.audioContext);
          }
        } catch (workletErr) {
          if (this.workletNode) {
            try {
              this.workletNode.port.onmessage = null;
              this.workletNode.disconnect();
            } catch {
              // Ignore teardown errors
            }
            this.workletNode = null;
          }
          if (this.sinkGainNode) {
            try {
              this.sinkGainNode.disconnect();
            } catch {
              // Ignore teardown errors
            }
            this.sinkGainNode = null;
          }
          if (!this.analyserNode) {
            throw workletErr;
          }
        }
      }

      if (!workletReady) {
        if (!this.analyserNode) {
          throw new Error("AudioWorklet is unavailable (HTTPS secure context is required).");
        }
        this._startAnalyserFallback();
      }

      return {
        sampleRate: this.audioContext.sampleRate,
        hardwareLatencyMs: this.getHardwareLatencyMs(),
        metronomeEnabled: this.metronomeEnabled,
      };
    } catch (err) {
      this.stopInput();
      throw err;
    }
  }

  /**
   * Stop live audio capture, active session, and release microphone tracks.
   */
  stopInput() {
    this.stopSession();
    this._cancelCalibration();
    this.stopReferenceTone();

    this._clearWorkletWatchdog();
    if (this._analyserTimer !== null) {
      clearInterval(this._analyserTimer);
      this._analyserTimer = null;
    }
    this._analyserConnectedToSink = false;

    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        // Ignore teardown errors
      }
      this.workletNode = null;
    }

    for (const nodeName of ["sourceNode", "gainNode", "analyserNode", "sinkGainNode"]) {
      const node = this[nodeName];
      if (node) {
        try {
          node.disconnect();
        } catch {
          // Ignore teardown errors
        }
        this[nodeName] = null;
      }
    }

    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore teardown errors
        }
      }
      this.mediaStream = null;
    }

    if (this.audioContext) {
      const ctx = this.audioContext;
      this.audioContext = null;
      if (ctx.state !== "closed") {
        ctx.close().catch(() => {});
      }
    }

    this._captureBackend = "none";
    this._frameCount = 0;
    this._lastRms = 0;
  }

  /**
   * Return live microphone / audio capture diagnostics for UI status & troubleshooting.
   * @returns {{active: boolean, contextState: string, sampleRate: number, captureBackend: "worklet"|"analyser"|"none", trackLabel: string, trackMuted: boolean, trackReadyState: string, frameCount: number, lastRms: number, lastDbfs: number}}
   */
  getInputDiagnostics() {
    const track = this.mediaStream?.getTracks?.()[0] ?? null;
    const active = Boolean(
      this.audioContext && this.audioContext.state !== "closed" && this.mediaStream
    );
    return {
      active,
      contextState: this.audioContext ? this.audioContext.state : "closed",
      sampleRate: this.audioContext ? this.audioContext.sampleRate : 0,
      captureBackend: active ? this._captureBackend : "none",
      trackLabel: track?.label || "",
      trackMuted: Boolean(track?.muted),
      trackReadyState: track?.readyState || "none",
      frameCount: this._frameCount,
      lastRms: active ? this._lastRms : 0,
      lastDbfs: active ? rmsToDbfs(this._lastRms) : -Infinity,
    };
  }

  /**
   * Whether an active capture backend (AudioWorklet or AnalyserNode fallback) is available.
   * @returns {boolean}
   */
  _hasActiveCapture() {
    return Boolean(this.workletNode || this.analyserNode);
  }

  /**
   * Clear any pending AudioWorklet watchdog timer and statechange listener.
   */
  _clearWorkletWatchdog() {
    if (this._workletWatchdogTimer !== null) {
      clearTimeout(this._workletWatchdogTimer);
      this._workletWatchdogTimer = null;
    }
    if (this._workletStateChangeCleanup) {
      this._workletStateChangeCleanup();
      this._workletStateChangeCleanup = null;
    }
  }

  /**
   * Arm the AudioWorklet stall watchdog only while AudioContext is running.
   * If suspended, defer until state transitions to "running" so a paused context
   * never tears down a working AudioWorkletNode.
   * @param {AudioContext} activeCtx
   * @param {number} [delayMs=WORKLET_WATCHDOG_MS]
   */
  _armWorkletWatchdog(activeCtx, delayMs = WORKLET_WATCHDOG_MS) {
    this._clearWorkletWatchdog();
    if (
      !activeCtx ||
      this.audioContext !== activeCtx ||
      this._captureBackend !== "worklet" ||
      !this.analyserNode ||
      this._frameCount > 0
    ) {
      return;
    }

    if (activeCtx.state !== "running") {
      if (typeof activeCtx.addEventListener === "function") {
        const onStateChange = () => {
          if (
            this.audioContext !== activeCtx ||
            this._captureBackend !== "worklet" ||
            this._frameCount > 0 ||
            activeCtx.state === "closed"
          ) {
            this._clearWorkletWatchdog();
            return;
          }
          if (activeCtx.state === "running") {
            this._armWorkletWatchdog(activeCtx, delayMs);
          }
        };
        activeCtx.addEventListener("statechange", onStateChange);
        this._workletStateChangeCleanup = () => {
          if (typeof activeCtx.removeEventListener === "function") {
            activeCtx.removeEventListener("statechange", onStateChange);
          }
        };
      }
      return;
    }

    this._workletWatchdogTimer = setTimeout(() => {
      this._workletWatchdogTimer = null;
      if (
        this.audioContext !== activeCtx ||
        this._captureBackend !== "worklet" ||
        this._frameCount > 0
      ) {
        return;
      }
      if (activeCtx.state !== "running") {
        this._armWorkletWatchdog(activeCtx, delayMs);
        return;
      }
      this._startAnalyserFallback();
    }, delayMs);
  }

  /**
   * Start AnalyserNode polling fallback when AudioWorklet fails or stalls.
   * Tracks AudioContext.currentTime to slice contiguous delta samples into 1024-sample frames.
   */
  _startAnalyserFallback() {
    this._clearWorkletWatchdog();
    if (!this.analyserNode || !this.audioContext) {
      return;
    }
    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        // Ignore teardown errors
      }
      this.workletNode = null;
    }
    if (this._analyserTimer !== null) {
      clearInterval(this._analyserTimer);
      this._analyserTimer = null;
    }

    // Connect AnalyserNode to a silent sink (0-gain GainNode -> destination) so Safari/WebKit/iPadOS
    // keeps pulling live microphone samples through the audio graph.
    if (!this.sinkGainNode && typeof this.audioContext.createGain === "function") {
      this.sinkGainNode = this.audioContext.createGain();
      this.sinkGainNode.gain.value = 0;
      if (this.audioContext.destination) {
        this.sinkGainNode.connect(this.audioContext.destination);
      }
    }
    if (this.sinkGainNode && !this._analyserConnectedToSink) {
      this.sinkGainNode.gain.value = 0;
      try {
        this.analyserNode.connect(this.sinkGainNode);
        this._analyserConnectedToSink = true;
      } catch {
        // Ignore if mock lacks connect
      }
    }

    this._captureBackend = "analyser";
    const analyser = this.analyserNode;
    const activeCtx = this.audioContext;

    if (!analyser.fftSize || analyser.fftSize < ANALYSER_FFT_SIZE) {
      try {
        analyser.fftSize = ANALYSER_FFT_SIZE;
      } catch {
        // Ignore if fftSize is read-only on a mock
      }
    }

    const readBuf = new Float32Array(analyser.fftSize || ANALYSER_FFT_SIZE);
    const frameSize = ANALYSER_FRAME_SIZE;
    const stageBuf = new Float32Array(frameSize);
    let stageOffset = 0;
    let stageSumSq = 0;
    let stageStartTimeSec = 0;
    const sr = activeCtx.sampleRate || 48000;
    let lastSampleIndex = Math.round(
      (Number.isFinite(activeCtx.currentTime) ? activeCtx.currentTime : 0) * sr
    );

    this._analyserTimer = setInterval(() => {
      if (this.audioContext !== activeCtx || !this.analyserNode) {
        clearInterval(this._analyserTimer);
        this._analyserTimer = null;
        return;
      }
      if (activeCtx.state !== "running") {
        stageOffset = 0;
        stageSumSq = 0;
        return;
      }

      const nowSec = Number.isFinite(activeCtx.currentTime) ? activeCtx.currentTime : 0;
      const currentSr = activeCtx.sampleRate || sr;
      const nowSampleIndex = Math.round(nowSec * currentSr);

      if (nowSampleIndex < lastSampleIndex) {
        lastSampleIndex = nowSampleIndex;
        stageOffset = 0;
        stageSumSq = 0;
        return;
      }

      const rawDelta = nowSampleIndex - lastSampleIndex;
      if (rawDelta <= 0) {
        return;
      }

      analyser.getFloatTimeDomainData(readBuf);

      let deltaSamples = rawDelta;
      if (deltaSamples > readBuf.length) {
        // Ring buffer overflowed (e.g. background tab throttle); drop partial frame to avoid splice
        stageOffset = 0;
        stageSumSq = 0;
        deltaSamples = readBuf.length;
      }

      const tailStart = readBuf.length - deltaSamples;
      const sliceStartSample = nowSampleIndex - deltaSamples;
      lastSampleIndex = nowSampleIndex;

      for (let i = 0; i < deltaSamples; i += 1) {
        if (stageOffset === 0) {
          stageStartTimeSec = Math.max(0, (sliceStartSample + i) / currentSr);
        }
        const raw = readBuf[tailStart + i];
        const v = Number.isFinite(raw) ? raw : 0;
        stageBuf[stageOffset] = v;
        stageSumSq += v * v;
        stageOffset += 1;

        if (stageOffset >= frameSize) {
          const rms = Math.sqrt(stageSumSq / frameSize);
          const frameCopy = new Float32Array(stageBuf);
          stageOffset = 0;
          stageSumSq = 0;
          this._handleWorkletMessage({
            type: "frame",
            samples: frameCopy,
            rms,
            timeSec: stageStartTimeSec,
          });
          if (this.audioContext !== activeCtx || this._captureBackend !== "analyser") {
            return;
          }
        }
      }
    }, ANALYSER_POLL_INTERVAL_MS);
  }

  /**
   * Resume a suspended AudioContext with a bounded timeout so startup never hangs.
   * @param {number} [timeoutMs=1500]
   * @returns {Promise<void>}
   */
  async resumeAudioContext(timeoutMs = RESUME_TIMEOUT_MS) {
    const ctx = this.audioContext;
    if (!ctx || ctx.state !== "suspended" || typeof ctx.resume !== "function") {
      return;
    }
    await raceWithTimeout(ctx.resume(), timeoutMs);
    if (
      this.audioContext === ctx &&
      ctx.state === "running" &&
      this._captureBackend === "worklet" &&
      this._frameCount === 0 &&
      this._workletWatchdogTimer === null
    ) {
      this._armWorkletWatchdog(ctx);
    }
  }

  /**
   * Switch between "mic" and "interface" modes.
   * Switching to "mic" always resets audible metronome to OFF until re-confirmed.
   * Changing mode also clears any previously calibrated loopback latency.
   * @param {"mic"|"interface"} inputMode
   * @returns {{inputMode: "mic"|"interface", metronomeEnabled: boolean}}
   */
  setInputMode(inputMode) {
    const nextInputMode = inputMode === "interface" ? "interface" : "mic";
    if (nextInputMode !== this.inputMode) {
      this.calibratedLatencyMs = null;
    }
    this.inputMode = nextInputMode;
    this.metronomeEnabled = resolveMetronomeDefault(this.inputMode);
    return {
      inputMode: this.inputMode,
      metronomeEnabled: this.metronomeEnabled,
    };
  }

  /**
   * Update input channel selection ("mix" | "ch1" | "ch2").
   * @param {"mix"|"ch1"|"ch2"} channelMode
   */
  setChannelMode(channelMode) {
    this.channelMode =
      channelMode === "ch1" || channelMode === "ch2" || channelMode === "mix"
        ? channelMode
        : "mix";
    if (this.workletNode) {
      this.workletNode.port.postMessage({
        type: "setChannelMode",
        channelMode: this.channelMode,
      });
    }
  }

  /**
   * Update software input gain multiplier.
   * @param {number} gain
   */
  setGain(gain) {
    const clamped = Number.isFinite(gain) ? Math.max(0, Math.min(8, gain)) : 1.0;
    this.gain = clamped;
    if (this.gainNode && this.audioContext) {
      this.gainNode.gain.setValueAtTime(clamped, this.audioContext.currentTime);
    }
  }

  /**
   * Update onset detector noise gate threshold.
   * @param {number} noiseGate
   */
  setNoiseGate(noiseGate) {
    const clamped = Number.isFinite(noiseGate) ? Math.max(0, Math.min(1, noiseGate)) : 0.02;
    this.noiseGate = clamped;
    this._onsetDetector.setNoiseGate(clamped);
  }

  /**
   * Toggle audible metronome click. Visual beat callbacks always continue.
   * Returns warningNeeded=true when enabling audio click in mic mode.
   * @param {boolean} enabled
   * @returns {{enabled: boolean, warningNeeded: boolean}}
   */
  setMetronomeEnabled(enabled) {
    const nextEnabled = Boolean(enabled);
    const warningNeeded = nextEnabled && this.inputMode === "mic";
    this.metronomeEnabled = nextEnabled;
    return {
      enabled: this.metronomeEnabled,
      warningNeeded,
    };
  }

  /**
   * Read browser-reported AudioContext hardware latency in milliseconds.
   * @returns {number}
   */
  getHardwareLatencyMs() {
    if (!this.audioContext) {
      return 0;
    }
    const base = Number.isFinite(this.audioContext.baseLatency) ? this.audioContext.baseLatency : 0;
    const output = Number.isFinite(this.audioContext.outputLatency)
      ? this.audioContext.outputLatency
      : 0;
    return (base + output) * 1000;
  }

  /**
   * Set manual latency fine-tuning offset in milliseconds.
   * @param {number} ms
   */
  setManualOffsetMs(ms) {
    this.manualOffsetMs = Number.isFinite(ms) ? ms : 0;
  }

  /**
   * Effective latency subtracted from raw onset timestamps (ms).
   * Uses calibrated loopback latency when available, otherwise hardware latency, plus manual offset.
   * @returns {number}
   */
  getEffectiveLatencyMs() {
    const baseLatencyMs =
      this.calibratedLatencyMs !== null ? this.calibratedLatencyMs : this.getHardwareLatencyMs();
    return baseLatencyMs + this.manualOffsetMs;
  }

  /**
   * Expected wall-clock reporting delay (ms) between a strum's adjusted musical timestamp
   * and when `onStrum` fires after the post-onset chord capture window completes.
   * @returns {number}
   */
  getStrumReportDelayMs() {
    return (
      CHORD_WINDOW_END_MS +
      STRUM_REPORT_JITTER_MARGIN_MS +
      Math.max(0, this.getEffectiveLatencyMs())
    );
  }

  /**
   * Run 3-chirp acoustic/loopback calibration and compute median round-trip latency.
   * @returns {Promise<{latencyMs: number, confidence: number, ok: boolean}>}
   */
  async runLoopbackCalibration() {
    this._cancelCalibration();
    const runId = ++this._calibrationRunId;
    if (!this.audioContext || !this._hasActiveCapture()) {
      return { latencyMs: 0, confidence: 0, ok: false };
    }
    if (this.audioContext.state === "suspended") {
      await this.resumeAudioContext(RESUME_TIMEOUT_MS);
      if (runId !== this._calibrationRunId || !this.audioContext || !this._hasActiveCapture()) {
        return { latencyMs: 0, confidence: 0, ok: false };
      }
    }

    const sampleRate = this.audioContext.sampleRate;
    const chirp = createCalibrationChirp(sampleRate, 0.045);
    const captureDurationSec = 0.38;
    const trials = 3;
    const latencies = [];
    const confidences = [];

    for (let i = 0; i < trials; i += 1) {
      if (runId !== this._calibrationRunId || !this.audioContext || !this._hasActiveCapture()) {
        return { latencyMs: 0, confidence: 0, ok: false };
      }

      const recorded = await this._runSingleChirpTrial(chirp, sampleRate, captureDurationSec);
      if (runId !== this._calibrationRunId || !this.audioContext || !this._hasActiveCapture()) {
        return { latencyMs: 0, confidence: 0, ok: false };
      }
      const est = estimateLoopbackLatencyMs(chirp, recorded, sampleRate, 300);
      latencies.push(est.latencyMs);
      confidences.push(est.confidence);

      if (i < trials - 1) {
        await new Promise((resolve) => setTimeout(resolve, 120));
        if (runId !== this._calibrationRunId || !this.audioContext || !this._hasActiveCapture()) {
          return { latencyMs: 0, confidence: 0, ok: false };
        }
      }
    }

    if (runId !== this._calibrationRunId || !this.audioContext || !this._hasActiveCapture()) {
      return { latencyMs: 0, confidence: 0, ok: false };
    }

    const latencyMs = median(latencies);
    const confidence = median(confidences);
    const ok = Number.isFinite(latencyMs) && latencyMs >= 0 && confidence >= 0.45;
    if (ok) {
      this.calibratedLatencyMs = latencyMs;
    }

    return { latencyMs, confidence, ok };
  }

  /**
   * Play one chirp and record aligned PCM starting at exact playback AudioContext time.
   * @param {Float32Array} chirp
   * @param {number} sampleRate
   * @param {number} captureDurationSec
   * @returns {Promise<Float32Array>}
   */
  _runSingleChirpTrial(chirp, sampleRate, captureDurationSec) {
    return new Promise((resolve) => {
      const ctx = this.audioContext;
      const startTimeSec = ctx.currentTime + 0.08;
      const endTimeSec = startTimeSec + captureDurationSec;
      const totalSamples = Math.ceil(captureDurationSec * sampleRate);
      const buffer = new Float32Array(totalSamples);

      const capture = {
        startTimeSec,
        endTimeSec,
        sampleRate,
        buffer,
        timeoutId: null,
        finish: null,
      };

      const finish = () => {
        if (this._calibrationCapture === capture) {
          clearTimeout(capture.timeoutId);
          this._calibrationCapture = null;
        }
        resolve(buffer);
      };

      capture.finish = finish;
      capture.timeoutId = setTimeout(finish, Math.ceil((captureDurationSec + 0.25) * 1000));
      this._calibrationCapture = capture;

      const audioBuffer = ctx.createBuffer(1, chirp.length, sampleRate);
      audioBuffer.copyToChannel(chirp, 0);
      const src = ctx.createBufferSource();
      src.buffer = audioBuffer;
      src.connect(ctx.destination);
      src.start(startTimeSec);
    });
  }

  _cancelCalibration() {
    this._calibrationRunId += 1;
    if (this._calibrationCapture) {
      const cap = this._calibrationCapture;
      this._calibrationCapture = null;
      clearTimeout(cap.timeoutId);
      cap.finish();
    }
  }

  /**
   * Start a practice session with lookahead metronome scheduling and real-time strum analysis.
   * @param {{
   *   bpm: number,
   *   countInBeats?: number,
   *   totalBars?: number,
   *   infiniteLoop?: boolean,
   *   getTargetChordAtMs?: (timeMs: number) => string|null,
   *   onCountIn?: (info: {beat: number, total: number, remaining: number, timeMs: number}) => void,
   *   onBeat?: (info: {beatIndex: number, barIndex: number, beatInBar: number, isAccent: boolean, timeMs: number}) => void,
   *   onStrum?: (strum: {timeMs: number, chordStatus: "OK"|"CLOSE"|"WRONG"|null, detectedChord: string, targetChord: string|null, confidence: number, chroma: Float32Array}) => void,
   *   onComplete?: () => void
   * }} config
   */
  startSession({
    bpm,
    countInBeats = 4,
    totalBars = 4,
    infiniteLoop = false,
    getTargetChordAtMs = null,
    onCountIn = null,
    onBeat = null,
    onStrum = null,
    onComplete = null,
  } = {}) {
    this.stopSession();

    if (!this.audioContext) {
      throw new Error("Audio input must be started before starting a practice session.");
    }
    if (!Number.isFinite(bpm) || bpm <= 0) {
      throw new Error(`Invalid BPM: ${bpm}`);
    }
    if (this.audioContext.state === "suspended") {
      this.resumeAudioContext(RESUME_TIMEOUT_MS).catch(() => {});
    }

    const safeCountIn = Math.max(0, Math.floor(countInBeats));
    const safeBars = Math.max(1, Math.floor(totalBars));
    const beatDurSec = 60 / bpm;
    const beatDurMs = beatDurSec * 1000;
    const firstBeatAudioSec = this.audioContext.currentTime + 0.12;
    const sessionStartAudioSec = firstBeatAudioSec + safeCountIn * beatDurSec;
    const totalBeats = infiniteLoop ? Infinity : safeBars * BEATS_PER_BAR;
    const totalDurationMs = infiniteLoop ? Infinity : totalBeats * beatDurMs;

    this._onsetDetector.reset();

    this._session = {
      bpm,
      beatDurSec,
      beatDurMs,
      countInBeats: safeCountIn,
      totalBars: safeBars,
      totalBeats,
      totalDurationMs,
      infiniteLoop: Boolean(infiniteLoop),
      sessionStartAudioSec,
      nextBeatIndex: -safeCountIn,
      nextBeatAudioSec: firstBeatAudioSec,
      completionScheduled: false,
      pendingCaptures: [],
      getTargetChordAtMs,
      onCountIn,
      onBeat,
      onStrum,
      onComplete,
    };

    this._scheduleBeats();
    this._schedulerTimer = setInterval(() => this._scheduleBeats(), LOOKAHEAD_INTERVAL_MS);
  }

  /**
   * Stop the currently running practice session and cancel scheduled timers.
   */
  stopSession() {
    if (this._schedulerTimer !== null) {
      clearInterval(this._schedulerTimer);
      this._schedulerTimer = null;
    }
    for (const timerId of this._visualTimers) {
      clearTimeout(timerId);
    }
    this._visualTimers.clear();
    this._session = null;
    this._onsetDetector.reset();
  }

  /**
   * Schedule upcoming metronome clicks and visual beat callbacks within the lookahead window.
   */
  _scheduleBeats() {
    const session = this._session;
    const ctx = this.audioContext;
    if (!session || !ctx) {
      return;
    }

    while (session.nextBeatAudioSec < ctx.currentTime + SCHEDULE_AHEAD_SEC) {
      const b = session.nextBeatIndex;
      const beatAudioSec = session.nextBeatAudioSec;

      if (!session.infiniteLoop && b >= session.totalBeats) {
        if (!session.completionScheduled) {
          session.completionScheduled = true;
          const finishAudioSec = session.sessionStartAudioSec + session.totalBeats * session.beatDurSec + 0.35;
          const delayMs = Math.max(0, (finishAudioSec - ctx.currentTime) * 1000);
          const timerId = setTimeout(() => {
            this._visualTimers.delete(timerId);
            if (this._session !== session) {
              return;
            }
            this._flushPendingCaptures(session);
            const completeCb = session.onComplete;
            this.stopSession();
            completeCb?.();
          }, delayMs);
          this._visualTimers.add(timerId);
        }
        break;
      }

      const isCountIn = b < 0;
      const isAccent = isCountIn
        ? b === -session.countInBeats
        : b % BEATS_PER_BAR === 0;

      if (this.metronomeEnabled) {
        this._scheduleClick(beatAudioSec, isAccent);
      }

      const delayMs = Math.max(0, (beatAudioSec - ctx.currentTime) * 1000);
      const timerId = setTimeout(() => {
        this._visualTimers.delete(timerId);
        if (this._session !== session) {
          return;
        }
        if (isCountIn) {
          session.onCountIn?.({
            beat: b + session.countInBeats + 1,
            total: session.countInBeats,
            remaining: -b,
            timeMs: b * session.beatDurMs,
          });
        } else {
          session.onBeat?.({
            beatIndex: b,
            barIndex: Math.floor(b / BEATS_PER_BAR),
            beatInBar: b % BEATS_PER_BAR,
            isAccent,
            timeMs: b * session.beatDurMs,
          });
        }
      }, delayMs);
      this._visualTimers.add(timerId);

      session.nextBeatIndex += 1;
      session.nextBeatAudioSec += session.beatDurSec;
    }
  }

  /**
   * Schedule a crisp Web Audio oscillator click at `whenSec`.
   * @param {number} whenSec
   * @param {boolean} isAccent
   */
  _scheduleClick(whenSec, isAccent) {
    const ctx = this.audioContext;
    if (!ctx) {
      return;
    }

    const t = Math.max(ctx.currentTime, whenSec);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(isAccent ? 1200 : 800, t);

    const peak = isAccent ? 0.35 : 0.22;
    const decaySec = isAccent ? 0.032 : 0.024;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + decaySec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + decaySec + 0.01);
  }

  /**
   * Register or clear a passive PCM frame listener (e.g., for the guitar tuner).
   * @param {((frame: {samples: Float32Array, rms: number, sampleRate: number, timeSec: number}) => void)|null} listener
   */
  setFrameListener(listener) {
    this._frameListener = typeof listener === "function" ? listener : null;
  }

  /**
   * Register or clear a passive PCM recording listener (independent from the tuner/chromatic frame listener).
   * Receives channel-selected, software-gain-applied mono PCM frames.
   * @param {((frame: {samples: Float32Array, rms: number, sampleRate: number, timeSec: number}) => void)|null} listener
   */
  setRecordingListener(listener) {
    this._recordingListener = typeof listener === "function" ? listener : null;
  }

  /**
   * Whether a guitar tuner reference tone is currently playing.
   * @returns {boolean}
   */
  isReferenceTonePlaying() {
    return Boolean(this._activeRefTone);
  }

  /**
   * Stop any currently playing guitar tuner reference tone and cancel pending playback.
   */
  stopReferenceTone() {
    this._refToneSeq += 1;
    const active = this._activeRefTone;
    if (!active) {
      return;
    }
    this._activeRefTone = null;
    for (const node of active.nodes) {
      try {
        if (typeof node.stop === "function") {
          node.stop();
        }
      } catch {
        // Ignore already-stopped oscillators
      }
      try {
        node.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }
  }

  /**
   * Play a warm plucked-guitar-like reference pitch for ear tuning.
   * Reuses the active AudioContext when running, or a lazy fallback context otherwise.
   * @param {number} freqHz
   * @param {number} [durationSec=1.8]
   * @returns {Promise<boolean>}
   */
  async playReferenceTone(freqHz, durationSec = 1.8) {
    if (!Number.isFinite(freqHz) || freqHz <= 0) {
      return false;
    }
    this.stopReferenceTone();
    const seq = this._refToneSeq;

    let ctx = this.audioContext && this.audioContext.state !== "closed" ? this.audioContext : null;
    if (!ctx) {
      const AudioCtx =
        typeof globalThis !== "undefined"
          ? globalThis.AudioContext || globalThis.webkitAudioContext
          : null;
      if (!AudioCtx) {
        return false;
      }
      if (!this._fallbackToneCtx || this._fallbackToneCtx.state === "closed") {
        this._fallbackToneCtx = new AudioCtx();
      }
      ctx = this._fallbackToneCtx;
    }

    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      await raceWithTimeout(ctx.resume(), RESUME_TIMEOUT_MS);
    }

    if (
      seq !== this._refToneSeq ||
      ctx.state !== "running" ||
      (ctx !== this._fallbackToneCtx && ctx !== this.audioContext)
    ) {
      return false;
    }

    // Warm harmonic blend approximating a plucked acoustic string
    const partials = [
      { mult: 1, weight: 0.72, type: "triangle" },
      { mult: 2, weight: 0.22, type: "sine" },
      { mult: 3, weight: 0.08, type: "sine" },
    ];
    const nyquist = (ctx.sampleRate || 48000) * 0.5;
    const activePartials = partials.filter((p) => freqHz * p.mult < nyquist);
    if (activePartials.length === 0) {
      return false;
    }

    const now = ctx.currentTime;
    const dur = Math.max(0.3, Math.min(4.0, Number.isFinite(durationSec) ? durationSec : 1.8));
    const nodes = [];
    let lastOsc = null;

    try {
      const masterGain = ctx.createGain();
      nodes.push(masterGain);
      masterGain.gain.setValueAtTime(0.0001, now);
      masterGain.gain.linearRampToValueAtTime(0.24, now + 0.015);
      masterGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      masterGain.connect(ctx.destination);

      for (const p of activePartials) {
        const f = freqHz * p.mult;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = p.type;
        osc.frequency.setValueAtTime(f, now);
        g.gain.setValueAtTime(p.weight, now);
        osc.connect(g);
        g.connect(masterGain);
        osc.start(now);
        osc.stop(now + dur + 0.03);
        nodes.push(osc, g);
        lastOsc = osc;
      }
    } catch {
      for (const node of nodes) {
        try {
          if (typeof node.stop === "function") {
            node.stop();
          }
        } catch {
          // Ignore already-stopped oscillators
        }
        try {
          node.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      }
      return false;
    }

    const token = { nodes };
    this._activeRefTone = token;
    if (lastOsc && typeof lastOsc === "object") {
      lastOsc.onended = () => {
        if (this._activeRefTone === token) {
          this.stopReferenceTone();
        }
      };
    }
    return true;
  }

  /**
   * Handle incoming PCM frame messages from the AudioWorkletProcessor.
   * @param {{type: string, samples: Float32Array, rms: number, timeSec: number}} msg
   */
  _handleWorkletMessage(msg) {
    if (!msg || msg.type !== "frame" || !msg.samples) {
      return;
    }

    const { samples, rms, timeSec } = msg;
    this._frameCount += 1;
    if (this._workletWatchdogTimer !== null || this._workletStateChangeCleanup !== null) {
      this._clearWorkletWatchdog();
    }
    this._lastRms = Number.isFinite(rms) ? rms : 0;
    this.onLevel?.(this._lastRms);

    if (this._frameListener && this.audioContext) {
      this._frameListener({
        samples,
        rms,
        sampleRate: this.audioContext.sampleRate,
        timeSec,
      });
    }

    if (this._recordingListener && this.audioContext) {
      this._recordingListener({
        samples,
        rms,
        sampleRate: this.audioContext.sampleRate,
        timeSec,
      });
    }

    if (this._calibrationCapture) {
      this._feedCalibrationCapture(samples, timeSec);
    }

    const session = this._session;
    if (!session || !this.audioContext) {
      return;
    }

    const sampleRate = this.audioContext.sampleRate;
    const frameTimeMs = (timeSec - session.sessionStartAudioSec) * 1000;
    const frameDurMs = (samples.length / sampleRate) * 1000;

    // Feed any active post-onset chord capture windows (60–220ms after onset)
    this._feedPendingCaptures(session, samples, frameTimeMs, frameDurMs, sampleRate);

    // Run real-time onset detection
    const { isOnset } = this._onsetDetector.processFrame(samples, frameTimeMs);
    if (isOnset) {
      const adjustedTimeMs = frameTimeMs - this.getEffectiveLatencyMs();
      const withinStart = adjustedTimeMs >= -250;
      const withinEnd =
        session.infiniteLoop || adjustedTimeMs <= session.totalDurationMs + 300;
      if (withinStart && withinEnd) {
        session.pendingCaptures.push({
          onsetRawMs: frameTimeMs,
          adjustedTimeMs,
          startMs: frameTimeMs + CHORD_WINDOW_START_MS,
          endMs: frameTimeMs + CHORD_WINDOW_END_MS,
          chunks: [],
          sampleCount: 0,
        });
      }
    }
  }

  /**
   * Write aligned PCM samples into the active loopback calibration recording buffer.
   * @param {Float32Array} samples
   * @param {number} timeSec
   */
  _feedCalibrationCapture(samples, timeSec) {
    const cap = this._calibrationCapture;
    if (!cap) {
      return;
    }

    const offset = Math.round((timeSec - cap.startTimeSec) * cap.sampleRate);
    for (let i = 0; i < samples.length; i += 1) {
      const idx = offset + i;
      if (idx >= 0 && idx < cap.buffer.length) {
        cap.buffer[idx] = samples[i];
      }
    }

    const frameEndSec = timeSec + samples.length / cap.sampleRate;
    if (frameEndSec >= cap.endTimeSec) {
      cap.finish();
    }
  }

  /**
   * Append overlapping PCM slices to pending post-onset chord capture windows
   * and emit completed strum evaluations.
   */
  _feedPendingCaptures(session, samples, frameTimeMs, frameDurMs, sampleRate) {
    if (session.pendingCaptures.length === 0) {
      return;
    }

    const frameEndMs = frameTimeMs + frameDurMs;
    const remaining = [];

    for (const capture of session.pendingCaptures) {
      const overlapStart = Math.max(frameTimeMs, capture.startMs);
      const overlapEnd = Math.min(frameEndMs, capture.endMs);
      if (overlapEnd > overlapStart) {
        const startIdx = Math.max(
          0,
          Math.floor(((overlapStart - frameTimeMs) / 1000) * sampleRate)
        );
        const endIdx = Math.min(
          samples.length,
          Math.ceil(((overlapEnd - frameTimeMs) / 1000) * sampleRate)
        );
        if (endIdx > startIdx) {
          const slice = samples.subarray(startIdx, endIdx);
          capture.chunks.push(new Float32Array(slice));
          capture.sampleCount += slice.length;
        }
      }

      if (frameEndMs >= capture.endMs) {
        this._emitCapturedStrum(session, capture, sampleRate);
      } else {
        remaining.push(capture);
      }
    }

    session.pendingCaptures = remaining;
  }

  /**
   * Flush any remaining pending chord captures before session completion.
   */
  _flushPendingCaptures(session) {
    if (!this.audioContext || session.pendingCaptures.length === 0) {
      return;
    }
    const sampleRate = this.audioContext.sampleRate;
    const minSamples = Math.floor(sampleRate * 0.04);
    for (const capture of session.pendingCaptures) {
      if (capture.sampleCount >= minSamples) {
        this._emitCapturedStrum(session, capture, sampleRate);
      }
    }
    session.pendingCaptures = [];
  }

  /**
   * Run chroma extraction + chord template matching for a completed capture window.
   */
  _emitCapturedStrum(session, capture, sampleRate) {
    const pcm = concatFloat32(capture.chunks);
    const chroma = extractChroma(pcm, sampleRate);
    const targetChord =
      typeof session.getTargetChordAtMs === "function"
        ? session.getTargetChordAtMs(capture.adjustedTimeMs)
        : null;

    const match = matchTargetChord(chroma, targetChord ?? "");
    session.onStrum?.({
      timeMs: capture.adjustedTimeMs,
      chordStatus: targetChord ? match.status : null,
      detectedChord: match.bestChord,
      targetChord,
      confidence: targetChord ? match.targetScore : match.bestScore,
      chroma,
    });
  }
}
