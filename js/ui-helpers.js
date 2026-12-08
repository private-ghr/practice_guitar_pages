export const SUBBEAT_LABELS = ["1", "＆", "2", "＆", "3", "＆", "4", "＆"];

export const CHORD_TIPS = {
  F: "人差し指の少し側面で1・2・6弦を押さえると鳴りやすいです",
  Bm: "2フレットを軽くセーハし、先に中指・薬指・小指を置くと安定します",
  "F#m": "人差し指の上に中指を重ねてセーハを補助するのもおすすめです",
  C: "6弦は弾かず（ミュート）、5弦から1弦をクリアに鳴らしましょう",
  D: "4弦から1弦を中心に弾くと濁らずきれいに響きます",
  G: "6弦3フレットをしっかり押さえて大きくストロークしましょう",
  Em: "中指と薬指の2本だけ。力を抜いて全弦を響かせましょう",
  Am: "Cコードと形が似ています。5弦から下を鳴らしましょう",
};

export function readStorageJson(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) {
      return fallback;
    }
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function writeStorageJson(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private-mode failures
  }
}

export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

export function clearElement(el) {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

export function formatOffsetLabel(avgOffsetMs, matchedCount) {
  if (!matchedCount) {
    return "判定なし";
  }
  if (avgOffsetMs >= 15) {
    return `+${avgOffsetMs}ms 遅れ気味`;
  }
  if (avgOffsetMs <= -15) {
    return `${avgOffsetMs}ms 走り気味`;
  }
  const prefix = avgOffsetMs > 0 ? "+" : "";
  return `${prefix}${avgOffsetMs}ms ジャスト`;
}

export function formatTimestamp(isoString) {
  if (!isoString) {
    return "";
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const m = date.getMonth() + 1;
  const d = date.getDate();
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${m}/${d} ${hh}:${mm}`;
}

export function computeRank(score) {
  if (score >= 90) return "S";
  if (score >= 80) return "A";
  if (score >= 65) return "B";
  return "C";
}

export function describeCoachFallback(result) {
  switch (result?.code) {
    case "disabled":
      return "ローカル agy コーチは現在オフに設定されています（サーバー設定で有効化できます）。上の内蔵アドバイスを参考にしてください。";
    case "not_found":
      return "この環境で `agy` コマンドが見つかりませんでした。上の内蔵アドバイスをそのまま活用できます。";
    case "timeout":
      return "ローカル `agy` からの応答がタイムアウトしました。少し時間をおいて「agy にアドバイスをもらう」を再度お試しください。";
    case "network_error":
      return "ローカルサーバーに接続できませんでした。オフラインでも上の内蔵アドバイスは利用できます。";
    default:
      return `ローカル agy コーチから回答を取得できませんでした（${result?.error || "不明なエラー"}）。上の内蔵アドバイスをご確認ください。`;
  }
}

export function isStandalonePwa(win = typeof window !== "undefined" ? window : null) {
  if (!win) return false;
  const mediaStandalone = Boolean(win.matchMedia?.("(display-mode: standalone)")?.matches);
  const iosStandalone = Boolean(win.navigator?.standalone);
  return mediaStandalone || iosStandalone;
}

export function buildMicPermissionHelp({ standalone = false, userAgent = "" } = {}) {
  const isIos = /iPhone|iPad|iPod/i.test(userAgent);
  if (standalone) {
    if (isIos) {
      return "ホーム画面アプリ（PWA）ではアドレスバーが表示されません。拒否された場合は iOS「設定」→「Safari」→「マイク」を確認するか、一度 Safari で開き直して許可してください。";
    }
    return "アプリ版（PWA）ではアドレスバーが表示されません。ウィンドウ右上の「⋮」メニュー →「アプリ情報」または「サイトの設定」→「マイク」を「許可」に変更してください（見当たらない場合は通常のブラウザで開き直して許可してください）。";
  }
  if (isIos) {
    return "Safari のアドレスバー付近の「ぁあ / 設定」アイコン →「Webサイトの設定」→「マイク」を「許可」に変更してください。";
  }
  return "ブラウザのアドレスバー左端（チューニング/鍵アイコン）またはマイクアイコンから「マイク」を「許可」に変更し、ページを再読み込みしてください。";
}
