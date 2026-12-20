import {
  CHORDS,
  DEFAULT_BEGINNER_BPM,
  PRESET_PROGRESSIONS,
  NURSERY_CHORD_SONGS,
  STRUM_PATTERNS,
  STROKE_ONLY_PATTERNS,
  CHROMATIC_PATTERNS,
  NURSERY_TAB_SONGS,
  findChordPreset,
  findStrumPattern,
  buildChromaticTargets,
  buildSingleTabBarTargets,
} from "./music.js";
import {
  computeTimingWindows,
  gradeTiming,
  evaluateSession,
  findWeakestBar,
  generateBuiltInCoach,
} from "./scoring.js";
import { GuitarAudioEngine } from "./audio-engine.js";
import {
  computeHistoryStats,
  buildCalendarMonth,
  getSessionDayKey,
  estimateSessionDurationSec,
  formatPracticeTime,
  formatCompactPracticeTime,
  toLocalDayKey,
  buildHistoryExportPayload,
  parseImportedHistory,
} from "./history-stats.js";
import {
  buildWaitTargets,
  createWaitModeController,
  evaluateMultiNoteTarget,
} from "./wait-mode.js";
import {
  ARPEGGIO_TAB_SONGS,
  MAX_CUSTOM_TABS,
  SAMPLE_ASCII_TAB,
  buildChromaticBarSlots,
  buildTabBarTargetsFromSong,
  findTabSong,
  formatBarsToAsciiTab,
  TAB_STAFF_SCROLL_BAR_WIDTH,
  normalizeBarSlots,
  parseAsciiTab,
  renderTabStaffSvg,
  sanitizeCustomTabList,
  tabNotesToMidis,
} from "./tab-sheet.js";
import { matchTargetNotes, rmsToDbfs, rmsToMeterPercent } from "./dsp.js";
import {
  renderChromaticDiagram,
  renderFretDiagram,
  renderPentatonicBoxDiagram,
  renderTabNotesDiagram,
} from "./diagrams.js";
import {
  PENTATONIC_KEYS,
  PENTATONIC_PATTERNS,
  buildPentatonicSong,
  findPentatonicPattern,
} from "./pentatonic.js";
import {
  buildTargetsForBarCount,
  buildSingleBarTargets,
  buildSingleChromaticBarTargets,
  computeLiveMissDeadlineMs,
} from "./targets.js";
import {
  SUBBEAT_LABELS,
  CHORD_TIPS,
  readStorageJson,
  writeStorageJson,
  clamp,
  clearElement,
  formatOffsetLabel,
  formatTimestamp,
  computeRank,
  describeCoachFallback,
  isStandalonePwa,
  buildMicPermissionHelp,
} from "./ui-helpers.js";
import {
  TUNING_PRESETS,
  getPresetStrings,
  detectPitchYin,
  frequencyToNoteInfo,
  analyzeTuning,
  createTunerSmoother,
} from "./tuner.js";
import {
  fetchHealth,
  fetchHistory,
  fetchPrivateTabs,
  saveSession,
  askAgyCoach,
  createSessionId,
  getSessionTimestamp,
  mergeHistories,
} from "./coach-client.js";
import {
  DEFAULT_MAX_RECORDING_SEC,
  MAX_STORED_RECORDINGS,
  createPcmRecorder,
  createRecordingStore,
  formatRecordingDuration,
  formatBytes,
  buildRecordingFilename,
} from "./recorder.js";

const PREFS_STORAGE_KEY = "guitar_practice_prefs_v1";
const DEVICE_LATENCY_STORAGE_KEY = "guitar_practice_device_latency_v1";
const LOCAL_HISTORY_STORAGE_KEY = "guitar_practice_history_v1";
const CUSTOM_TABS_STORAGE_KEY = "guitar_practice_custom_tabs_v1";
const MAX_LOCAL_HISTORY = 300;
const MAX_VISIBLE_HISTORY_ROWS = 30;

export function normalizeBpm(nextBpm) {
  return clamp(Math.round(Number(nextBpm) || DEFAULT_BEGINNER_BPM), 40, 160);
}

export function unloadAudioElement(audio) {
  if (!audio) return;
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
}

export function teardownContainerAudio(container) {
  if (!container || typeof container.querySelectorAll !== "function") {
    return;
  }
  for (const audio of container.querySelectorAll("audio")) {
    unloadAudioElement(audio);
  }
}

export {
  buildSingleBarTargets,
  buildSingleChromaticBarTargets,
  computeLiveMissDeadlineMs,
};

