/**
 * Akkord-Laufband: chords of the current song as a horizontal strip that
 * scrolls under a fixed playhead in sync with playback. Section labels and
 * separators come from the chord file; at the end of a section the next one
 * is already visible, and when the next song follows without a stop its
 * first chord section appears behind a song separator.
 *
 * All timing/layout is in the pure functions of `@unableset/shared`
 * (`buildChordStrip`, `chordStripOffset`, `visibleChordStripItems`). The
 * offset is derived from the position only (no timers): `useLivePosition`
 * extrapolates between Live's ~10 Hz updates once per animation frame, a
 * jump or tempo change simply yields a new position.
 *
 * Renders nothing when the current song has no chord file.
 */

import { useEffect, useMemo, useState } from 'react';
import {
  adaptiveChordPixelsPerBeat,
  buildChordStrip,
  chordStripBasePixelsPerBeat,
  chordChartForSong,
  chordStripOffset,
  continuesIntoNextSong,
  currentChordItemKey,
  findSongAtBeat,
  songWithOverrides,
  stripBeatAt,
  visibleChordStripItems,
  type ChordStripViewport,
} from '@unableset/shared';
import { selectActiveSetlist, selectNextSongEntry, useAppStore } from '../store.js';
import { useLivePosition } from '../hooks/useLivePosition.js';
import { useChordCharts, usePrefersReducedMotion } from '../chords/useChordCharts.js';

export interface ChordStripProps {
  /** Pixels per beat; default from the setting „sichtbare Takte" (and adaptive zoom). */
  pixelsPerBeat?: number;
  /** Playhead position as a fraction of the width. */
  playheadFraction?: number;
}

