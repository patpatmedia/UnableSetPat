/**
 * „Notiz der nächsten Section schon anzeigen" (Performance-/Probe-Ansicht).
 *
 * Reine Logik, ohne React/DOM: Ab der Hälfte der aktuellen Section zeigt die
 * Ansicht rechts neben der Section-Notiz eine kleine Vorschau der nächsten
 * Section (→ Name + Notiz). Der Zustand hängt nur an der Playhead-Position;
 * animiert wird nur beim natürlichen Weiterlaufen, nie bei Sprüngen.
 */

import type { Section, Song } from '@unableset/shared';

/** Größter Positionsschritt (Beats) zwischen zwei Updates, der noch als „läuft normal weiter" gilt. */
export const MAX_NATURAL_STEP_BEATS = 2;

export interface NextSectionPreviewState {
  songId: string | undefined;
  /** Section unter dem Playhead (Sections mit Länge 0 sind nie „aktuell"). */
  currentId: string | undefined;
  /** Nächste Section mit Notiz; fehlt bei letzter Section oder ohne Notiz. */
  next: { id: string; name: string; note: string } | undefined;
  /** Vorschau sichtbar (ab Hälfte der aktuellen Section). */
  showPreview: boolean;
  positionBeats: number;
  isPlaying: boolean;
}

/** Leitet den Vorschau-Zustand rein aus Song + Position ab. */
export function nextSectionPreviewState(
  song: Song | undefined,
  positionBeats: number,
  isPlaying: boolean,
): NextSectionPreviewState {
  const base: NextSectionPreviewState = {
    songId: song?.id,
    currentId: undefined,
    next: undefined,
    showPreview: false,
    positionBeats,
    isPlaying,
  };
  if (!song) return base;
  const index = song.sections.findIndex(
    (s) => s.lengthBeats > 0 && positionBeats >= s.startBeat && positionBeats < s.startBeat + s.lengthBeats,
  );
  if (index < 0) return base;
  const current = song.sections[index] as Section;
  // Nächste Section, die wirklich gespielt wird (Länge 0 überspringen)
  const following = song.sections.slice(index + 1).find((s) => s.lengthBeats > 0);
  const note = following?.note?.trim();
  // Nächste Section ohne Notiz: keine Vorschau (nur der Name wäre Rauschen)
  const next = following && note ? { id: following.id, name: following.name, note } : undefined;
  const halfway = current.startBeat + current.lengthBeats / 2;
  return { ...base, currentId: current.id, next, showPreview: next !== undefined && positionBeats >= halfway };
}

export type NextSectionPreviewAnimation = 'none' | 'fade-in' | 'slide';

/**
 * Welche Animation zwischen zwei Zuständen läuft:
 * - `fade-in`: Vorschau erscheint, weil die Hälfte normal erreicht wurde.
 * - `slide`: die gezeigte Vorschau wird zur aktuellen Section (Übergang).
 * - `none`: alles andere — Sprung/Seek, Songwechsel, Stop, Loop-Rücksprung,
 *   reduzierte Bewegung. Dann wird einfach der neue Zustand gezeigt.
 */
export function nextSectionPreviewAnimation(
  prev: NextSectionPreviewState | undefined,
  now: NextSectionPreviewState,
  reducedMotion: boolean,
): NextSectionPreviewAnimation {
  if (reducedMotion || !prev || !prev.isPlaying || !now.isPlaying) return 'none';
  if (prev.songId === undefined || prev.songId !== now.songId) return 'none';
  const step = now.positionBeats - prev.positionBeats;
  if (step < 0 || step > MAX_NATURAL_STEP_BEATS) return 'none';
  if (prev.showPreview && prev.next && now.currentId === prev.next.id && prev.currentId !== now.currentId) {
    return 'slide';
  }
  if (!prev.showPreview && now.showPreview && prev.currentId === now.currentId) return 'fade-in';
  return 'none';
}