function initApp() {
  const savedPrefs = readStorageJson(PREFS_STORAGE_KEY, {});
  const deviceLatencies = readStorageJson(DEVICE_LATENCY_STORAGE_KEY, {});
  const savedCustomTabs = sanitizeCustomTabList(
    readStorageJson(CUSTOM_TABS_STORAGE_KEY, []),
    MAX_CUSTOM_TABS
  );

  const initialPreset = PRESET_PROGRESSIONS[0];

  const state = {
    // Practice configuration
    practiceMode: "chord", // "chord" | "stroke" | "chromatic" | "tab"
    progressionId: initialPreset.id,
    progressionName: initialPreset.name,
    chords: [...initialPreset.chords],
    strokeBars: 4,
    chromaticPatternId: CHROMATIC_PATTERNS[0].id,
    chromaticStartFret: 1,
    pentatonicKeyId: PENTATONIC_KEYS[0].id,
    pentatonicPatternId: PENTATONIC_PATTERNS[0].id,
    tabSongId: ARPEGGIO_TAB_SONGS[0].id,
    customTabs: savedCustomTabs,
    privateTabs: [],
    tabStaffBarIndex: 0,
    tabStaffActiveSlot: null,
    tabStaffSlotGrades: new Map(),
    bpm: initialPreset.defaultBpm,
    patternId: STRUM_PATTERNS[2].id, // 8ビート定番A default
    loops: "1", // "1" | "2" | "infinite"
    difficulty: "easy", // "easy" | "normal"

    // Custom editor draft
    draftName: initialPreset.name,
    draftChords: [...initialPreset.chords],

    // Audio settings
    inputMode: savedPrefs.inputMode === "interface" ? "interface" : "mic",
    deviceId: typeof savedPrefs.deviceId === "string" ? savedPrefs.deviceId : "",
    activeDeviceId: null,
    channelMode:
      savedPrefs.channelMode === "ch1" || savedPrefs.channelMode === "ch2"
        ? savedPrefs.channelMode
        : "mix",
    gain: Number.isFinite(savedPrefs.gain) ? clamp(savedPrefs.gain, 0.2, 8.0) : 2.0,
    noiseGate: Number.isFinite(savedPrefs.noiseGate)
      ? clamp(savedPrefs.noiseGate, 0.002, 0.1)
      : 0.01,
    metronomeEnabled: false,
    manualOffsetMs: 0,
    calibratedLatencyMs: null,
    audioReady: false,
    audioInputSeq: 0,
    calibrating: false,

    // Coach & health
    agyAuto: savedPrefs.agyAuto !== undefined ? Boolean(savedPrefs.agyAuto) : true,
    health: { ok: false, agyEnabled: false, agyAvailable: false },
    agyBusy: false,
    agyRequestSeq: 0,
    lastSessionPayload: null,
    lastScorecard: null,
    lastWeakRetry: null,

    // Active run state
    running: false,
    starting: false,
    run: null,
    rafId: null,
    beatFlashTimer: null,

    // Guitar tuner state
    tunerOpen: false,
    tunerListening: false,
    tunerStarting: false,
    tunerOpenedAudio: false,
    tunerPresetId: "standard",
    tunerA4Hz: 440,
    tunerLockedString: null,
    tunerDetectedString: null,
    tunerTunedStrings: new Set(),
    tunerHoldString: null,
    tunerHoldStartMs: 0,
    tunerMuteUntilMs: 0,
    tunerRefClickSeq: 0,

    // Simple recording & playback state
    autoRecordEnabled: savedPrefs.autoRecord !== undefined ? Boolean(savedPrefs.autoRecord) : false,
    showFretboard: savedPrefs.showFretboard !== undefined ? Boolean(savedPrefs.showFretboard) : false,
    waitModeEnabled: Boolean(savedPrefs.waitMode),
    waitModeStyle: savedPrefs.waitModeStyle === "step" ? "step" : "bar-strum",
    practiceRecorder: null,
    practiceRecordingCapturing: false,
    practiceRecordingTimer: null,
    freeRecording: false,
    freeRecordStarting: false,
    freeRecorder: null,
    freeRecordTimer: null,
    recordings: [],
    recordingObjectUrls: [],
    scorecardRecording: null,
    scorecardAudioUrl: null,

    // Practice history & calendar state
    historyItems: [],
    historySourceLabel: "ローカル保存",
    calendarYear: new Date().getFullYear(),
    calendarMonth: new Date().getMonth(),
    calendarSelectedDay: null,
  };

  // DOM References
  const dom = {
    healthPill: document.getElementById("health-pill"),
    openTunerModalBtn: document.getElementById("open-tuner-modal-btn"),
    jumpRecordingsBtn: document.getElementById("jump-recordings-btn"),
    metronomeToggleBtn: document.getElementById("metronome-toggle-btn"),
    metronomeToggleLabel: document.getElementById("metronome-toggle-label"),
    openAudioModalBtn: document.getElementById("open-audio-modal-btn"),
    audioStatusDot: document.getElementById("audio-status-dot"),

    httpsWarningBanner: document.getElementById("https-warning-banner"),
    micMetronomeWarning: document.getElementById("mic-metronome-warning"),
    disableMetronomeFromWarnBtn: document.getElementById("disable-metronome-from-warn-btn"),
    appNoticeBanner: document.getElementById("app-notice-banner"),
    appNoticeText: document.getElementById("app-notice-text"),
    dismissNoticeBtn: document.getElementById("dismiss-notice-btn"),

    practiceModeTabs: Array.from(document.querySelectorAll("[data-practice-mode]")),
    chordProgressionGroup: document.getElementById("chord-progression-group"),
    strokeBarsGroup: document.getElementById("stroke-bars-group"),
    strokeBarsSelect: document.getElementById("stroke-bars-select"),
    chromaticPatternGroup: document.getElementById("chromatic-pattern-group"),
    chromaticPatternSelect: document.getElementById("chromatic-pattern-select"),
    chromaticFretSelect: document.getElementById("chromatic-fret-select"),
    pentatonicControlsGroup: document.getElementById("pentatonic-controls-group"),
    pentatonicKeySelect: document.getElementById("pentatonic-key-select"),
    pentatonicPatternSelect: document.getElementById("pentatonic-pattern-select"),
    tabSongGroup: document.getElementById("tab-song-group"),
    tabSongSelect: document.getElementById("tab-song-select"),
    toggleTabEditorBtn: document.getElementById("toggle-tab-editor-btn"),
    customTabEditor: document.getElementById("custom-tab-editor"),
    customTabName: document.getElementById("custom-tab-name"),
    customTabTextarea: document.getElementById("custom-tab-textarea"),
    customTabStatus: document.getElementById("custom-tab-status"),
    customTabSampleBtn: document.getElementById("custom-tab-sample-btn"),
    customTabCopyBtn: document.getElementById("custom-tab-copy-btn"),
    customTabDeleteBtn: document.getElementById("custom-tab-delete-btn"),
    customTabSaveBtn: document.getElementById("custom-tab-save-btn"),
    patternSelectGroup: document.getElementById("pattern-select-group"),

    progressionSelect: document.getElementById("progression-select"),
    toggleEditorBtn: document.getElementById("toggle-editor-btn"),
    customEditor: document.getElementById("custom-progression-editor"),
    customNameInput: document.getElementById("custom-progression-name"),
    customClearBtn: document.getElementById("custom-clear-btn"),
    customApplyBtn: document.getElementById("custom-apply-btn"),
    customSequenceList: document.getElementById("custom-sequence-list"),
    chordPalette: document.getElementById("chord-palette"),

    bpmSlider: document.getElementById("bpm-slider"),
    bpmNumber: document.getElementById("bpm-number"),
    bpmValueLabel: document.getElementById("bpm-value-label"),
    bpmDecBtn: document.getElementById("bpm-dec-btn"),
    bpmIncBtn: document.getElementById("bpm-inc-btn"),
    patternSelect: document.getElementById("pattern-select"),
    loopSelect: document.getElementById("loop-select"),
    difficultySelect: document.getElementById("difficulty-select"),

    stagePanel: document.querySelector(".stage-panel"),
    beatDots: Array.from(document.querySelectorAll("#beat-dots .beat-dot")),
    barProgressLabel: document.getElementById("bar-progress-label"),
    stageLevelFill: document.getElementById("stage-level-fill"),
    stageGateMarker: document.getElementById("stage-gate-marker"),
    stageLevelDb: document.getElementById("stage-level-db"),
    stageMicTestBtn: document.getElementById("stage-mic-test-btn"),
    inputModeBadge: document.getElementById("input-mode-badge"),

    countInOverlay: document.getElementById("countin-overlay"),
    countInNumber: document.getElementById("countin-number"),
    countInFirstChord: document.getElementById("countin-first-chord"),

    currentChordBarBadge: document.getElementById("current-chord-bar-badge"),
    fretboardToggleBtn: document.getElementById("fretboard-toggle-btn"),
    currentChordName: document.getElementById("current-chord-name"),
    currentChordHint: document.getElementById("current-chord-hint"),
    currentChordDiagram: document.getElementById("current-chord-diagram"),
    nextChordName: document.getElementById("next-chord-name"),
    nextChordDiagram: document.getElementById("next-chord-diagram"),
    afterNextChordName: document.getElementById("after-next-chord-name"),
    progressionStrip: document.getElementById("progression-strip"),

    timelinePatternName: document.getElementById("timeline-pattern-name"),
    timelineBpmBadge: document.getElementById("timeline-bpm-badge"),
    tabStaffWrap: document.getElementById("tab-staff-wrap"),
    tabStaffContainer: document.getElementById("tab-staff-container"),
    timelineTrack: document.getElementById("timeline-track"),
    timelinePlayhead: document.getElementById("timeline-playhead"),
    timelineSlots: document.getElementById("timeline-slots"),

    liveFeedbackBanner: document.getElementById("live-feedback-banner"),
    liveFeedbackBadge: document.getElementById("live-feedback-badge"),
    liveFeedbackText: document.getElementById("live-feedback-text"),
    startStopBtn: document.getElementById("start-stop-btn"),
    waitModeSkipBtn: document.getElementById("wait-mode-skip-btn"),
    waitModeToggleBtn: document.getElementById("wait-mode-toggle-btn"),
    waitModeToggleLabel: document.getElementById("wait-mode-toggle-label"),
    waitModeStyleSelect: document.getElementById("wait-mode-style-select"),
    autoRecordToggleBtn: document.getElementById("auto-record-toggle-btn"),
    autoRecordToggleLabel: document.getElementById("auto-record-toggle-label"),
    stageRecIndicator: document.getElementById("stage-rec-indicator"),
    stageRecTimer: document.getElementById("stage-rec-timer"),

    scorecardSection: document.getElementById("scorecard-section"),
    scorecardSubtitle: document.getElementById("scorecard-subtitle"),
    scorecardRank: document.getElementById("scorecard-rank"),
    scoreRing: document.getElementById("score-ring"),
    scoreOverallValue: document.getElementById("score-overall-value"),
    scoreRhythmValue: document.getElementById("score-rhythm-value"),
    scoreRhythmBar: document.getElementById("score-rhythm-bar"),
    scoreChordValue: document.getElementById("score-chord-value"),
    scoreChordBar: document.getElementById("score-chord-bar"),
    metricAvgOffset: document.getElementById("metric-avg-offset"),
    metricHitMiss: document.getElementById("metric-hit-miss"),
    metricExtraStrums: document.getElementById("metric-extra-strums"),
    barHeatmap: document.getElementById("bar-heatmap"),
    scorecardRecordingBox: document.getElementById("scorecard-recording-box"),
    scorecardRecordingMeta: document.getElementById("scorecard-recording-meta"),
    scorecardRecordingAudio: document.getElementById("scorecard-recording-audio"),
    scorecardRecordingDownloadBtn: document.getElementById("scorecard-recording-download-btn"),
    replayBtn: document.getElementById("replay-btn"),
    drillWeakestBtn: document.getElementById("drill-weakest-btn"),

    recordingsPanel: document.getElementById("recordings-panel"),
    recordingsStorageNote: document.getElementById("recordings-storage-note"),
    freeRecordBtn: document.getElementById("free-record-btn"),
    freeRecordBtnLabel: document.getElementById("free-record-btn-label"),
    clearRecordingsBtn: document.getElementById("clear-recordings-btn"),
    freeRecordStatusBar: document.getElementById("free-record-status-bar"),
    freeRecordBadge: document.getElementById("free-record-badge"),
    freeRecordStatusText: document.getElementById("free-record-status-text"),
    freeRecordTimer: document.getElementById("free-record-timer"),
    recordingsList: document.getElementById("recordings-list"),

    builtinCoachList: document.getElementById("builtin-coach-list"),
    agyCoachBox: document.getElementById("agy-coach-box"),
    agyAutoToggle: document.getElementById("agy-auto-toggle"),
    askAgyBtn: document.getElementById("ask-agy-btn"),
    agyStatusText: document.getElementById("agy-status-text"),
    agyLoading: document.getElementById("agy-loading"),
    agyErrorBox: document.getElementById("agy-error-box"),
    agyThread: document.getElementById("agy-thread"),
    agyFollowupForm: document.getElementById("agy-followup-form"),
    agyQuestionInput: document.getElementById("agy-question-input"),
    agyQuestionSubmit: document.getElementById("agy-question-submit"),
    quickQuestions: document.getElementById("quick-questions"),

    historyList: document.getElementById("history-list"),
    historyStatsBar: document.getElementById("history-stats-bar"),
    historySourceNote: document.getElementById("history-source-note"),
    exportHistoryBtn: document.getElementById("export-history-btn"),
    importHistoryBtn: document.getElementById("import-history-btn"),
    importHistoryInput: document.getElementById("import-history-input"),
    refreshHistoryBtn: document.getElementById("refresh-history-btn"),
    calPrevBtn: document.getElementById("cal-prev-btn"),
    calNextBtn: document.getElementById("cal-next-btn"),
    calTodayBtn: document.getElementById("cal-today-btn"),
    calMonthLabel: document.getElementById("cal-month-label"),
    calMonthSummary: document.getElementById("cal-month-summary"),
    calGrid: document.getElementById("cal-grid"),
    calFilterBar: document.getElementById("cal-filter-bar"),
    calFilterLabel: document.getElementById("cal-filter-label"),
    calClearFilterBtn: document.getElementById("cal-clear-filter-btn"),

    audioModalBackdrop: document.getElementById("audio-modal-backdrop"),
    closeAudioModalBtn: document.getElementById("close-audio-modal-btn"),
    saveCloseAudioModalBtn: document.getElementById("save-close-audio-modal-btn"),
    micPermissionBadge: document.getElementById("mic-permission-badge"),
    requestMicPermissionBtn: document.getElementById("request-mic-permission-btn"),
    micPermissionGuide: document.getElementById("mic-permission-guide"),
    inputModeButtons: Array.from(document.querySelectorAll("[data-input-mode]")),
    inputModeDesc: document.getElementById("input-mode-desc"),
    audioDeviceSelect: document.getElementById("audio-device-select"),
    refreshDevicesBtn: document.getElementById("refresh-devices-btn"),
    channelSettingBlock: document.getElementById("channel-setting-block"),
    channelButtons: Array.from(document.querySelectorAll("[data-channel-mode]")),
    channelModeHint: document.getElementById("channel-mode-hint"),
    gainSlider: document.getElementById("gain-slider"),
    gainValueLabel: document.getElementById("gain-value-label"),
    noiseGateSlider: document.getElementById("noise-gate-slider"),
    noiseGateValueLabel: document.getElementById("noise-gate-value-label"),
    modalLevelFill: document.getElementById("modal-level-fill"),
    modalGateMarker: document.getElementById("modal-gate-marker"),
    modalLevelDb: document.getElementById("modal-level-db"),
    audioDiagText: document.getElementById("audio-diag-text"),
    testInputBtn: document.getElementById("test-input-btn"),
    hwLatencyValue: document.getElementById("hw-latency-value"),
    calibratedLatencyValue: document.getElementById("calibrated-latency-value"),
    effectiveLatencyValue: document.getElementById("effective-latency-value"),
    runCalibrationBtn: document.getElementById("run-calibration-btn"),
    resetCalibrationBtn: document.getElementById("reset-calibration-btn"),
    calibrationStatus: document.getElementById("calibration-status"),
    manualOffsetSlider: document.getElementById("manual-offset-slider"),
    manualOffsetValue: document.getElementById("manual-offset-value"),

    // Tuner modal DOM
    tunerModalBackdrop: document.getElementById("tuner-modal-backdrop"),
    closeTunerModalBtn: document.getElementById("close-tuner-modal-btn"),
    doneTunerModalBtn: document.getElementById("done-tuner-modal-btn"),
    tunerPresetSelect: document.getElementById("tuner-preset-select"),
    tunerA4Select: document.getElementById("tuner-a4-select"),
    tunerDisplayCard: document.getElementById("tuner-display-card"),
    tunerTargetBadge: document.getElementById("tuner-target-badge"),
    tunerFreqReadout: document.getElementById("tuner-freq-readout"),
    tunerNoteName: document.getElementById("tuner-note-name"),
    tunerCentsReadout: document.getElementById("tuner-cents-readout"),
    tunerGaugeNeedle: document.getElementById("tuner-gauge-needle"),
    tunerGuidanceText: document.getElementById("tuner-guidance-text"),
    tunerAutoBtn: document.getElementById("tuner-auto-btn"),
    tunerStringGrid: document.getElementById("tuner-string-grid"),
    tunerPlayRefBtn: document.getElementById("tuner-play-ref-btn"),
    tunerResetChecksBtn: document.getElementById("tuner-reset-checks-btn"),
    tunerOpenAudioBtn: document.getElementById("tuner-open-audio-btn"),
    tunerLevelFill: document.getElementById("tuner-level-fill"),
    tunerLevelDb: document.getElementById("tuner-level-db"),
    tunerDiagText: document.getElementById("tuner-diag-text"),
    tunerListenToggleBtn: document.getElementById("tuner-listen-toggle-btn"),
  };

  // Audio Engine & Recording Store Instances
  const engine = new GuitarAudioEngine({
    inputMode: state.inputMode,
    channelMode: state.channelMode,
    gain: state.gain,
    noiseGate: state.noiseGate,
    onLevel: (rms) => updateLevelMeters(rms),
  });
  state.metronomeEnabled = engine.metronomeEnabled;
  const recordingStore = createRecordingStore({ maxRecordings: MAX_STORED_RECORDINGS });

  function persistPrefs() {
    writeStorageJson(PREFS_STORAGE_KEY, {
      inputMode: state.inputMode,
      deviceId: state.deviceId,
      channelMode: state.channelMode,
      gain: state.gain,
      noiseGate: state.noiseGate,
      agyAuto: state.agyAuto,
      autoRecord: state.autoRecordEnabled,
      showFretboard: state.showFretboard,
      waitMode: state.waitModeEnabled,
      waitModeStyle: state.waitModeStyle,
    });
  }

  function currentDeviceKey() {
    return `${state.inputMode}:${state.deviceId || "default"}`;
  }

  function loadDeviceLatencyForCurrentDevice() {
    const entry = deviceLatencies[currentDeviceKey()] || {};
    state.manualOffsetMs = Number.isFinite(entry.manualOffsetMs)
      ? clamp(Math.round(entry.manualOffsetMs), -150, 150)
      : 0;
    state.calibratedLatencyMs = Number.isFinite(entry.calibratedLatencyMs)
      ? entry.calibratedLatencyMs
      : null;
    engine.setManualOffsetMs(state.manualOffsetMs);
    engine.calibratedLatencyMs = state.calibratedLatencyMs;
    syncLatencyUI();
  }

  function saveDeviceLatencyForCurrentDevice() {
    deviceLatencies[currentDeviceKey()] = {
      manualOffsetMs: state.manualOffsetMs,
      calibratedLatencyMs: state.calibratedLatencyMs,
    };
    writeStorageJson(DEVICE_LATENCY_STORAGE_KEY, deviceLatencies);
  }

  function showNotice(text) {
    dom.appNoticeText.textContent = text;
    dom.appNoticeBanner.hidden = false;
  }

  function hideNotice() {
    dom.appNoticeBanner.hidden = true;
  }

  function isMediaCaptureSupported() {
    return Boolean(
      typeof navigator !== "undefined" &&
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === "function"
    );
  }

  function checkSecureContextAndMediaSupport() {
    const supported = isMediaCaptureSupported();
    dom.httpsWarningBanner.hidden = supported;
    return supported;
  }

  let lastMeterPct = -1;
  let lastDbText = "";
  let lastDiagRefreshMs = 0;

  function formatLevelDbText(rms) {
    if (!state.audioReady) {
      return "OFF";
    }
    const db = rmsToDbfs(rms);
    if (!Number.isFinite(db) || db <= -60) {
      return "無音";
    }
    return `${Math.round(db)} dB`;
  }

  function syncAudioDiagnosticsUI() {
    const diag = engine.getInputDiagnostics();
    let text = "マイク待機中（「マイク確認」または「入力テスト開始」でリアルタイム音量を確認できます）";
    let warn = false;

    if (diag.active) {
      const label = diag.trackLabel || "既定の入力デバイス";
      const backendLabel = diag.captureBackend === "analyser" ? "互換モード" : "AudioWorklet";
      const srLabel = diag.sampleRate ? `${(diag.sampleRate / 1000).toFixed(1)}kHz` : "";
      if (diag.trackMuted || diag.trackReadyState === "ended") {
        text = `⚠ マイクがOS側でミュートまたは切断されています（${label}）`;
        warn = true;
      } else if (diag.contextState === "suspended") {
        text = `⚠ 音声エンジンが一時停止中です（${label}）。ボタンを押し直してください。`;
        warn = true;
      } else if (diag.frameCount === 0) {
        text = `接続中: ${label}（${backendLabel}・入力フレーム待機中...）`;
      } else {
        text = `入力中: ${label}（${backendLabel} / ${srLabel}）`;
      }
    }

    if (dom.audioDiagText) {
      dom.audioDiagText.textContent = text;
      dom.audioDiagText.classList.toggle("is-warn", warn);
    }
    if (dom.tunerDiagText) {
      dom.tunerDiagText.textContent = diag.active
        ? text
        : "計測停止中（「計測を再開」を押すとマイク音量を監視します）";
      dom.tunerDiagText.classList.toggle("is-warn", warn);
    }
  }

  function updateLevelMeters(rms) {
    const pct = state.audioReady ? rmsToMeterPercent(rms, -60) : 0;
    const dbText = formatLevelDbText(rms);
    const isActive = state.audioReady && pct > 0;
    const isHot = state.audioReady && pct >= 85;

    if (pct !== lastMeterPct) {
      lastMeterPct = pct;
      dom.stageLevelFill.style.width = `${pct}%`;
      dom.modalLevelFill.style.width = `${pct}%`;
      if (dom.tunerLevelFill) {
        dom.tunerLevelFill.style.width = `${pct}%`;
      }
    }

    if (dbText !== lastDbText) {
      lastDbText = dbText;
      for (const el of [dom.stageLevelDb, dom.modalLevelDb, dom.tunerLevelDb]) {
        if (!el) continue;
        el.textContent = dbText;
        el.classList.toggle("is-active", isActive && !isHot);
        el.classList.toggle("is-hot", isHot);
      }
    }

    const nowMs = performance.now();
    if (nowMs - lastDiagRefreshMs >= 500) {
      lastDiagRefreshMs = nowMs;
      syncAudioDiagnosticsUI();
    }
  }

  function updateGateMarkers() {
    const pct = clamp(rmsToMeterPercent(state.noiseGate, -60), 2, 95);
    dom.stageGateMarker.style.left = `${pct}%`;
    dom.modalGateMarker.style.left = `${pct}%`;
  }

  function syncMetronomeUI() {
    dom.metronomeToggleBtn.setAttribute("aria-pressed", state.metronomeEnabled ? "true" : "false");
    dom.metronomeToggleLabel.textContent = state.metronomeEnabled
      ? "メトロノーム: ON"
      : "メトロノーム: OFF";
    const showMicWarning = state.metronomeEnabled && state.inputMode === "mic";
    dom.micMetronomeWarning.hidden = !showMicWarning;
  }

  function syncInputModeUI() {
    const isInterface = state.inputMode === "interface";
    dom.inputModeBadge.textContent = isInterface ? "インターフェース入力" : "マイク入力";

    for (const btn of dom.inputModeButtons) {
      const active = btn.dataset.inputMode === state.inputMode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", active ? "true" : "false");
    }

    dom.inputModeDesc.textContent = isInterface
      ? "オーディオインターフェース（ライン入力）ではクリック音の回り込みがないため、メトロノーム音が自動でONになります。"
      : "マイク入力ではスピーカーからのクリック音回り込みを防ぐため、メトロノーム音は自動でOFFになります（画面のビート発光でテンポを確認できます）。";

    dom.channelSettingBlock.classList.toggle("setting-block--highlighted", isInterface);
    dom.channelSettingBlock.classList.toggle("setting-block--dimmed", !isInterface);
    dom.channelModeHint.textContent = isInterface
      ? "ギターを挿している端子に合わせて Ch 1 / Ch 2 を選ぶとノイズが減り判定精度が上がります。"
      : "マイク入力では通常「ミックス」のままで問題ありません。";

    for (const btn of dom.channelButtons) {
      const active = btn.dataset.channelMode === state.channelMode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", active ? "true" : "false");
    }

    syncMetronomeUI();
  }

  function syncLatencyUI() {
    const hwMs = engine.getHardwareLatencyMs();
    dom.hwLatencyValue.textContent = state.audioReady ? `${Math.round(hwMs)} ms` : "-- ms";
    dom.calibratedLatencyValue.textContent =
      state.calibratedLatencyMs !== null ? `${Math.round(state.calibratedLatencyMs)} ms` : "未計測";
    const effective = Math.round(engine.getEffectiveLatencyMs());
    dom.effectiveLatencyValue.textContent = `${effective} ms`;
    dom.manualOffsetSlider.value = String(state.manualOffsetMs);
    dom.manualOffsetValue.textContent = `${state.manualOffsetMs >= 0 ? "+" : ""}${state.manualOffsetMs} ms`;
  }

  function syncAudioControlsUI() {
    dom.gainSlider.value = String(state.gain);
    dom.gainValueLabel.textContent = `${state.gain.toFixed(1)}x`;
    dom.noiseGateSlider.value = String(state.noiseGate);
    const gateDb = rmsToDbfs(state.noiseGate);
    const gateDbStr = Number.isFinite(gateDb) ? `${Math.round(gateDb)} dB` : "-∞ dB";
    dom.noiseGateValueLabel.textContent = `${state.noiseGate.toFixed(3)} (${gateDbStr})`;
    dom.audioStatusDot.classList.toggle("is-live", state.audioReady);
    dom.testInputBtn.textContent = state.audioReady ? "入力テスト停止" : "入力テスト開始";
    if (dom.stageMicTestBtn) {
      dom.stageMicTestBtn.textContent = state.audioReady ? "マイク停止" : "マイク確認";
      dom.stageMicTestBtn.classList.toggle("btn-secondary", state.audioReady);
      dom.stageMicTestBtn.classList.toggle("btn-ghost", !state.audioReady);
    }
    lastMeterPct = -1;
    lastDbText = "";
    updateLevelMeters(state.audioReady ? engine.getInputDiagnostics().lastRms : 0);
    updateGateMarkers();
    syncInputModeUI();
    syncLatencyUI();
    syncAudioDiagnosticsUI();
  }

  async function refreshAudioDevices() {
    const devices = await engine.enumerateAudioInputs();
    clearElement(dom.audioDeviceSelect);

    const defaultOpt = document.createElement("option");
    defaultOpt.value = "";
    defaultOpt.textContent = "既定の入力デバイス";
    dom.audioDeviceSelect.appendChild(defaultOpt);

    const realDevices = devices.filter(
      (dev) => typeof dev.deviceId === "string" && dev.deviceId.trim() !== ""
    );
    realDevices.forEach((dev, index) => {
      const opt = document.createElement("option");
      opt.value = dev.deviceId;
      opt.textContent = dev.label || `オーディオ入力 ${index + 1}`;
      dom.audioDeviceSelect.appendChild(opt);
    });

    const hasSaved =
      state.deviceId !== "" && realDevices.some((d) => d.deviceId === state.deviceId);
    if (realDevices.length > 0 && state.deviceId !== "" && !hasSaved) {
      state.deviceId = "";
      persistPrefs();
      loadDeviceLatencyForCurrentDevice();
    }
    dom.audioDeviceSelect.value = hasSaved ? state.deviceId : "";
  }

  let audioInputPendingPromise = null;

  async function ensureAudioInputStarted({ forceRestart = false, owner = "app" } = {}) {
    state.audioInputSeq += 1;
    const reqSeq = state.audioInputSeq;
    if (owner !== "tuner") {
      state.tunerOpenedAudio = false;
    }

    if (!checkSecureContextAndMediaSupport()) {
      showNotice("HTTPS 接続でないためマイク入力を開始できません。画面上部の案内をご確認ください。");
      return false;
    }

    while (audioInputPendingPromise) {
      await audioInputPendingPromise;
    }

    if (reqSeq !== state.audioInputSeq) {
      return state.audioReady;
    }

    const sameDeviceRunning =
      !forceRestart &&
      state.audioReady &&
      engine.audioContext &&
      engine.audioContext.state !== "closed" &&
      state.activeDeviceId === state.deviceId;

    if (sameDeviceRunning) {
      if (engine.audioContext.state === "suspended") {
        await engine.resumeAudioContext(1500);
      }
      return true;
    }

    const startTask = (async () => {
      try {
        const desiredMetronome = state.metronomeEnabled;
        await engine.startInput({
          deviceId: state.deviceId || undefined,
          inputMode: state.inputMode,
          channelMode: state.channelMode,
          gain: state.gain,
          noiseGate: state.noiseGate,
        });
        // Keep user's explicit metronome choice when audio initializes
        engine.setMetronomeEnabled(desiredMetronome);
        engine.setManualOffsetMs(state.manualOffsetMs);
        engine.calibratedLatencyMs = state.calibratedLatencyMs;

        state.audioReady = true;
        state.activeDeviceId = state.deviceId;
        await refreshAudioDevices();
        syncAudioControlsUI();
        return reqSeq === state.audioInputSeq ? true : state.audioReady;
      } catch (err) {
        state.audioReady = false;
        state.activeDeviceId = null;
        const isMissingDevice =
          err?.name === "NotFoundError" || err?.name === "OverconstrainedError";
        if (isMissingDevice && state.deviceId !== "") {
          state.deviceId = "";
          persistPrefs();
          loadDeviceLatencyForCurrentDevice();
          dom.audioDeviceSelect.value = "";
        }
        syncAudioControlsUI();
        const msg =
          err?.name === "NotAllowedError"
            ? `マイクへのアクセスが拒否されました。${buildMicPermissionHelp({
                standalone: isStandalonePwa(),
                userAgent: navigator.userAgent,
              })}`
            : isMissingDevice
              ? "選択していたオーディオ入力デバイスが見つからなかったため既定の入力に戻しました。もう一度開始するか、オーディオ設定で別のデバイスを選んでください。"
              : `オーディオ入力を開始できませんでした: ${err?.message || err}`;
        showNotice(msg);
        syncMicPermissionUI();
        return false;
      }
    })();

    audioInputPendingPromise = startTask;
    try {
      return await startTask;
    } finally {
      if (audioInputPendingPromise === startTask) {
        audioInputPendingPromise = null;
      }
    }
  }

  // Progression & Pattern Controls
  function populateSelectors() {
    clearElement(dom.progressionSelect);
    const stdGroup = document.createElement("optgroup");
    stdGroup.label = "定番コード進行";
    for (const preset of PRESET_PROGRESSIONS) {
      const opt = document.createElement("option");
      opt.value = preset.id;
      opt.textContent = `${preset.name}（${preset.chords.join(" - ")}）`;
      stdGroup.appendChild(opt);
    }
    dom.progressionSelect.appendChild(stdGroup);

    const nurseryGroup = document.createElement("optgroup");
    nurseryGroup.label = "童謡コード（著作権切れ）";
    for (const song of NURSERY_CHORD_SONGS) {
      const opt = document.createElement("option");
      opt.value = song.id;
      opt.textContent = `${song.name}（${song.chords.join(" - ")}）`;
      nurseryGroup.appendChild(opt);
    }
    dom.progressionSelect.appendChild(nurseryGroup);

    const privateChordSongs = state.privateTabs.filter(
      (s) => Array.isArray(s.chords) && s.chords.length > 0
    );
    if (privateChordSongs.length > 0) {
      const privateGroup = document.createElement("optgroup");
      privateGroup.label = "🔒 マイ曲（ローカル専用）";
      for (const song of privateChordSongs) {
        const opt = document.createElement("option");
        opt.value = song.id;
        const capoLabel = Number.isFinite(song.capo) && song.capo > 0 ? ` / Capo ${song.capo}F` : "";
        opt.textContent = `${song.name || song.id}${capoLabel}`;
        privateGroup.appendChild(opt);
      }
      dom.progressionSelect.appendChild(privateGroup);
    }

    const customOpt = document.createElement("option");
    customOpt.value = "custom";
    customOpt.textContent = "カスタム進行";
    dom.progressionSelect.appendChild(customOpt);
    dom.progressionSelect.value = state.progressionId;

    clearElement(dom.patternSelect);
    const availablePatterns =
      state.practiceMode === "stroke"
        ? [...STRUM_PATTERNS, ...STROKE_ONLY_PATTERNS]
        : STRUM_PATTERNS;
    for (const pattern of availablePatterns) {
      const opt = document.createElement("option");
      opt.value = pattern.id;
      opt.textContent = `${pattern.name}  [${pattern.label}]`;
      dom.patternSelect.appendChild(opt);
    }
    if (!availablePatterns.some((p) => p.id === state.patternId)) {
      state.patternId = availablePatterns[0].id;
    }
    dom.patternSelect.value = state.patternId;

    if (dom.chromaticPatternSelect) {
      clearElement(dom.chromaticPatternSelect);
      for (const pat of CHROMATIC_PATTERNS) {
        const opt = document.createElement("option");
        opt.value = pat.id;
        opt.textContent = pat.name;
        dom.chromaticPatternSelect.appendChild(opt);
      }
      dom.chromaticPatternSelect.value = state.chromaticPatternId;
    }

    if (dom.pentatonicKeySelect) {
      clearElement(dom.pentatonicKeySelect);
      for (const key of PENTATONIC_KEYS) {
        const opt = document.createElement("option");
        opt.value = key.id;
        opt.textContent = key.name;
        dom.pentatonicKeySelect.appendChild(opt);
      }
      dom.pentatonicKeySelect.value = state.pentatonicKeyId;
    }

    if (dom.pentatonicPatternSelect) {
      clearElement(dom.pentatonicPatternSelect);
      for (const pat of PENTATONIC_PATTERNS) {
        const opt = document.createElement("option");
        opt.value = pat.id;
        opt.textContent = pat.name;
        dom.pentatonicPatternSelect.appendChild(opt);
      }
      dom.pentatonicPatternSelect.value = state.pentatonicPatternId;
    }

    if (dom.tabSongSelect) {
      clearElement(dom.tabSongSelect);

      const arpGroup = document.createElement("optgroup");
      arpGroup.label = "アルペジオ基礎";
      for (const song of ARPEGGIO_TAB_SONGS) {
        const opt = document.createElement("option");
        opt.value = song.id;
        opt.textContent = song.name;
        arpGroup.appendChild(opt);
      }
      dom.tabSongSelect.appendChild(arpGroup);

      const nurseryGroup = document.createElement("optgroup");
      nurseryGroup.label = "童謡・民謡（パブリックドメイン）";
      for (const song of NURSERY_TAB_SONGS) {
        const opt = document.createElement("option");
        opt.value = song.id;
        opt.textContent = song.name;
        nurseryGroup.appendChild(opt);
      }
      dom.tabSongSelect.appendChild(nurseryGroup);

      if (state.customTabs.length > 0) {
        const customGroup = document.createElement("optgroup");
        customGroup.label = "カスタムTAB（保存済み）";
        for (const song of state.customTabs) {
          const opt = document.createElement("option");
          opt.value = song.id;
          opt.textContent = `★ ${song.name}`;
          customGroup.appendChild(opt);
        }
        dom.tabSongSelect.appendChild(customGroup);
      }

      const privateTabSongs = getPrivateTabSongs();
      if (privateTabSongs.length > 0) {
        const privateTabGroup = document.createElement("optgroup");
        privateTabGroup.label = "🔒 マイTAB（ローカル専用）";
        for (const song of privateTabSongs) {
          const opt = document.createElement("option");
          opt.value = song.id;
          const capoLabel = Number.isFinite(song.capo) && song.capo > 0 ? ` / Capo ${song.capo}F` : "";
          opt.textContent = `🔒 ${song.name || song.id}${capoLabel}`;
          privateTabGroup.appendChild(opt);
        }
        dom.tabSongSelect.appendChild(privateTabGroup);
      }

      const resolved = resolveTabSong(state.tabSongId);
      state.tabSongId = resolved.id;
      dom.tabSongSelect.value = state.tabSongId;
      syncCustomTabDeleteButton();
    }

    // Build 16-chord palette
    clearElement(dom.chordPalette);
    for (const chordName of Object.keys(CHORDS)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "palette-btn";
      btn.textContent = chordName;
      btn.addEventListener("click", () => {
        if (state.draftChords.length >= 32) {
          showNotice("カスタム進行は最大32小節まで設定できます。");
          return;
        }
        state.draftChords.push(chordName);
        renderCustomSequenceChips();
      });
      dom.chordPalette.appendChild(btn);
    }
  }

  function updateCustomSelectOptionLabel() {
    const customOpt = dom.progressionSelect.querySelector('option[value="custom"]');
    if (!customOpt) return;
    if (state.progressionId === "custom") {
      customOpt.textContent = `カスタム: ${state.progressionName}（${state.chords.join(" - ")}）`;
    } else {
      customOpt.textContent = "カスタム進行（進行を編集から作成）";
    }
  }

  function renderCustomSequenceChips() {
    clearElement(dom.customSequenceList);
    if (state.draftChords.length === 0) {
      const empty = document.createElement("span");
      empty.className = "helper-text";
      empty.textContent = "下の16コードパレットからコードをタップして追加してください（例: Em → F）。";
      dom.customSequenceList.appendChild(empty);
      return;
    }

    state.draftChords.forEach((chordName, idx) => {
      const chip = document.createElement("span");
      chip.className = "chord-chip";

      const label = document.createElement("span");
      label.textContent = `${idx + 1}. ${chordName}`;
      chip.appendChild(label);

      if (idx > 0) {
        const leftBtn = document.createElement("button");
        leftBtn.type = "button";
        leftBtn.className = "chord-chip__btn";
        leftBtn.setAttribute("aria-label", `${chordName}を左へ移動`);
        leftBtn.textContent = "←";
        leftBtn.addEventListener("click", () => {
          const tmp = state.draftChords[idx - 1];
          state.draftChords[idx - 1] = state.draftChords[idx];
          state.draftChords[idx] = tmp;
          renderCustomSequenceChips();
        });
        chip.appendChild(leftBtn);
      }

      if (idx < state.draftChords.length - 1) {
        const rightBtn = document.createElement("button");
        rightBtn.type = "button";
        rightBtn.className = "chord-chip__btn";
        rightBtn.setAttribute("aria-label", `${chordName}を右へ移動`);
        rightBtn.textContent = "→";
        rightBtn.addEventListener("click", () => {
          const tmp = state.draftChords[idx + 1];
          state.draftChords[idx + 1] = state.draftChords[idx];
          state.draftChords[idx] = tmp;
          renderCustomSequenceChips();
        });
        chip.appendChild(rightBtn);
      }

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "chord-chip__btn";
      removeBtn.setAttribute("aria-label", `${chordName}を削除`);
      removeBtn.textContent = "✕";
      removeBtn.addEventListener("click", () => {
        state.draftChords.splice(idx, 1);
        renderCustomSequenceChips();
      });
      chip.appendChild(removeBtn);

      dom.customSequenceList.appendChild(chip);
    });
  }

  function setBpm(nextBpm) {
    const parsed = normalizeBpm(nextBpm);
    state.bpm = parsed;
    dom.bpmSlider.value = String(parsed);
    dom.bpmNumber.value = String(parsed);
    dom.bpmValueLabel.textContent = String(parsed);
    dom.timelineBpmBadge.textContent = `${parsed} BPM`;
  }

  function isSingleNoteStaffMode(mode) {
    return mode === "chromatic" || mode === "pentatonic" || mode === "tab";
  }

  function getPrivateTabSongs() {
    return state.privateTabs.filter((s) => Array.isArray(s.bars) && s.bars.length > 0);
  }

  function isPrivateTabSongSelected(songId = state.tabSongId) {
    return getPrivateTabSongs().some((s) => s.id === songId);
  }

  function resolveTabSong(songId = state.tabSongId) {
    return findTabSong(songId, [...getPrivateTabSongs(), ...state.customTabs]);
  }

  function getActiveTabOrPentatonicSong(mode = state.practiceMode) {
    if (mode === "pentatonic") {
      return buildPentatonicSong(state.pentatonicKeyId, state.pentatonicPatternId);
    }
    return resolveTabSong(state.tabSongId);
  }

  // Stage Rendering
  function getBarLabelsForCurrentMode() {
    if (state.practiceMode === "stroke") {
      return Array.from({ length: state.strokeBars }, (_, i) => `ストローク ${i + 1}`);
    }
    if (state.practiceMode === "chromatic") {
      const pat =
        CHROMATIC_PATTERNS.find((p) => p.id === state.chromaticPatternId) ?? CHROMATIC_PATTERNS[0];
      return pat.bars.map(
        (b) => `${b.stringNumber}弦 ${state.chromaticStartFret}〜${state.chromaticStartFret + 3}F`
      );
    }
    if (state.practiceMode === "pentatonic" || state.practiceMode === "tab") {
      const song = getActiveTabOrPentatonicSong(state.practiceMode);
      return song.bars.map((barNotes, idx) => {
        const chordLabel = song.barChords?.[idx];
        if (chordLabel) {
          return `${idx + 1}小節 (${chordLabel})`;
        }
        const slots = normalizeBarSlots(barNotes);
        const firstNotes = slots.find(Boolean);
        const first = firstNotes?.[0];
        return first ? `${idx + 1}小節 (${first[0]}弦${first[1]}F)` : `${idx + 1}小節`;
      });
    }
    return state.chords;
  }

  function persistCustomTabs() {
    writeStorageJson(CUSTOM_TABS_STORAGE_KEY, state.customTabs);
  }

  function syncCustomTabDeleteButton() {
    if (dom.customTabDeleteBtn) {
      const isCustomSelected = state.customTabs.some((t) => t.id === state.tabSongId);
      dom.customTabDeleteBtn.hidden = !isCustomSelected;
    }
    if (dom.customTabCopyBtn) {
      const isPrivateSelected = isPrivateTabSongSelected(state.tabSongId);
      dom.customTabCopyBtn.disabled = isPrivateSelected;
      dom.customTabCopyBtn.title = isPrivateSelected
        ? "ローカル専用のマイTABは貼付欄へコピーできません"
        : "";
    }
  }

  function previewCustomTabDraft() {
    if (!dom.customTabTextarea || !dom.customTabStatus) return;
    const raw = dom.customTabTextarea.value;
    if (!raw.trim()) {
      dom.customTabStatus.textContent =
        "ネットや練習メモの6行TABを貼り付けて「保存して使う」を押すと、そのまま6弦譜面＆待ってあげるモードで練習できます。";
      return;
    }
    const parsed = parseAsciiTab(raw, { name: dom.customTabName?.value || "カスタムTAB" });
    if (parsed.ok) {
      dom.customTabStatus.textContent = `✓ ${parsed.barCount}小節・${parsed.noteCount}音を認識しました（「保存して使う」で練習できます）`;
    } else {
      dom.customTabStatus.textContent = `⚠ ${parsed.error}`;
    }
  }

  function getActiveScrollOffsetRatio(barIndex = state.tabStaffBarIndex) {
    const run = state.run;
    if (!state.running || !run || run.waitMode || !isSingleNoteStaffMode(run.practiceMode)) {
      return null;
    }
    if (run.sessionOriginPerfMs === null || run.barDurationMs <= 0) {
      return null;
    }
    const elapsedMs = Math.max(0, performance.now() - run.sessionOriginPerfMs);
    const elapsedInBarMs = elapsedMs - barIndex * run.barDurationMs;
    return clamp(elapsedInBarMs / run.barDurationMs, 0, 1);
  }

  function renderTabStaffForState(
    barIndex = state.tabStaffBarIndex,
    { activeSlot = state.tabStaffActiveSlot, playheadRatio = null, scrollOffsetRatio = undefined } = {}
  ) {
    if (!dom.tabStaffWrap || !dom.tabStaffContainer || !dom.timelineTrack) return;
    const useStaff = isSingleNoteStaffMode(state.practiceMode);
    dom.tabStaffWrap.hidden = !useStaff;
    dom.timelineTrack.hidden = useStaff;
    if (!useStaff) return;

    state.tabStaffBarIndex = barIndex;
    state.tabStaffActiveSlot = activeSlot;
    const resolvedScrollOffsetRatio =
      scrollOffsetRatio === undefined ? getActiveScrollOffsetRatio(barIndex) : scrollOffsetRatio;

    const finite = state.loops !== "infinite";
    if (state.practiceMode === "tab" || state.practiceMode === "pentatonic") {
      const song = getActiveTabOrPentatonicSong(state.practiceMode);
      const totalBars = finite ? song.bars.length * Number(state.loops) : Infinity;
      const curIdx = barIndex % song.bars.length;
      const nextIdx = (barIndex + 1) % song.bars.length;
      const followIdx = (barIndex + 2) % song.bars.length;
      const hasNext = !finite || barIndex + 1 < totalBars;
      const hasFollowing = !finite || barIndex + 2 < totalBars;

      renderTabStaffSvg(dom.tabStaffContainer, {
        currentBarSlots: normalizeBarSlots(song.bars[curIdx]),
        nextBarSlots: hasNext ? normalizeBarSlots(song.bars[nextIdx]) : null,
        followingBarSlots: hasFollowing ? normalizeBarSlots(song.bars[followIdx]) : null,
        currentBarNumber: barIndex + 1,
        nextBarNumber: hasNext ? barIndex + 2 : null,
        followingBarNumber: hasFollowing ? barIndex + 3 : null,
        currentChordLabel: song.barChords?.[curIdx] || "",
        nextChordLabel: hasNext ? song.barChords?.[nextIdx] || "" : "",
        followingChordLabel: hasFollowing ? song.barChords?.[followIdx] || "" : "",
        activeSlot,
        slotGrades: state.tabStaffSlotGrades,
        playheadRatio,
        scrollOffsetRatio: resolvedScrollOffsetRatio,
      });
      return;
    }

    const pat =
      CHROMATIC_PATTERNS.find((p) => p.id === state.chromaticPatternId) ?? CHROMATIC_PATTERNS[0];
    const totalBars = finite ? pat.bars.length * Number(state.loops) : Infinity;
    const hasNext = !finite || barIndex + 1 < totalBars;
    const hasFollowing = !finite || barIndex + 2 < totalBars;
    const curDef = pat.bars[barIndex % pat.bars.length];
    const nextDef = pat.bars[(barIndex + 1) % pat.bars.length];
    const followDef = pat.bars[(barIndex + 2) % pat.bars.length];

    renderTabStaffSvg(dom.tabStaffContainer, {
      currentBarSlots: buildChromaticBarSlots(state.chromaticPatternId, state.chromaticStartFret, barIndex),
      nextBarSlots: hasNext
        ? buildChromaticBarSlots(state.chromaticPatternId, state.chromaticStartFret, barIndex + 1)
        : null,
      followingBarSlots: hasFollowing
        ? buildChromaticBarSlots(state.chromaticPatternId, state.chromaticStartFret, barIndex + 2)
        : null,
      currentBarNumber: barIndex + 1,
      nextBarNumber: hasNext ? barIndex + 2 : null,
      followingBarNumber: hasFollowing ? barIndex + 3 : null,
      currentChordLabel: `${curDef.stringNumber}弦`,
      nextChordLabel: hasNext ? `${nextDef.stringNumber}弦` : "",
      followingChordLabel: hasFollowing ? `${followDef.stringNumber}弦` : "",
      activeSlot,
      slotGrades: state.tabStaffSlotGrades,
      playheadRatio,
      scrollOffsetRatio: resolvedScrollOffsetRatio,
    });
  }

  function syncPracticeModeUI() {
    for (const tab of dom.practiceModeTabs) {
      const active = tab.dataset.practiceMode === state.practiceMode;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", active ? "true" : "false");
    }
    const isChord = state.practiceMode === "chord";
    const isStroke = state.practiceMode === "stroke";
    const isChromatic = state.practiceMode === "chromatic";
    const isPentatonic = state.practiceMode === "pentatonic";
    const isTab = state.practiceMode === "tab";

    if (dom.chordProgressionGroup) dom.chordProgressionGroup.hidden = !isChord;
    if (dom.strokeBarsGroup) dom.strokeBarsGroup.hidden = !isStroke;
    if (dom.chromaticPatternGroup) dom.chromaticPatternGroup.hidden = !isChromatic;
    if (dom.pentatonicControlsGroup) dom.pentatonicControlsGroup.hidden = !isPentatonic;
    if (dom.tabSongGroup) dom.tabSongGroup.hidden = !isTab;
    if (dom.patternSelectGroup) dom.patternSelectGroup.hidden = isChromatic || isPentatonic || isTab;
    if (!isChord && dom.customEditor) {
      dom.customEditor.hidden = true;
      dom.toggleEditorBtn.setAttribute("aria-expanded", "false");
    }
    if (!isTab && dom.customTabEditor) {
      dom.customTabEditor.hidden = true;
      if (dom.toggleTabEditorBtn) {
        dom.toggleTabEditorBtn.setAttribute("aria-expanded", "false");
      }
    }

    populateSelectors();
    renderTimelineGrid();
    updateChordStageForBar(0);
    syncWaitModeUI();
  }

  function renderProgressionStrip(activeBarIndex = 0) {
    clearElement(dom.progressionStrip);
    const items = getBarLabelsForCurrentMode();
    const len = items.length;
    if (len === 0) return;
    const currentPos = activeBarIndex % len;
    items.forEach((label, idx) => {
      const pill = document.createElement("span");
      pill.className = "prog-pill";
      if (state.running && idx === currentPos) {
        pill.classList.add("is-current");
      } else if (!state.running && idx === 0) {
        pill.classList.add("is-current");
      } else if (state.running && idx < currentPos) {
        pill.classList.add("is-done");
      }
      pill.textContent = `${idx + 1}:${label}`;
      dom.progressionStrip.appendChild(pill);
    });
  }

  function renderTimelineGrid(barIndex = 0) {
    dom.timelineBpmBadge.textContent = `${state.bpm} BPM`;
    clearElement(dom.timelineSlots);
    state.tabStaffSlotGrades.clear();

    if (state.practiceMode === "chromatic") {
      const pat =
        CHROMATIC_PATTERNS.find((p) => p.id === state.chromaticPatternId) ?? CHROMATIC_PATTERNS[0];
      const barDef = pat.bars[barIndex % pat.bars.length];
      dom.timelinePatternName.textContent = `${pat.name}（${barDef.stringNumber}弦・6弦TAB譜面）`;
      renderTabStaffForState(barIndex, { activeSlot: null, playheadRatio: null });
      return;
    }

    if (state.practiceMode === "pentatonic" || state.practiceMode === "tab") {
      const song = getActiveTabOrPentatonicSong(state.practiceMode);
      dom.timelinePatternName.textContent = `${song.name}（6弦TAB譜面）`;
      renderTabStaffForState(barIndex, { activeSlot: null, playheadRatio: null });
      return;
    }

    renderTabStaffForState(barIndex, { activeSlot: null, playheadRatio: null });
    const pattern = findStrumPattern(state.patternId) ?? STRUM_PATTERNS[0];
    dom.timelinePatternName.textContent = `${pattern.name}（${pattern.label}）`;

    for (let slot = 0; slot < 8; slot += 1) {
      const dir = pattern.slots[slot];
      const cell = document.createElement("div");
      cell.className = `timeline-slot ${dir ? "timeline-slot--target" : "timeline-slot--rest"}`;
      cell.dataset.slot = String(slot);

      const subbeat = document.createElement("span");
      subbeat.className = "slot-subbeat";
      subbeat.textContent = SUBBEAT_LABELS[slot];

      const arrow = document.createElement("span");
      arrow.className =
        dir === "D"
          ? "slot-arrow slot-arrow--down"
          : dir === "U"
            ? "slot-arrow slot-arrow--up"
            : "slot-arrow slot-arrow--rest";
      arrow.textContent = dir === "D" ? "↓" : dir === "U" ? "↑" : "・";

      const badge = document.createElement("span");
      badge.className = "slot-badge";
      badge.dataset.slotBadge = String(slot);

      cell.appendChild(subbeat);
      cell.appendChild(arrow);
      cell.appendChild(badge);
      dom.timelineSlots.appendChild(cell);
    }
  }

  function clearTimelineSlotBadges() {
    state.tabStaffSlotGrades.clear();
    const badges = dom.timelineSlots.querySelectorAll("[data-slot-badge]");
    for (const badge of badges) {
      badge.textContent = "";
      badge.className = "slot-badge";
    }
    if (isSingleNoteStaffMode(state.practiceMode)) {
      renderTabStaffForState(state.tabStaffBarIndex, { activeSlot: state.tabStaffActiveSlot });
    }
  }

  function setTimelineSlotBadge(slotInBar, grade) {
    if (isSingleNoteStaffMode(state.practiceMode)) {
      state.tabStaffSlotGrades.set(slotInBar, grade);
      renderTabStaffForState(state.tabStaffBarIndex, { activeSlot: state.tabStaffActiveSlot });
      return;
    }
    const badge = dom.timelineSlots.querySelector(`[data-slot-badge="${slotInBar}"]`);
    if (!badge) return;
    if (grade === "PERFECT") {
      badge.textContent = "PERFECT";
      badge.className = "slot-badge slot-badge--perfect";
    } else if (grade === "GOOD") {
      badge.textContent = "GOOD";
      badge.className = "slot-badge slot-badge--good";
    } else if (grade === "EARLY" || grade === "LATE") {
      badge.textContent = "ズレ";
      badge.className = "slot-badge slot-badge--off";
    } else if (grade === "MISS") {
      badge.textContent = "MISS";
      badge.className = "slot-badge slot-badge--miss";
    }
  }

  function updateChordStageForBar(barIndex) {
    const items = getBarLabelsForCurrentMode();
    const len = items.length;
    if (len === 0) return;

    const finite = state.loops !== "infinite";
    const totalBars = finite ? len * Number(state.loops) : Infinity;

    dom.currentChordBarBadge.textContent = finite
      ? `${barIndex + 1} / ${totalBars} 小節`
      : `${barIndex + 1} 小節目（無限）`;

    if (state.practiceMode === "stroke") {
      const pattern = findStrumPattern(state.patternId) ?? STRUM_PATTERNS[0];
      dom.currentChordName.textContent = "ストローク";
      dom.currentChordHint.textContent = `左手で弦を軽くミュート（または開放弦）にして「${pattern.label}」のリズムに集中しましょう`;
      clearElement(dom.currentChordDiagram);
      dom.nextChordName.textContent = pattern.label;
      clearElement(dom.nextChordDiagram);
      dom.afterNextChordName.textContent = `${state.bpm} BPM`;
      renderProgressionStrip(barIndex);
      return;
    }

    if (state.practiceMode === "chromatic") {
      const pat =
        CHROMATIC_PATTERNS.find((p) => p.id === state.chromaticPatternId) ?? CHROMATIC_PATTERNS[0];
      const barDef = pat.bars[barIndex % pat.bars.length];
      const nextBarDef = pat.bars[(barIndex + 1) % pat.bars.length];
      const fretNumbers = barDef.offsets.map((o) => state.chromaticStartFret + o);
      const hasNext = !finite || barIndex + 1 < totalBars;
      const hasAfter = !finite || barIndex + 2 < totalBars;
      const afterBarDef = pat.bars[(barIndex + 2) % pat.bars.length];

      dom.currentChordName.textContent = `${barDef.stringNumber}弦`;
      dom.currentChordHint.textContent = `${fretNumbers.join(" → ")} フレットを1音ずつ（指を立ててフレット線のすぐ左を押さえる）`;
      renderChromaticDiagram(
        dom.currentChordDiagram,
        barDef.stringNumber,
        state.chromaticStartFret,
        fretNumbers
      );

      dom.nextChordName.textContent = hasNext
        ? `${nextBarDef.stringNumber}弦 (${nextBarDef.offsets.map((o) => state.chromaticStartFret + o).join("-")})`
        : "END";
      clearElement(dom.nextChordDiagram);
      dom.afterNextChordName.textContent = hasAfter
        ? `${afterBarDef.stringNumber}弦`
        : "—";
      renderProgressionStrip(barIndex);
      return;
    }

    if (state.practiceMode === "pentatonic") {
      const song = getActiveTabOrPentatonicSong("pentatonic");
      const pat = findPentatonicPattern(state.pentatonicPatternId);
      const curIdx = barIndex % song.bars.length;
      const nextIdx = (barIndex + 1) % song.bars.length;
      const afterIdx = (barIndex + 2) % song.bars.length;
      const hasNext = !finite || barIndex + 1 < totalBars;
      const hasAfter = !finite || barIndex + 2 < totalBars;
      const curSlots = normalizeBarSlots(song.bars[curIdx]);
      const firstNote = curSlots.find(Boolean)?.[0] ?? null;

      dom.currentChordName.textContent = `${song.keyLabel} ペンタ`;
      dom.currentChordHint.textContent = `${song.barChords?.[curIdx] || ""} — ${pat.description}`;
      renderPentatonicBoxDiagram(dom.currentChordDiagram, song.boxNotes, firstNote);

      dom.nextChordName.textContent = hasNext ? song.barChords?.[nextIdx] || `${nextIdx + 1}小節` : "END";
      clearElement(dom.nextChordDiagram);
      dom.afterNextChordName.textContent = hasAfter
        ? song.barChords?.[afterIdx] || `${afterIdx + 1}小節`
        : "—";
      renderProgressionStrip(barIndex);
      return;
    }

    if (state.practiceMode === "tab") {
      const song = resolveTabSong(state.tabSongId);
      const curIdx = barIndex % song.bars.length;
      const nextIdx = (barIndex + 1) % song.bars.length;
      const afterIdx = (barIndex + 2) % song.bars.length;
      const barSlots = normalizeBarSlots(song.bars[curIdx]);
      const nextSlots = normalizeBarSlots(song.bars[nextIdx]);
      const afterSlots = normalizeBarSlots(song.bars[afterIdx]);
      const formatBarTab = (slots) => {
        const items = [];
        for (const notes of slots) {
          if (!notes) continue;
          items.push(notes.map(([s, f]) => `${s}弦${f}F`).join("+"));
        }
        return items.length > 0 ? items.slice(0, 8).join(" → ") : "休";
      };
      const hasNext = !finite || barIndex + 1 < totalBars;
      const hasAfter = !finite || barIndex + 2 < totalBars;
      const curChord = song.barChords?.[curIdx];
      const nextChord = song.barChords?.[nextIdx];
      const afterChord = song.barChords?.[afterIdx];

      dom.currentChordName.textContent = curChord || song.name.split("（")[0];
      dom.currentChordHint.textContent = `この小節のTAB: ${formatBarTab(barSlots)}`;
      const firstNotes = barSlots.find(Boolean) ?? [[2, 1]];
      if (firstNotes.length > 1) {
        renderTabNotesDiagram(dom.currentChordDiagram, firstNotes);
      } else {
        const firstNote = firstNotes[0];
        const sameStringFrets = [];
        for (const notes of barSlots) {
          if (!notes) continue;
          for (const [s, f] of notes) {
            if (s === firstNote[0] && f >= 1) sameStringFrets.push(f);
          }
        }
        renderChromaticDiagram(
          dom.currentChordDiagram,
          firstNote[0],
          firstNote[1] > 4 ? firstNote[1] - 1 : 1,
          sameStringFrets
        );
      }

      dom.nextChordName.textContent = hasNext ? nextChord || formatBarTab(nextSlots) : "END";
      clearElement(dom.nextChordDiagram);
      dom.afterNextChordName.textContent = hasAfter ? afterChord || formatBarTab(afterSlots) : "—";
      renderProgressionStrip(barIndex);
      return;
    }

    const currentChord = state.chords[barIndex % len];
    const hasNext = !finite || barIndex + 1 < totalBars;
    const hasAfter = !finite || barIndex + 2 < totalBars;
    const nextChord = hasNext ? state.chords[(barIndex + 1) % len] : "END";
    const afterChord = hasAfter ? state.chords[(barIndex + 2) % len] : "—";

    dom.currentChordName.textContent = currentChord;
    dom.currentChordHint.textContent =
      CHORD_TIPS[currentChord] || "リズムに合わせてリラックスしてストロークしましょう";

    renderFretDiagram(dom.currentChordDiagram, currentChord, false);

    dom.nextChordName.textContent = nextChord;
    if (CHORDS[nextChord]) {
      renderFretDiagram(dom.nextChordDiagram, nextChord, true);
    } else {
      clearElement(dom.nextChordDiagram);
    }
    dom.afterNextChordName.textContent = afterChord;

    renderProgressionStrip(barIndex);
  }

  function setLiveFeedback(variant, badgeText, messageText) {
    dom.liveFeedbackBanner.className = `live-feedback live-feedback--${variant}`;
    dom.liveFeedbackBadge.textContent = badgeText;
    dom.liveFeedbackText.textContent = messageText;
  }

  function flashBeatIndicator(beatInBar, isAccent) {
    dom.beatDots.forEach((dot, idx) => {
      dot.classList.remove("is-active", "is-accent");
      if (idx === beatInBar) {
        dot.classList.add(isAccent ? "is-accent" : "is-active");
      }
    });

    dom.stagePanel.classList.remove("is-beat-flash", "is-beat-accent");
    // Trigger visual pulse especially prominent when metronome audio is OFF
    dom.stagePanel.classList.add(isAccent ? "is-beat-accent" : "is-beat-flash");
    if (state.beatFlashTimer) {
      clearTimeout(state.beatFlashTimer);
    }
    state.beatFlashTimer = setTimeout(() => {
      dom.stagePanel.classList.remove("is-beat-flash", "is-beat-accent");
    }, 130);
  }

  function clearBeatIndicators() {
    dom.beatDots.forEach((dot) => dot.classList.remove("is-active", "is-accent"));
    dom.stagePanel.classList.remove("is-beat-flash", "is-beat-accent");
    const slots = dom.timelineSlots.querySelectorAll(".timeline-slot");
    slots.forEach((el) => el.classList.remove("is-current-slot"));
    dom.timelinePlayhead.classList.remove("is-visible");
    dom.timelinePlayhead.style.left = "0%";
  }

  function setControlsDisabled(disabled) {
    for (const tab of dom.practiceModeTabs) {
      tab.disabled = disabled;
    }
    dom.progressionSelect.disabled = disabled;
    dom.toggleEditorBtn.disabled = disabled;
    if (dom.strokeBarsSelect) dom.strokeBarsSelect.disabled = disabled;
    if (dom.chromaticPatternSelect) dom.chromaticPatternSelect.disabled = disabled;
    if (dom.chromaticFretSelect) dom.chromaticFretSelect.disabled = disabled;
    if (dom.pentatonicKeySelect) dom.pentatonicKeySelect.disabled = disabled;
    if (dom.pentatonicPatternSelect) dom.pentatonicPatternSelect.disabled = disabled;
    if (dom.tabSongSelect) dom.tabSongSelect.disabled = disabled;
    if (dom.toggleTabEditorBtn) dom.toggleTabEditorBtn.disabled = disabled;
    dom.bpmSlider.disabled = disabled;
    dom.bpmNumber.disabled = disabled;
    dom.bpmDecBtn.disabled = disabled;
    dom.bpmIncBtn.disabled = disabled;
    dom.patternSelect.disabled = disabled;
    dom.loopSelect.disabled = disabled;
    dom.difficultySelect.disabled = disabled;
    syncWaitModeUI();
  }

  function syncFretboardVisibilityUI() {
    const show = Boolean(state.showFretboard);
    if (dom.currentChordDiagram) {
      dom.currentChordDiagram.hidden = !show;
    }
    if (dom.nextChordDiagram) {
      dom.nextChordDiagram.hidden = !show;
    }
    if (dom.fretboardToggleBtn) {
      dom.fretboardToggleBtn.setAttribute("aria-pressed", show ? "true" : "false");
      dom.fretboardToggleBtn.classList.toggle("is-active", show);
      dom.fretboardToggleBtn.textContent = show ? "指板図: ON" : "指板図: OFF";
    }
  }

  function syncWaitModeUI() {
    if (!dom.waitModeToggleBtn || !dom.waitModeToggleLabel) return;
    const active = state.waitModeEnabled;
    dom.waitModeToggleBtn.disabled = state.running || state.starting;
    dom.waitModeToggleBtn.setAttribute("aria-pressed", active ? "true" : "false");
    dom.waitModeToggleBtn.classList.toggle("is-active", active);
    dom.waitModeToggleLabel.textContent = active
      ? "待ってあげるモード: ON"
      : "待ってあげるモード: OFF";

    if (dom.waitModeStyleSelect) {
      dom.waitModeStyleSelect.hidden = !(active && state.practiceMode === "chord");
      dom.waitModeStyleSelect.disabled = state.running || state.starting;
      dom.waitModeStyleSelect.value = state.waitModeStyle;
    }

    if (dom.waitModeSkipBtn) {
      dom.waitModeSkipBtn.hidden = !(state.running && Boolean(state.run?.waitMode));
    }
  }

  function resetStageToIdle() {
    state.running = false;
    state.run = null;
    cancelPracticeRecording();
    if (!state.tunerOpen) {
      engine.setFrameListener(null);
    }
    if (state.rafId !== null) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    dom.countInOverlay.hidden = true;
    clearBeatIndicators();
    clearTimelineSlotBadges();
    setControlsDisabled(false);
    syncFreeRecordingUI();
    syncWaitModeUI();

    dom.startStopBtn.textContent = "演奏スタート";
    dom.startStopBtn.classList.remove("btn-stop");
    dom.startStopBtn.classList.add("btn-start");
    dom.barProgressLabel.textContent = "待機中";

    updateChordStageForBar(0);
    renderTimelineGrid();
  }

  // Real-time Session Execution
  const CHROMATIC_BUF_SIZE = 4096;
  const chromaticRing = new Float32Array(CHROMATIC_BUF_SIZE);
  let chromaticRingFilled = 0;
  let chromaticSampleRate = 48000;

  const WAIT_BUF_SIZE = 4096;
  const waitRing = new Float32Array(WAIT_BUF_SIZE);
  let waitRingFilled = 0;

  function updateWaitModeStage(run, { sameBarClearedSlot = null } = {}) {
    if (!run || !run.waitController) return;
    const target = run.waitController.getCurrentTarget();
    if (!target) return;

    const progress = run.waitController.getProgress();
    const barChanged = run.waitDisplayedBarIndex !== target.barIndex;
    run.currentBarIndex = target.barIndex;
    run.waitDisplayedBarIndex = target.barIndex;

    if (barChanged) {
      renderTimelineGrid(target.barIndex);
      clearTimelineSlotBadges();
      updateChordStageForBar(target.barIndex);
    } else if (Number.isInteger(sameBarClearedSlot)) {
      setTimelineSlotBadge(sameBarClearedSlot, "PERFECT");
    }

    if (isSingleNoteStaffMode(run.practiceMode)) {
      renderTabStaffForState(target.barIndex, {
        activeSlot: target.slotInBar,
        playheadRatio: null,
      });
    } else {
      const slotEls = dom.timelineSlots.querySelectorAll(".timeline-slot");
      slotEls.forEach((el, idx) => {
        el.classList.toggle("is-current-slot", idx === target.slotInBar);
      });
    }

    if (target.kind === "note") {
      dom.currentChordName.textContent = target.label;
      const stackedNotes =
        Array.isArray(target.notes) && target.notes.length > 1 ? target.notes : null;
      if (stackedNotes) {
        const desc = stackedNotes
          .map(([s, f]) => (f === 0 ? `${s}弦開放(0F)` : `${s}弦${f}F`))
          .join("・");
        dom.currentChordHint.textContent = `${desc} を同時に鳴らすと自動で次へ進みます`;
        renderTabNotesDiagram(dom.currentChordDiagram, stackedNotes);
      } else {
        dom.currentChordHint.textContent =
          target.fret === 0
            ? `${target.stringNumber}弦の開放弦（0フレット）を鳴らすと自動で次へ進みます`
            : `${target.stringNumber}弦 ${target.fret}フレットを鳴らすと自動で次へ進みます`;
        if (run.practiceMode === "pentatonic" && run.tabSong?.boxNotes) {
          renderPentatonicBoxDiagram(dom.currentChordDiagram, run.tabSong.boxNotes, [
            target.stringNumber,
            target.fret,
          ]);
        } else {
          const baseFret = target.fret > 4 ? target.fret - 1 : 1;
          renderChromaticDiagram(
            dom.currentChordDiagram,
            target.stringNumber,
            baseFret,
            target.fret >= 1 ? [target.fret] : []
          );
        }
      }
    } else if (target.kind === "strum") {
      const arrow = target.direction === "U" ? "↑ アップ" : "↓ ダウン";
      if (run.practiceMode === "stroke") {
        dom.currentChordName.textContent = target.direction === "U" ? "↑" : "↓";
        dom.currentChordHint.textContent = `${arrow}（${target.strumIndexInBar}/${target.totalStrumsInBar}）をジャランと弾くと次へ進みます`;
      } else {
        dom.currentChordHint.textContent = `コード「${target.chord}」のまま ${arrow}（${target.strumIndexInBar}/${target.totalStrumsInBar}）を弾きましょう`;
      }
    } else if (target.totalStrumsInBar > 1) {
      const arrow = target.direction === "U" ? "↑ アップ" : "↓ ダウン";
      dom.currentChordHint.textContent = `まず「${target.chord}」を ${arrow} で鳴らしましょう（この小節 ${target.strumIndexInBar}/${target.totalStrumsInBar}）`;
    } else {
      dom.currentChordHint.textContent =
        "このコードがきれいに鳴ると自動で次へ進みます（焦らずゆっくり押さえて OK）";
    }

    dom.barProgressLabel.textContent = progress.totalSteps
      ? `待ってあげるモード: ${progress.currentStepNumber} / ${progress.totalSteps}`
      : `待ってあげるモード: ${progress.currentStepNumber} ステップ目（無限）`;
  }

  function completeWaitModeRun(run, nowMs) {
    if (!run || !run.waitController) return;
    const summary = run.waitController.getSummary(nowMs);
    const recordingData = finishPracticeRecording();
    resetStageToIdle();
    finalizeWaitModeScorecard(run, summary, recordingData);
  }

  function handleWaitModeFrame({ samples, rms, sampleRate }) {
    const run = state.run;
    if (!state.running || !run || !run.waitMode || !run.waitController) {
      return;
    }

    const n = samples.length;
    if (n >= WAIT_BUF_SIZE) {
      waitRing.set(samples.subarray(n - WAIT_BUF_SIZE));
      waitRingFilled = WAIT_BUF_SIZE;
    } else {
      waitRing.copyWithin(0, n);
      waitRing.set(samples, WAIT_BUF_SIZE - n);
      waitRingFilled = Math.min(WAIT_BUF_SIZE, waitRingFilled + n);
    }

    const nowMs = performance.now();
    if (nowMs - run.waitLastEvalMs < 40) {
      return;
    }
    run.waitLastEvalMs = nowMs;

    const evalRes = run.waitController.processAudio({
      samples: waitRingFilled >= 2048 ? waitRing : null,
      sampleRate: sampleRate || 48000,
      rms,
      nowMs,
    });

    if (evalRes.event === "completed") {
      completeWaitModeRun(run, nowMs);
      return;
    }

    if (evalRes.event === "advanced") {
      const doneTarget = evalRes.completedStep?.target;
      const doneLabel = doneTarget?.label || "";
      const nextLabel = evalRes.nextTarget?.label || "";
      const sameBarClearedSlot =
        doneTarget && evalRes.nextTarget && doneTarget.barIndex === evalRes.nextTarget.barIndex
          ? doneTarget.slotInBar
          : null;
      updateWaitModeStage(run, { sameBarClearedSlot });
      setLiveFeedback(
        "ok",
        `OK! ${doneLabel}`,
        `ナイス！次は「${nextLabel}」を弾きましょう`
      );
      return;
    }

    if (evalRes.event === "matching") {
      setLiveFeedback("ok", "確認中...", evalRes.guidance || "いい音です！");
      return;
    }

    if (evalRes.event === "mismatch" && evalRes.guidance) {
      setLiveFeedback("close", `検出: ${evalRes.detectedLabel || "?"}`, evalRes.guidance);
      return;
    }

    if (evalRes.event === "cooldown" && evalRes.guidance) {
      setLiveFeedback("idle", "もう一度", evalRes.guidance);
    }
  }

  function handleChromaticFrame({ samples, sampleRate }) {
    if (!state.running || !isSingleNoteStaffMode(state.run?.practiceMode)) {
      return;
    }
    chromaticSampleRate = sampleRate || 48000;
    const n = samples.length;
    if (n >= CHROMATIC_BUF_SIZE) {
      chromaticRing.set(samples.subarray(n - CHROMATIC_BUF_SIZE));
      chromaticRingFilled = CHROMATIC_BUF_SIZE;
    } else {
      chromaticRing.copyWithin(0, n);
      chromaticRing.set(samples, CHROMATIC_BUF_SIZE - n);
      chromaticRingFilled = Math.min(CHROMATIC_BUF_SIZE, chromaticRingFilled + n);
    }
  }

  function buildBarTargetsForRun(run, barIndex, totalBars) {
    if (run.practiceMode === "chromatic") {
      return buildSingleChromaticBarTargets(
        run.chromaticPatternId,
        run.chromaticStartFret,
        run.bpm,
        barIndex,
        totalBars
      );
    }
    if (run.practiceMode === "tab" || run.practiceMode === "pentatonic") {
      const song = run.tabSong || getActiveTabOrPentatonicSong(run.practiceMode);
      return buildTabBarTargetsFromSong(song, run.bpm, barIndex, totalBars);
    }
    return buildSingleBarTargets(run.chords, run.patternId, run.bpm, barIndex, totalBars);
  }

  function buildTargetsForRunBarCount(run, barCount) {
    const out = [];
    for (let b = 0; b < barCount; b += 1) {
      const barTargets = buildBarTargetsForRun(run, b, barCount);
      for (const t of barTargets) {
        out.push({ ...t, index: out.length });
      }
    }
    return out;
  }

  function getTargetChordForTimeMs(run, timeMs) {
    if (!run) return state.chords[0] ?? null;
    if (run.practiceMode === "stroke") return null;
    const barIndex = Math.max(0, Math.floor((timeMs + 150) / run.barDurationMs));
    const candidateBars = [Math.max(0, barIndex - 1), barIndex, barIndex + 1];
    const effectiveTotalBars = run.infiniteLoop ? Infinity : run.totalBars;
    let bestTarget = null;
    let bestDiff = Infinity;

    for (const b of candidateBars) {
      if (!run.infiniteLoop && b >= run.totalBars) continue;
      const barTargets = buildBarTargetsForRun(run, b, effectiveTotalBars);
      for (const t of barTargets) {
        const diff = Math.abs(timeMs - t.timeMs);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestTarget = t;
        }
      }
    }

    if (bestTarget) {
      return bestTarget.chord;
    }
    return run.chords[barIndex % run.chords.length] ?? null;
  }

  function handleLiveStrum(run, strum) {
    // Find nearest unclaimed slot around current/adjacent bar for live visual badge
    const approxBar = Math.max(0, Math.floor((strum.timeMs + 150) / run.barDurationMs));
    const barsToCheck = [Math.max(0, approxBar - 1), approxBar, approxBar + 1];
    const effectiveTotalBars = run.infiniteLoop ? Infinity : run.totalBars;
    let bestMatch = null;

    for (const b of barsToCheck) {
      if (!run.infiniteLoop && b >= run.totalBars) continue;
      const barTargets = buildBarTargetsForRun(run, b, effectiveTotalBars);
      for (const target of barTargets) {
        const key = `${target.barIndex}:${target.slotInBar}`;
        const existingClaim = run.liveClaimedSlots.get(key);
        if (existingClaim && existingClaim !== "MISS") continue;
        const windows = computeTimingWindows(target.prevGapMs, target.nextGapMs, run.difficulty);
        const offsetMs = strum.timeMs - target.timeMs;
        const absOffset = Math.abs(offsetMs);
        if (absOffset <= windows.maxMs) {
          if (!bestMatch || absOffset < bestMatch.absOffset) {
            bestMatch = { target, key, offsetMs, absOffset, windows };
          }
        }
      }
    }

    let resolvedChordStatus = strum.chordStatus;
    let resolvedDetected = strum.detectedChord || "不明";
    let resolvedTargetLabel =
      bestMatch?.target?.chord || strum.targetChord || run.chords[run.currentBarIndex % run.chords.length];

    if (isSingleNoteStaffMode(run.practiceMode)) {
      const targetNotes = bestMatch?.target?.notes;
      const isMultiNoteTarget = Array.isArray(targetNotes) && targetNotes.length > 1;
      const targetFreq = bestMatch?.target?.targetFreqHz ?? null;
      const minRms = Math.min(0.008, Math.max(0.003, state.noiseGate * 0.35));

      if (isMultiNoteTarget) {
        const targetMidis = tabNotesToMidis(targetNotes);
        const maxTargetMidi = targetMidis.length > 0 ? Math.max(...targetMidis) : 76;
        let bestEval = null;

        if (chromaticRingFilled >= 2048) {
          bestEval = evaluateMultiNoteTarget(chromaticRing, chromaticSampleRate, targetNotes, {
            minRms,
            toleranceCents: 65,
          });
        }
        if (strum.chroma && maxTargetMidi <= 76) {
          const chromaEval = matchTargetNotes(strum.chroma, targetMidis);
          const statusRank = { OK: 2, CLOSE: 1, WRONG: 0 };
          if (
            !bestEval ||
            statusRank[chromaEval.status] > statusRank[bestEval.status] ||
            (statusRank[chromaEval.status] === statusRank[bestEval.status] &&
              chromaEval.targetScore > bestEval.targetScore)
          ) {
            bestEval = {
              status: chromaEval.status,
              detectedLabel: chromaEval.detectedLabel || chromaEval.bestChord || "不明",
              targetScore: chromaEval.targetScore,
            };
          }
        }

        if (bestEval) {
          resolvedChordStatus = bestEval.status;
          resolvedDetected = bestEval.detectedLabel || "不明";
        } else {
          resolvedDetected = "音程不明";
          resolvedChordStatus = "WRONG";
        }
      } else {
        const pitch =
          chromaticRingFilled >= 2048
            ? detectPitchYin(chromaticRing, chromaticSampleRate, { minRms })
            : null;
        if (pitch) {
          const noteInfo = frequencyToNoteInfo(pitch.frequency, 440, false);
          resolvedDetected = noteInfo ? noteInfo.noteName : `${Math.round(pitch.frequency)}Hz`;
          if (targetFreq) {
            const centsDiff = Math.abs(1200 * Math.log2(pitch.frequency / targetFreq));
            if (centsDiff <= 40) {
              resolvedChordStatus = "OK";
            } else if (centsDiff <= 90) {
              resolvedChordStatus = "CLOSE";
            } else {
              resolvedChordStatus = "WRONG";
            }
          } else {
            resolvedChordStatus = null;
          }
        } else {
          resolvedDetected = "音程不明";
          resolvedChordStatus = targetFreq ? "WRONG" : null;
        }
      }
    } else if (run.practiceMode === "stroke") {
      resolvedChordStatus = null;
    }

    run.detectedStrums.push({
      timeMs: strum.timeMs,
      chordStatus: resolvedChordStatus,
      detectedChord: resolvedDetected,
      targetChord: resolvedTargetLabel,
      confidence: strum.confidence,
      chroma: run.practiceMode === "chord" ? strum.chroma : undefined,
    });

    if (!bestMatch) {
      // Ignore rest-slot / acoustic sustain detections in live feedback so beginners aren't distracted
      return;
    }

    const grade = gradeTiming(bestMatch.offsetMs, bestMatch.windows);
    run.liveClaimedSlots.set(bestMatch.key, grade);
    if (bestMatch.target.barIndex === run.currentBarIndex) {
      setTimelineSlotBadge(bestMatch.target.slotInBar, grade);
    }
    const roundedOffset = Math.round(bestMatch.offsetMs);
    let timingLabel;
    if (grade === "PERFECT") {
      timingLabel = "PERFECT";
    } else if (grade === "GOOD") {
      timingLabel = `GOOD (${roundedOffset >= 0 ? "+" : ""}${roundedOffset}ms)`;
    } else if (grade === "EARLY") {
      timingLabel = `早め (${roundedOffset}ms)`;
    } else {
      timingLabel = `遅れ (+${roundedOffset}ms)`;
    }

    if (run.practiceMode === "stroke") {
      const variant = timingLabel === "PERFECT" || timingLabel.startsWith("GOOD") ? "ok" : "close";
      setLiveFeedback(variant, timingLabel, "ナイスストローク！この調子でリズムをキープしましょう");
      return;
    }

    if (isSingleNoteStaffMode(run.practiceMode)) {
      if (resolvedChordStatus === "OK") {
        setLiveFeedback("ok", timingLabel, `${resolvedTargetLabel} 正確な音程です！`);
      } else if (resolvedChordStatus === "CLOSE") {
        setLiveFeedback("close", timingLabel, `おしい音程（目標: ${resolvedTargetLabel} / 検出: ${resolvedDetected}）`);
      } else {
        setLiveFeedback("wrong", timingLabel, `音程違い（目標: ${resolvedTargetLabel} / 検出: ${resolvedDetected}）`);
      }
      return;
    }

    if (resolvedChordStatus === "OK") {
      setLiveFeedback("ok", timingLabel, `${resolvedTargetLabel} きれいに鳴ってます！`);
    } else if (resolvedChordStatus === "CLOSE") {
      setLiveFeedback(
        "close",
        timingLabel,
        `おしい：少し濁りあり（目標: ${resolvedTargetLabel} / 検出: ${resolvedDetected}）`
      );
    } else if (resolvedChordStatus === "WRONG") {
      setLiveFeedback(
        "wrong",
        timingLabel,
        `別コード検出（目標: ${resolvedTargetLabel} / 検出: ${resolvedDetected}）`
      );
    } else {
      setLiveFeedback("idle", timingLabel, `ストローク検出（${resolvedDetected}）`);
    }
  }

  function tickStageAnimation() {
    const run = state.run;
    if (!state.running || !run) {
      state.rafId = null;
      return;
    }

    if (run.sessionOriginPerfMs !== null) {
      const elapsedMs = Math.max(0, performance.now() - run.sessionOriginPerfMs);
      const barIndex = Math.floor(elapsedMs / run.barDurationMs);

      if (run.infiniteLoop || barIndex < run.totalBars) {
        const elapsedInBarMs = elapsedMs - barIndex * run.barDurationMs;
        const ratio = clamp(elapsedInBarMs / run.barDurationMs, 0, 1);
        const pct = ratio * 100;
        const currentSlot = clamp(Math.floor(elapsedInBarMs / run.slotMs), 0, 7);

        if (isSingleNoteStaffMode(run.practiceMode)) {
          if (barIndex === run.currentBarIndex) {
            if (state.tabStaffActiveSlot !== currentSlot) {
              renderTabStaffForState(barIndex, {
                activeSlot: currentSlot,
                scrollOffsetRatio: ratio,
              });
            } else {
              const track = dom.tabStaffContainer?.querySelector(".tab-staff-scroll-track");
              if (track) {
                const barWidth = Number(track.getAttribute("data-bar-width")) || TAB_STAFF_SCROLL_BAR_WIDTH;
                const offsetX = (ratio * barWidth).toFixed(2);
                track.setAttribute("transform", `translate(-${offsetX}, 0)`);
              } else {
                renderTabStaffForState(barIndex, {
                  activeSlot: currentSlot,
                  scrollOffsetRatio: ratio,
                });
              }
            }
          }
        } else {
          dom.timelinePlayhead.classList.add("is-visible");
          dom.timelinePlayhead.style.left = `${pct}%`;

          const slotEls = dom.timelineSlots.querySelectorAll(".timeline-slot");
          slotEls.forEach((el, idx) => {
            el.classList.toggle("is-current-slot", idx === currentSlot);
          });
        }

        // Mark passed target slots in the visible bar as MISS only after chord capture & latency window
        if (barIndex === run.currentBarIndex) {
          const effectiveTotalBars = run.infiniteLoop ? Infinity : run.totalBars;
          const barTargets = buildBarTargetsForRun(run, barIndex, effectiveTotalBars);
          const strumReportDelayMs = engine.getStrumReportDelayMs();
          for (const target of barTargets) {
            const key = `${target.barIndex}:${target.slotInBar}`;
            if (run.liveClaimedSlots.has(key)) continue;
            const windows = computeTimingWindows(
              target.prevGapMs,
              target.nextGapMs,
              run.difficulty
            );
            const missDeadlineMs = computeLiveMissDeadlineMs(
              target.timeMs,
              windows.maxMs,
              strumReportDelayMs
            );
            if (elapsedMs > missDeadlineMs) {
              run.liveClaimedSlots.set(key, "MISS");
              setTimelineSlotBadge(target.slotInBar, "MISS");
            }
          }
        }
      }
    }

    state.rafId = requestAnimationFrame(tickStageAnimation);
  }

  async function startPracticeSession() {
    if (state.running || state.starting || state.calibrating || state.freeRecordStarting) {
      return;
    }
    hideNotice();
    pauseOtherAudioPlayers(null);
    if (state.chords.length === 0) {
      showNotice("コード進行が空です。1つ以上のコードを設定してください。");
      return;
    }
    state.starting = true;
    dom.startStopBtn.disabled = true;
    dom.startStopBtn.textContent = "マイク準備中...";
    syncFreeRecordingUI();

    try {
      if (state.freeRecording) {
        await stopFreeRecording({ save: true });
      }

      const ready = await ensureAudioInputStarted();
      if (!ready) {
        return;
      }

      // Close custom editors if open
      dom.customEditor.hidden = true;
      dom.toggleEditorBtn.setAttribute("aria-expanded", "false");
      if (dom.customTabEditor) {
        dom.customTabEditor.hidden = true;
        if (dom.toggleTabEditorBtn) {
          dom.toggleTabEditorBtn.setAttribute("aria-expanded", "false");
        }
      }
      dom.progressionSelect.value = state.progressionId;

      const infiniteLoop = state.loops === "infinite";
      const loopNum = infiniteLoop ? 1 : Number(state.loops);
      const modeBars = getBarLabelsForCurrentMode();
      const totalBars = infiniteLoop ? modeBars.length : modeBars.length * loopNum;
      const slotMs = 30000 / state.bpm;
      const barDurationMs = 8 * slotMs;
      const chromaticPat =
        CHROMATIC_PATTERNS.find((p) => p.id === state.chromaticPatternId) ?? CHROMATIC_PATTERNS[0];
      const tabSong =
        state.practiceMode === "pentatonic"
          ? buildPentatonicSong(state.pentatonicKeyId, state.pentatonicPatternId)
          : resolveTabSong(state.tabSongId);

      const run = {
        practiceMode: state.practiceMode,
        progressionId:
          state.practiceMode === "chord"
            ? state.progressionId
            : `${state.practiceMode}:${
                state.practiceMode === "chromatic"
                  ? state.chromaticPatternId
                  : state.practiceMode === "tab" || state.practiceMode === "pentatonic"
                    ? tabSong.id
                    : state.patternId
              }`,
        progressionName:
          state.practiceMode === "stroke"
            ? `ストローク集中（${(findStrumPattern(state.patternId) ?? STRUM_PATTERNS[0]).name}）`
            : state.practiceMode === "chromatic"
              ? `${chromaticPat.name} (${state.chromaticStartFret}F〜)`
              : state.practiceMode === "tab" || state.practiceMode === "pentatonic"
                ? tabSong.name
                : state.progressionName,
        chords: [...modeBars],
        chromaticPatternId: state.chromaticPatternId,
        chromaticStartFret: state.chromaticStartFret,
        pentatonicKeyId: state.pentatonicKeyId,
        pentatonicPatternId: state.pentatonicPatternId,
        tabSongId: tabSong.id,
        tabSong,
        bpm: state.bpm,
        patternId: state.patternId,
        loops: state.loops,
        infiniteLoop,
        totalBars,
        difficulty: state.difficulty,
        slotMs,
        barDurationMs,
        currentBarIndex: 0,
        sessionOriginPerfMs: null,
        detectedStrums: [],
        liveClaimedSlots: new Map(),
      };

      state.running = true;
      state.run = run;
      setControlsDisabled(true);
      syncFreeRecordingUI();

      // Wait Mode ("待ってあげるモード"): step-by-step / 1-bar strum practice waiting until target sound is played
      if (state.waitModeEnabled) {
        const waitTargets = buildWaitTargets({
          practiceMode: run.practiceMode,
          chords: run.chords,
          loops: run.loops,
          patternId: run.patternId,
          strokeBars: state.strokeBars,
          waitStyle: state.waitModeStyle,
          chromaticPatternId: run.chromaticPatternId,
          chromaticStartFret: run.chromaticStartFret,
          pentatonicKeyId: run.pentatonicKeyId,
          pentatonicPatternId: run.pentatonicPatternId,
          tabSongId: run.tabSongId,
          tabSong: run.tabSong,
        });
        if (waitTargets.length > 0) {
          run.waitMode = true;
          run.waitStyle = state.waitModeStyle;
          run.waitDisplayedBarIndex = -1;
          run.waitLastEvalMs = 0;
          run.waitController = createWaitModeController({
            targets: waitTargets,
            difficulty: run.difficulty,
            infiniteLoop: run.infiniteLoop,
            noiseGate: state.noiseGate,
            startTimeMs: performance.now(),
          });
          waitRing.fill(0);
          waitRingFilled = 0;

          if (state.autoRecordEnabled) {
            startPracticeRecording();
            state.practiceRecordingCapturing = true;
            updateStageRecordingIndicator();
          }

          syncWaitModeUI();
          dom.startStopBtn.textContent = run.infiniteLoop ? "終了して記録する" : "練習を終了";
          dom.startStopBtn.classList.remove("btn-start");
          dom.startStopBtn.classList.add("btn-stop");
          dom.countInOverlay.hidden = true;

          updateWaitModeStage(run);
          const firstTarget = run.waitController.getCurrentTarget();
          setLiveFeedback(
            "idle",
            "待ってあげるモード",
            `「${firstTarget?.label || ""}」を弾くと自動で次へ進みます（焦らずゆっくり OK）`
          );

          engine.setFrameListener(handleWaitModeFrame);
          return;
        }
      }

      if (state.autoRecordEnabled) {
        startPracticeRecording();
      }

      if (isSingleNoteStaffMode(run.practiceMode)) {
        chromaticRing.fill(0);
        chromaticRingFilled = 0;
        engine.setFrameListener(handleChromaticFrame);
      }

      dom.startStopBtn.textContent = infiniteLoop ? "停止して採点する" : "演奏を停止";
      dom.startStopBtn.classList.remove("btn-start");
      dom.startStopBtn.classList.add("btn-stop");

      renderTimelineGrid(0);
      clearTimelineSlotBadges();
      updateChordStageForBar(0);

      dom.countInNumber.textContent = "4";
      dom.countInFirstChord.textContent =
        run.practiceMode === "stroke"
          ? `パターン: ${(findStrumPattern(run.patternId) ?? STRUM_PATTERNS[0]).label}`
          : run.practiceMode === "chromatic" || run.practiceMode === "pentatonic"
            ? `最初のポジション: ${run.chords[0]}`
            : `最初のコード: ${run.chords[0]}`;
      dom.countInOverlay.hidden = false;
      dom.barProgressLabel.textContent = "カウントイン中...";
      setLiveFeedback("idle", "カウントイン", "4拍カウントのあと1拍目から弾き始めましょう！");

      engine.startSession({
        bpm: run.bpm,
        countInBeats: 4,
        totalBars: run.totalBars,
        infiniteLoop: run.infiniteLoop,
        getTargetChordAtMs: (timeMs) => getTargetChordForTimeMs(run, timeMs),
        onCountIn: ({ remaining, beat }) => {
          if (state.run !== run) return;
          if (remaining === 1 && state.practiceRecorder) {
            state.practiceRecordingCapturing = true;
          }
          dom.countInNumber.textContent = String(remaining);
          flashBeatIndicator((beat - 1) % 4, beat === 1);
        },
        onBeat: ({ beatIndex, barIndex, beatInBar, isAccent, timeMs }) => {
          if (state.run !== run) return;
          if (beatIndex === 0) {
            if (state.practiceRecorder) {
              state.practiceRecordingCapturing = true;
            }
            dom.countInOverlay.hidden = true;
            setLiveFeedback("idle", "演奏中", `${run.chords[0]}`);
          }
          run.sessionOriginPerfMs = performance.now() - timeMs;
          flashBeatIndicator(beatInBar, isAccent);

          if (beatIndex === 0 || barIndex !== run.currentBarIndex) {
            run.currentBarIndex = barIndex;
            if (isSingleNoteStaffMode(run.practiceMode)) {
              renderTimelineGrid(barIndex);
            } else {
              clearTimelineSlotBadges();
            }
            updateChordStageForBar(barIndex);
          }

          dom.barProgressLabel.textContent = run.infiniteLoop
            ? `${barIndex + 1}小節目・${beatInBar + 1}拍目（無限ループ）`
            : `${barIndex + 1} / ${run.totalBars} 小節・${beatInBar + 1}拍目`;
        },
        onStrum: (strum) => {
          if (state.run !== run) return;
          handleLiveStrum(run, strum);
        },
        onComplete: () => {
          if (state.run !== run) return;
          const targets = buildTargetsForRunBarCount(run, run.totalBars);
          const completedStrums = [...run.detectedStrums];
          const recordingData = finishPracticeRecording();
          resetStageToIdle();
          finalizeScorecard(run, targets, completedStrums, run.totalBars, recordingData);
        },
      });

      state.rafId = requestAnimationFrame(tickStageAnimation);
    } finally {
      state.starting = false;
      dom.startStopBtn.disabled = false;
      if (!state.running) {
        dom.startStopBtn.textContent = "演奏スタート";
      }
      syncFreeRecordingUI();
    }
  }

  function stopPracticeSession() {
    const run = state.run;
    engine.stopSession();
    if (!run) {
      resetStageToIdle();
      return;
    }

    if (run.waitMode && run.waitController) {
      const progress = run.waitController.getProgress();
      if (progress.clearedCount + progress.skippedCount >= 1) {
        completeWaitModeRun(run, performance.now());
        return;
      }
      resetStageToIdle();
      setLiveFeedback(
        "idle",
        "停止",
        "待ってあげるモードを終了しました。準備ができたら再度スタートしてください。"
      );
      return;
    }

    if (run.infiniteLoop && run.sessionOriginPerfMs !== null) {
      const elapsedMs = Math.max(0, performance.now() - run.sessionOriginPerfMs);
      const completedBars = Math.floor((elapsedMs + 120) / run.barDurationMs);
      const capturedStrums = [...run.detectedStrums];

      if (completedBars >= 1) {
        const recordingData = finishPracticeRecording();
        resetStageToIdle();
        const cutoffMs = completedBars * run.barDurationMs - 1;
        const filteredStrums = capturedStrums.filter((s) => s.timeMs <= cutoffMs);
        const targets = buildTargetsForRunBarCount(run, completedBars);
        finalizeScorecard(run, targets, filteredStrums, completedBars, recordingData);
        return;
      }

      resetStageToIdle();
      setLiveFeedback(
        "idle",
        "停止",
        "1小節を完了する前に停止したため採点しませんでした。もう一度スタートしてみてください。"
      );
      return;
    }

    resetStageToIdle();
    setLiveFeedback("idle", "停止", "演奏を停止しました。準備ができたら再度スタートしてください。");
  }

  // Scorecard, Built-in Coach, Local agy Coach & History
  function finalizeScorecard(run, targets, detectedStrums, completedBars, recordingData = null) {
    const scorecard = evaluateSession(targets, detectedStrums, run.difficulty, {
      mode: run.practiceMode,
    });
    const pattern = findStrumPattern(run.patternId) ?? STRUM_PATTERNS[0];
    const modeTitle =
      run.practiceMode === "chromatic"
        ? "クロマチック"
        : run.practiceMode === "pentatonic"
          ? "ペンタトニック"
          : run.practiceMode === "tab"
            ? "TAB譜面"
            : pattern.name;

    state.lastScorecard = scorecard;
    dom.scorecardSection.hidden = false;

    const diffLabel = run.difficulty === "easy" ? "やさしめ" : "ふつう";
    dom.scorecardSubtitle.textContent = `${run.progressionName} / ${run.bpm} BPM / ${modeTitle} / ${completedBars}小節（${diffLabel}）`;

    const rank = computeRank(scorecard.overallScore);
    dom.scorecardRank.textContent = rank;
    dom.scoreOverallValue.textContent = String(scorecard.overallScore);
    const angle = clamp(Math.round((scorecard.overallScore / 100) * 360), 0, 360);
    const ringColor =
      scorecard.overallScore >= 80
        ? "#22c55e"
        : scorecard.overallScore >= 60
          ? "#38bdf8"
          : "#f59e0b";
    dom.scoreRing.style.background = `conic-gradient(${ringColor} ${angle}deg, rgba(148, 163, 184, 0.16) ${angle}deg)`;

    dom.scoreRhythmValue.textContent = `${scorecard.rhythmScore}%`;
    dom.scoreRhythmBar.style.width = `${scorecard.rhythmScore}%`;
    if (scorecard.chordScore === null) {
      dom.scoreChordValue.textContent = "対象外（リズム集中）";
      dom.scoreChordBar.style.width = "0%";
    } else {
      dom.scoreChordValue.textContent = `${scorecard.chordScore}%`;
      dom.scoreChordBar.style.width = `${scorecard.chordScore}%`;
    }

    dom.metricAvgOffset.textContent = formatOffsetLabel(
      scorecard.avgOffsetMs,
      scorecard.matchedCount
    );
    dom.metricHitMiss.textContent = `${scorecard.matchedCount}/${scorecard.totalTargets}（MISS ${scorecard.missCount}）`;
    dom.metricExtraStrums.textContent = `${scorecard.extraStrums.length}回`;

    // Per-bar ○△× heatmap
    clearElement(dom.barHeatmap);
    for (const bar of scorecard.bars) {
      const cell = document.createElement("div");
      const cls =
        bar.grade === "○"
          ? "heat-cell--good"
          : bar.grade === "△"
            ? "heat-cell--warn"
            : "heat-cell--bad";
      cell.className = `heat-cell ${cls}`;
      const offsetTitle =
        bar.avgOffsetMs !== null
          ? `平均ズレ: ${bar.avgOffsetMs >= 0 ? "+" : ""}${bar.avgOffsetMs}ms`
          : "ヒットなし";
      cell.title = `${bar.barIndex + 1}小節目 ${bar.chord} / リズム ${bar.rhythmAccuracy}% / コード ${bar.chordAccuracy}% / ${offsetTitle}`;

      const barEl = document.createElement("span");
      barEl.className = "heat-cell__bar";
      barEl.textContent = `${bar.barIndex + 1}小節`;

      const chordEl = document.createElement("span");
      chordEl.className = "heat-cell__chord";
      chordEl.textContent = bar.chord;

      const gradeEl = document.createElement("span");
      gradeEl.className = "heat-cell__grade";
      gradeEl.textContent = bar.grade;

      const scoreEl = document.createElement("span");
      scoreEl.className = "heat-cell__score";
      scoreEl.textContent = `${bar.score}点`;

      cell.appendChild(barEl);
      cell.appendChild(chordEl);
      cell.appendChild(gradeEl);
      cell.appendChild(scoreEl);
      dom.barHeatmap.appendChild(cell);
    }

    // Weakest spot one-click retry button ("あと1回だけここを練習")
    const weakestBar = findWeakestBar(scorecard.bars);
    const retryBpm = Math.max(40, state.bpm - 10);
    if (scorecard.weakestTransition) {
      const wt = scorecard.weakestTransition;
      state.lastWeakRetry = {
        kind: "transition",
        from: wt.from,
        to: wt.to,
        bpm: retryBpm,
        mode: run.practiceMode,
      };
      dom.drillWeakestBtn.hidden = false;
      dom.drillWeakestBtn.textContent = `あと1回だけここを練習（${wt.from} → ${wt.to}・BPM ${retryBpm}）`;
    } else if (weakestBar) {
      state.lastWeakRetry = {
        kind: "bar",
        barIndex: weakestBar.barIndex,
        chord: weakestBar.chord,
        bpm: retryBpm,
        mode: run.practiceMode,
        isWaitMode: false,
      };
      dom.drillWeakestBtn.hidden = false;
      dom.drillWeakestBtn.textContent = `あと1回だけここを練習（${weakestBar.barIndex + 1}小節目 ${weakestBar.chord}・BPM ${retryBpm}）`;
    } else {
      state.lastWeakRetry = null;
      dom.drillWeakestBtn.hidden = true;
    }

    // Instant built-in Japanese advice (0ms wait)
    const builtInTips = generateBuiltInCoach(scorecard, { mode: run.practiceMode });
    clearElement(dom.builtinCoachList);
    for (const tip of builtInTips) {
      const li = document.createElement("li");
      li.textContent = tip;
      dom.builtinCoachList.appendChild(li);
    }

    // Prepare compact session summary payload for /api/history and /api/coach
    const expectedDurationSec = (completedBars * run.barDurationMs) / 1000;
    const actualElapsedSec =
      run.sessionOriginPerfMs !== null
        ? Math.max(0, (performance.now() - run.sessionOriginPerfMs) / 1000)
        : expectedDurationSec;
    const durationSec = Math.max(
      1,
      Math.round(actualElapsedSec > 0 ? actualElapsedSec : expectedDurationSec)
    );
    const sessionPayload = {
      id: createSessionId(),
      timestamp: new Date().toISOString(),
      progressionId: run.progressionId,
      progressionName: run.progressionName,
      chords: run.chords,
      bpm: run.bpm,
      patternId: run.patternId,
      patternName: pattern.name,
      difficulty: run.difficulty,
      loops: run.loops,
      completedBars,
      durationSec,
      inputMode: state.inputMode,
      overallScore: scorecard.overallScore,
      rhythmScore: scorecard.rhythmScore,
      chordScore: scorecard.chordScore,
      avgOffsetMs: scorecard.avgOffsetMs,
      matchedCount: scorecard.matchedCount,
      totalTargets: scorecard.totalTargets,
      missCount: scorecard.missCount,
      extraStrumCount: scorecard.extraStrums.length,
      weakestTransition: scorecard.weakestTransition,
      bars: scorecard.bars.slice(0, 32).map((b) => ({
        barIndex: b.barIndex,
        chord: b.chord,
        score: b.score,
        grade: b.grade,
        rhythmAccuracy: b.rhythmAccuracy,
        chordAccuracy: b.chordAccuracy,
        avgOffsetMs: b.avgOffsetMs,
        missCount: b.missCount,
        extraStrumCount: b.extraStrumCount,
      })),
    };
    state.lastSessionPayload = sessionPayload;

    // Invalidate any in-flight agy request from a previous session and reset coach UI
    state.agyRequestSeq += 1;
    state.agyBusy = false;
    dom.agyLoading.hidden = true;
    dom.askAgyBtn.disabled = false;
    dom.agyQuestionSubmit.disabled = false;
    clearElement(dom.agyThread);
    dom.agyErrorBox.hidden = true;
    dom.agyErrorBox.textContent = "";
    dom.agyStatusText.textContent = "";

    // Persist to localStorage & backend history
    appendLocalHistory(sessionPayload);
    saveSession(sessionPayload).then(() => {
      loadAndRenderHistory();
    });
    renderHistoryItems(getLocalHistory(), "ローカル保存");

    if (recordingData && recordingData.wavBytes) {
      const recEntry = {
        id: `rec-${sessionPayload.id}`,
        createdAt: sessionPayload.timestamp,
        title: `${run.progressionName}（${run.bpm} BPM / ${scorecard.overallScore}点）`,
        source: "practice",
        practiceMode: run.practiceMode,
        bpm: run.bpm,
        score: scorecard.overallScore,
        durationSec: recordingData.durationSec,
        sampleRate: recordingData.sampleRate,
        sizeBytes: recordingData.sizeBytes,
        wavBytes: recordingData.wavBytes,
        truncated: recordingData.truncated,
      };
      renderScorecardRecording(recEntry);
      recordingStore
        .save(recEntry)
        .then(() => loadAndRenderRecordings())
        .catch(() => {
          showNotice("録音のブラウザ保存に失敗しました（この画面上での再生・WAV保存は可能です）。");
        });
    } else {
      clearScorecardRecording();
    }

    setLiveFeedback(
      scorecard.overallScore >= 80 ? "ok" : scorecard.overallScore >= 60 ? "close" : "idle",
      `完了 ${scorecard.overallScore}点`,
      `お疲れさまでした！下のスコアカードとコーチアドバイスを確認しましょう。`
    );

    dom.scorecardSection.scrollIntoView({ behavior: "smooth", block: "start" });

    if (state.agyAuto && state.health.ok && state.health.agyEnabled) {
      requestAgyAdvice("");
    } else if (!state.health.ok) {
      dom.agyStatusText.textContent = "静的Web版（内蔵コーチで動作中）";
    }
  }

  function finalizeWaitModeScorecard(run, summary, recordingData = null) {
    state.lastScorecard = null;
    dom.scorecardSection.hidden = false;

    const diffLabel = run.difficulty === "easy" ? "やさしめ" : "ふつう";
    dom.scorecardSubtitle.textContent = `${run.progressionName} / 待ってあげるモード（${diffLabel}）/ ${summary.clearedCount}クリア・${summary.skippedCount}スキップ`;

    const rank = computeRank(summary.overallScore);
    dom.scorecardRank.textContent = rank;
    dom.scoreOverallValue.textContent = String(summary.overallScore);
    const angle = clamp(Math.round((summary.overallScore / 100) * 360), 0, 360);
    const ringColor =
      summary.overallScore >= 80
        ? "#22c55e"
        : summary.overallScore >= 60
          ? "#38bdf8"
          : "#f59e0b";
    dom.scoreRing.style.background = `conic-gradient(${ringColor} ${angle}deg, rgba(148, 163, 184, 0.16) ${angle}deg)`;

    dom.scoreRhythmValue.textContent = "待ってあげるモード";
    dom.scoreRhythmBar.style.width = `${summary.overallScore}%`;
    dom.scoreChordValue.textContent = `${summary.overallScore}%`;
    dom.scoreChordBar.style.width = `${summary.overallScore}%`;

    dom.metricAvgOffset.textContent =
      summary.clearedCount > 0 ? `平均 ${(summary.avgWaitMs / 1000).toFixed(1)}秒` : "クリアなし";
    dom.metricHitMiss.textContent = `${summary.clearedCount}/${summary.totalCount}（スキップ ${summary.skippedCount}）`;
    dom.metricExtraStrums.textContent = `合計 ${Math.max(1, Math.round(summary.totalElapsedMs / 1000))}秒`;

    clearElement(dom.barHeatmap);
    for (const bar of summary.bars) {
      const cell = document.createElement("div");
      const cls =
        bar.grade === "○"
          ? "heat-cell--good"
          : bar.grade === "△"
            ? "heat-cell--warn"
            : "heat-cell--bad";
      cell.className = `heat-cell ${cls}`;
      const waitTitle =
        bar.avgOffsetMs !== null
          ? `平均 ${(bar.avgOffsetMs / 1000).toFixed(1)}秒`
          : "スキップ";
      cell.title = `${bar.barIndex + 1}小節目 ${bar.chord} / クリア率 ${bar.score}% / ${waitTitle}`;

      const barEl = document.createElement("span");
      barEl.className = "heat-cell__bar";
      barEl.textContent = `${bar.barIndex + 1}小節`;

      const chordEl = document.createElement("span");
      chordEl.className = "heat-cell__chord";
      chordEl.textContent = bar.chord;

      const gradeEl = document.createElement("span");
      gradeEl.className = "heat-cell__grade";
      gradeEl.textContent = bar.grade;

      const scoreEl = document.createElement("span");
      scoreEl.className = "heat-cell__score";
      scoreEl.textContent = waitTitle;

      cell.append(barEl, chordEl, gradeEl, scoreEl);
      dom.barHeatmap.appendChild(cell);
    }

    const weakestWaitBar = findWeakestBar(summary.bars);
    if (weakestWaitBar) {
      state.lastWeakRetry = {
        kind: "bar",
        barIndex: weakestWaitBar.barIndex,
        chord: weakestWaitBar.chord,
        bpm: state.bpm,
        mode: run.practiceMode,
        isWaitMode: true,
      };
      dom.drillWeakestBtn.hidden = false;
      dom.drillWeakestBtn.textContent = `あと1回だけここを練習（${weakestWaitBar.barIndex + 1}小節目・待機モード）`;
    } else {
      state.lastWeakRetry = null;
      dom.drillWeakestBtn.hidden = true;
    }

    clearElement(dom.builtinCoachList);
    for (const tip of summary.advice) {
      const li = document.createElement("li");
      li.textContent = tip;
      dom.builtinCoachList.appendChild(li);
    }

    const waitDurationSec = Math.max(1, Math.round(summary.totalElapsedMs / 1000));
    const waitModeLabel =
      run.practiceMode === "chord" && run.waitStyle === "bar-strum"
        ? "待ってあげるモード（1小節）"
        : "待ってあげるモード";
    const sessionPayload = {
      id: createSessionId(),
      timestamp: new Date().toISOString(),
      progressionId: run.progressionId,
      progressionName: run.progressionName,
      chords: run.chords,
      bpm: run.bpm,
      patternId: run.patternId,
      patternName: waitModeLabel,
      difficulty: run.difficulty,
      loops: run.loops,
      completedBars: summary.bars.length,
      durationSec: waitDurationSec,
      inputMode: state.inputMode,
      waitMode: true,
      overallScore: summary.overallScore,
      rhythmScore: summary.overallScore,
      chordScore: summary.overallScore,
      avgOffsetMs: summary.avgWaitMs,
      matchedCount: summary.clearedCount,
      totalTargets: summary.totalCount,
      missCount: summary.skippedCount,
      extraStrumCount: 0,
      weakestTransition: null,
      bars: summary.bars.slice(0, 32),
    };
    state.lastSessionPayload = sessionPayload;

    state.agyRequestSeq += 1;
    state.agyBusy = false;
    dom.agyLoading.hidden = true;
    dom.askAgyBtn.disabled = false;
    dom.agyQuestionSubmit.disabled = false;
    clearElement(dom.agyThread);
    dom.agyErrorBox.hidden = true;
    dom.agyErrorBox.textContent = "";
    dom.agyStatusText.textContent = "";

    appendLocalHistory(sessionPayload);
    saveSession(sessionPayload).then(() => {
      loadAndRenderHistory();
    });
    renderHistoryItems(getLocalHistory(), "ローカル保存");

    if (recordingData && recordingData.wavBytes) {
      const recEntry = {
        id: `rec-${sessionPayload.id}`,
        createdAt: sessionPayload.timestamp,
        title: `${run.progressionName}（待機モード / ${summary.clearedCount}/${summary.totalCount}クリア）`,
        source: "practice",
        practiceMode: run.practiceMode,
        bpm: null,
        score: summary.overallScore,
        durationSec: recordingData.durationSec,
        sampleRate: recordingData.sampleRate,
        sizeBytes: recordingData.sizeBytes,
        wavBytes: recordingData.wavBytes,
        truncated: recordingData.truncated,
      };
      renderScorecardRecording(recEntry);
      recordingStore
        .save(recEntry)
        .then(() => loadAndRenderRecordings())
        .catch(() => {
          showNotice("録音のブラウザ保存に失敗しました（この画面上での再生・WAV保存は可能です）。");
        });
    } else {
      clearScorecardRecording();
    }

    setLiveFeedback(
      summary.overallScore >= 80 ? "ok" : "idle",
      `完了 ${summary.clearedCount}/${summary.totalCount}`,
      "待ってあげるモードを完了しました！練習カレンダーと履歴に記録されました。"
    );

    dom.scorecardSection.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function appendCoachMessage(role, text) {
    const msg = document.createElement("div");
    msg.className = `agy-message ${role === "user" ? "agy-message--user" : "agy-message--coach"}`;

    const roleEl = document.createElement("span");
    roleEl.className = "agy-message__role";
    roleEl.textContent = role === "user" ? "あなたの質問" : "ローカル agy コーチ";

    const bodyEl = document.createElement("div");
    bodyEl.className = "agy-message__body";

    const paragraphs = String(text || "")
      .replace(/\r\n/g, "\n")
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);

    if (paragraphs.length === 0) {
      const p = document.createElement("p");
      p.textContent = String(text || "");
      bodyEl.appendChild(p);
    } else {
      for (const para of paragraphs) {
        const p = document.createElement("p");
        p.textContent = para;
        bodyEl.appendChild(p);
      }
    }

    msg.appendChild(roleEl);
    msg.appendChild(bodyEl);
    dom.agyThread.appendChild(msg);
  }

  async function requestAgyAdvice(question = "") {
    if (!state.lastSessionPayload) {
      return;
    }

    const trimmedQuestion = typeof question === "string" ? question.trim() : "";
    if (trimmedQuestion) {
      appendCoachMessage("user", trimmedQuestion);
    }

    const reqId = ++state.agyRequestSeq;
    state.agyBusy = true;
    dom.agyLoading.hidden = false;
    dom.agyErrorBox.hidden = true;
    dom.askAgyBtn.disabled = true;
    dom.agyQuestionSubmit.disabled = true;
    dom.agyStatusText.textContent = "分析中...";

    const result = await askAgyCoach(state.lastSessionPayload, trimmedQuestion);
    if (reqId !== state.agyRequestSeq) {
      return;
    }

    state.agyBusy = false;
    dom.agyLoading.hidden = true;
    dom.askAgyBtn.disabled = false;
    dom.agyQuestionSubmit.disabled = false;

    if (result.ok && result.advice) {
      dom.agyStatusText.textContent = "agy からアドバイスを受信しました";
      appendCoachMessage("coach", result.advice);
    } else {
      dom.agyStatusText.textContent = "内蔵コーチでフォールバック中";
      dom.agyErrorBox.textContent = describeCoachFallback(result);
      dom.agyErrorBox.hidden = false;
    }
  }

  // Simple Recording & Playback (Browser-Local IndexedDB)
  function syncAutoRecordUI() {
    if (!dom.autoRecordToggleBtn || !dom.autoRecordToggleLabel) return;
    dom.autoRecordToggleBtn.setAttribute(
      "aria-pressed",
      state.autoRecordEnabled ? "true" : "false"
    );
    dom.autoRecordToggleBtn.classList.toggle("is-active", state.autoRecordEnabled);
    dom.autoRecordToggleLabel.textContent = state.autoRecordEnabled
      ? "演奏を自動録音: ON"
      : "演奏を自動録音: OFF";
  }

  function pauseOtherAudioPlayers(exceptAudio = null) {
    const players = [];
    if (dom.scorecardRecordingAudio) {
      players.push(dom.scorecardRecordingAudio);
    }
    if (dom.recordingsList) {
      players.push(...dom.recordingsList.querySelectorAll("audio"));
    }
    for (const audio of players) {
      if (audio !== exceptAudio && !audio.paused) {
        audio.pause();
      }
    }
  }

  function triggerWavDownload(wavSource, title, createdAt) {
    if (!wavSource) return;
    const blob = new Blob([wavSource], { type: "audio/wav" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = buildRecordingFilename(title, createdAt);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function clearScorecardRecording() {
    unloadAudioElement(dom.scorecardRecordingAudio);
    if (state.scorecardAudioUrl) {
      URL.revokeObjectURL(state.scorecardAudioUrl);
      state.scorecardAudioUrl = null;
    }
    state.scorecardRecording = null;
    if (dom.scorecardRecordingBox) {
      dom.scorecardRecordingBox.hidden = true;
    }
  }

  function renderScorecardRecording(record) {
    if (!dom.scorecardRecordingBox || !dom.scorecardRecordingAudio || !record) return;
    const wavSource = record.wavBuffer || record.wavBytes;
    if (!wavSource) {
      clearScorecardRecording();
      return;
    }
    if (state.scorecardAudioUrl) {
      URL.revokeObjectURL(state.scorecardAudioUrl);
    }
    const blob = new Blob([wavSource], { type: "audio/wav" });
    const url = URL.createObjectURL(blob);
    state.scorecardAudioUrl = url;
    state.scorecardRecording = record;
    dom.scorecardRecordingAudio.src = url;
    if (dom.scorecardRecordingMeta) {
      const durLabel = formatRecordingDuration(record.durationSec);
      const sizeLabel = formatBytes(record.sizeBytes || wavSource.byteLength);
      dom.scorecardRecordingMeta.textContent = record.truncated
        ? `${durLabel}（上限3分で自動停止）・${sizeLabel}`
        : `${durLabel}・${sizeLabel}`;
    }
    dom.scorecardRecordingBox.hidden = false;
  }

  function revokeRecordingListUrls() {
    for (const url of state.recordingObjectUrls) {
      URL.revokeObjectURL(url);
    }
    state.recordingObjectUrls = [];
  }

  function renderRecordingsList(items) {
    if (!dom.recordingsList) return;
    teardownContainerAudio(dom.recordingsList);
    revokeRecordingListUrls();
    clearElement(dom.recordingsList);

    const list = Array.isArray(items) ? items : [];
    state.recordings = list;

    const totalBytes = list.reduce(
      (sum, item) => sum + (Number.isFinite(item.sizeBytes) ? item.sizeBytes : 0),
      0
    );
    if (dom.recordingsStorageNote) {
      const storageLabel =
        recordingStore.getStorageType() === "indexeddb"
          ? "ブラウザ内（IndexedDB）保存"
          : "一時メモリ保存（IndexedDB利用不可）";
      dom.recordingsStorageNote.textContent =
        list.length > 0
          ? `${storageLabel}・${list.length} / ${MAX_STORED_RECORDINGS}件（合計 ${formatBytes(totalBytes)} / サーバー送信なし）`
          : `${storageLabel}（最大${MAX_STORED_RECORDINGS}件・1回最大3分 / サーバー送信なし）`;
    }
    if (dom.clearRecordingsBtn) {
      dom.clearRecordingsBtn.hidden = list.length === 0;
    }

    if (list.length === 0) {
      const empty = document.createElement("div");
      empty.className = "recordings-empty";
      empty.textContent =
        "まだ録音がありません。「演奏スタート」で自動録音するか、上の「フリー録音を開始」を押して弾いてみましょう。";
      dom.recordingsList.appendChild(empty);
      return;
    }

    for (const item of list) {
      const card = document.createElement("article");
      card.className = "recording-item";

      const head = document.createElement("div");
      head.className = "recording-item__head";

      const titleWrap = document.createElement("div");
      titleWrap.className = "recording-item__title-wrap";

      const tag = document.createElement("span");
      tag.className =
        item.source === "free"
          ? "recording-item__tag recording-item__tag--free"
          : "recording-item__tag";
      tag.textContent = item.source === "free" ? "フリー" : "練習";

      const title = document.createElement("span");
      title.className = "recording-item__title";
      title.textContent = item.title || "ギター録音";

      titleWrap.appendChild(tag);
      titleWrap.appendChild(title);

      const meta = document.createElement("div");
      meta.className = "recording-item__meta";
      const timeStr = formatTimestamp(item.createdAt);
      const durStr = formatRecordingDuration(item.durationSec);
      const sizeStr = formatBytes(item.sizeBytes || item.wavBuffer?.byteLength || 0);
      meta.textContent = [timeStr, durStr, sizeStr].filter(Boolean).join(" / ");

      head.appendChild(titleWrap);
      head.appendChild(meta);

      const controls = document.createElement("div");
      controls.className = "recording-item__controls";

      const audio = document.createElement("audio");
      audio.className = "recording-audio";
      audio.controls = true;
      audio.preload = "metadata";
      if (item.wavBuffer) {
        const blob = new Blob([item.wavBuffer], { type: item.mimeType || "audio/wav" });
        const url = URL.createObjectURL(blob);
        state.recordingObjectUrls.push(url);
        audio.src = url;
      }
      audio.addEventListener("play", () => pauseOtherAudioPlayers(audio));

      const downloadBtn = document.createElement("button");
      downloadBtn.type = "button";
      downloadBtn.className = "btn btn-sm btn-ghost";
      downloadBtn.textContent = "WAV保存";
      downloadBtn.addEventListener("click", () => {
        triggerWavDownload(item.wavBuffer, item.title, item.createdAt);
      });

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "btn btn-sm btn-ghost";
      deleteBtn.textContent = "削除";
      deleteBtn.addEventListener("click", async () => {
        await recordingStore.remove(item.id);
        if (state.scorecardRecording?.id === item.id) {
          clearScorecardRecording();
        }
        await loadAndRenderRecordings();
      });

      controls.appendChild(audio);
      controls.appendChild(downloadBtn);
      controls.appendChild(deleteBtn);

      card.appendChild(head);
      card.appendChild(controls);
      dom.recordingsList.appendChild(card);
    }
  }

  async function loadAndRenderRecordings() {
    try {
      const items = await recordingStore.list();
      renderRecordingsList(items);
    } catch {
      renderRecordingsList([]);
    }
  }

  function updateStageRecordingIndicator() {
    if (!dom.stageRecIndicator || !dom.stageRecTimer) return;
    if (!state.practiceRecorder) {
      dom.stageRecIndicator.hidden = true;
      return;
    }
    dom.stageRecIndicator.hidden = false;
    if (state.practiceRecorder.isLimitReached()) {
      dom.stageRecTimer.textContent = `録音上限 (${formatRecordingDuration(DEFAULT_MAX_RECORDING_SEC)})`;
    } else if (!state.practiceRecordingCapturing) {
      dom.stageRecTimer.textContent = "録音待機中";
    } else {
      dom.stageRecTimer.textContent = `録音中 ${formatRecordingDuration(
        state.practiceRecorder.getDurationSec()
      )}`;
    }
  }

  function startPracticeRecording() {
    cancelPracticeRecording();
    const sr = engine.audioContext?.sampleRate || 48000;
    const recorder = createPcmRecorder({
      sampleRate: sr,
      maxDurationSec: DEFAULT_MAX_RECORDING_SEC,
    });
    state.practiceRecorder = recorder;
    state.practiceRecordingCapturing = false;

    engine.setRecordingListener(({ samples }) => {
      if (state.practiceRecorder !== recorder || !state.practiceRecordingCapturing) {
        return;
      }
      recorder.push(samples);
    });

    updateStageRecordingIndicator();
    state.practiceRecordingTimer = setInterval(updateStageRecordingIndicator, 250);
  }

  function finishPracticeRecording() {
    const recorder = state.practiceRecorder;
    if (state.practiceRecordingTimer !== null) {
      clearInterval(state.practiceRecordingTimer);
      state.practiceRecordingTimer = null;
    }
    state.practiceRecorder = null;
    state.practiceRecordingCapturing = false;
    if (!state.freeRecording) {
      engine.setRecordingListener(null);
    }
    updateStageRecordingIndicator();
    if (!recorder) {
      return null;
    }
    return recorder.finish();
  }

  function cancelPracticeRecording() {
    if (state.practiceRecordingTimer !== null) {
      clearInterval(state.practiceRecordingTimer);
      state.practiceRecordingTimer = null;
    }
    if (state.practiceRecorder) {
      state.practiceRecorder.reset();
      state.practiceRecorder = null;
    }
    state.practiceRecordingCapturing = false;
    if (!state.freeRecording) {
      engine.setRecordingListener(null);
    }
    updateStageRecordingIndicator();
  }

  function describeCurrentInputChannelLabel() {
    if (state.inputMode !== "interface") {
      return "マイク入力";
    }
    if (state.channelMode === "ch1") return "IF Ch 1";
    if (state.channelMode === "ch2") return "IF Ch 2";
    return "IF ミックス";
  }

  function syncFreeRecordingUI() {
    if (!dom.freeRecordBtn || !dom.freeRecordBtnLabel) return;
    const busy = state.running || state.starting || state.calibrating || state.freeRecordStarting;
    dom.freeRecordBtn.disabled = !state.freeRecording && busy;
    dom.freeRecordBtn.classList.toggle("is-recording", state.freeRecording);
    dom.freeRecordBtnLabel.textContent = state.freeRecordStarting
      ? "マイク準備中..."
      : state.freeRecording
        ? "録音を停止して保存"
        : "フリー録音を開始";

    if (dom.freeRecordStatusBar) {
      dom.freeRecordStatusBar.classList.toggle("is-recording", state.freeRecording);
    }
    if (dom.freeRecordBadge) {
      dom.freeRecordBadge.textContent = state.freeRecording ? "録音中" : "待機中";
      dom.freeRecordBadge.className = state.freeRecording
        ? "status-pill status-pill--danger"
        : "status-pill status-pill--muted";
    }
    if (dom.freeRecordStatusText) {
      if (state.freeRecording) {
        dom.freeRecordStatusText.textContent = `${describeCurrentInputChannelLabel()} を録音中です。弾き終わったら「録音を停止して保存」を押してください。`;
      } else if (state.running) {
        dom.freeRecordStatusText.textContent = state.autoRecordEnabled
          ? "練習セッションを自動録音中です（終了後にスコアカードと一覧で再生できます）。"
          : "練習セッション中です（終了後にフリー録音が使えます）。";
      } else {
        dom.freeRecordStatusText.textContent = `現在の入力設定（${describeCurrentInputChannelLabel()}）で自由に弾いて録音・聞き返しできます。`;
      }
    }
    if (dom.freeRecordTimer) {
      const elapsed = state.freeRecorder ? state.freeRecorder.getDurationSec() : 0;
      dom.freeRecordTimer.textContent = `${formatRecordingDuration(elapsed)} / ${formatRecordingDuration(
        DEFAULT_MAX_RECORDING_SEC
      )}`;
    }
  }

  async function startFreeRecording() {
    if (
      state.freeRecording ||
      state.freeRecordStarting ||
      state.running ||
      state.starting ||
      state.calibrating
    ) {
      return;
    }

    hideNotice();
    pauseOtherAudioPlayers(null);
    state.freeRecordStarting = true;
    syncFreeRecordingUI();

    try {
      const ready = await ensureAudioInputStarted();
      if (!ready) {
        return;
      }

      const sr = engine.audioContext?.sampleRate || 48000;
      const recorder = createPcmRecorder({
        sampleRate: sr,
        maxDurationSec: DEFAULT_MAX_RECORDING_SEC,
      });
      let autoStopScheduled = false;

      state.freeRecorder = recorder;
      state.freeRecording = true;

      engine.setRecordingListener(({ samples }) => {
        if (!state.freeRecording || state.freeRecorder !== recorder) {
          return;
        }
        const res = recorder.push(samples);
        if (res.reachedLimit && !autoStopScheduled) {
          autoStopScheduled = true;
          setTimeout(() => {
            if (state.freeRecording && state.freeRecorder === recorder) {
              stopFreeRecording({ save: true, reachedLimit: true });
            }
          }, 0);
        }
      });

      state.freeRecordTimer = setInterval(syncFreeRecordingUI, 250);
    } finally {
      state.freeRecordStarting = false;
      syncFreeRecordingUI();
    }
  }

  async function stopFreeRecording({ save = true, reachedLimit = false } = {}) {
    if (state.freeRecordTimer !== null) {
      clearInterval(state.freeRecordTimer);
      state.freeRecordTimer = null;
    }
    const recorder = state.freeRecorder;
    state.freeRecorder = null;
    state.freeRecording = false;
    if (!state.practiceRecorder) {
      engine.setRecordingListener(null);
    }
    syncFreeRecordingUI();

    if (!recorder || !save) {
      recorder?.reset();
      return;
    }

    const result = recorder.finish();
    if (!result) {
      showNotice("録音が短すぎるため保存しませんでした。少し弾いてから停止してみてください。");
      return;
    }

    const record = {
      id: `rec-free-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
      title: `フリー録音（${describeCurrentInputChannelLabel()}）`,
      source: "free",
      practiceMode: null,
      bpm: null,
      score: null,
      durationSec: result.durationSec,
      sampleRate: result.sampleRate,
      sizeBytes: result.sizeBytes,
      wavBytes: result.wavBytes,
    };

    try {
      await recordingStore.save(record);
      await loadAndRenderRecordings();
      if (reachedLimit) {
        showNotice("最大録音時間（3分）に達したため自動停止して保存しました。下のプレイヤーで再生できます。");
      } else {
        showNotice(
          `録音を保存しました（${formatRecordingDuration(result.durationSec)} / ${formatBytes(
            result.sizeBytes
          )}）。下のプレイヤーで聞き返せます！`
        );
      }
    } catch {
      showNotice("録音の保存に失敗しました。不要な録音を削除してから再度お試しください。");
    }
  }

  // History persistence & merging
  function getLocalHistory() {
    const raw = readStorageJson(LOCAL_HISTORY_STORAGE_KEY, []);
    return Array.isArray(raw) ? raw : [];
  }

  function appendLocalHistory(item) {
    const existing = getLocalHistory();
    const merged = mergeHistories([item], existing, MAX_LOCAL_HISTORY);
    writeStorageJson(LOCAL_HISTORY_STORAGE_KEY, merged);
  }

  function renderHistoryStats(items) {
    if (!dom.historyStatsBar) return;
    clearElement(dom.historyStatsBar);
    const stats = computeHistoryStats(items);
    if (stats.totalSessions === 0) {
      dom.historyStatsBar.hidden = true;
      return;
    }
    dom.historyStatsBar.hidden = false;
    const chips = [
      { label: "合計練習時間", value: formatPracticeTime(stats.totalDurationSec) },
      { label: "練習した日数", value: `${stats.practicedDays}日` },
      { label: "総練習回数", value: `${stats.totalSessions}回` },
      { label: "連続練習", value: `${stats.streakDays}日` },
      {
        label: "平均スコア",
        value: stats.avgScore !== null ? `${stats.avgScore}点` : "-",
      },
      {
        label: "最高スコア",
        value: stats.bestScore !== null ? `${stats.bestScore}点` : "-",
      },
    ];
    for (const chip of chips) {
      const el = document.createElement("div");
      el.className = "history-stat-chip";
      const lbl = document.createElement("span");
      lbl.className = "history-stat-chip__label";
      lbl.textContent = chip.label;
      const val = document.createElement("span");
      val.className = "history-stat-chip__value";
      val.textContent = chip.value;
      el.append(lbl, val);
      dom.historyStatsBar.appendChild(el);
    }
  }

  function renderPracticeCalendar(items) {
    if (!dom.calGrid) return;
    const cal = buildCalendarMonth(state.calendarYear, state.calendarMonth, items, new Date());
    if (dom.calMonthLabel) {
      dom.calMonthLabel.textContent = cal.label;
    }
    if (dom.calMonthSummary) {
      dom.calMonthSummary.textContent =
        cal.practicedDaysInMonth > 0
          ? `この月 ${cal.practicedDaysInMonth}日練習・合計 ${formatPracticeTime(
              cal.totalDurationSecInMonth
            )}（${cal.sessionsInMonth}回）`
          : "この月の練習記録はまだありません";
    }

    clearElement(dom.calGrid);
    for (const cell of cal.cells) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `cal-day cal-day--level-${cell.intensity}`;
      if (!cell.inCurrentMonth) btn.classList.add("cal-day--outside");
      if (cell.isToday) btn.classList.add("cal-day--today");
      if (state.calendarSelectedDay === cell.dateKey) btn.classList.add("cal-day--selected");
      btn.setAttribute(
        "aria-pressed",
        state.calendarSelectedDay === cell.dateKey ? "true" : "false"
      );
      const scoreSuffix = cell.bestScore !== null ? ` / 最高 ${cell.bestScore}点` : "";
      const timeLabel = formatPracticeTime(cell.totalDurationSec);
      btn.title =
        cell.count > 0
          ? `${cell.dateKey}: ${timeLabel}（${cell.count}回${scoreSuffix}）`
          : `${cell.dateKey}: 練習記録なし`;

      const num = document.createElement("span");
      num.className = "cal-day__num";
      num.textContent = String(cell.day);
      btn.appendChild(num);

      if (cell.count > 0) {
        const timeEl = document.createElement("span");
        timeEl.className = "cal-day__time";
        timeEl.textContent =
          cell.totalDurationSec > 0 ? formatCompactPracticeTime(cell.totalDurationSec) : "<1分";
        btn.appendChild(timeEl);

        const badge = document.createElement("span");
        badge.className = "cal-day__count";
        badge.textContent = `${cell.count}回`;
        btn.appendChild(badge);
      }

      btn.addEventListener("click", () => {
        if (!cell.inCurrentMonth) {
          state.calendarYear = cell.year;
          state.calendarMonth = cell.monthIndex;
        }
        state.calendarSelectedDay =
          state.calendarSelectedDay === cell.dateKey ? null : cell.dateKey;
        renderPracticeCalendar(state.historyItems);
        renderFilteredHistoryList();
      });

      dom.calGrid.appendChild(btn);
    }
  }

  function renderFilteredHistoryList() {
    const allItems = state.historyItems;
    const selectedDay = state.calendarSelectedDay;
    let visible = allItems;

    if (selectedDay) {
      visible = allItems.filter((item) => getSessionDayKey(item) === selectedDay);
      if (dom.calFilterBar && dom.calFilterLabel) {
        const dayDurationSec = visible.reduce(
          (sum, item) => sum + estimateSessionDurationSec(item),
          0
        );
        dom.calFilterBar.hidden = false;
        dom.calFilterLabel.textContent = `📅 ${selectedDay.replace(
          /-/g,
          "/"
        )} の練習記録（合計 ${formatPracticeTime(dayDurationSec)}・${visible.length}回）`;
      }
    } else {
      visible = allItems.slice(0, MAX_VISIBLE_HISTORY_ROWS);
      if (dom.calFilterBar) {
        dom.calFilterBar.hidden = true;
      }
    }

    clearElement(dom.historyList);

    if (!visible || visible.length === 0) {
      const empty = document.createElement("p");
      empty.className = "history-empty";
      empty.textContent = selectedDay
        ? `${selectedDay.replace(/-/g, "/")} の練習記録はありません。`
        : "まだ練習履歴がありません。1回演奏を完了するとここに記録され、カレンダーにも色が付きます。";
      dom.historyList.appendChild(empty);
      return;
    }

    for (const item of visible) {
      const row = document.createElement("div");
      row.className = "history-item";

      const main = document.createElement("div");
      main.className = "history-item__main";

      const title = document.createElement("span");
      title.className = "history-item__title";
      const progName = item.progressionName || "練習セッション";
      const dateStr = formatTimestamp(getSessionTimestamp(item));
      title.textContent = dateStr ? `${progName}（${dateStr}）` : progName;

      const meta = document.createElement("span");
      meta.className = "history-item__meta";
      const parts = [];
      const itemDurationSec = estimateSessionDurationSec(item);
      if (itemDurationSec > 0) {
        parts.push(formatPracticeTime(itemDurationSec));
      }
      if (item.waitMode) {
        parts.push(item.patternName || "待ってあげるモード");
        if (Number.isFinite(item.matchedCount) && Number.isFinite(item.totalTargets)) {
          parts.push(`${item.matchedCount}/${item.totalTargets} クリア`);
        }
      } else {
        if (Number.isFinite(item.bpm)) parts.push(`BPM ${item.bpm}`);
        if (item.patternName) parts.push(item.patternName);
        if (Number.isFinite(item.rhythmScore) && Number.isFinite(item.chordScore)) {
          parts.push(`リズム ${item.rhythmScore}% / コード ${item.chordScore}%`);
        }
        if (item.weakestTransition?.from && item.weakestTransition?.to) {
          parts.push(`苦手: ${item.weakestTransition.from}→${item.weakestTransition.to}`);
        }
      }
      meta.textContent = parts.join(" ・ ");

      main.appendChild(title);
      main.appendChild(meta);

      const right = document.createElement("div");
      right.className = "history-item__right";

      const scorePill = document.createElement("span");
      scorePill.className = "history-score-pill";
      scorePill.textContent = `${Number.isFinite(item.overallScore) ? item.overallScore : "-"}点`;
      right.appendChild(scorePill);

      const validChords = Array.isArray(item.chords)
        ? item.chords.filter((c) => Boolean(CHORDS[c]))
        : [];
      if (validChords.length > 0) {
        const loadBtn = document.createElement("button");
        loadBtn.type = "button";
        loadBtn.className = "btn btn-sm btn-ghost";
        loadBtn.textContent = "この設定で練習";
        loadBtn.addEventListener("click", () => {
          if (state.running || state.starting || state.calibrating) return;
          loadProgressionIntoControls({
            id: item.progressionId || "custom",
            name: item.progressionName || "履歴からの進行",
            chords: validChords,
            bpm: item.bpm || state.bpm,
            patternId: item.patternId || state.patternId,
          });
          showNotice(`「${item.progressionName || "履歴の進行"}」（BPM ${item.bpm || state.bpm}）を読み込みました。`);
          window.scrollTo({ top: 0, behavior: "smooth" });
        });
        right.appendChild(loadBtn);
      }

      row.appendChild(main);
      row.appendChild(right);
      dom.historyList.appendChild(row);
    }
  }

  function renderHistoryItems(items, sourceLabel) {
    state.historyItems = Array.isArray(items) ? items : [];
    state.historySourceLabel = sourceLabel;
    dom.historySourceNote.textContent = sourceLabel;
    renderHistoryStats(state.historyItems);
    renderPracticeCalendar(state.historyItems);
    renderFilteredHistoryList();
  }

  async function loadAndRenderHistory() {
    const local = getLocalHistory();
    const res = await fetchHistory(200);
    if (res.ok) {
      const merged = mergeHistories(res.items, local, MAX_LOCAL_HISTORY);
      renderHistoryItems(merged, "サーバー履歴（ローカルと同期済み）");
    } else {
      renderHistoryItems(local, "ブラウザ内ローカル保存（JSON書き出し／読み込み対応）");
    }
  }

  async function checkBackendHealth() {
    const health = await fetchHealth();
    state.health = health;
    if (!health.ok) {
      dom.healthPill.className = "status-pill status-pill--muted";
      dom.healthPill.textContent = "静的Web版（ブラウザ保存）";
      if (dom.agyCoachBox) {
        dom.agyCoachBox.hidden = true;
      }
      return;
    }
    if (health.agyEnabled && health.agyAvailable) {
      dom.healthPill.className = "status-pill status-pill--ok";
      dom.healthPill.textContent = "ローカル保存 + agy";
      if (dom.agyCoachBox) {
        dom.agyCoachBox.hidden = false;
      }
    } else {
      dom.healthPill.className = "status-pill status-pill--ok";
      dom.healthPill.textContent = "ローカル保存 ON";
      if (dom.agyCoachBox) {
        dom.agyCoachBox.hidden = !health.agyEnabled;
      }
    }
  }

  function loadProgressionIntoControls({ id, name, chords, bpm, patternId, loops }) {
    const validChords = Array.isArray(chords) && chords.length > 0 ? [...chords] : ["C", "G", "Am", "F"];
    const matchingPreset = findChordPreset(id);

    if (matchingPreset) {
      state.progressionId = matchingPreset.id;
      state.progressionName = matchingPreset.name;
      state.chords = [...matchingPreset.chords];
    } else {
      state.progressionId = "custom";
      state.progressionName = name || validChords.join(" - ");
      state.chords = validChords;
    }

    state.draftName = state.progressionName;
    state.draftChords = [...state.chords];
    dom.customNameInput.value = state.draftName;

    updateCustomSelectOptionLabel();
    dom.progressionSelect.value = state.progressionId;

    if (Number.isFinite(bpm)) {
      setBpm(bpm);
    }
    if (patternId && STRUM_PATTERNS.some((p) => p.id === patternId)) {
      state.patternId = patternId;
      dom.patternSelect.value = patternId;
    }
    if (loops !== undefined) {
      state.loops = String(loops);
      dom.loopSelect.value = state.loops;
    }

    renderCustomSequenceChips();
    renderTimelineGrid();
    updateChordStageForBar(0);
  }

  // Modal open/close
  let micPermStatusBound = false;

  async function syncMicPermissionUI() {
    if (!dom.micPermissionBadge || !dom.micPermissionGuide) return;
    const helpText = buildMicPermissionHelp({
      standalone: isStandalonePwa(),
      userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
    });

    if (typeof navigator === "undefined" || !navigator.permissions?.query) {
      dom.micPermissionBadge.className = "status-pill status-pill--muted";
      dom.micPermissionBadge.textContent = state.audioReady ? "許可済み" : "開始時に確認";
      dom.micPermissionGuide.textContent = helpText;
      return;
    }

    try {
      const status = await navigator.permissions.query({ name: "microphone" });
      if (!micPermStatusBound) {
        micPermStatusBound = true;
        status.addEventListener("change", () => {
          syncMicPermissionUI();
        });
      }
      if (status.state === "granted") {
        dom.micPermissionBadge.className = "status-pill status-pill--ok";
        dom.micPermissionBadge.textContent = "許可済み";
        dom.micPermissionGuide.textContent =
          "マイクは許可されています。音が入らない場合は入力デバイス・入力チャンネルをご確認ください。";
      } else if (status.state === "denied") {
        dom.micPermissionBadge.className = "status-pill status-pill--warn";
        dom.micPermissionBadge.textContent = "ブロック中";
        dom.micPermissionGuide.textContent = helpText;
      } else {
        dom.micPermissionBadge.className = "status-pill status-pill--muted";
        dom.micPermissionBadge.textContent = "未確認（開始時に許可）";
        dom.micPermissionGuide.textContent = helpText;
      }
    } catch {
      dom.micPermissionBadge.className = "status-pill status-pill--muted";
      dom.micPermissionBadge.textContent = state.audioReady ? "許可済み" : "開始時に確認";
      dom.micPermissionGuide.textContent = helpText;
    }
  }

  function openAudioModal() {
    dom.audioModalBackdrop.hidden = false;
    syncAudioControlsUI();
    syncMicPermissionUI();
    refreshAudioDevices();
  }

  function closeAudioModal() {
    dom.audioModalBackdrop.hidden = true;
  }

  // Guitar Tuner Controller
  const TUNER_BUFFER_SIZE = 4096;
  const TUNER_HOLD_MS = 500;
  const TUNER_REF_TONE_SEC = 1.8;
  const TUNER_REF_MUTE_TAIL_MS = 200;
  const tunerRing = new Float32Array(TUNER_BUFFER_SIZE);
  let tunerRingFilled = 0;
  let tunerFrameCounter = 0;
  const tunerSmoother = createTunerSmoother({ windowSize: 5, maxSilentFrames: 6 });

  function resetTunerAnalysisState() {
    tunerRing.fill(0);
    tunerRingFilled = 0;
    tunerFrameCounter = 0;
    tunerSmoother.reset();
    state.tunerDetectedString = null;
    state.tunerHoldString = null;
    state.tunerHoldStartMs = 0;
  }

  function getActiveReferenceString() {
    const strings = getPresetStrings(state.tunerPresetId, state.tunerA4Hz);
    const preferredNum = state.tunerLockedString ?? state.tunerDetectedString ?? 6;
    return strings.find((s) => s.stringNumber === preferredNum) ?? strings[0];
  }

  function syncTunerRefButtonLabel() {
    const refStr = getActiveReferenceString();
    if (refStr && dom.tunerPlayRefBtn) {
      dom.tunerPlayRefBtn.textContent = `🔊 ${refStr.stringNumber}弦 ${refStr.noteName} の基準音を鳴らす`;
    }
  }

  function renderTunerStrings() {
    const strings = getPresetStrings(state.tunerPresetId, state.tunerA4Hz);
    clearElement(dom.tunerStringGrid);
    for (const s of strings) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tuner-string-btn";
      btn.dataset.stringNumber = String(s.stringNumber);
      const isLocked = state.tunerLockedString === s.stringNumber;
      const isDetected =
        state.tunerLockedString === null && state.tunerDetectedString === s.stringNumber;
      const isTuned = state.tunerTunedStrings.has(s.stringNumber);
      if (isLocked) btn.classList.add("is-locked");
      if (isDetected) btn.classList.add("is-detected");
      if (isTuned) btn.classList.add("is-tuned");
      btn.setAttribute("aria-pressed", isLocked ? "true" : "false");

      const numSpan = document.createElement("span");
      numSpan.className = "tuner-string-num";
      numSpan.textContent = `${s.stringNumber}弦`;

      const noteSpan = document.createElement("span");
      noteSpan.className = "tuner-string-note";
      noteSpan.textContent = s.label;

      const checkSpan = document.createElement("span");
      checkSpan.className = "tuner-string-check";
      checkSpan.textContent = isTuned ? "✓ OK" : `${Math.round(s.freqHz)}Hz`;

      btn.append(numSpan, noteSpan, checkSpan);
      dom.tunerStringGrid.appendChild(btn);
    }

    const isAuto = state.tunerLockedString === null;
    dom.tunerAutoBtn.classList.toggle("is-active", isAuto);
    dom.tunerAutoBtn.setAttribute("aria-pressed", isAuto ? "true" : "false");
    syncTunerRefButtonLabel();
  }

  function renderTunerIdleDisplay(message) {
    dom.tunerDisplayCard.dataset.status = "idle";
    if (state.tunerLockedString !== null) {
      const refStr = getActiveReferenceString();
      dom.tunerTargetBadge.textContent = `ロック中: ${refStr.stringNumber}弦 ${refStr.noteName} (${refStr.freqHz.toFixed(1)} Hz)`;
      dom.tunerTargetBadge.className = "status-pill status-pill--info";
    } else {
      dom.tunerTargetBadge.textContent = "自動判定モード";
      dom.tunerTargetBadge.className = "status-pill status-pill--muted";
    }
    dom.tunerFreqReadout.textContent = "--.- Hz";
    dom.tunerNoteName.textContent = "--";
    dom.tunerCentsReadout.textContent = "0 cent";
    dom.tunerGaugeNeedle.style.left = "50%";
    dom.tunerGuidanceText.textContent =
      message || "弦を1本ずつ鳴らしてください（マイク / オーディオインターフェース設定がそのまま使えます）";
  }

  function syncTunerListenButton() {
    if (state.tunerStarting) {
      dom.tunerListenToggleBtn.textContent = "準備中...";
      dom.tunerListenToggleBtn.disabled = true;
    } else if (state.tunerListening) {
      dom.tunerListenToggleBtn.textContent = "計測を停止";
      dom.tunerListenToggleBtn.disabled = false;
    } else {
      dom.tunerListenToggleBtn.textContent = "計測を再開";
      dom.tunerListenToggleBtn.disabled = false;
    }
  }

  function handleTunerFrame({ samples, sampleRate }) {
    if (!state.tunerOpen || !state.tunerListening) {
      return;
    }

    const nowMs = performance.now();
    const refPlaying = engine.isReferenceTonePlaying();
    if (refPlaying || nowMs < state.tunerMuteUntilMs) {
      if (refPlaying) {
        state.tunerMuteUntilMs = Math.max(state.tunerMuteUntilMs, nowMs + TUNER_REF_MUTE_TAIL_MS);
      }
      if (
        tunerRingFilled > 0 ||
        state.tunerHoldString !== null ||
        state.tunerDetectedString !== null
      ) {
        resetTunerAnalysisState();
        renderTunerStrings();
      }
      return;
    }

    const n = samples.length;
    if (n >= TUNER_BUFFER_SIZE) {
      tunerRing.set(samples.subarray(n - TUNER_BUFFER_SIZE));
      tunerRingFilled = TUNER_BUFFER_SIZE;
    } else {
      tunerRing.copyWithin(0, n);
      tunerRing.set(samples, TUNER_BUFFER_SIZE - n);
      tunerRingFilled = Math.min(TUNER_BUFFER_SIZE, tunerRingFilled + n);
    }

    tunerFrameCounter += 1;
    if (tunerRingFilled < TUNER_BUFFER_SIZE || tunerFrameCounter % 2 !== 0) {
      return;
    }

    const minRms = Math.min(0.008, Math.max(0.003, state.noiseGate * 0.35));
    const pitch = detectPitchYin(tunerRing, sampleRate, { minRms });
    const smoothedHz = tunerSmoother.push(pitch ? pitch.frequency : null);

    if (!smoothedHz) {
      state.tunerHoldString = null;
      state.tunerHoldStartMs = 0;
      if (state.tunerDetectedString !== null) {
        state.tunerDetectedString = null;
        renderTunerStrings();
      }
      renderTunerIdleDisplay();
      return;
    }

    const result = analyzeTuning(smoothedHz, {
      presetId: state.tunerPresetId,
      a4Hz: state.tunerA4Hz,
      lockedStringNumber: state.tunerLockedString,
    });
    if (!result) {
      return;
    }

    const prevDetected = state.tunerDetectedString;
    state.tunerDetectedString = result.targetString.stringNumber;

    // Mark string as tuned after holding within ±5 cents for 500ms
    let newlyTuned = false;
    if (result.status === "in-tune") {
      if (state.tunerHoldString !== result.targetString.stringNumber) {
        state.tunerHoldString = result.targetString.stringNumber;
        state.tunerHoldStartMs = nowMs;
      } else if (
        nowMs - state.tunerHoldStartMs >= TUNER_HOLD_MS &&
        !state.tunerTunedStrings.has(result.targetString.stringNumber)
      ) {
        state.tunerTunedStrings.add(result.targetString.stringNumber);
        newlyTuned = true;
      }
    } else {
      state.tunerHoldString = null;
      state.tunerHoldStartMs = 0;
    }

    if (prevDetected !== state.tunerDetectedString || newlyTuned) {
      renderTunerStrings();
    } else {
      syncTunerRefButtonLabel();
    }

    dom.tunerDisplayCard.dataset.status = result.status;
    dom.tunerTargetBadge.textContent = result.isLocked
      ? `ロック中: ${result.targetString.stringNumber}弦 ${result.targetString.noteName}（検出音: ${result.detectedNoteName}）`
      : `最寄り弦: ${result.targetString.stringNumber}弦 ${result.targetString.noteName} (${result.targetString.freqHz.toFixed(1)} Hz)`;
    dom.tunerTargetBadge.className =
      result.status === "in-tune" ? "status-pill status-pill--ok" : "status-pill status-pill--info";
    dom.tunerFreqReadout.textContent = `${result.frequency.toFixed(1)} Hz`;
    dom.tunerNoteName.textContent = result.noteName;
    const roundedCents = Math.round(result.cents);
    dom.tunerCentsReadout.textContent = `${roundedCents > 0 ? "+" : ""}${roundedCents} cent`;

    // Map clampedCents (-50..+50) to gauge left (5%..95%)
    const gaugePct = 50 + (result.clampedCents / 50) * 45;
    dom.tunerGaugeNeedle.style.left = `${clamp(gaugePct, 5, 95).toFixed(1)}%`;
    dom.tunerGuidanceText.textContent = result.guidanceText;
  }

  async function startTunerListening() {
    if (state.tunerStarting || !state.tunerOpen) {
      return;
    }
    state.tunerStarting = true;
    syncTunerListenButton();
    renderTunerIdleDisplay("マイク / オーディオ入力を準備しています...");

    const wasReadyBefore = state.audioReady;
    const startPromise = ensureAudioInputStarted({ owner: "tuner" });
    const tunerStartSeq = state.audioInputSeq;
    try {
      const ready = await startPromise;
      if (!state.tunerOpen) {
        if (
          !wasReadyBefore &&
          ready &&
          state.audioInputSeq === tunerStartSeq &&
          !state.running &&
          !state.starting &&
          !state.calibrating &&
          !state.freeRecording &&
          !state.freeRecordStarting
        ) {
          state.audioInputSeq += 1;
          engine.stopInput();
          state.audioReady = false;
          state.activeDeviceId = null;
          state.tunerOpenedAudio = false;
          updateLevelMeters(0);
          syncAudioControlsUI();
        }
        return;
      }
      if (!ready) {
        state.tunerListening = false;
        renderTunerIdleDisplay("オーディオ入力を開始できませんでした。オーディオ設定を確認してください。");
        return;
      }
      if (!wasReadyBefore && state.audioInputSeq === tunerStartSeq) {
        state.tunerOpenedAudio = true;
      }
      resetTunerAnalysisState();
      state.tunerListening = true;
      engine.setFrameListener(handleTunerFrame);
      renderTunerIdleDisplay();
    } finally {
      state.tunerStarting = false;
      syncTunerListenButton();
    }
  }

  function stopTunerListening({ releaseAudioIfOwned = false } = {}) {
    state.tunerListening = false;
    state.tunerRefClickSeq += 1;
    state.tunerMuteUntilMs = 0;
    engine.setFrameListener(null);
    engine.stopReferenceTone();
    resetTunerAnalysisState();
    if (
      releaseAudioIfOwned &&
      state.tunerOpenedAudio &&
      !state.running &&
      !state.starting &&
      !state.calibrating &&
      !state.freeRecording &&
      !state.freeRecordStarting
    ) {
      state.audioInputSeq += 1;
      engine.stopInput();
      state.audioReady = false;
      state.activeDeviceId = null;
      state.tunerOpenedAudio = false;
      updateLevelMeters(0);
      syncAudioControlsUI();
    }
    syncTunerListenButton();
  }

  function populateTunerPresets() {
    clearElement(dom.tunerPresetSelect);
    for (const preset of TUNING_PRESETS) {
      const opt = document.createElement("option");
      opt.value = preset.id;
      opt.textContent = preset.name;
      dom.tunerPresetSelect.appendChild(opt);
    }
    dom.tunerPresetSelect.value = state.tunerPresetId;
  }

  async function openTunerModal() {
    if (state.tunerOpen || state.tunerStarting) {
      return;
    }
    if (state.running || state.starting || state.calibrating) {
      showNotice("演奏中またはキャリブレーション中はチューナーを開けません。一度停止してから開いてください。");
      return;
    }
    dom.audioModalBackdrop.hidden = true;
    state.tunerOpen = true;
    dom.tunerModalBackdrop.hidden = false;
    renderTunerStrings();
    renderTunerIdleDisplay();
    await startTunerListening();
  }

  function closeTunerModal() {
    if (!state.tunerOpen) {
      return;
    }
    state.tunerOpen = false;
    dom.tunerModalBackdrop.hidden = true;
    stopTunerListening({ releaseAudioIfOwned: true });
  }

  // Wire Event Listeners
  function bindEvents() {
    dom.dismissNoticeBtn.addEventListener("click", hideNotice);

    // Metronome toggle
    dom.metronomeToggleBtn.addEventListener("click", () => {
      const res = engine.setMetronomeEnabled(!state.metronomeEnabled);
      state.metronomeEnabled = res.enabled;
      syncMetronomeUI();
    });

    dom.disableMetronomeFromWarnBtn.addEventListener("click", () => {
      const res = engine.setMetronomeEnabled(false);
      state.metronomeEnabled = res.enabled;
      syncMetronomeUI();
    });

    // Audio modal open/close
    dom.openAudioModalBtn.addEventListener("click", openAudioModal);
    dom.closeAudioModalBtn.addEventListener("click", closeAudioModal);
    dom.saveCloseAudioModalBtn.addEventListener("click", closeAudioModal);
    dom.audioModalBackdrop.addEventListener("click", (e) => {
      if (e.target === dom.audioModalBackdrop) {
        closeAudioModal();
      }
    });

    // Practice Mode Tabs
    for (const tab of dom.practiceModeTabs) {
      tab.addEventListener("click", () => {
        if (state.running || state.starting) return;
        const mode = tab.dataset.practiceMode;
        if (
          mode === "chord" ||
          mode === "stroke" ||
          mode === "chromatic" ||
          mode === "pentatonic" ||
          mode === "tab"
        ) {
          state.practiceMode = mode;
          syncPracticeModeUI();
        }
      });
    }

    if (dom.strokeBarsSelect) {
      dom.strokeBarsSelect.addEventListener("change", () => {
        state.strokeBars = Number(dom.strokeBarsSelect.value) === 8 ? 8 : 4;
        renderProgressionStrip(0);
        updateChordStageForBar(0);
      });
    }

    if (dom.chromaticPatternSelect) {
      dom.chromaticPatternSelect.addEventListener("change", () => {
        state.chromaticPatternId = dom.chromaticPatternSelect.value;
        renderTimelineGrid(0);
        updateChordStageForBar(0);
      });
    }

    if (dom.chromaticFretSelect) {
      dom.chromaticFretSelect.addEventListener("change", () => {
        const fret = Number(dom.chromaticFretSelect.value);
        state.chromaticStartFret = Number.isFinite(fret) ? clamp(fret, 1, 12) : 1;
        renderTimelineGrid(0);
        updateChordStageForBar(0);
      });
    }

    if (dom.pentatonicKeySelect) {
      dom.pentatonicKeySelect.addEventListener("change", () => {
        state.pentatonicKeyId = dom.pentatonicKeySelect.value;
        renderTimelineGrid(0);
        updateChordStageForBar(0);
      });
    }

    if (dom.pentatonicPatternSelect) {
      dom.pentatonicPatternSelect.addEventListener("change", () => {
        state.pentatonicPatternId = dom.pentatonicPatternSelect.value;
        renderTimelineGrid(0);
        updateChordStageForBar(0);
      });
    }

    if (dom.tabSongSelect) {
      dom.tabSongSelect.addEventListener("change", () => {
        state.tabSongId = dom.tabSongSelect.value;
        const song = resolveTabSong(state.tabSongId);
        if (song && Number.isFinite(song.defaultBpm)) {
          setBpm(song.defaultBpm);
        }
        syncCustomTabDeleteButton();
        renderTimelineGrid(0);
        updateChordStageForBar(0);
      });
    }

    // Custom ASCII TAB editor events
    if (dom.toggleTabEditorBtn && dom.customTabEditor) {
      dom.toggleTabEditorBtn.addEventListener("click", () => {
        if (state.running || state.starting) return;
        const opening = dom.customTabEditor.hidden;
        dom.customTabEditor.hidden = !opening;
        dom.toggleTabEditorBtn.setAttribute("aria-expanded", opening ? "true" : "false");
        if (opening) {
          const activeCustom = state.customTabs.find((t) => t.id === state.tabSongId);
          if (activeCustom) {
            dom.customTabName.value = activeCustom.name;
            dom.customTabTextarea.value = formatBarsToAsciiTab(activeCustom.bars, 2);
          } else if (!dom.customTabTextarea.value.trim()) {
            dom.customTabName.value = "";
          }
          syncCustomTabDeleteButton();
          previewCustomTabDraft();
        }
      });
    }

    if (dom.customTabTextarea) {
      dom.customTabTextarea.addEventListener("input", previewCustomTabDraft);
    }

    if (dom.customTabSampleBtn && dom.customTabTextarea) {
      dom.customTabSampleBtn.addEventListener("click", () => {
        if (dom.customTabName && !dom.customTabName.value.trim()) {
          dom.customTabName.value = "王道4コード アルペジオ（サンプル）";
        }
        dom.customTabTextarea.value = SAMPLE_ASCII_TAB;
        previewCustomTabDraft();
      });
    }

    if (dom.customTabCopyBtn && dom.customTabTextarea) {
      dom.customTabCopyBtn.addEventListener("click", () => {
        if (isPrivateTabSongSelected(state.tabSongId)) {
          showNotice("ローカル専用のマイTABは貼付欄へコピーできません。");
          return;
        }
        const currentSong = resolveTabSong(state.tabSongId);
        if (dom.customTabName) {
          dom.customTabName.value = `${currentSong.name.slice(0, 32)}（編集）`;
        }
        dom.customTabTextarea.value = formatBarsToAsciiTab(currentSong.bars, 2);
        previewCustomTabDraft();
      });
    }

    if (dom.customTabSaveBtn && dom.customTabTextarea) {
      dom.customTabSaveBtn.addEventListener("click", () => {
        const name = (dom.customTabName?.value || "").trim() || "カスタムTAB";
        const parsed = parseAsciiTab(dom.customTabTextarea.value, {
          name,
          defaultBpm: state.bpm,
        });
        if (!parsed.ok || !parsed.song) {
          showNotice(parsed.error || "TAB譜面の解析に失敗しました。");
          previewCustomTabDraft();
          return;
        }
        state.customTabs = [parsed.song, ...state.customTabs].slice(0, MAX_CUSTOM_TABS);
        persistCustomTabs();
        state.tabSongId = parsed.song.id;
        populateSelectors();
        renderTimelineGrid(0);
        updateChordStageForBar(0);
        dom.customTabEditor.hidden = true;
        if (dom.toggleTabEditorBtn) {
          dom.toggleTabEditorBtn.setAttribute("aria-expanded", "false");
        }
        showNotice(
          `カスタムTAB「${parsed.song.name}」（${parsed.barCount}小節・${parsed.noteCount}音）を保存しました！`
        );
      });
    }

    if (dom.customTabDeleteBtn) {
      dom.customTabDeleteBtn.addEventListener("click", () => {
        const target = state.customTabs.find((t) => t.id === state.tabSongId);
        if (!target) return;
        if (!window.confirm(`カスタムTAB「${target.name}」を削除しますか？`)) {
          return;
        }
        state.customTabs = state.customTabs.filter((t) => t.id !== target.id);
        persistCustomTabs();
        state.tabSongId = ARPEGGIO_TAB_SONGS[0].id;
        populateSelectors();
        renderTimelineGrid(0);
        updateChordStageForBar(0);
        showNotice(`カスタムTAB「${target.name}」を削除しました。`);
      });
    }

    // Progression selection
    dom.progressionSelect.addEventListener("change", () => {
      const val = dom.progressionSelect.value;
      if (val === "custom") {
        dom.customEditor.hidden = false;
        dom.toggleEditorBtn.setAttribute("aria-expanded", "true");
        state.draftName = state.progressionName;
        state.draftChords = [...state.chords];
        dom.customNameInput.value = state.draftName;
        renderCustomSequenceChips();
        return;
      }
      const preset =
        findChordPreset(val) ??
        state.privateTabs.find((s) => s.id === val && Array.isArray(s.chords) && s.chords.length > 0);
      if (preset) {
        const validChords = preset.chords.filter((c) => Boolean(CHORDS[c]));
        if (validChords.length > 0) {
          loadProgressionIntoControls({
            id: preset.id,
            name: preset.name || preset.id,
            chords: validChords,
            bpm: preset.defaultBpm || state.bpm,
          });
          if (Number.isFinite(preset.capo) && preset.capo > 0) {
            const keyInfo = preset.originalKey ? ` / 原曲キー ${preset.originalKey}` : "";
            showNotice(`「${preset.name || preset.id}」を読み込みました（Capo ${preset.capo}F${keyInfo}）。`);
          }
        }
      }
    });

    dom.toggleEditorBtn.addEventListener("click", () => {
      const opening = dom.customEditor.hidden;
      dom.customEditor.hidden = !opening;
      dom.toggleEditorBtn.setAttribute("aria-expanded", opening ? "true" : "false");
      if (opening) {
        state.draftName = state.progressionName;
        state.draftChords = [...state.chords];
        dom.customNameInput.value = state.draftName;
        renderCustomSequenceChips();
      } else {
        dom.progressionSelect.value = state.progressionId;
      }
    });

    dom.customClearBtn.addEventListener("click", () => {
      state.draftChords = [];
      renderCustomSequenceChips();
    });

    dom.customApplyBtn.addEventListener("click", () => {
      if (state.draftChords.length === 0) {
        showNotice("カスタム進行には1つ以上のコードを追加してください。");
        return;
      }
      const customName = dom.customNameInput.value.trim() || state.draftChords.join(" ↔ ");
      loadProgressionIntoControls({
        id: "custom",
        name: customName,
        chords: state.draftChords,
      });
      dom.customEditor.hidden = true;
      dom.toggleEditorBtn.setAttribute("aria-expanded", "false");
      showNotice(`カスタム進行「${customName}」を適用しました。`);
    });

    // BPM controls
    dom.bpmSlider.addEventListener("input", () => setBpm(dom.bpmSlider.value));
    dom.bpmNumber.addEventListener("change", () => setBpm(dom.bpmNumber.value));
    dom.bpmDecBtn.addEventListener("click", () => setBpm(state.bpm - 5));
    dom.bpmIncBtn.addEventListener("click", () => setBpm(state.bpm + 5));

    // Pattern / Loop / Difficulty
    dom.patternSelect.addEventListener("change", () => {
      state.patternId = dom.patternSelect.value;
      renderTimelineGrid();
    });

    dom.loopSelect.addEventListener("change", () => {
      state.loops = dom.loopSelect.value;
      renderTimelineGrid(0);
      updateChordStageForBar(0);
    });

    dom.difficultySelect.addEventListener("change", () => {
      state.difficulty = dom.difficultySelect.value === "easy" ? "easy" : "normal";
    });

    // Start / Stop button
    dom.startStopBtn.addEventListener("click", () => {
      if (state.starting) {
        return;
      }
      if (state.running) {
        stopPracticeSession();
      } else {
        startPracticeSession();
      }
    });

    // Spacebar shortcut (when not typing in an input) & Escape for modals
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (!dom.tunerModalBackdrop.hidden) {
          closeTunerModal();
          return;
        }
        if (!dom.audioModalBackdrop.hidden) {
          closeAudioModal();
          return;
        }
      }
      if (
        e.code === "Space" &&
        dom.audioModalBackdrop.hidden &&
        dom.tunerModalBackdrop.hidden
      ) {
        const tag = document.activeElement?.tagName;
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          tag === "BUTTON" ||
          tag === "AUDIO"
        ) {
          return;
        }
        e.preventDefault();
        if (state.starting) {
          return;
        }
        if (state.running) {
          stopPracticeSession();
        } else {
          startPracticeSession();
        }
      }
    });

    // Audio Modal settings
    for (const btn of dom.inputModeButtons) {
      btn.addEventListener("click", () => {
        if (state.calibrating) return;
        const nextMode = btn.dataset.inputMode === "interface" ? "interface" : "mic";
        const res = engine.setInputMode(nextMode);
        state.inputMode = res.inputMode;
        state.metronomeEnabled = res.metronomeEnabled;
        persistPrefs();
        loadDeviceLatencyForCurrentDevice();
        syncAudioControlsUI();
        syncFreeRecordingUI();
      });
    }

    for (const btn of dom.channelButtons) {
      btn.addEventListener("click", () => {
        const nextCh = btn.dataset.channelMode || "mix";
        state.channelMode = nextCh;
        engine.setChannelMode(nextCh);
        persistPrefs();
        syncInputModeUI();
        syncFreeRecordingUI();
      });
    }

    dom.audioDeviceSelect.addEventListener("change", async () => {
      if (
        state.running ||
        state.starting ||
        state.calibrating ||
        state.freeRecording ||
        state.freeRecordStarting
      ) {
        dom.audioDeviceSelect.value = state.deviceId;
        return;
      }
      state.deviceId = dom.audioDeviceSelect.value;
      persistPrefs();
      loadDeviceLatencyForCurrentDevice();
      if (state.audioReady) {
        await ensureAudioInputStarted({ forceRestart: true });
      }
    });

    dom.refreshDevicesBtn.addEventListener("click", async () => {
      await refreshAudioDevices();
    });

    dom.gainSlider.addEventListener("input", () => {
      state.gain = clamp(Number(dom.gainSlider.value) || 2.0, 0.2, 8.0);
      engine.setGain(state.gain);
      dom.gainValueLabel.textContent = `${state.gain.toFixed(1)}x`;
      persistPrefs();
    });

    dom.noiseGateSlider.addEventListener("input", () => {
      state.noiseGate = clamp(Number(dom.noiseGateSlider.value) || 0.01, 0.002, 0.1);
      engine.setNoiseGate(state.noiseGate);
      if (state.run?.waitController) {
        state.run.waitController.setNoiseGate(state.noiseGate);
      }
      const gateDb = rmsToDbfs(state.noiseGate);
      const gateDbStr = Number.isFinite(gateDb) ? `${Math.round(gateDb)} dB` : "-∞ dB";
      dom.noiseGateValueLabel.textContent = `${state.noiseGate.toFixed(3)} (${gateDbStr})`;
      updateGateMarkers();
      persistPrefs();
    });

    let micToggleBusy = false;
    async function toggleMicPreview() {
      if (
        micToggleBusy ||
        state.running ||
        state.starting ||
        state.calibrating ||
        state.tunerOpen ||
        state.tunerStarting ||
        state.freeRecording ||
        state.freeRecordStarting
      ) {
        if (!micToggleBusy) {
          showNotice("演奏中・録音中・チューナー使用中・キャリブレーション中はマイク確認を切り替えられません。");
        }
        return;
      }
      if (state.audioReady) {
        state.audioInputSeq += 1;
        state.tunerOpenedAudio = false;
        engine.stopInput();
        state.audioReady = false;
        state.activeDeviceId = null;
        updateLevelMeters(0);
        syncAudioControlsUI();
      } else {
        micToggleBusy = true;
        dom.testInputBtn.disabled = true;
        if (dom.stageMicTestBtn) {
          dom.stageMicTestBtn.disabled = true;
          dom.stageMicTestBtn.textContent = "準備中...";
        }
        try {
          await ensureAudioInputStarted({ forceRestart: true });
        } finally {
          micToggleBusy = false;
          dom.testInputBtn.disabled = false;
          if (dom.stageMicTestBtn) {
            dom.stageMicTestBtn.disabled = false;
          }
          syncAudioControlsUI();
        }
      }
    }

    dom.testInputBtn.addEventListener("click", toggleMicPreview);
    if (dom.requestMicPermissionBtn) {
      dom.requestMicPermissionBtn.addEventListener("click", async () => {
        if (
          state.running ||
          state.starting ||
          state.calibrating ||
          state.freeRecording ||
          state.freeRecordStarting
        ) {
          showNotice("演奏中・録音中・キャリブレーション中はマイク再初期化できません。");
          return;
        }
        dom.requestMicPermissionBtn.disabled = true;
        try {
          await ensureAudioInputStarted({ forceRestart: true });
          await refreshAudioDevices();
          await syncMicPermissionUI();
        } finally {
          dom.requestMicPermissionBtn.disabled = false;
        }
      });
    }
    if (dom.stageMicTestBtn) {
      dom.stageMicTestBtn.addEventListener("click", toggleMicPreview);
    }

    dom.manualOffsetSlider.addEventListener("input", () => {
      state.manualOffsetMs = clamp(Math.round(Number(dom.manualOffsetSlider.value) || 0), -150, 150);
      engine.setManualOffsetMs(state.manualOffsetMs);
      saveDeviceLatencyForCurrentDevice();
      syncLatencyUI();
    });

    dom.runCalibrationBtn.addEventListener("click", async () => {
      if (
        state.calibrating ||
        state.running ||
        state.starting ||
        state.freeRecording ||
        state.freeRecordStarting
      ) {
        return;
      }
      state.calibrating = true;
      dom.runCalibrationBtn.disabled = true;
      dom.calibrationStatus.textContent =
        "テスト音（ピッ×3回）を再生してレイテンシーを計測中... 少し静かにしてお待ちください。";

      const ready = await ensureAudioInputStarted();
      if (!ready) {
        state.calibrating = false;
        dom.runCalibrationBtn.disabled = false;
        dom.calibrationStatus.textContent = "マイク入力を開始できなかったため計測を中止しました。";
        return;
      }

      try {
        const res = await engine.runLoopbackCalibration();
        if (res.ok) {
          state.calibratedLatencyMs = Math.round(res.latencyMs);
          engine.calibratedLatencyMs = state.calibratedLatencyMs;
          saveDeviceLatencyForCurrentDevice();
          dom.calibrationStatus.textContent = `計測完了: ${state.calibratedLatencyMs} ms（信頼度 ${Math.round(res.confidence * 100)}%）このデバイスに保存しました。`;
        } else {
          dom.calibrationStatus.textContent = `テスト音をうまく検出できませんでした（信頼度 ${Math.round(res.confidence * 100)}%）。スピーカー音量を少し上げるか、手動オフセットスライダーで調整してください。`;
        }
      } catch (err) {
        dom.calibrationStatus.textContent = `計測中にエラーが発生しました: ${err?.message || err}`;
      } finally {
        state.calibrating = false;
        dom.runCalibrationBtn.disabled = false;
        syncLatencyUI();
      }
    });

    dom.resetCalibrationBtn.addEventListener("click", () => {
      state.calibratedLatencyMs = null;
      state.manualOffsetMs = 0;
      engine.calibratedLatencyMs = null;
      engine.setManualOffsetMs(0);
      saveDeviceLatencyForCurrentDevice();
      syncLatencyUI();
      dom.calibrationStatus.textContent = "このデバイスの計測値と手動オフセットをリセットしました。";
    });

    // Scorecard quick actions
    dom.replayBtn.addEventListener("click", () => {
      if (!state.running && !state.starting) {
        window.scrollTo({ top: 0, behavior: "smooth" });
        startPracticeSession();
      }
    });

    dom.drillWeakestBtn.addEventListener("click", () => {
      const retry = state.lastWeakRetry;
      if (!retry || state.running || state.starting) return;

      if (retry.kind === "transition") {
        const drillName = `${retry.from} ↔ ${retry.to} 苦手特訓`;
        loadProgressionIntoControls({
          id: "custom",
          name: drillName,
          chords: [retry.from, retry.to],
          bpm: retry.bpm,
          loops: "infinite",
        });
        showNotice(
          `あと1回だけ「${retry.from} → ${retry.to}」を BPM ${retry.bpm} で集中練習します！`
        );
      } else if (retry.isWaitMode) {
        showNotice(
          `あと1回だけ（${retry.barIndex + 1}小節目 ${retry.chord} を意識して）待機モードで再挑戦します！`
        );
      } else {
        setBpm(retry.bpm);
        showNotice(
          `あと1回だけ（${retry.barIndex + 1}小節目 ${retry.chord} を意識して）BPM ${retry.bpm} で再挑戦します！`
        );
      }

      window.scrollTo({ top: 0, behavior: "smooth" });
      startPracticeSession();
    });

    // Local agy Coach controls
    dom.agyAutoToggle.checked = state.agyAuto;
    dom.agyAutoToggle.addEventListener("change", () => {
      state.agyAuto = dom.agyAutoToggle.checked;
      persistPrefs();
    });

    dom.askAgyBtn.addEventListener("click", () => {
      if (!state.agyBusy) {
        requestAgyAdvice("");
      }
    });

    dom.agyFollowupForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (state.agyBusy) return;
      const q = dom.agyQuestionInput.value.trim();
      if (!q) return;
      dom.agyQuestionInput.value = "";
      requestAgyAdvice(q);
    });

    dom.quickQuestions.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-question]");
      if (!btn || state.agyBusy) return;
      const q = btn.dataset.question;
      if (q) {
        requestAgyAdvice(q);
      }
    });

    dom.refreshHistoryBtn.addEventListener("click", () => {
      loadAndRenderHistory();
    });

    if (dom.exportHistoryBtn) {
      dom.exportHistoryBtn.addEventListener("click", async () => {
        const local = getLocalHistory();
        const remote = await fetchHistory(200);
        const merged = remote.ok ? mergeHistories(remote.items, local, MAX_LOCAL_HISTORY) : local;
        if (merged.length === 0 && state.customTabs.length === 0) {
          showNotice("書き出せる練習データがありません。1回以上練習するかカスタムTABを保存してからお試しください。");
          return;
        }
        const payload = buildHistoryExportPayload(merged, new Date(), {
          customTabs: state.customTabs,
        });
        const blob = new Blob([JSON.stringify(payload, null, 2)], {
          type: "application/json",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        const day = toLocalDayKey(new Date());
        a.href = url;
        a.download = `guitar-practice-history-${day}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        const tabNote =
          state.customTabs.length > 0 ? `＋カスタムTAB ${state.customTabs.length}件` : "";
        showNotice(
          `${merged.length}件（${payload.summary.practicedDays}日分）の練習データ${tabNote}を JSON 書き出ししました。`
        );
      });
    }

    if (dom.importHistoryBtn && dom.importHistoryInput) {
      dom.importHistoryBtn.addEventListener("click", () => {
        dom.importHistoryInput.click();
      });
      dom.importHistoryInput.addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        dom.importHistoryInput.value = "";
        if (!file) return;
        try {
          const text = await file.text();
          const parsed = parseImportedHistory(text, MAX_LOCAL_HISTORY);
          if (!parsed.ok) {
            showNotice(`練習データを読み込めませんでした: ${parsed.error}`);
            return;
          }
          const merged = mergeHistories(parsed.items, getLocalHistory(), MAX_LOCAL_HISTORY);
          writeStorageJson(LOCAL_HISTORY_STORAGE_KEY, merged);
          let importedTabCount = 0;
          if (Array.isArray(parsed.customTabs) && parsed.customTabs.length > 0) {
            const cleanImportedTabs = sanitizeCustomTabList(parsed.customTabs, MAX_CUSTOM_TABS);
            importedTabCount = cleanImportedTabs.length;
            const mergedTabs = sanitizeCustomTabList(
              [...cleanImportedTabs, ...state.customTabs],
              MAX_CUSTOM_TABS
            );
            state.customTabs = mergedTabs;
            persistCustomTabs();
            populateSelectors();
          }
          state.calendarSelectedDay = null;
          const latestDayKey = getSessionDayKey(merged[0]);
          if (latestDayKey) {
            const [y, m] = latestDayKey.split("-").map(Number);
            if (Number.isInteger(y) && Number.isInteger(m)) {
              state.calendarYear = y;
              state.calendarMonth = m - 1;
            }
          }
          await loadAndRenderHistory();
          const stats = computeHistoryStats(merged);
          const tabSuffix = importedTabCount > 0 ? `・カスタムTAB ${importedTabCount}件` : "";
          showNotice(
            `${parsed.items.length}件の練習データを読み込みました（合計 ${merged.length}件・${stats.practicedDays}日分${tabSuffix}）。`
          );
        } catch {
          showNotice("JSON ファイルの読み込みに失敗しました。");
        }
      });
    }

    // Practice Calendar navigation events
    if (dom.calPrevBtn) {
      dom.calPrevBtn.addEventListener("click", () => {
        const prev = new Date(state.calendarYear, state.calendarMonth - 1, 1);
        state.calendarYear = prev.getFullYear();
        state.calendarMonth = prev.getMonth();
        renderPracticeCalendar(state.historyItems);
      });
    }

    if (dom.calNextBtn) {
      dom.calNextBtn.addEventListener("click", () => {
        const next = new Date(state.calendarYear, state.calendarMonth + 1, 1);
        state.calendarYear = next.getFullYear();
        state.calendarMonth = next.getMonth();
        renderPracticeCalendar(state.historyItems);
      });
    }

    if (dom.calTodayBtn) {
      dom.calTodayBtn.addEventListener("click", () => {
        const now = new Date();
        state.calendarYear = now.getFullYear();
        state.calendarMonth = now.getMonth();
        state.calendarSelectedDay = null;
        renderPracticeCalendar(state.historyItems);
        renderFilteredHistoryList();
      });
    }

    if (dom.calClearFilterBtn) {
      dom.calClearFilterBtn.addEventListener("click", () => {
        state.calendarSelectedDay = null;
        renderPracticeCalendar(state.historyItems);
        renderFilteredHistoryList();
      });
    }

    // Fretboard diagram visibility toggle
    if (dom.fretboardToggleBtn) {
      dom.fretboardToggleBtn.addEventListener("click", () => {
        state.showFretboard = !state.showFretboard;
        persistPrefs();
        syncFretboardVisibilityUI();
      });
    }

    // Wait Mode toggle, style & skip events
    if (dom.waitModeToggleBtn) {
      dom.waitModeToggleBtn.addEventListener("click", () => {
        if (state.running || state.starting) return;
        state.waitModeEnabled = !state.waitModeEnabled;
        persistPrefs();
        syncWaitModeUI();
      });
    }

    if (dom.waitModeStyleSelect) {
      dom.waitModeStyleSelect.addEventListener("change", () => {
        if (state.running || state.starting) return;
        state.waitModeStyle = dom.waitModeStyleSelect.value === "step" ? "step" : "bar-strum";
        persistPrefs();
        syncWaitModeUI();
      });
    }

    if (dom.waitModeSkipBtn) {
      dom.waitModeSkipBtn.addEventListener("click", () => {
        const run = state.run;
        if (!state.running || !run || !run.waitMode || !run.waitController) return;
        const nowMs = performance.now();
        const res = run.waitController.skipCurrent(nowMs);
        if (res.event === "completed") {
          completeWaitModeRun(run, nowMs);
          return;
        }
        if (res.event === "advanced" && res.nextTarget) {
          updateWaitModeStage(run);
          setLiveFeedback(
            "idle",
            "スキップ",
            `「${res.completedStep?.target?.label || ""}」をスキップしました。次は「${res.nextTarget.label}」を弾きましょう`
          );
        }
      });
    }

    // Simple Recording & Playback events
    if (dom.jumpRecordingsBtn && dom.recordingsPanel) {
      dom.jumpRecordingsBtn.addEventListener("click", () => {
        dom.recordingsPanel.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }

    if (dom.autoRecordToggleBtn) {
      dom.autoRecordToggleBtn.addEventListener("click", () => {
        state.autoRecordEnabled = !state.autoRecordEnabled;
        persistPrefs();
        syncAutoRecordUI();
        syncFreeRecordingUI();
      });
    }

    if (dom.freeRecordBtn) {
      dom.freeRecordBtn.addEventListener("click", () => {
        if (state.freeRecording) {
          stopFreeRecording({ save: true });
        } else {
          startFreeRecording();
        }
      });
    }

    if (dom.clearRecordingsBtn) {
      dom.clearRecordingsBtn.addEventListener("click", async () => {
        if (state.recordings.length === 0) return;
        if (!window.confirm("ブラウザに保存されている録音をすべて削除しますか？")) {
          return;
        }
        await recordingStore.clear();
        clearScorecardRecording();
        await loadAndRenderRecordings();
        showNotice("保存済みの録音をすべて削除しました。");
      });
    }

    if (dom.scorecardRecordingAudio) {
      dom.scorecardRecordingAudio.addEventListener("play", () => {
        pauseOtherAudioPlayers(dom.scorecardRecordingAudio);
      });
    }

    if (dom.scorecardRecordingDownloadBtn) {
      dom.scorecardRecordingDownloadBtn.addEventListener("click", () => {
        const rec = state.scorecardRecording;
        if (!rec) return;
        triggerWavDownload(rec.wavBuffer || rec.wavBytes, rec.title, rec.createdAt);
      });
    }

    window.addEventListener("pagehide", () => {
      revokeRecordingListUrls();
      if (state.scorecardAudioUrl) {
        URL.revokeObjectURL(state.scorecardAudioUrl);
        state.scorecardAudioUrl = null;
      }
    });

    // Guitar Tuner Modal events
    dom.openTunerModalBtn.addEventListener("click", () => {
      openTunerModal();
    });

    dom.closeTunerModalBtn.addEventListener("click", closeTunerModal);
    dom.doneTunerModalBtn.addEventListener("click", closeTunerModal);
    dom.tunerModalBackdrop.addEventListener("click", (e) => {
      if (e.target === dom.tunerModalBackdrop) {
        closeTunerModal();
      }
    });

    dom.tunerPresetSelect.addEventListener("change", () => {
      state.tunerPresetId = dom.tunerPresetSelect.value;
      state.tunerTunedStrings.clear();
      resetTunerAnalysisState();
      renderTunerStrings();
      renderTunerIdleDisplay();
    });

    dom.tunerA4Select.addEventListener("change", () => {
      const nextA4 = Number(dom.tunerA4Select.value);
      state.tunerA4Hz = Number.isFinite(nextA4) && nextA4 >= 430 && nextA4 <= 450 ? nextA4 : 440;
      state.tunerTunedStrings.clear();
      resetTunerAnalysisState();
      renderTunerStrings();
      renderTunerIdleDisplay();
    });

    dom.tunerAutoBtn.addEventListener("click", () => {
      state.tunerLockedString = null;
      renderTunerStrings();
      renderTunerIdleDisplay();
    });

    dom.tunerStringGrid.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-string-number]");
      if (!btn) return;
      const num = Number(btn.dataset.stringNumber);
      if (!Number.isInteger(num) || num < 1 || num > 6) return;
      state.tunerLockedString = state.tunerLockedString === num ? null : num;
      state.tunerHoldString = null;
      state.tunerHoldStartMs = 0;
      renderTunerStrings();
      renderTunerIdleDisplay();
    });

    dom.tunerPlayRefBtn.addEventListener("click", async () => {
      const refStr = getActiveReferenceString();
      if (!refStr) return;
      state.tunerRefClickSeq += 1;
      const clickSeq = state.tunerRefClickSeq;
      state.tunerMuteUntilMs =
        performance.now() + TUNER_REF_TONE_SEC * 1000 + TUNER_REF_MUTE_TAIL_MS;
      resetTunerAnalysisState();
      renderTunerStrings();
      try {
        const played = await engine.playReferenceTone(refStr.freqHz, TUNER_REF_TONE_SEC);
        if (clickSeq !== state.tunerRefClickSeq || !state.tunerOpen) {
          return;
        }
        if (!played) {
          if (!engine.isReferenceTonePlaying()) {
            state.tunerMuteUntilMs = 0;
          }
          showNotice("基準音を再生できませんでした。ブラウザの音声設定を確認してください。");
          return;
        }
        state.tunerMuteUntilMs =
          performance.now() + TUNER_REF_TONE_SEC * 1000 + TUNER_REF_MUTE_TAIL_MS;
        resetTunerAnalysisState();
        renderTunerIdleDisplay(
          `${refStr.stringNumber}弦 ${refStr.noteName} の基準音を再生中... 鳴り終わったら弦を弾いてください`
        );
      } catch {
        if (clickSeq === state.tunerRefClickSeq && state.tunerOpen) {
          if (!engine.isReferenceTonePlaying()) {
            state.tunerMuteUntilMs = 0;
          }
          showNotice("基準音を再生できませんでした。ブラウザの音声設定を確認してください。");
        }
      }
    });

    dom.tunerResetChecksBtn.addEventListener("click", () => {
      state.tunerTunedStrings.clear();
      state.tunerHoldString = null;
      state.tunerHoldStartMs = 0;
      renderTunerStrings();
    });

    dom.tunerOpenAudioBtn.addEventListener("click", () => {
      closeTunerModal();
      openAudioModal();
    });

    dom.tunerListenToggleBtn.addEventListener("click", () => {
      if (state.tunerListening) {
        stopTunerListening({ releaseAudioIfOwned: false });
        renderTunerIdleDisplay("計測を一時停止しています。「計測を再開」で再開できます。");
      } else {
        startTunerListening();
      }
    });
  }

  // Initial bootstrap
  checkSecureContextAndMediaSupport();
  populateSelectors();
  populateTunerPresets();
  loadDeviceLatencyForCurrentDevice();
  setBpm(state.bpm);
  dom.loopSelect.value = state.loops;
  dom.difficultySelect.value = state.difficulty;
  syncAudioControlsUI();
  syncAutoRecordUI();
  syncFreeRecordingUI();
  syncFretboardVisibilityUI();
  syncWaitModeUI();
  renderTimelineGrid();
  updateChordStageForBar(0);
  renderCustomSequenceChips();
  bindEvents();

  async function loadPrivateTabs() {
    const res = await fetchPrivateTabs();
    if (res.ok && res.items.length > 0) {
      state.privateTabs = res.items;
      populateSelectors();
    }
  }

  // Async background initializations
  checkBackendHealth();
  loadPrivateTabs();
  loadAndRenderHistory();
  loadAndRenderRecordings();
  refreshAudioDevices();
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initApp);
  } else {
    initApp();
  }
}

if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
