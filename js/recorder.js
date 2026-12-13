/**
 * Browser-local PCM audio recorder, 16-bit mono WAV encoder, and IndexedDB storage.
 * Vanilla ES module (zero dependencies) designed to work with Web Audio PCM frames
 * across desktop Chrome/Edge/Firefox and mobile/iPadOS Safari.
 */

export const DEFAULT_TARGET_SAMPLE_RATE = 22050;
export const DEFAULT_MAX_RECORDING_SEC = 180;
export const MIN_RECORDING_SEC = 0.25;
export const MAX_STORED_RECORDINGS = 15;
export const RECORDINGS_DB_NAME = "guitar_practice_recordings_v1";
export const RECORDINGS_STORE_NAME = "recordings";

/**
 * Downsample mono Float32 PCM using box-filter averaging when inputRate > targetRate.
 * @param {Float32Array} samples
 * @param {number} inputRate
 * @param {number} [targetRate=DEFAULT_TARGET_SAMPLE_RATE]
 * @returns {{ samples: Float32Array, sampleRate: number }}
 */
export function downsampleMono(samples, inputRate, targetRate = DEFAULT_TARGET_SAMPLE_RATE) {
  const safeInputRate = Number.isFinite(inputRate) && inputRate > 0 ? Math.round(inputRate) : 48000;
  const safeTargetRate =
    Number.isFinite(targetRate) && targetRate > 0
      ? Math.round(targetRate)
      : DEFAULT_TARGET_SAMPLE_RATE;

  if (!samples || samples.length === 0) {
    return {
      samples: new Float32Array(0),
      sampleRate: Math.min(safeInputRate, safeTargetRate),
    };
  }

  if (safeInputRate <= safeTargetRate) {
    return {
      samples: new Float32Array(samples),
      sampleRate: safeInputRate,
    };
  }

  const ratio = safeInputRate / safeTargetRate;
  const outLength = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(outLength);

  for (let i = 0; i < outLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j += 1) {
      const v = samples[j];
      sum += Number.isFinite(v) ? v : 0;
    }
    out[i] = sum / (end - start);
  }

  return {
    samples: out,
    sampleRate: safeTargetRate,
  };
}

/**
 * Encode mono Float32 PCM samples into a 16-bit signed PCM RIFF/WAVE Uint8Array.
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @returns {Uint8Array}
 */
