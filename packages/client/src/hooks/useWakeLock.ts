/**
 * Bildschirm wach halten: Das Display darf auf der Bühne nie ausgehen.
 *
 * 1. Screen-Wake-Lock-API — gibt es nur in sicheren Kontexten (HTTPS/localhost).
 * 2. Sonst (Geräte im LAN öffnen `http://<IP>`, z. B. per QR-Code): ein
 *    unsichtbares, lautloses Video. Browser erlauben den Start meist erst nach
 *    einer Berührung — bis dahin liefert der Hook `true` („bitte tippen").
 */

import { useEffect, useState } from 'react';

interface WakeLockSentinelLike {
  release(): Promise<void>;
}

/** Vor dem Ende (30 s) zurückspulen. */
const REWIND_AFTER_SECONDS = 20;
const GESTURES = ['touchend', 'click', 'keydown'] as const;

function createWakeVideo(): HTMLVideoElement {
  const video = document.createElement('video');
  video.title = 'UnableSet';
  video.dataset.testid = 'wake-video';
  video.setAttribute('aria-hidden', 'true');
  video.setAttribute('playsinline', '');
  video.disableRemotePlayback = true;
  // Bildschirmfüllend, weil Browser zu kleine Videos nicht als Wachhalter zählen.
  // Weder `muted` noch `loop` setzen: WebKit hält den Bildschirm dann nicht wach.
  video.style.cssText =
    'position:fixed;inset:0;width:100%;height:100%;object-fit:fill;opacity:0;pointer-events:none;z-index:-1';
  for (const [src, type] of [
    ['/wach.mp4', 'video/mp4'],
    ['/wach.webm', 'video/webm'],
  ] as const) {
    const source = document.createElement('source');
    source.src = src;
    source.type = type;
    video.append(source);
  }
  return video;
}

/** Hält den Bildschirm wach; `true`, solange dafür noch eine Berührung nötig ist. */
export function useWakeLock(): boolean {
  const [needsTap, setNeedsTap] = useState(false);

  useEffect(() => {
    let sentinel: WakeLockSentinelLike | null = null;
    let video: HTMLVideoElement | null = null;
    let disposed = false;

    const playVideo = async () => {
      if (disposed) return;
      if (!video) {
        const created = createWakeVideo();
        created.addEventListener('timeupdate', () => {
          if (created.currentTime > REWIND_AFTER_SECONDS) created.currentTime = 0;
        });
        created.addEventListener('ended', () => void playVideo());
        created.addEventListener('playing', () => {
          if (!disposed) setNeedsTap(false);
        });
        // Vom System angehalten (Anruf, andere App): die nächste Berührung startet neu
        created.addEventListener('pause', () => {
          if (!disposed && !created.ended) setNeedsTap(true);
        });
        document.body.append(created);
        video = created;
      }
      if (!video.paused) return;
      try {
        await video.play();
      } catch {
        if (!disposed && video.paused) setNeedsTap(true);
      }
    };

    const acquire = async () => {
      const wakeLock = (navigator as Navigator & {
        wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
      }).wakeLock;
      if (wakeLock) {
        try {
          const acquired = await wakeLock.request('screen');
          if (disposed) void acquired.release().catch(() => undefined);
          else sentinel = acquired;
          return;
        } catch {
          // z. B. Energiesparmodus — dann das Video versuchen
        }
      }
      if (document.visibilityState === 'visible') await playVideo();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void acquire();
    };
    // Synchron im Event starten, sonst zählt die Berührung nicht als Freigabe
    const onGesture = () => {
      if (video?.paused) void playVideo();
    };

    void acquire();
    document.addEventListener('visibilitychange', onVisibilityChange);
    for (const type of GESTURES) document.addEventListener(type, onGesture, true);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      for (const type of GESTURES) document.removeEventListener(type, onGesture, true);
      video?.pause();
      video?.remove();
      void sentinel?.release().catch(() => undefined);
    };
  }, []);

  return needsTap;
}
