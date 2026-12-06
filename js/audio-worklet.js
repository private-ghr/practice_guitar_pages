// Self-contained AudioWorkletProcessor (zero ES module imports for full iPad Safari compatibility).

const FRAME_SIZE = 1024;

class GuitarCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._channelMode = "mix";
    this._buffer = new Float32Array(FRAME_SIZE);
    this._offset = 0;
    this._sumSq = 0;
    this._frameStartTimeSec = 0;

    this.port.onmessage = (event) => {
      const msg = event && event.data;
      if (!msg || typeof msg !== "object") {
        return;
      }
      if (msg.type === "setChannelMode") {
        if (msg.channelMode === "ch1" || msg.channelMode === "ch2" || msg.channelMode === "mix") {
          this._channelMode = msg.channelMode;
        } else {
          this._channelMode = "mix";
        }
      } else if (msg.type === "reset") {
        this._offset = 0;
        this._sumSq = 0;
      }
    };
  }

  process(inputs) {
    const input = inputs && inputs[0];
    if (!input || input.length === 0 || !input[0] || input[0].length === 0) {
      return true;
    }

    const ch0 = input[0];
    const ch1 = input.length >= 2 && input[1] && input[1].length > 0 ? input[1] : null;
    const blockLen = ch0.length;
    const mode = this._channelMode;
    const sr = typeof sampleRate === "number" && sampleRate > 0 ? sampleRate : 48000;
    const blockTimeSec = typeof currentTime === "number" ? currentTime : 0;

    for (let i = 0; i < blockLen; i += 1) {
      if (this._offset === 0) {
        this._frameStartTimeSec = blockTimeSec + i / sr;
      }

      let sample = 0;
      if (mode === "ch2" && ch1 && i < ch1.length) {
        const v = ch1[i];
        sample = Number.isFinite(v) ? v : 0;
      } else if (mode === "mix" && ch1 && i < ch1.length) {
        const v0 = Number.isFinite(ch0[i]) ? ch0[i] : 0;
        const v1 = Number.isFinite(ch1[i]) ? ch1[i] : 0;
        sample = (v0 + v1) * 0.5;
      } else {
        const v0 = ch0[i];
        sample = Number.isFinite(v0) ? v0 : 0;
      }

      this._buffer[this._offset] = sample;
      this._sumSq += sample * sample;
      this._offset += 1;

      if (this._offset >= FRAME_SIZE) {
        const rms = Math.sqrt(this._sumSq / FRAME_SIZE);
        const frameCopy = new Float32Array(this._buffer);
        this.port.postMessage(
          {
            type: "frame",
            samples: frameCopy,
            rms,
            timeSec: this._frameStartTimeSec,
          },
          [frameCopy.buffer]
        );
        this._offset = 0;
        this._sumSq = 0;
      }
    }

    return true;
  }
}

if (typeof registerProcessor === "function") {
  registerProcessor("guitar-capture-processor", GuitarCaptureProcessor);
}
