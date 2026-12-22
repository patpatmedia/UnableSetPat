/**
 * Vollbild-Knopf. iPad, Android und Desktop können echtes Vollbild (auch über
 * http im LAN). Safari auf dem iPhone erlaubt es nur für Videos — dort erklärt
 * der Knopf stattdessen den Weg über den Home-Bildschirm. Läuft die Seite schon
 * als Home-Bildschirm-App, ist sie bildschirmfüllend und der Knopf entfällt.
 */

import { useEffect, useState } from 'react';

/** Safari vor 16.4 (ältere iPads) kennt nur die Varianten mit Präfix. */
type WebkitDocument = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => void;
};
type WebkitElement = HTMLElement & { webkitRequestFullscreen?: () => void };

const doc = document as WebkitDocument;
const EVENTS = ['fullscreenchange', 'webkitfullscreenchange'] as const;

const isSupported = () => Boolean(doc.fullscreenEnabled ?? doc.webkitFullscreenEnabled);
const isActive = () => Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement);
const isHomeScreenApp = () =>
  (navigator as Navigator & { standalone?: boolean }).standalone === true ||
  window.matchMedia('(display-mode: standalone)').matches;

async function toggleFullscreen(): Promise<void> {
  const root = document.documentElement as WebkitElement;
  try {
    if (isActive()) {
      if (doc.exitFullscreen) await doc.exitFullscreen();
      else doc.webkitExitFullscreen?.();
    } else if (root.requestFullscreen) await root.requestFullscreen();
    else root.webkitRequestFullscreen?.();
  } catch {
    // Vom Browser abgelehnt — Ansicht bleibt, wie sie ist
  }
}

export function FullscreenButton({ className = '' }: { className?: string }) {
  const [active, setActive] = useState(isActive);
  const [hint, setHint] = useState(false);
  const [homeScreenApp] = useState(isHomeScreenApp);

  useEffect(() => {
    const update = () => setActive(isActive());
    for (const type of EVENTS) document.addEventListener(type, update);
    return () => {
      for (const type of EVENTS) document.removeEventListener(type, update);
    };
  }, []);

  if (homeScreenApp) return null;
  const label = active ? 'Vollbild verlassen' : 'Vollbild';

  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={label}
        data-testid="fullscreen-toggle"
        onClick={() => (isSupported() ? void toggleFullscreen() : setHint(!hint))}
        className={`flex size-11 shrink-0 items-center justify-center rounded-full border border-stage-border bg-stage-surface-2 ${className}`}
      >
        <svg
          viewBox="0 0 24 24"
          className="size-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path
            d={
              active
                ? 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5'
                : 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'
            }
          />
        </svg>
      </button>
      {hint ? (
        <button
          type="button"
          data-testid="fullscreen-hint"
          onClick={() => setHint(false)}
          className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 mx-auto max-w-md rounded-xl border border-stage-accent bg-stage-surface p-4 text-left text-base"
        >
          <span className="block font-bold">Vollbild auf dem iPhone</span>
          In Safari „Teilen“ → „Zum Home-Bildschirm“ wählen und UnableSet dann über das neue Icon öffnen.
          <span className="mt-2 block text-sm text-stage-muted">Tippen zum Schließen</span>
        </button>
      ) : null}
    </>
  );
}
