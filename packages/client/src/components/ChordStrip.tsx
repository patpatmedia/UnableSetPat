/**
 * Akkord-Laufband: chords of the current song as a horizontal strip that
 * scrolls under a fixed playhead in sync with playback. Section labels and
 * separators come from the chord file; at the end of a section the next one
 * is already visible, and when the next song follows without a stop its
 * first chord section appears behind a song separator.
 *
 * All timing/layout is in the pure functions of `@unableset/shared`
 * (`buildChordStrip`, `chordStripOffset`, `visibleChordStripItems`). While
 * playing, each animation frame only moves the finished strip (one transform,
 * no React render); React renders again only when something visible changes:
 * the active chord, items entering/leaving, or the adaptive zoom.
 *
 * During a section loop the section is tinted green and labelled „Loop"; the
 * strip stands still with the whole section visible and only the line moves —
 * unless its chords would get too narrow to read; then it scrolls within the loop.
 *
 * Renders nothing when the current song has no chord file.
 */

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  adaptiveChordZoom,
  buildChordStrip,
  chordStripBasePixelsPerBeat,
  chordChartForSong,
  chordStripOffset,
  nashvilleNumber,
  continuesIntoNextSong,
  currentChordItemKey,
  loopStripView,
  markLoopInStrip,
  readablePixelsPerBeat,
  songWithOverrides,
  stripBeatAt,
  visibleChordStripItems,
  type ChordStripViewport,
} from '@unableset/shared';
import {
  selectActiveSetlist,
  selectLoopedSection,
  selectNextSongEntry,
  selectPlayingSong,
  useAppStore,
} from '../store.js';
import { livePosition } from '../hooks/useLivePosition.js';
import { useChordCharts, usePrefersReducedMotion } from '../chords/useChordCharts.js';

export interface ChordStripProps {
  /** Pixels per beat; default from the setting „sichtbare Takte" (and adaptive zoom). */
  pixelsPerBeat?: number;
  /** Playhead position as a fraction of the width. */
  playheadFraction?: number;
  /** Große Darstellung (reine Akkord-Ansicht auf einem eigenen Gerät). */
  big?: boolean;
  /** Nashville-Nummern statt Akkordnamen (ohne Tonart bleibt der Akkordname). */
  nashville?: boolean;
  /** Nur mit `big`: Größe von Schrift, Höhe und Takten (1 = normal). */
  scale?: number;
}

/** Anteil der Laufband-Höhe für die Akkord-Kästen (`big`); darüber stehen die Section-Namen. */
const BIG_BOX_FRACTION = 0.61;

/**
 * `big`: In dieser Schriftgröße (px) soll jeder Akkordname mindestens passen —
 * auf dem iPhone kleiner, damit auch die nächsten Akkorde zu sehen sind.
 */
function bigReadableFontPx(width: number): number {
  return Math.min(48, Math.max(26, width * 0.035));
}

/** `big`: Lieber kleiner schreiben als abschneiden; darunter ist es nicht mehr lesbar. */
const BIG_MIN_FONT_PX = 9;

/** Schrift wie `font-bold` in der App (Tailwind-Standard). */
const LABEL_FONT = 'ui-sans-serif, system-ui, sans-serif';
const labelWidths = new Map<string, number>();
let labelContext: CanvasRenderingContext2D | null | undefined;

/** Echte Textbreite pro px Schriftgröße („Dm" ist je Zeichen viel breiter als „Gsus4"). */
function labelWidthPerPx(text: string): number {
  let result = labelWidths.get(text);
  if (result === undefined) {
    labelContext ??= document.createElement('canvas').getContext('2d');
    if (labelContext) labelContext.font = `bold 100px ${LABEL_FONT}`;
    const measured = labelContext ? labelContext.measureText(text).width / 100 : 0;
    // Etwas Luft; ohne Canvas grob nach Zeichenzahl
    result = measured > 0 ? measured * 1.03 : Math.max(1, text.length) * 0.8;
    labelWidths.set(text, result);
  }
  return result;
}

