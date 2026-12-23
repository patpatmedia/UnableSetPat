/**
 * Fortschrittsbalken des aktuellen Songs mit Section-Segmenten + Labels.
 * Gequeuete Sections werden hervorgehoben; Klick cuet eine Section (wenn
 * nicht gesperrt). Im Probemodus „Bearbeiten" setzt der Klick nur die
 * Ansicht (`viewSectionId`), Ableton bleibt unberührt.
 */

import { memo } from 'react';
import type { Section, Song } from '@unableset/shared';
import { selectPlaybackMode, useAppStore } from '../store.js';
import { navigate } from '../navigation.js';

/** memo + einzelne Werte aus dem Store: Positionsmeldungen bewegen nur den `Playhead`. */
export const SongProgress = memo(function SongProgress({
  song,
  big = false,
  entryId,
  viewSectionId,
}: {
  song: Song;
  big?: boolean;
  /** Setlist entry the song belongs to (keeps the edit cursor on it). */
  entryId?: string | undefined;
  /** Edit mode: section shown in the view (highlighted instead of the playing one). */
  viewSectionId?: string | undefined;
}) {
  const currentSectionId = useAppStore((s) => s.transport.currentSectionId);
  const queuedSectionId = useAppStore((s) => s.transport.queuedSectionId);
  const locked = useAppStore((s) => s.locked);
  const loopSectionId = useAppStore((s) => s.engine.loopSectionId);
  const editing = useAppStore((s) => selectPlaybackMode(s) === 'edit');

  const segments = song.sections.length > 0
    ? song.sections
    : [{ id: `${song.id}#full`, name: song.title, startBeat: song.startBeat, lengthBeats: song.lengthBeats }];

  return (
    <div data-testid="song-progress">
      <div className={`relative flex w-full overflow-hidden rounded-lg ${big ? 'h-16' : 'h-10'}`}>
        {segments.map((section) => {
          const width = song.lengthBeats > 0 ? (section.lengthBeats / song.lengthBeats) * 100 : 100;
          const isCurrent = editing ? viewSectionId === section.id : currentSectionId === section.id;
          const isQueued = queuedSectionId === section.id;
          const isLooped = loopSectionId === section.id;
          return (
            <button
              key={section.id}
              type="button"
              disabled={locked}
              aria-current={editing && isCurrent ? 'location' : undefined}
              title={section.note ? `${section.name}: ${section.note}` : section.name}
              onClick={() => navigate({ kind: 'section', songId: song.id, sectionId: section.id, entryId })}
              style={{ width: `${width}%` }}
              data-looping={isLooped ? 'true' : undefined}
              className={`relative h-full border-r border-stage-bg text-left transition-colors last:border-r-0 ${
                isQueued
                  ? 'bg-stage-warn/40'
                  : isLooped
                    ? 'bg-stage-ok/30'
                    : isCurrent
                      ? 'bg-stage-accent/40'
                      : 'bg-stage-surface-2 hover:bg-stage-border/60'
              }`}
            >
              {/* Läuft der Loop, pulsiert die ganze Section – auf einen Blick erkennbar */}
              {isLooped ? (
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-0 animate-loop-pulse rounded-sm ring-2 ring-inset ring-stage-ok bg-stage-ok/25"
                />
              ) : null}
              <span className="absolute inset-x-1 top-0.5 flex min-w-0 items-center gap-1">
                <span
                  className={`truncate text-[10px] font-semibold uppercase tracking-wide ${
                    isCurrent ? 'text-stage-accent' : 'text-stage-muted'
                  }`}
                >
                  {section.name}
                </span>
                {section.loop || isLooped ? (
                  <LoopMark section={section} active={isLooped} big={big} />
                ) : null}
              </span>
              {big && section.note ? (
                <span
                  className={`absolute inset-x-1 bottom-1 truncate text-[11px] leading-tight ${
                    isCurrent ? 'text-stage-text' : 'text-stage-muted'
                  }`}
                  data-testid="section-note-mini"
                >
                  {section.note}
                </span>
              ) : null}
            </button>
          );
        })}
        <Playhead song={song} />
      </div>
    </div>
  );
});

/** So fein wird die Position gezeigt (0,05 % ≈ halber Pixel); dazwischen kein neues Bild. */
const PROGRESS_STEPS = 2000;

/**
 * Bewusst ohne CSS-Transition: Die Linie wandert nur wenige Pixel pro Sekunde,
 * ein dauernd laufender Übergang ließe den Browser trotzdem jedes Bild (60–120×/s)
 * neu zusammensetzen.
 */
function Playhead({ song }: { song: Song }) {
  const progress = useAppStore((s) => {
    // Playhead only on the song that is actually playing (edit mode can show another one)
    const shown = selectPlaybackMode(s) !== 'edit' || s.transport.currentSongId === song.id;
    if (!shown || song.lengthBeats <= 0) return 0;
    const exact = (s.transport.positionBeats - song.startBeat) / song.lengthBeats;
    return Math.round(Math.min(1, Math.max(0, exact)) * PROGRESS_STEPS) / PROGRESS_STEPS;
  });
  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{ transform: `translateX(${progress * 100}%)` }}
      >
        <div className="h-full w-0.5 bg-stage-text" />
      </div>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 origin-left bg-stage-accent/15"
        style={{ transform: `scaleX(${progress})` }}
      />
    </>
  );
}

/**
 * Loop-Kennzeichen hinter dem Section-Label: immer sichtbar, wenn die Section
 * per `+LOOP`/`+LOOPFULL` loopt (vorher erkennbar), hervorgehoben, solange
 * der Loop läuft (auch bei einem von Hand gesetzten Loop).
 */
function LoopMark({ section, active, big }: { section: Section; active: boolean; big: boolean }) {
  const count = section.loop?.count;
  const label = typeof count === 'number' ? `${count}x` : '';
  const full = section.loop?.mode === 'full';
  return (
    <span
      data-testid="section-loop-mark"
      title={
        section.loop
          ? `Loop${typeof count === 'number' ? ` ${count} Durchläufe` : ' bis „Loop beenden"'}${full ? ', Sprung erst am Ende des Durchlaufs' : ''}`
          : 'Loop aktiv'
      }
      className={`flex shrink-0 items-center gap-0.5 rounded px-1 font-bold leading-none ${
        big ? 'text-base' : 'text-xs'
      } ${active ? 'animate-loop-pulse bg-stage-ok/25 text-stage-ok' : 'bg-stage-bg/40 text-stage-warn'}`}
    >
      ↻{label ? <span className="text-[10px]">{label}</span> : null}
      {full ? <span className="text-[9px]">FULL</span> : null}
    </span>
  );
}