export function encodeWavPcm16(samples, sampleRate) {
  const safeRate = Number.isFinite(sampleRate) && sampleRate > 0 ? Math.round(sampleRate) : 22050;
  const count = samples ? samples.length : 0;
  const numChannels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = safeRate * blockAlign;
  const dataSize = count * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, "WAVE");

  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, safeRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);

  writeAscii(view, 36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < count; i += 1) {
    const raw = samples[i];
    const clamped = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0;
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(offset, Math.max(-32768, Math.min(32767, int16)), true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

function writeAscii(view, offset, str) {
  for (let i = 0; i < str.length; i += 1) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

/**
 * Create a bounded-memory mono PCM recorder that produces a compact 16-bit WAV on finish().
 * @param {{
 *   sampleRate?: number,
 *   maxDurationSec?: number,
 *   targetSampleRate?: number,
 *   minDurationSec?: number,
 * }} [options]
 */
export function createPcmRecorder({
  sampleRate = 48000,
  maxDurationSec = DEFAULT_MAX_RECORDING_SEC,
  targetSampleRate = DEFAULT_TARGET_SAMPLE_RATE,
  minDurationSec = MIN_RECORDING_SEC,
} = {}) {
  const safeInputRate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
  const safeMaxSec =
    Number.isFinite(maxDurationSec) && maxDurationSec > 0
      ? maxDurationSec
      : DEFAULT_MAX_RECORDING_SEC;
  const safeMinSec =
    Number.isFinite(minDurationSec) && minDurationSec >= 0 ? minDurationSec : MIN_RECORDING_SEC;
  const maxSamples = Math.max(1, Math.floor(safeInputRate * safeMaxSec));

  let chunks = [];
  let totalSamples = 0;
  let peak = 0;
  let reachedLimit = false;

  return {
    /**
     * Append a Float32Array PCM frame (copied internally).
     * @param {Float32Array} samples
     * @returns {{ totalSamples: number, durationSec: number, reachedLimit: boolean }}
     */
    push(samples) {
      if (!samples || samples.length === 0 || reachedLimit) {
        return {
          totalSamples,
          durationSec: totalSamples / safeInputRate,
          reachedLimit,
        };
      }

      const remaining = maxSamples - totalSamples;
      if (remaining <= 0) {
        reachedLimit = true;
        return {
          totalSamples,
          durationSec: totalSamples / safeInputRate,
          reachedLimit,
        };
      }

      const takeCount = Math.min(samples.length, remaining);
      const copy = new Float32Array(takeCount);
      for (let i = 0; i < takeCount; i += 1) {
        const v = Number.isFinite(samples[i]) ? samples[i] : 0;
        copy[i] = v;
        const abs = Math.abs(v);
        if (abs > peak) {
          peak = abs;
        }
      }

      chunks.push(copy);
      totalSamples += takeCount;
      if (totalSamples >= maxSamples) {
        reachedLimit = true;
      }

      return {
        totalSamples,
        durationSec: totalSamples / safeInputRate,
        reachedLimit,
      };
    },

    getDurationSec() {
      return totalSamples / safeInputRate;
    },

    isLimitReached() {
      return reachedLimit;
    },

    /**
     * Finalize capture, downsample, and encode to 16-bit mono WAV.
     * Returns null when duration is below minDurationSec.
     */
    finish() {
      const durationSec = totalSamples / safeInputRate;
      if (totalSamples === 0 || durationSec < safeMinSec) {
        return null;
      }

      const merged = new Float32Array(totalSamples);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }

      const down = downsampleMono(merged, safeInputRate, targetSampleRate);
      const wavBytes = encodeWavPcm16(down.samples, down.sampleRate);
      const truncated = reachedLimit;

      chunks = [];
      totalSamples = 0;

      return {
        wavBytes,
        durationSec: Math.round(durationSec * 10) / 10,
        sampleRate: down.sampleRate,
        peak: Math.round(peak * 1000) / 1000,
        truncated,
        sizeBytes: wavBytes.byteLength,
      };
    },

    reset() {
      chunks = [];
      totalSamples = 0;
      peak = 0;
      reachedLimit = false;
    },
  };
}

/**
 * Sort recordings newest-first and partition into kept items and pruned IDs.
 * @template {{ id: string, createdAt?: string }} T
 * @param {T[]} records
 * @param {number} [maxCount=MAX_STORED_RECORDINGS]
 * @returns {{ kept: T[], removedIds: string[] }}
 */
export function pruneRecordingList(records, maxCount = MAX_STORED_RECORDINGS) {
  const safeMax = Number.isFinite(maxCount) && maxCount >= 0 ? Math.floor(maxCount) : MAX_STORED_RECORDINGS;
  const list = Array.isArray(records) ? [...records] : [];
  list.sort((a, b) => {
    const timeA = Date.parse(a?.createdAt || "") || 0;
    const timeB = Date.parse(b?.createdAt || "") || 0;
    if (timeB !== timeA) {
      return timeB - timeA;
    }
    return String(b?.id || "").localeCompare(String(a?.id || ""));
  });

  const kept = list.slice(0, safeMax);
  const removedIds = list.slice(safeMax).map((r) => r.id).filter(Boolean);
  return { kept, removedIds };
}

/**
 * Format duration in seconds into M:SS (e.g., 75 -> "1:15").
 * @param {number} seconds
 * @returns {string}
 */
export function formatRecordingDuration(seconds) {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

/**
 * Format byte counts into human-readable labels (B / KB / MB).
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (safe < 1024) {
    return `${Math.round(safe)} B`;
  }
  if (safe < 1024 * 1024) {
    return `${Math.round(safe / 1024)} KB`;
  }
  return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Build a safe download filename ending in .wav.
 * @param {string} title
 * @param {string} [createdAt]
 * @returns {string}
 */
export function buildRecordingFilename(title, createdAt = "") {
  const d = createdAt ? new Date(createdAt) : new Date();
  const stamp = Number.isNaN(d.getTime())
    ? "take"
    : `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(
        d.getDate()
      ).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(
        d.getMinutes()
      ).padStart(2, "0")}`;

  const cleaned = String(title || "guitar")
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, " ")
    .replace(/\s+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

  return `guitar-${stamp}-${cleaned || "recording"}.wav`;
}

/**
 * Normalize a WAV byte source into a standalone ArrayBuffer for safe IndexedDB persistence.
 * @param {ArrayBuffer|Uint8Array} source
 * @returns {ArrayBuffer}
 */
function toStandaloneArrayBuffer(source) {
  if (source instanceof ArrayBuffer) {
    return source.slice(0);
  }
  if (ArrayBuffer.isView(source)) {
    return source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength);
  }
  return new ArrayBuffer(0);
}

/**
 * Create a browser-local recording store backed by IndexedDB with automatic in-memory fallback.
 * @param {{
 *   dbName?: string,
 *   storeName?: string,
 *   maxRecordings?: number,
 *   indexedDBImpl?: IDBFactory|null,
 * }} [options]
 */
export function createRecordingStore({
  dbName = RECORDINGS_DB_NAME,
  storeName = RECORDINGS_STORE_NAME,
  maxRecordings = MAX_STORED_RECORDINGS,
  indexedDBImpl = typeof globalThis !== "undefined" ? globalThis.indexedDB : null,
} = {}) {
  let dbPromise = null;
  let memoryRecords = [];
  let memoryFallback = !indexedDBImpl;
  let storageType = memoryFallback ? "memory" : "indexeddb";

  function switchToMemoryFallback(seedRecords = null) {
    memoryFallback = true;
    storageType = "memory";
    const pendingDb = dbPromise;
    dbPromise = null;
    if (pendingDb) {
      pendingDb
        .then((db) => {
          if (db && typeof db.close === "function") {
            db.close();
          }
        })
        .catch(() => {});
    }
    if (Array.isArray(seedRecords) && seedRecords.length > 0) {
      const byId = new Map();
      for (const rec of seedRecords) {
        if (rec && rec.id) {
          byId.set(rec.id, rec);
        }
      }
      for (const rec of memoryRecords) {
        if (rec && rec.id) {
          byId.set(rec.id, rec);
        }
      }
      memoryRecords = pruneRecordingList(Array.from(byId.values()), maxRecordings).kept;
    }
  }

  function openDb() {
    if (!indexedDBImpl || memoryFallback) {
      storageType = "memory";
      return Promise.resolve(null);
    }
    if (dbPromise) {
      return dbPromise;
    }
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDBImpl.open(dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName, { keyPath: "id" });
          }
        };
        req.onsuccess = () => {
          if (memoryFallback) {
            if (req.result && typeof req.result.close === "function") {
              req.result.close();
            }
            resolve(null);
            return;
          }
          storageType = "indexeddb";
          resolve(req.result);
        };
        req.onerror = () => {
          switchToMemoryFallback();
          resolve(null);
        };
        req.onblocked = () => {
          switchToMemoryFallback();
          resolve(null);
        };
      } catch {
        switchToMemoryFallback();
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function idbGetAll(db) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => reject(req.error || new Error("IndexedDB getAll failed"));
    });
  }

  async function idbPut(db, record) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      const store = tx.objectStore(storeName);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("IndexedDB put failed"));
      tx.onabort = () => reject(tx.error || new Error("IndexedDB put aborted"));
    });
  }

  async function idbDeleteIds(db, ids) {
    if (!ids || ids.length === 0) {
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      const store = tx.objectStore(storeName);
      for (const id of ids) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("IndexedDB delete failed"));
    });
  }

  async function idbClear(db) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("IndexedDB clear failed"));
    });
  }

  function normalizeRecord(input) {
    const wavBuffer = toStandaloneArrayBuffer(input.wavBuffer || input.wavBytes);
    return {
      id: String(input.id || `rec-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
      createdAt: String(input.createdAt || new Date().toISOString()),
      title: String(input.title || "ギター録音"),
      source: input.source === "practice" ? "practice" : "free",
      practiceMode: input.practiceMode ?? null,
      bpm: Number.isFinite(input.bpm) ? input.bpm : null,
      score: Number.isFinite(input.score) ? input.score : null,
      durationSec: Number.isFinite(input.durationSec) ? input.durationSec : 0,
      sampleRate: Number.isFinite(input.sampleRate) ? input.sampleRate : DEFAULT_TARGET_SAMPLE_RATE,
      sizeBytes: wavBuffer.byteLength,
      mimeType: "audio/wav",
      wavBuffer,
    };
  }

  return {
    getStorageType() {
      return storageType;
    },

    async list() {
      const db = await openDb();
      if (!db) {
        return pruneRecordingList(memoryRecords, maxRecordings).kept;
      }
      try {
        const all = await idbGetAll(db);
        const { kept, removedIds } = pruneRecordingList(all, maxRecordings);
        if (removedIds.length > 0) {
          await idbDeleteIds(db, removedIds).catch(() => {});
        }
        return kept;
      } catch {
        switchToMemoryFallback();
        return pruneRecordingList(memoryRecords, maxRecordings).kept;
      }
    },

    async save(input) {
      const record = normalizeRecord(input);
      const db = await openDb();
      if (!db) {
        const merged = [record, ...memoryRecords.filter((r) => r.id !== record.id)];
        const { kept, removedIds } = pruneRecordingList(merged, maxRecordings);
        memoryRecords = kept;
        return {
          saved: record,
          prunedIds: removedIds,
          totalCount: memoryRecords.length,
          storageType: "memory",
        };
      }

      let existing = [];
      try {
        existing = await idbGetAll(db);
        const existingWithoutSameId = existing.filter((r) => r.id !== record.id);
        const { kept, removedIds } = pruneRecordingList(
          [record, ...existingWithoutSameId],
          maxRecordings
        );
        if (removedIds.length > 0) {
          await idbDeleteIds(db, removedIds);
        }
        try {
          await idbPut(db, record);
        } catch (putErr) {
          // If quota was exceeded, prune oldest half of remaining existing recordings and retry once
          const removedSet = new Set(removedIds);
          const remainingExisting = existingWithoutSameId.filter((r) => !removedSet.has(r.id));
          if (remainingExisting.length > 0) {
            const oldestFirst = [...remainingExisting].sort(
              (a, b) => (Date.parse(a.createdAt || "") || 0) - (Date.parse(b.createdAt || "") || 0)
            );
            const dropCount = Math.max(1, Math.ceil(oldestFirst.length / 2));
            const extraDropIds = oldestFirst.slice(0, dropCount).map((r) => r.id);
            await idbDeleteIds(db, extraDropIds);
            await idbPut(db, record);
            const refreshed = await idbGetAll(db);
            const prunedIds = Array.from(new Set([...removedIds, ...extraDropIds]));
            return {
              saved: record,
              prunedIds,
              totalCount: refreshed.length,
              storageType: "indexeddb",
            };
          }
          throw putErr;
        }
        return {
          saved: record,
          prunedIds: removedIds,
          totalCount: kept.length,
          storageType: "indexeddb",
        };
      } catch {
        switchToMemoryFallback(existing);
        const merged = [record, ...memoryRecords.filter((r) => r.id !== record.id)];
        const { kept, removedIds } = pruneRecordingList(merged, maxRecordings);
        memoryRecords = kept;
        return {
          saved: record,
          prunedIds: removedIds,
          totalCount: memoryRecords.length,
          storageType: "memory",
        };
      }
    },

    async remove(id) {
      const targetId = String(id || "");
      memoryRecords = memoryRecords.filter((r) => r.id !== targetId);
      const db = await openDb();
      if (!db) {
        return;
      }
      try {
        await idbDeleteIds(db, [targetId]);
      } catch {
        // Ignore IDB errors after memory cleanup
      }
    },

    async clear() {
      memoryRecords = [];
      const db = await openDb();
      if (!db) {
        return;
      }
      try {
        await idbClear(db);
      } catch {
        // Ignore IDB errors after memory cleanup
      }
    },
  };
}
