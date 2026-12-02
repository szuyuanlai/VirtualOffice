"use client";

export type DesktopNotificationPermission =
  | NotificationPermission
  | "unsupported";

const NOTIF_ENABLED_KEY = "vo_desktop_notif_enabled";

export function getNotificationUserEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const val = window.localStorage.getItem(NOTIF_ENABLED_KEY);
    if (val === null) return true;
    return val === "true";
  } catch {
    return true;
  }
}

export function setNotificationUserEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(NOTIF_ENABLED_KEY, String(enabled));
  } catch {
    // Ignore storage restrictions
  }
}

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === "suspended") {
    void sharedAudioCtx.resume().catch(() => {
      // Browser autoplay policy until user interacts
    });
  }
  return sharedAudioCtx;
}

/**
 * Unlocks Web AudioContext on the first user gesture so background notification
 * chimes and ringtones can play smoothly.
 */
export function unlockAudioOnFirstGesture(): () => void {
  if (typeof window === "undefined") return () => {};
  const unlock = () => {
    const ctx = getAudioContext();
    if (ctx && ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  };
  window.addEventListener("pointerdown", unlock, { passive: true });
  window.addEventListener("keydown", unlock, { passive: true });
  return () => {
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  };
}

/**
 * Plays a gentle two-tone ascending chime (C6 -> E6) using native Web Audio API.
 * No external audio files required.
 */
export function playMessageChime(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const notes = [
      { freq: 1046.5, start: 0, dur: 0.16 }, // C6
      { freq: 1318.51, start: 0.11, dur: 0.24 }, // E6
    ];

    notes.forEach(({ freq, start, dur }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + start);

      gain.gain.setValueAtTime(0.0001, now + start);
      gain.gain.exponentialRampToValueAtTime(0.11, now + start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + start);
      osc.stop(now + start + dur + 0.02);
    });
  } catch {
    // Ignore audio synthesis errors in restricted environments
  }
}

/**
 * Plays a single dual-burst incoming call ringtone pulse.
 */
function playRingtoneBurst(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const bursts = [
      { start: 0, dur: 0.22 },
      { start: 0.3, dur: 0.26 },
    ];

    bursts.forEach(({ start, dur }) => {
      const oscA = ctx.createOscillator();
      const oscB = ctx.createOscillator();
      const gain = ctx.createGain();

      oscA.type = "sine";
      oscB.type = "triangle";
      oscA.frequency.setValueAtTime(880, now + start); // A5
      oscB.frequency.setValueAtTime(1108.73, now + start); // C#6

      gain.gain.setValueAtTime(0.0001, now + start);
      gain.gain.exponentialRampToValueAtTime(0.1, now + start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);

      oscA.connect(gain);
      oscB.connect(gain);
      gain.connect(ctx.destination);

      oscA.start(now + start);
      oscB.start(now + start);
      oscA.stop(now + start + dur + 0.02);
      oscB.stop(now + start + dur + 0.02);
    });
  } catch {
    // Ignore audio errors
  }
}

/**
 * Starts a repeating incoming-call ringtone loop.
 * Returns a cleanup stop() function.
 */
export function startCallRingtoneLoop(): () => void {
  playRingtoneBurst();
  const intervalId = setInterval(() => {
    playRingtoneBurst();
  }, 2200);

  return () => {
    clearInterval(intervalId);
  };
}

export function isNotificationSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export function getDesktopNotificationPermission(): DesktopNotificationPermission {
  if (!isNotificationSupported()) return "unsupported";
  return Notification.permission;
}

export async function requestDesktopNotificationPermission(): Promise<DesktopNotificationPermission> {
  if (!isNotificationSupported()) return "unsupported";
  try {
    const perm = await Notification.requestPermission();
    return perm;
  } catch {
    return Notification.permission;
  }
}

export function sendDesktopMessageNotification(params: {
  title: string;
  body: string;
  icon?: string | null;
  tag: string;
  onClick: () => void;
}): Notification | null {
  if (
    !isNotificationSupported() ||
    Notification.permission !== "granted" ||
    !getNotificationUserEnabled()
  ) {
    return null;
  }
  try {
    const notification = new Notification(params.title, {
      body: params.body,
      icon: params.icon || undefined,
      tag: params.tag,
    });
    notification.onclick = () => {
      window.focus();
      params.onClick();
      notification.close();
    };
    return notification;
  } catch {
    return null;
  }
}

export function sendDesktopCallNotification(params: {
  callerName: string;
  callerAvatarUrl?: string | null;
  callerMemberId: string;
  onClick: () => void;
}): Notification | null {
  if (
    !isNotificationSupported() ||
    Notification.permission !== "granted" ||
    !getNotificationUserEnabled()
  ) {
    return null;
  }
  try {
    const notification = new Notification(`${params.callerName} 正在呼叫你...`, {
      body: "點擊返回 VirtualOffice 並顯示 1 對 1 私密語音接聽畫面",
      icon: params.callerAvatarUrl || undefined,
      tag: `incoming-call-${params.callerMemberId}`,
      requireInteraction: true,
    });
    notification.onclick = () => {
      window.focus();
      params.onClick();
      notification.close();
    };
    return notification;
  } catch {
    return null;
  }
}