/** Innenabstand und Rand eines Akkord-Kastens (px). */
const BOX_PADDING_PX = 14;

/** Schriftgröße (px), damit der Akkordname in die Breite passt — zwischen min und max. */
function fittedFontPx(text: string, boxWidth: number, max: number, min: number): number {
  const fit = (boxWidth - BOX_PADDING_PX) / labelWidthPerPx(text);
  return Math.max(min, Math.min(max, fit));
}

/** Breite (px), ab der ein Akkordname in dieser Schriftgröße passt (Gegenstück zu `fittedFontPx`). */
function widthForFont(text: string, fontPx: number): number {
  return Math.max(1, text.length) * 0.62 * fontPx + 16;
}

/** Zoom-Änderungen darunter (0,3 %) sieht man nicht — dafür nicht neu rendern. */
const ZOOM_STEP = 0.003;

/** Dauer (ms) des Übergangs zwischen mitlaufendem und stehendem Band (Loop). */
const LOOP_VIEW_MS = 350;

/** ~30 Bilder/s: reicht für das langsame Band, und die Last hängt direkt an der Bildrate. */
const MIN_FRAME_MS = 28;

/** Auf ganze Geräte-Pixel: gleiche Stelle → gar kein neues Bild. */
function snapToDevicePixel(px: number): number {
  const ratio = window.devicePixelRatio || 1;
  return Math.round(px * ratio) / ratio;
}

function moveTo(element: HTMLElement | null, x: number): void {
  const transform = `translate3d(${snapToDevicePixel(x)}px, 0px, 0px)`;
  if (element && element.style.transform !== transform) element.style.transform = transform;
}

