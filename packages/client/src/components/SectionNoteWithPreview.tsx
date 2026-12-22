/**
 * Section-Notiz mit Vorschau der nächsten Section (Performance-/Probe-Ansicht).
 *
 * Umschließt die bestehende Notiz der aktuellen Section (`children`) und zeigt
 * ab der Hälfte der Section rechts daneben „→ Name + Notiz" der nächsten —
 * als Overlay, ohne das Layout darunter zu verschieben.
 * Logik: `nextSectionPreview.ts`. Animiert wird per Web Animations API, damit
 * die Notiz (inkl. Inline-Editor im Probemodus) nie neu gemountet wird.
 */

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import type { Song } from '@unableset/shared';
import {
  nextSectionPreviewAnimation,
  nextSectionPreviewState,
  type NextSectionPreviewState,
} from '../nextSectionPreview.js';

const FADE_MS = 300;
const SLIDE_MS = 400;

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function cancelAnimations(el: Element | null): void {
  if (el && typeof el.getAnimations === 'function') el.getAnimations().forEach((a) => a.cancel());
}

export function SectionNoteWithPreview({
  song,
  positionBeats,
  isPlaying,
  children,
}: {
  song: Song | undefined;
  positionBeats: number;
  isPlaying: boolean;
  children: ReactNode;
}) {
  const preview = nextSectionPreviewState(song, positionBeats, isPlaying);
  const currentRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const prevRef = useRef<NextSectionPreviewState | undefined>(undefined);
  /** Letzte Position der Vorschau + Kopie der alten Notiz — Ausgangspunkt für den Slide. */
  const lastPreviewRect = useRef<DOMRect | null>(null);
  const lastCurrentClone = useRef<Node | null>(null);

  useLayoutEffect(() => {
    const prev = prevRef.current;
    prevRef.current = preview;
    const current = currentRef.current;
    const ghost = ghostRef.current;
    const changed =
      !prev || prev.songId !== preview.songId || prev.currentId !== preview.currentId || prev.showPreview !== preview.showPreview;
    const animation = nextSectionPreviewAnimation(prev, preview, prefersReducedMotion());

    if (changed && animation === 'none') {
      // Sprung/Seek/Stop: laufende Animationen sofort beenden, neuen Zustand zeigen
      cancelAnimations(current);
      cancelAnimations(previewRef.current);
      ghost?.replaceChildren();
    }

    if (animation === 'fade-in' && previewRef.current?.animate) {
      previewRef.current.animate(
        [
          { opacity: 0, transform: 'translateX(0.75rem)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: FADE_MS, easing: 'ease-out' },
      );
    }

    if (animation === 'slide' && current?.animate) {
      const from = lastPreviewRect.current;
      const to = current.getBoundingClientRect();
      const dx = from ? from.left - to.left : 0;
      const dy = from ? from.top - to.top : 0;
      current.animate(
        [
          { opacity: 0.6, transform: `translate(${dx}px, ${dy}px) scale(0.6)`, transformOrigin: 'top left' },
          { opacity: 1, transform: 'none', transformOrigin: 'top left' },
        ],
        { duration: SLIDE_MS, easing: 'ease-out' },
      );
      // Alte Notiz ist überholt: als Kopie kurz ausblenden
      const clone = lastCurrentClone.current;
      if (ghost && clone) {
        ghost.replaceChildren(clone);
        ghost
          .animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, easing: 'ease-in', fill: 'forwards' })
          .finished.then(() => ghost.replaceChildren(), () => undefined);
      }
    }

    // Für einen möglichen Slide merken, solange die Vorschau sichtbar ist
    if (preview.showPreview && previewRef.current && current) {
      lastPreviewRect.current = previewRef.current.getBoundingClientRect();
      const clone = current.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('[data-testid]').forEach((el) => el.removeAttribute('data-testid'));
      lastCurrentClone.current = clone;
    } else {
      lastPreviewRect.current = null;
      lastCurrentClone.current = null;
    }
  });

  return (
    // Die Vorschau liegt absolut über der rechten Seite und nimmt keinen Platz im
    // Layout ein: beim Ein-/Ausblenden verschiebt sich darunter nichts. Hat
    // die nächste Section eine Notiz, bleibt rechts von Anfang an Platz für sie frei
    // (ab sm) — sonst würde der Text zur Hälfte umbrechen. Ohne Vorschau: volle Breite.
    <div className="relative">
      <div className={`relative min-w-0 ${preview.next ? 'sm:pr-[calc(min(33.333%,20rem)+1rem)]' : ''}`}>
        <div ref={currentRef}>{children}</div>
        <div ref={ghostRef} aria-hidden inert className="pointer-events-none absolute inset-x-0 top-0" />
      </div>
      {preview.showPreview && preview.next ? (
        <div
          ref={previewRef}
          className="absolute right-0 top-3 z-10 w-1/2 min-w-0 rounded-xl border border-stage-border bg-stage-surface-2 px-3 py-2 shadow-lg sm:w-1/3 sm:max-w-xs"
          data-testid="next-section-preview"
        >
          <p className="text-xs font-bold uppercase tracking-wider text-stage-muted">
            <span aria-hidden className="mr-1 text-stage-accent">→</span>
            <span className="sr-only">Nächste Section: </span>
            <span data-testid="next-section-preview-name">{preview.next.name}</span>
          </p>
          <p className="mt-0.5 whitespace-pre-line text-sm text-stage-text" data-testid="next-section-preview-note">
            {preview.next.note}
          </p>
        </div>
      ) : null}
    </div>
  );
}