export function ChordStrip({ pixelsPerBeat, playheadFraction = 0.25 }: ChordStripProps) {
  const songs = useAppStore((s) => s.songs);
  const setlists = useAppStore((s) => s.setlists);
  const activeSetlistId = useAppStore((s) => s.activeSetlistId);
  const engine = useAppStore((s) => s.engine);
  const currentSongId = useAppStore((s) => s.transport.currentSongId);
  const position = useLivePosition();
  const chordBars = useAppStore((s) => s.chordBars);
  const adaptiveZoom = useAppStore((s) => s.chordAdaptiveZoom);
  const reducedMotion = usePrefersReducedMotion();

  const fallbackSong = findSongAtBeat(songs, position);
  const song = (currentSongId ? songs.find((candidate) => candidate.id === currentSongId) : undefined) ?? fallbackSong;
  const chordsRevision = useAppStore((s) => s.chordsRevision);
  // Neu laden beim Songwechsel und wenn die Akkord-Spur in Live neu gelesen wurde
  const files = useChordCharts(song ? `${song.id}#${chordsRevision}` : undefined);

  // Callback ref: the strip mounts only once chord data exists
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!container) return undefined;
    const measure = () => setWidth(container.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [container]);

  // Rebuilt only when song data, setlist, engine (queue, current entry) or files change — not per frame
  const strip = useMemo(() => {
    if (!song) return undefined;
    const chart = chordChartForSong(song, files);
    if (!chart) return undefined;
    const state = { ...useAppStore.getState(), songs, setlists, activeSetlistId, engine };
    const setlist = selectActiveSetlist(state);
    const entry = setlist?.entries.find((candidate) => candidate.entryId === engine.currentEntryId);
    // Setlist overrides (e.g. „Stop: ja") decide whether playback runs on — like in the host
    const resolved = entry && entry.kind !== 'program' && entry.songId === song.id ? songWithOverrides(song, entry) : song;
    const nextSong = selectNextSongEntry(state, entry?.entryId)?.song;
    const continues = continuesIntoNextSong(resolved, nextSong, engine.queued !== undefined);
    return buildChordStrip({
      current: { song, chart },
      ...(continues && nextSong ? { next: { song: nextSong, chart: chordChartForSong(nextSong, files) } } : {}),
    });
  }, [song, files, songs, setlists, activeSetlistId, engine]);

  if (!song || !strip || strip.items.length === 0) return null;

  const stripBeat = stripBeatAt(song, position);
  // Reduced motion: move in whole beats instead of a continuous glide
  const scrollBeat = reducedMotion ? Math.floor(stripBeat) : stripBeat;
  const basePixelsPerBeat = chordStripBasePixelsPerBeat(width, chordBars);
  // Adaptiv: um den Playhead verankert, weich rein/raus (stetig in der Position)
  const zoomed = adaptiveZoom ? adaptiveChordPixelsPerBeat(strip, scrollBeat, basePixelsPerBeat) : basePixelsPerBeat;
  const viewport: ChordStripViewport = {
    width,
    pixelsPerBeat: pixelsPerBeat ?? zoomed,
    playheadFraction,
    overscan: width / 2,
  };
  const offset = chordStripOffset(scrollBeat, viewport);
  const visible = width > 0 ? visibleChordStripItems(strip, scrollBeat, viewport) : [];
  const activeKey = currentChordItemKey(strip, stripBeat);

  return (
    <section
      className="rounded-2xl border border-stage-border bg-stage-surface p-3 sm:p-4"
      aria-label="Akkord-Laufband"
      data-testid="chord-strip"
    >
      <div ref={setContainer} className="relative h-24 overflow-hidden rounded-xl bg-stage-surface-2 sm:h-28" aria-hidden>
        <div
          className="absolute inset-y-0 left-0 will-change-transform"
          style={{ transform: `translate3d(${-offset}px, 0, 0)` }}
        >
          {visible.map(({ item, x, width: itemWidth }) => {
            if (item.kind === 'song') {
              return (
                <div
                  key={item.key}
                  className="absolute inset-y-0 border-l-4 border-stage-warn"
                  style={{ left: x }}
                  data-testid="chord-strip-next-song"
                >
                  <span className="absolute left-1 top-1 whitespace-nowrap rounded bg-stage-warn/20 px-1.5 text-xs font-black uppercase tracking-wide text-stage-warn">
                    ▶ {item.title}
                  </span>
                </div>
              );
            }
            if (item.kind === 'section') {
              return (
                <div
                  key={item.key}
                  className={`absolute inset-y-0 border-l border-stage-border ${item.songIndex === 1 ? 'bg-stage-warn/5' : ''}`}
                  style={{ left: x, width: itemWidth }}
                >
                  <span
                    className={`absolute left-1 truncate text-[11px] font-semibold uppercase tracking-wide text-stage-muted ${
                      item.songIndex === 1 ? 'top-6' : 'top-1'
                    }`}
                    style={{ maxWidth: Math.max(0, itemWidth - 8) }}
                  >
                    {item.name}
                  </span>
                </div>
              );
            }
            const active = item.key === activeKey;
            const past = item.songIndex === 0 && item.endBeat <= stripBeat;
            return (
              <div
                key={item.key}
                className={`absolute bottom-2 flex h-12 items-center overflow-hidden rounded-md border-l-2 px-1.5 sm:h-14 ${
                  active
                    ? 'border-stage-accent bg-stage-accent/25 text-stage-text'
                    : past
                      ? 'border-stage-border text-stage-muted/50'
                      : 'border-stage-muted/60 text-stage-text'
                }`}
                style={{ left: x, width: Math.max(0, itemWidth - 2) }}
                data-active={active}
              >
                <span
                  className={`whitespace-nowrap font-bold ${
                    item.chord.length > 4 ? 'text-lg sm:text-xl' : item.chord.length > 3 ? 'text-xl sm:text-2xl' : 'text-2xl sm:text-3xl'
                  }`}
                >
                  {item.chord}
                </span>
              </div>
            );
          })}
        </div>
        {/* Playhead */}
        <div
          className="pointer-events-none absolute inset-y-0 w-0.5 bg-stage-text"
          style={{ left: `${playheadFraction * 100}%` }}
        />
      </div>
    </section>
  );
}