export const ChordStrip = memo(function ChordStrip({ pixelsPerBeat, playheadFraction = 0.25, big = false, nashville = false, scale = 1 }: ChordStripProps) {
  const songs = useAppStore((s) => s.songs);
  const song = useAppStore(selectPlayingSong);
  const setlists = useAppStore((s) => s.setlists);
  const activeSetlistId = useAppStore((s) => s.activeSetlistId);
  const engine = useAppStore((s) => s.engine);
  const chordBars = useAppStore((s) => s.chordBars);
  const adaptiveZoom = useAppStore((s) => s.chordAdaptiveZoom);
  const nashvilleBadge = useAppStore((s) => s.chordNashvilleBadge) && !nashville;
  const reducedMotion = usePrefersReducedMotion();
  const isPlaying = useAppStore((s) => s.transport.isPlaying);
  const stoppedPosition = useAppStore((s) => (s.transport.isPlaying ? null : s.transport.positionBeats));
  // Position des letzten nötigen Renders; dazwischen verschiebt die Frame-Schleife nur das Band
  const [renderedPosition, setRenderedPosition] = useState(() => livePosition());
  // Loop-Ansicht beim letzten Render: 0 = Band läuft mit, 1 = Section steht still
  const [renderedHold, setRenderedHold] = useState(0);
  // Im Stopp mitführen, damit Play ohne Sprung an der richtigen Stelle beginnt
  if (stoppedPosition !== null && stoppedPosition !== renderedPosition) setRenderedPosition(stoppedPosition);
  const position = stoppedPosition ?? renderedPosition;
  // Im Stopp von Hand verschoben (Beats relativ zur Position). Gilt nur, solange
  // Song und Position gleich bleiben — Play oder ein Sprung setzt es zurück.
  const [manual, setManual] = useState({ anchor: '', beats: 0 });
  const drag = useRef<{ x: number; beats: number } | null>(null);

  const chordsRevision = useAppStore((s) => s.chordsRevision);
  // Neu laden beim Songwechsel und wenn die Akkord-Spur in Live neu gelesen wurde
  const files = useChordCharts(song ? `${song.id}#${chordsRevision}` : undefined);

  // Callback ref: the strip mounts only once chord data exists
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!container) return undefined;
    const measure = () => {
      setWidth(container.clientWidth);
      setHeight(container.clientHeight);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [container]);

  // Rebuilt only when song data, setlist, engine (queue, current entry) or files change — not per frame
  const songStrip = useMemo(() => {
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

  const looped = useAppStore(selectLoopedSection);
  const loopStart = song && looped ? looped.startBeat - song.startBeat : undefined;
  const loopEnd = loopStart !== undefined && looped ? loopStart + looped.lengthBeats : undefined;
  const strip = useMemo(
    () =>
      songStrip && loopStart !== undefined && loopEnd !== undefined
        ? markLoopInStrip(songStrip, loopStart, loopEnd)
        : songStrip,
    [songStrip, loopStart, loopEnd],
  );

  // Nach dem Loop noch gebraucht, um weich zum mitlaufenden Band zurückzukehren
  const [loopView, setLoopView] = useState<{ songId: string; startBeat: number; endBeat: number } | undefined>();
  if (
    song &&
    loopStart !== undefined &&
    loopEnd !== undefined &&
    (loopView?.songId !== song.id || loopView.startBeat !== loopStart || loopView.endBeat !== loopEnd)
  ) {
    setLoopView({ songId: song.id, startBeat: loopStart, endBeat: loopEnd });
  }
  const heldLoop = loopView && loopView.songId === song?.id ? loopView : undefined;

  const lastBeat = useMemo(
    () => (strip?.items ?? []).reduce((end, item) => Math.max(end, item.kind === 'song' ? item.startBeat : item.endBeat), 0),
    [strip],
  );
  const songStart = song?.startBeat ?? 0;

  /** Alles, was von der Position abhängt — für den Render und die Frame-Schleife. */
  const layoutAt = useMemo(() => {
    if (!strip) return undefined;
    // Groß (reine Akkord-Ansicht): höchstens 6 Takte, damit die großen Akkordnamen passen
    const basePixelsPerBeat = chordStripBasePixelsPerBeat(width, big ? Math.min(chordBars, 6) / scale : chordBars);
    // Groß auch ohne Einstellung adaptiv (auf dem Gerät gibt es keinen Schalter):
    // nur dort näher heran, wo Akkordnamen sonst abgeschnitten oder winzig wären
    const bigFontPx = bigReadableFontPx(width) * scale;
    const adaptive = adaptiveZoom
      ? adaptiveChordZoom(strip, basePixelsPerBeat, big ? { minChordPx: 190 * scale } : {})
      : big
        ? adaptiveChordZoom(strip, basePixelsPerBeat, {
            minChordPx: ({ chord, musicalKey }) =>
              labelWidthPerPx(nashville ? (nashvilleNumber(chord, musicalKey) ?? chord) : chord) * bigFontPx + BOX_PADDING_PX + 2,
            minFactor: 1,
            maxFactor: 4,
          })
        : undefined;
    const zoomAt = (beat: number) => pixelsPerBeat ?? adaptive?.(beat) ?? basePixelsPerBeat;
    // Im Loop ein fester Zoom für die ganze Section, sonst würde sie sich doch bewegen
    let loopZoom = 0;
    if (heldLoop) for (let beat = heldLoop.startBeat; beat < heldLoop.endBeat; beat++) loopZoom = Math.max(loopZoom, zoomAt(beat));
    // Lange Loops nur so weit verkleinern, dass auch schnelle Wechsel lesbar bleiben
    const readable = big ? { font: 40 * scale, width: 95 * scale } : { font: 18, width: 36 };
    const loopMinZoom = heldLoop
      ? readablePixelsPerBeat(strip, heldLoop, ({ chord, musicalKey }) =>
          Math.max(readable.width, widthForFont(nashville ? (nashvilleNumber(chord, musicalKey) ?? chord) : chord, readable.font)),
        )
      : 0;
    return (positionBeats: number, manualBeats: number, hold: number, previousPixelsPerBeat?: number) => {
      const stripBeat = stripBeatAt({ startBeat: songStart }, positionBeats);
      // Reduced motion: move in whole beats instead of a continuous glide
      const playBeat = reducedMotion ? Math.floor(stripBeat) : stripBeat;
      // Angezeigte Stelle: Position plus Verschiebung von Hand (im Stopp)
      const scrollBeat = Math.min(lastBeat, Math.max(-4, playBeat + manualBeats));
      // Adaptiv: um den Playhead verankert, weich rein/raus (stetig in der Position)
      let wanted = zoomAt(scrollBeat);
      let fraction = playheadFraction;
      if (heldLoop && hold > 0 && width > 0) {
        const view = loopStripView(playBeat, heldLoop, {
          width,
          pixelsPerBeat: loopZoom,
          playheadFraction,
          minPixelsPerBeat: loopMinZoom,
        });
        const eased = hold * hold * (3 - 2 * hold);
        wanted += (view.pixelsPerBeat - wanted) * eased;
        fraction += (view.playheadX / width - fraction) * eased;
      }
      const keep =
        hold < 1 &&
        previousPixelsPerBeat !== undefined && Math.abs(wanted / previousPixelsPerBeat - 1) < ZOOM_STEP;
      const viewport: ChordStripViewport = {
        width,
        pixelsPerBeat: keep ? previousPixelsPerBeat : wanted,
        playheadFraction: fraction,
        overscan: width / 2,
      };
      const visible = width > 0 ? visibleChordStripItems(strip, scrollBeat, viewport) : [];
      const activeKey = currentChordItemKey(strip, stripBeat);
      return {
        stripBeat,
        playBeat,
        viewport,
        visible,
        activeKey,
        offset: chordStripOffset(scrollBeat, viewport),
        // Echte Position: beim Blättern wandert die Linie mit aus dem Bild
        playheadX: fraction * width + (playBeat - scrollBeat) * viewport.pixelsPerBeat,
        /** Gleich → dasselbe Bild, nur verschoben. */
        signature: `${viewport.pixelsPerBeat}|${activeKey}|${visible[0]?.item.key}|${visible.at(-1)?.item.key}|${visible.length}`,
      };
    };
  }, [strip, heldLoop, lastBeat, songStart, width, big, chordBars, scale, adaptiveZoom, pixelsPerBeat, playheadFraction, reducedMotion, nashville]);

  const anchor = `${song?.id}:${stoppedPosition}`;
  const manualBeats = !isPlaying && manual.anchor === anchor ? manual.beats : 0;
  const layout = layoutAt?.(position, manualBeats, isPlaying ? renderedHold : 0);
  const signature = layout?.signature;
  const renderedPixelsPerBeat = layout?.viewport.pixelsPerBeat;

  // Frame-Schleife: verschieben, solange das Bild gleich bleibt, sonst neu rendern
  const band = useRef<HTMLDivElement | null>(null);
  const playhead = useRef<HTMLDivElement | null>(null);
  const hold = useRef<{ value: number; time: number | null }>({ value: 0, time: null });
  useLayoutEffect(() => {
    if (!isPlaying || !layoutAt) {
      hold.current = { value: 0, time: null };
      return undefined;
    }
    let frame = 0;
    let drawnAt = -Infinity;
    const draw = (time?: number) => {
      if (time !== undefined) {
        if (time - drawnAt < MIN_FRAME_MS) {
          frame = requestAnimationFrame(draw);
          return;
        }
        drawnAt = time;
      }
      const beats = livePosition(time);
      const at = time ?? performance.now();
      const beat = beats - songStart;
      const inLoop = loopStart !== undefined && loopEnd !== undefined && beat > loopStart - 0.5 && beat < loopEnd + 0.5;
      const step = reducedMotion ? 1 : Math.max(0, at - (hold.current.time ?? at)) / LOOP_VIEW_MS;
      const held = Math.max(0, Math.min(1, hold.current.value + (inLoop ? step : -step)));
      hold.current = { value: held, time: at };
      const now = layoutAt(beats, 0, held, renderedPixelsPerBeat);
      if (now.signature !== signature) {
        setRenderedPosition(beats);
        setRenderedHold(held);
      } else {
        moveTo(band.current, -now.offset);
        moveTo(playhead.current, now.playheadX);
      }
      frame = requestAnimationFrame(draw);
    };
    draw(); // noch vor dem Zeichnen, sonst ein Bild an alter Stelle
    return () => cancelAnimationFrame(frame);
  }, [isPlaying, layoutAt, signature, renderedPixelsPerBeat, songStart, loopStart, loopEnd, reducedMotion]);

  // Im Stopp gilt der gerenderte Stand — auch wenn React ihn für unverändert hält,
  // weil nur die Frame-Schleife das Band bewegt hat
  const stoppedOffset = isPlaying ? undefined : layout?.offset;
  const stoppedPlayheadX = isPlaying ? undefined : layout?.playheadX;
  useLayoutEffect(() => {
    if (stoppedOffset === undefined || stoppedPlayheadX === undefined) return;
    if (band.current) band.current.style.transform = `translate3d(${-stoppedOffset}px, 0, 0)`;
    if (playhead.current) playhead.current.style.transform = `translate3d(${stoppedPlayheadX}px, 0, 0)`;
  }, [stoppedOffset, stoppedPlayheadX]);

  if (!song || !strip || !layout || strip.items.length === 0) return null;
  const { stripBeat, playBeat, viewport, visible, activeKey, offset, playheadX } = layout;

  const scrollBy = (beats: number) =>
    setManual({ anchor, beats: Math.min(lastBeat - playBeat, Math.max(-4 - playBeat, manualBeats + beats)) });
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (isPlaying) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, beats: manualBeats };
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start || isPlaying) return;
    const beats = start.beats - (event.clientX - start.x) / viewport.pixelsPerBeat;
    setManual({ anchor, beats: Math.min(lastBeat - playBeat, Math.max(-4 - playBeat, beats)) });
  };
  const endDrag = () => {
    drag.current = null;
  };
  const onWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (isPlaying) return;
    // Trackpad-Wischen (deltaX) oder Shift + Mausrad
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.shiftKey ? event.deltaY : 0;
    if (delta !== 0) scrollBy(delta / viewport.pixelsPerBeat);
  };

  return (
    <section
      // Groß: Wunschhöhe, schrumpft aber auf den freien Platz (iPhone quer)
      style={big ? { height: `${(width >= 640 ? 18 : 14) * scale}rem` } : undefined}
      className={`relative ${big ? 'min-h-24 shrink' : 'rounded-2xl border border-stage-border bg-stage-surface p-3 sm:p-4'}`}
      aria-label="Akkord-Laufband"
      data-testid="chord-strip"
    >
      <div
        ref={setContainer}
        className={`relative overflow-hidden overscroll-x-contain rounded-xl bg-stage-surface-2 ${
          big ? 'h-full' : 'h-24 sm:h-28'
        } ${isPlaying ? '' : 'cursor-grab active:cursor-grabbing'}`}
        // Im Stopp horizontal ziehen/wischen, vertikal scrollt die Seite weiter
        style={{ touchAction: isPlaying ? 'auto' : 'pan-y' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onWheel={onWheel}
        data-testid="chord-strip-viewport"
        aria-hidden
      >
        <div
          ref={band}
          className="absolute inset-y-0 left-0 will-change-transform"
          style={{ transform: `translate3d(${-offset}px, 0, 0)` }}
        >
          {visible.map(({ item, x, width: itemWidth }) => {
            if (item.kind === 'loop') {
              return (
                <div
                  key={item.key}
                  className="absolute inset-y-0 border-l-2 border-stage-ok/60 bg-stage-ok/15"
                  style={{ left: x, width: itemWidth }}
                  data-testid="chord-strip-loop"
                />
              );
            }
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
              const inLoop =
                item.songIndex === 0 &&
                loopStart !== undefined &&
                loopEnd !== undefined &&
                item.startBeat > loopStart - 0.01 &&
                item.startBeat < loopEnd - 0.01;
              return (
                <div
                  key={item.key}
                  className={`absolute inset-y-0 border-l border-stage-border ${item.songIndex === 1 ? 'bg-stage-warn/5' : ''}`}
                  style={{ left: x, width: itemWidth }}
                >
                  <span
                    className={`absolute left-1 truncate font-semibold uppercase tracking-wide ${
                      inLoop ? 'text-stage-ok' : 'text-stage-muted'
                    } ${
                      big ? 'text-base sm:text-xl' : 'text-[11px]'
                    } ${item.songIndex === 1 ? (big ? 'top-9' : 'top-6') : 'top-1'}`}
                    style={{ maxWidth: Math.max(0, itemWidth - 8) }}
                  >
                    {item.name}
                    {inLoop ? (
                      <span className="ml-1.5 rounded bg-stage-ok/25 px-1 font-bold" data-testid="chord-strip-loop-label">
                        ↻ Loop
                      </span>
                    ) : null}
                  </span>
                </div>
              );
            }
            const active = item.key === activeKey;
            const past = item.songIndex === 0 && item.endBeat <= stripBeat;
            const number = nashvilleNumber(item.chord, item.musicalKey);
            const label = nashville ? (number ?? item.chord) : item.chord;
            const boxWidth = Math.max(0, itemWidth - 2);
            const fontPx = big
              ? fittedFontPx(
                  label,
                  boxWidth,
                  Math.min((width >= 640 ? 72 : 48) * scale, height * BIG_BOX_FRACTION * 0.7),
                  BIG_MIN_FONT_PX,
                )
              : fittedFontPx(label, boxWidth, width >= 640 ? 30 : 24, 14);
            return (
              <div
                key={item.key}
                className={`absolute bottom-2 flex items-center overflow-hidden rounded-md border-l-2 px-1.5 ${
                  big ? '' : 'h-12 sm:h-14'
                } ${
                  active
                    ? 'border-stage-accent bg-stage-accent/25 text-stage-text'
                    : past
                      ? 'border-stage-border text-stage-muted/50'
                      : 'border-stage-muted/60 text-stage-text'
                }`}
                style={{ left: x, width: boxWidth, ...(big ? { height: `${BIG_BOX_FRACTION * 100}%` } : {}) }}
                data-active={active}
              >
                <span className="whitespace-nowrap font-bold leading-none" style={{ fontSize: fontPx }}>
                  {label}
                </span>
                {nashvilleBadge && number ? (
                  <span
                    className={`absolute left-1.5 top-1 rounded bg-stage-surface/80 px-1 font-semibold tabular-nums text-stage-muted ${
                      big ? 'text-base' : 'text-[10px] leading-tight'
                    }`}
                    data-testid="chord-nashville-badge"
                  >
                    {number}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
        {/* Playhead */}
        <div
          ref={playhead}
          className="pointer-events-none absolute inset-y-0 left-0 w-0.5 bg-stage-text"
          style={{ transform: `translate3d(${playheadX}px, 0, 0)` }}
        />
      </div>
      <div className="absolute right-5 top-5 z-10 flex gap-2 sm:right-6 sm:top-6">
      {manualBeats !== 0 ? (
        <button
          type="button"
          onClick={() => setManual({ anchor: '', beats: 0 })}
          className="rounded-lg border border-stage-accent bg-stage-surface px-2 py-1 text-xs font-bold text-stage-accent"
          data-testid="chord-strip-back"
        >
          ⟲ Zur Position
        </button>
      ) : null}
      </div>
    </section>
  );
});
