/**
 * Chord charts ("E-Sheets" as data): beat-by-beat chords per song section,
 * plus the pure timing/layout logic for the horizontally scrolling chord
 * strip. No I/O here — the host reads the files, the client renders.
 *
 * Files live in `<sheets-dir>/chords/<song-slug>.chords.json` (see
 * `chordFileSlug`). All beat values are Ableton beats (quarter notes), like
 * everywhere else in the app.
 */

import { quarterBeatsPerBar } from './beats.js';
import { compactName } from './sheets.js';
import type { Song } from './types.js';

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

export const CHORD_CHART_VERSION = 1;

/** One chord change. `beat` is relative to the section start (quarter-note beats, fractional allowed). */
export interface ChordEntry {
  beat: number;
  chord: string;
}

export interface ChordSection {
  /** Section name, ideally the same as the section locator in Live (`Verse 1`, `Chorus`). */
  name: string;
  /** Section length in quarter-note beats (computed from `bars` if the file only gives bars). */
  lengthBeats: number;
  /** Bars as written in the file (informational). */
  bars?: number;
  /** Chord changes, sorted by `beat`. May be empty (e.g. a drum break). */
  chords: ChordEntry[];
}

export interface ChordChart {
  version: 1;
  /** Song title as in the setlist/Live locator; used for matching. */
  song: string;
  /** Optional exact song id (`slug@startBeat`) — wins over the title when present. */
  songId?: string;
  key?: string;
  timeSig: [number, number];
  /** Optional source note, e.g. the PDF file name the chart was transcribed from. */
  source?: string;
  sections: ChordSection[];
}

/** A chart as served by the host (`GET /api/chords`). */
export interface ChordChartFile {
  /** File name inside the chords folder, e.g. `neonlicht.chords.json`. */
  file: string;
  chart: ChordChart;
}

export const CHORD_FILE_SUFFIX = '.chords.json';

/**
 * File slug for a song title: lower case, accents removed, runs of other
 * characters become `-`. `Wie schön du bist` → `wie-schon-du-bist`.
 */
export function chordFileSlug(title: string): string {
  return title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Only plain `<slug>.chords.json` names (no hidden files, no path parts). */
export function isChordFileName(name: string): boolean {
  return /^[a-z0-9][a-z0-9._-]*\.chords\.json$/i.test(name) && name.length <= 255 && !name.includes('..');
}

/**
 * Chord spelling: root `A`–`G` with optional `#`/`b`, any quality/extension
 * without spaces or slashes (`m7`, `maj7`, `sus4`, `7(b9)`, `dim`, `°`),
 * optional slash bass (`F/A`). `N.C.` = no chord. German `H` is rejected —
 * write `B` (and `Bb` for German `B`) so all charts read the same.
 */
const CHORD_PATTERN = /^(?:N\.?C\.?|[A-G][#b]?[A-Za-z0-9#+°ø()\-,]*(?:\/[A-G][#b]?)?)$/;

export function isValidChordSymbol(chord: string): boolean {
  return CHORD_PATTERN.test(chord);
}

export type ChordChartResult =
  | { ok: true; chart: ChordChart; warnings: string[] }
  | { ok: false; errors: string[]; warnings: string[] };

const EPSILON = 1e-6;

function isPositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Validates parsed JSON and returns a normalized chart (beats computed from
 * bars, chords sorted) or readable errors. Pure — callers do the reading.
 */
export function parseChordChart(input: unknown): ChordChartResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['Top level must be a JSON object'], warnings };
  }
  const raw = input as Record<string, unknown>;

  if (raw.version !== undefined && raw.version !== CHORD_CHART_VERSION) {
    errors.push(`version: expected ${CHORD_CHART_VERSION}, got ${JSON.stringify(raw.version)}`);
  }
  const song = typeof raw.song === 'string' ? raw.song.trim() : '';
  if (!song) errors.push('song: required, non-empty string (song title as in the setlist)');
  if (raw.songId !== undefined && typeof raw.songId !== 'string') errors.push('songId: must be a string');
  if (raw.key !== undefined && typeof raw.key !== 'string') errors.push('key: must be a string');
  if (raw.source !== undefined && typeof raw.source !== 'string') errors.push('source: must be a string');

  let timeSig: [number, number] = [4, 4];
  if (raw.timeSig !== undefined) {
    const ts = raw.timeSig;
    if (
      Array.isArray(ts) &&
      ts.length === 2 &&
      Number.isInteger(ts[0]) &&
      Number.isInteger(ts[1]) &&
      (ts[0] as number) > 0 &&
      [1, 2, 4, 8, 16].includes(ts[1] as number)
    ) {
      timeSig = [ts[0] as number, ts[1] as number];
    } else {
      errors.push(`timeSig: expected [numerator, denominator] like [4, 4] or [6, 8], got ${JSON.stringify(ts)}`);
    }
  }
  const beatsPerBar = quarterBeatsPerBar(timeSig);

  const sections: ChordSection[] = [];
  if (!Array.isArray(raw.sections) || raw.sections.length === 0) {
    errors.push('sections: required, non-empty array');
  } else {
    raw.sections.forEach((rawSection: unknown, index) => {
      const where = `sections[${index}]`;
      if (!rawSection || typeof rawSection !== 'object' || Array.isArray(rawSection)) {
        errors.push(`${where}: must be an object`);
        return;
      }
      const s = rawSection as Record<string, unknown>;
      const name = typeof s.name === 'string' ? s.name.trim() : '';
      const label = name ? `${where} "${name}"` : where;
      if (!name) errors.push(`${where}.name: required, non-empty string`);

      let lengthBeats: number | undefined;
      if (s.bars !== undefined && !isPositiveNumber(s.bars)) errors.push(`${label}.bars: must be a positive number`);
      if (s.lengthBeats !== undefined && !isPositiveNumber(s.lengthBeats)) {
        errors.push(`${label}.lengthBeats: must be a positive number`);
      }
      if (isPositiveNumber(s.bars)) lengthBeats = s.bars * beatsPerBar;
      if (isPositiveNumber(s.lengthBeats)) {
        if (lengthBeats !== undefined && Math.abs(lengthBeats - s.lengthBeats) > EPSILON) {
          errors.push(
            `${label}: bars (${s.bars as number} × ${beatsPerBar} = ${lengthBeats} beats) and lengthBeats (${s.lengthBeats}) disagree`,
          );
        }
        lengthBeats = s.lengthBeats;
      }
      if (s.bars === undefined && s.lengthBeats === undefined) {
        errors.push(`${label}: needs "bars" or "lengthBeats"`);
      }

      const chords: ChordEntry[] = [];
      if (!Array.isArray(s.chords)) {
        errors.push(`${label}.chords: required array (may be empty)`);
      } else {
        s.chords.forEach((rawChord: unknown, chordIndex) => {
          const at = `${label}.chords[${chordIndex}]`;
          if (!rawChord || typeof rawChord !== 'object') {
            errors.push(`${at}: must be an object { "beat": number, "chord": string }`);
            return;
          }
          const c = rawChord as Record<string, unknown>;
          const beat = c.beat;
          const chord = typeof c.chord === 'string' ? c.chord.trim() : '';
          if (typeof beat !== 'number' || !Number.isFinite(beat) || beat < 0) {
            errors.push(`${at}.beat: must be a number >= 0 (beats from the section start)`);
            return;
          }
          if (lengthBeats !== undefined && beat >= lengthBeats - EPSILON) {
            errors.push(`${at}.beat: ${beat} is outside the section (length ${lengthBeats} beats)`);
          }
          if (!chord) {
            errors.push(`${at}.chord: required, non-empty string`);
            return;
          }
          if (!isValidChordSymbol(chord)) {
            errors.push(`${at}.chord: "${chord}" is not a chord symbol like C, Am7, F/A, Bbmaj7, N.C.`);
          }
          chords.push({ beat, chord });
        });
        for (let i = 1; i < chords.length; i++) {
          if (chords[i].beat <= chords[i - 1].beat + EPSILON) {
            errors.push(`${label}.chords: beats must be strictly increasing (${chords[i - 1].beat} then ${chords[i].beat})`);
            break;
          }
        }
        if (chords.length === 0) warnings.push(`${label}: no chords (shown as an empty section)`);
      }
      sections.push({
        name,
        lengthBeats: lengthBeats ?? 0,
        ...(isPositiveNumber(s.bars) ? { bars: s.bars } : {}),
        chords,
      });
    });
  }

  if (errors.length > 0) return { ok: false, errors, warnings };
  const chart: ChordChart = {
    version: 1,
    song,
    timeSig,
    sections,
    ...(typeof raw.songId === 'string' && raw.songId ? { songId: raw.songId } : {}),
    ...(typeof raw.key === 'string' && raw.key.trim() ? { key: raw.key.trim() } : {}),
    ...(typeof raw.source === 'string' && raw.source.trim() ? { source: raw.source.trim() } : {}),
  };
  return { ok: true, chart, warnings };
}

/**
 * Chart for a song: exact `songId` first, then the title (compact compare,
 * like sheet matching), then the file slug. Ambiguous title matches → none.
 */
export function chordChartForSong(
  song: Pick<Song, 'id' | 'title'>,
  files: readonly ChordChartFile[],
): ChordChart | undefined {
  const byId = files.find((file) => file.chart.songId === song.id);
  if (byId) return byId.chart;
  const title = compactName(song.title);
  if (!title) return undefined;
  const byTitle = files.filter((file) => !file.chart.songId && compactName(file.chart.song) === title);
  if (byTitle.length === 1) return byTitle[0].chart;
  if (byTitle.length > 1) return undefined;
  const slug = `${chordFileSlug(song.title)}${CHORD_FILE_SUFFIX}`;
  return files.find((file) => !file.chart.songId && file.file === slug)?.chart;
}

// ---------------------------------------------------------------------------
// Timeline (absolute positions in Live)
// ---------------------------------------------------------------------------

export interface TimelineChord {
  chord: string;
  /** Absolute position in beats. */
  startBeat: number;
  /** Until the next chord or the end of its section. */
  endBeat: number;
}

export interface TimelineSection {
  name: string;
  startBeat: number;
  lengthBeats: number;
  chords: TimelineChord[];
}

function sectionKey(name: string): string {
  return compactName(name);
}

/**
 * Places a chart on the song's arrangement. A chart section takes the start
 * of the Live section with the same name and occurrence (`Chorus` #2 → the
 * second `Chorus` locator, even if the chart's previous section is longer
 * or shorter); unmatched sections follow the previous one. A section that
 * would run into the next one is cut there.
 */
export function buildChordTimeline(
  song: Pick<Song, 'startBeat' | 'sections'>,
  chart: ChordChart,
): TimelineSection[] {
  const liveSeen = new Map<string, number>();
  const liveStarts = new Map<string, number>();
  for (const section of song.sections) {
    const key = sectionKey(section.name);
    const occurrence = (liveSeen.get(key) ?? 0) + 1;
    liveSeen.set(key, occurrence);
    liveStarts.set(`${key}#${occurrence}`, section.startBeat);
  }

  const chartSeen = new Map<string, number>();
  const starts: number[] = [];
  let cursor = song.startBeat;
  for (const section of chart.sections) {
    const key = sectionKey(section.name);
    const occurrence = (chartSeen.get(key) ?? 0) + 1;
    chartSeen.set(key, occurrence);
    const live = liveStarts.get(`${key}#${occurrence}`);
    // The locator wins (it is what Live plays), as long as it keeps the order
    const previousStart = starts.length > 0 ? starts[starts.length - 1] : song.startBeat - EPSILON;
    const start = live !== undefined && live > previousStart + EPSILON / 2 ? live : cursor;
    starts.push(start);
    cursor = start + section.lengthBeats;
  }

  return chart.sections.map((section, index) => {
    const startBeat = starts[index];
    const nextStart = starts[index + 1];
    const lengthBeats =
      nextStart !== undefined ? Math.min(section.lengthBeats, nextStart - startBeat) : section.lengthBeats;
    const endBeat = startBeat + lengthBeats;
    const chords: TimelineChord[] = [];
    section.chords.forEach((entry, chordIndex) => {
      const chordStart = startBeat + entry.beat;
      if (chordStart >= endBeat - EPSILON) return;
      const following = section.chords[chordIndex + 1];
      const chordEnd = following ? Math.min(endBeat, startBeat + following.beat) : endBeat;
      chords.push({ chord: entry.chord, startBeat: chordStart, endBeat: chordEnd });
    });
    return { name: section.name, startBeat, lengthBeats, chords };
  });
}

export interface ChordPosition {
  section?: TimelineSection;
  sectionIndex: number;
  chord?: TimelineChord;
  /** Next chord change after the position (possibly in a later section). */
  nextChord?: TimelineChord;
}

/**
 * Current section and chord at an absolute position. A chord holds until the
 * next change, so a section starting without a chord keeps the previous
 * one; before the first chord (or outside the chart) there is none.
 */
export function chordAtPosition(timeline: readonly TimelineSection[], positionBeats: number): ChordPosition {
  let sectionIndex = -1;
  let chord: TimelineChord | undefined;
  let nextChord: TimelineChord | undefined;
  const last = timeline[timeline.length - 1];
  const end = last ? last.startBeat + last.lengthBeats : -Infinity;
  for (let i = 0; i < timeline.length; i++) {
    const section = timeline[i];
    if (positionBeats >= section.startBeat - EPSILON && positionBeats < section.startBeat + section.lengthBeats - EPSILON) {
      sectionIndex = i;
    }
    for (const candidate of section.chords) {
      if (candidate.startBeat <= positionBeats + EPSILON) {
        if (positionBeats < end) chord = candidate;
      } else if (!nextChord) {
        nextChord = candidate;
      }
    }
  }
  return {
    sectionIndex,
    ...(sectionIndex >= 0 ? { section: timeline[sectionIndex] } : {}),
    ...(chord ? { chord } : {}),
    ...(nextChord ? { nextChord } : {}),
  };
}

// ---------------------------------------------------------------------------
// Strip: current song + optional look-ahead into the next song
// ---------------------------------------------------------------------------

/**
 * Does playback run on into `next` without stopping? Mirrors the host's
 * song-end handling (`SetlistEngine.handleSongEnd`): a song with `stopAfter`
 * (STOP marker / „Stop: ja") or without `autoplayNext` stops; otherwise the
 * next playable setlist entry follows. A queued jump replaces the next song,
 * so there is no look-ahead while one is pending.
 */
export function continuesIntoNextSong(
  current: Pick<Song, 'autoplayNext' | 'stopAfter'>,
  next: Pick<Song, 'skip'> | undefined,
  jumpQueued = false,
): boolean {
  if (!next || next.skip === true || jumpQueued) return false;
  return current.autoplayNext && !current.stopAfter;
}

export type ChordStripItem =
  | {
      kind: 'chord';
      key: string;
      chord: string;
      startBeat: number;
      endBeat: number;
      songIndex: 0 | 1;
      /** Tonart des Songs (Akkord-Datei, sonst Live) — für Nashville-Nummern. */
      musicalKey?: string;
    }
  | { kind: 'section'; key: string; name: string; startBeat: number; endBeat: number; songIndex: 0 | 1 }
  | { kind: 'song'; key: string; title: string; startBeat: number }
  /** Hintergrund der geloopten Section (nur aus `markLoopInStrip`). */
  | { kind: 'loop'; key: string; startBeat: number; endBeat: number };

export interface ChordStrip {
  items: ChordStripItem[];
  /** Strip coordinate of the current song's end (where a song separator sits). */
  songEndBeat: number;
}

export interface ChordStripInput {
  current: { song: Pick<Song, 'id' | 'startBeat' | 'lengthBeats' | 'sections' | 'musicalKey'>; chart?: ChordChart | undefined };
  /** Only pass when `continuesIntoNextSong` is true. */
  next?: { song: Pick<Song, 'id' | 'title' | 'startBeat' | 'sections' | 'musicalKey'>; chart?: ChordChart | undefined };
}

/**
 * Builds the strip in *strip beats*: 0 = start of the current song; the next
 * song's first chord section is appended after `lengthBeats` behind a song
 * separator. Without chart data for the current song the strip is empty.
 */
export function buildChordStrip(input: ChordStripInput): ChordStrip {
  const { current, next } = input;
  const songEndBeat = current.song.lengthBeats;
  const items: ChordStripItem[] = [];
  if (!current.chart) return { items, songEndBeat };

  const pushSections = (
    sections: TimelineSection[],
    offset: number,
    songIndex: 0 | 1,
    limit: number,
    musicalKey: string | undefined,
  ) => {
    sections.forEach((section, index) => {
      const start = section.startBeat + offset;
      const end = Math.min(start + section.lengthBeats, limit);
      if (end <= start + EPSILON) return;
      items.push({ kind: 'section', key: `${songIndex}:s${index}`, name: section.name, startBeat: start, endBeat: end, songIndex });
      section.chords.forEach((chord, chordIndex) => {
        const chordStart = chord.startBeat + offset;
        if (chordStart >= end - EPSILON) return;
        items.push({
          kind: 'chord',
          key: `${songIndex}:s${index}c${chordIndex}`,
          chord: chord.chord,
          startBeat: chordStart,
          endBeat: Math.min(chord.endBeat + offset, end),
          songIndex,
          ...(musicalKey ? { musicalKey } : {}),
        });
      });
    });
  };

  const timeline = buildChordTimeline(current.song, current.chart);
  // Chart sections reaching past the song end are cut at the end
  pushSections(timeline, -current.song.startBeat, 0, songEndBeat, current.chart.key ?? current.song.musicalKey);

  if (next?.chart) {
    const nextTimeline = buildChordTimeline(next.song, next.chart);
    // Up to and including the first section that has chords (a chord-less
    // intro before it stays visible as a labelled gap)
    const firstWithChords = nextTimeline.findIndex((section) => section.chords.length > 0);
    if (firstWithChords >= 0) {
      items.push({ kind: 'song', key: `1:${next.song.id}`, title: next.song.title, startBeat: songEndBeat });
      // Same spacing as once the next song is current, so nothing jumps at the switch
      pushSections(
        nextTimeline.slice(0, firstWithChords + 1),
        songEndBeat - next.song.startBeat,
        1,
        Infinity,
        next.chart?.key ?? next.song.musicalKey,
      );
    }
  }
  return { items, songEndBeat };
}

/** Markiert die geloopte Section (Strip-Beats); Inhalt und Reihenfolge bleiben. */
export function markLoopInStrip(strip: ChordStrip, startBeat: number, endBeat: number): ChordStrip {
  if (strip.items.length === 0 || endBeat - startBeat <= EPSILON) return strip;
  // Zuerst, damit die Markierung hinter den Akkorden liegt
  return { ...strip, items: [{ kind: 'loop', key: 'loop', startBeat, endBeat }, ...strip.items] };
}

/** Absolute Live position → strip beats of the current song. */
export function stripBeatAt(song: Pick<Song, 'startBeat'>, positionBeats: number): number {
  return positionBeats - song.startBeat;
}

// ---------------------------------------------------------------------------
// Horizontal layout
// ---------------------------------------------------------------------------

export interface ChordStripViewport {
  /** Viewport width in px. */
  width: number;
  pixelsPerBeat: number;
  /** Fixed playhead position as a fraction of the width (0..1). */
  playheadFraction: number;
  /** Extra px rendered on both sides so items do not pop in at the edge. */
  overscan?: number;
}

/**
 * Scroll offset (px) at a strip position: the strip is translated by
 * `-offset`, so the position sits under the playhead. Derived only from the
 * position — tempo changes, pauses and jumps need no special handling.
 */
export function chordStripOffset(stripBeat: number, viewport: ChordStripViewport): number {
  return stripBeat * viewport.pixelsPerBeat - viewport.playheadFraction * viewport.width;
}

/** Rand (px) links und rechts der geloopten Section. */
const LOOP_VIEW_MARGIN_PX = 12;
/** Kleinster Zoom im Loop; noch längere Sections scrollen innerhalb ihrer Grenzen. */
const LOOP_VIEW_MIN_PIXELS_PER_BEAT = 8;

export interface LoopStripView {
  pixelsPerBeat: number;
  /** Position der Linie im Bild (px), sie wandert durch die stehende Section. */
  playheadX: number;
}

/**
 * Ansicht im Loop: Die Section steht still und ist ganz zu sehen, nur die Linie
 * wandert. Kleiner gezoomt wird nur, wenn sie sonst nicht ins Bild passt, und
 * nie unter `minPixelsPerBeat` (lesbare Akkorde, siehe `readablePixelsPerBeat`):
 * dann scrollt sie innerhalb ihrer Grenzen mit.
 */
export function loopStripView(
  stripBeat: number,
  loop: { startBeat: number; endBeat: number },
  view: { width: number; pixelsPerBeat: number; playheadFraction: number; minPixelsPerBeat?: number },
): LoopStripView {
  const fitting = (view.width - 2 * LOOP_VIEW_MARGIN_PX) / Math.max(EPSILON, loop.endBeat - loop.startBeat);
  const pixelsPerBeat = Math.min(view.pixelsPerBeat, Math.max(fitting, view.minPixelsPerBeat ?? 0, LOOP_VIEW_MIN_PIXELS_PER_BEAT));
  const first = loop.startBeat * pixelsPerBeat - LOOP_VIEW_MARGIN_PX;
  const last = loop.endBeat * pixelsPerBeat + LOOP_VIEW_MARGIN_PX - view.width;
  const following = stripBeat * pixelsPerBeat - view.playheadFraction * view.width;
  const offset = Math.max(first, Math.min(last, following));
  return { pixelsPerBeat, playheadX: stripBeat * pixelsPerBeat - offset };
}

/**
 * Zoom, ab dem jeder Akkord im Bereich so breit ist, wie `widthFor` (px) für ihn
 * verlangt. Akkorde, die über den Rand ragen, zählen mit ihrer ganzen Länge.
 */
export function readablePixelsPerBeat(
  strip: ChordStrip,
  range: { startBeat: number; endBeat: number },
  widthFor: (chord: Extract<ChordStripItem, { kind: 'chord' }>) => number,
): number {
  let result = 0;
  for (const item of strip.items) {
    if (item.kind !== 'chord' || item.songIndex !== 0) continue;
    if (item.endBeat <= range.startBeat + EPSILON || item.startBeat >= range.endBeat - EPSILON) continue;
    const length = item.endBeat - item.startBeat;
    if (length > EPSILON) result = Math.max(result, widthFor(item) / length);
  }
  return result;
}

export interface PlacedChordStripItem {
  item: ChordStripItem;
  /** Left edge in strip px (before the translate). */
  x: number;
  /** Width in px (0 for song separators). */
  width: number;
}

/** Items intersecting the viewport at a strip position, with their x/width. */
export function visibleChordStripItems(
  strip: ChordStrip,
  stripBeat: number,
  viewport: ChordStripViewport,
): PlacedChordStripItem[] {
  const offset = chordStripOffset(stripBeat, viewport);
  const overscan = viewport.overscan ?? 0;
  const left = offset - overscan;
  const right = offset + viewport.width + overscan;
  const placed: PlacedChordStripItem[] = [];
  for (const item of strip.items) {
    const x = item.startBeat * viewport.pixelsPerBeat;
    const width = item.kind === 'song' ? 0 : (item.endBeat - item.startBeat) * viewport.pixelsPerBeat;
    if (x + width >= left && x <= right) placed.push({ item, x, width });
  }
  return placed;
}

/** Current chord item of the strip (for highlighting), if any. */
export function currentChordItemKey(strip: ChordStrip, stripBeat: number): string | undefined {
  let key: string | undefined;
  for (const item of strip.items) {
    if (item.kind !== 'chord') continue;
    if (item.startBeat <= stripBeat + EPSILON && stripBeat < item.endBeat - EPSILON) key = item.key;
  }
  return key;
}

// ---------------------------------------------------------------------------
// Nashville Number System
// ---------------------------------------------------------------------------

const NOTE_PITCH: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const DEGREES = ['1', 'b2', '2', 'b3', '3', '4', '#4', '5', 'b6', '6', 'b7', '7'];

function pitchClass(note: string): number | undefined {
  const base = NOTE_PITCH[note[0] ?? ''];
  if (base === undefined) return undefined;
  let pitch = base;
  for (const sign of note.slice(1)) pitch += sign === '#' || sign === '♯' ? 1 : sign === 'b' || sign === '♭' ? -1 : 0;
  return (pitch + 12) % 12;
}

/**
 * Tonart wie „E", „F#", „Bb", „C#m", „A-Moll", „Am": Grundton und Dur/Moll.
 * Deutsch „H" wird als B gelesen.
 */
export function parseMusicalKey(key: string): { tonic: number; minor: boolean } | undefined {
  const match = /^\s*([A-Ha-h])([#b♯♭]?)\s*(.*)$/.exec(key);
  if (!match) return undefined;
  const letter = match[1]!.toUpperCase() === 'H' ? 'B' : match[1]!.toUpperCase();
  const tonic = pitchClass(letter + (match[2] ?? ''));
  if (tonic === undefined) return undefined;
  const rest = (match[3] ?? '').trim();
  const minor = /^(m(?!aj)|min|-|moll|minor)/i.test(rest) || (match[1] !== letter && rest === '');
  return { tonic, minor };
}

/**
 * Akkord als Nashville-Nummer in der Tonart, z. B. in E: „E" → „1", „C#m" → „6m",
 * „A/C#" → „4/6", „Dsus" → „b7sus". Moll-Tonarten zählen von der parallelen
 * Dur-Tonart (Am → 6m, wie in Nashville-Charts üblich). Ohne lesbare Tonart
 * oder bei „N.C." `undefined`.
 */
export function nashvilleNumber(chord: string, key: string | undefined): string | undefined {
  if (!key) return undefined;
  const parsedKey = parseMusicalKey(key);
  if (!parsedKey) return undefined;
  const match = /^([A-G][#b]?)([^/]*)(?:\/([A-G][#b]?))?$/.exec(chord.trim());
  if (!match) return undefined;
  const major = parsedKey.minor ? (parsedKey.tonic + 3) % 12 : parsedKey.tonic;
  const degree = (note: string) => DEGREES[((pitchClass(note) ?? 0) - major + 12) % 12]!;
  return `${degree(match[1]!)}${match[2] ?? ''}${match[3] ? `/${degree(match[3])}` : ''}`;
}

// ---------------------------------------------------------------------------
// Zoom
// ---------------------------------------------------------------------------

/** Pixels per beat so that `bars` bars fit the width (4/4: 4 beats per bar). */
export function chordStripBasePixelsPerBeat(width: number, bars: number, beatsPerBar = 4): number {
  const beats = Math.max(1, bars) * beatsPerBar;
  return Math.min(240, Math.max(6, width / beats));
}

export interface AdaptiveZoomOptions {
  /** Width a chord should get at least (px) — about one big chord symbol, or per chord. */
  minChordPx?: number | ((chord: Extract<ChordStripItem, { kind: 'chord' }>) => number);
  /** Zoom in at most this factor over the base zoom. */
  maxFactor?: number;
  /** Zoom out down to this factor of the base zoom where chords change slowly. */
  minFactor?: number;
  /** Beats after the playhead that count fully. */
  lookAheadBeats?: number;
  /** Beats before the playhead that count fully. */
  lookBehindBeats?: number;
  /** Beyond the window the influence fades out linearly over this many beats. */
  rampBeats?: number;
  /**
   * Fast passages at most this many beats apart count as one: the zoom stays
   * in across the gap instead of zooming out and straight back in.
   */
  holdGapBeats?: number;
}

/**
 * Adaptive zoom: pixels per beat around the playhead. Short chords near the
 * playhead (fast changes) zoom in until each gets `minChordPx`, at most
 * `maxFactor` × base; with slow changes it zooms out (down to `minFactor` ×
 * base) as far as every nearby chord still gets `minChordPx`. Fast
 * passages close to each other (`holdGapBeats`) are joined, so the zoom stays
 * in between them. The result changes continuously with the position (each
 * passage's influence fades in and out over `rampBeats`), so no smoothing
 * state is needed and zooming never jumps.
 */
export function adaptiveChordPixelsPerBeat(
  strip: ChordStrip,
  stripBeat: number,
  basePixelsPerBeat: number,
  options: AdaptiveZoomOptions = {},
): number {
  return adaptiveChordZoom(strip, basePixelsPerBeat, options)(stripBeat);
}

/**
 * Same as `adaptiveChordPixelsPerBeat`, but analyses the strip once and returns
 * a cheap function of the position — for callers that ask on every frame.
 */
export function adaptiveChordZoom(
  strip: ChordStrip,
  basePixelsPerBeat: number,
  options: AdaptiveZoomOptions = {},
): (stripBeat: number) => number {
  const wanted = options.minChordPx ?? 72;
  const minChordPx = typeof wanted === 'function' ? wanted : () => wanted;
  const maxFactor = options.maxFactor ?? 3;
  const floor = basePixelsPerBeat * Math.min(1, options.minFactor ?? 0.5);
  const ahead = options.lookAheadBeats ?? 8;
  const behind = options.lookBehindBeats ?? 1;
  const ramp = Math.max(EPSILON, options.rampBeats ?? 8);
  const holdGap = options.holdGapBeats ?? 16;
  const max = basePixelsPerBeat * maxFactor;

  // Fast passages: chords that need more than the base zoom, joined across short gaps
  const passages: { start: number; end: number; need: number }[] = [];
  const dense = strip.items
    .filter((item): item is Extract<ChordStripItem, { kind: 'chord' }> => item.kind === 'chord')
    .map((item) => {
      const length = item.endBeat - item.startBeat;
      return { start: item.startBeat, end: item.endBeat, need: length > EPSILON ? Math.min(max, minChordPx(item) / length) : 0 };
    })
    .filter((chord) => chord.need > basePixelsPerBeat + EPSILON)
    .sort((a, b) => a.start - b.start);
  for (const chord of dense) {
    const last = passages[passages.length - 1];
    if (last && chord.start - last.end <= holdGap + EPSILON) {
      last.end = Math.max(last.end, chord.end);
      last.need = Math.max(last.need, chord.need);
    } else {
      passages.push({ ...chord });
    }
  }

  // Slow chords: each one still needs `minChordPx` — zoom out only that far
  const slow = strip.items
    .filter((item): item is Extract<ChordStripItem, { kind: 'chord' }> => item.kind === 'chord')
    .map((item) => {
      const length = item.endBeat - item.startBeat;
      return { start: item.startBeat, end: item.endBeat, need: length > EPSILON ? minChordPx(item) / length : 0 };
    })
    .filter((chord) => chord.need > floor + EPSILON && chord.need <= basePixelsPerBeat + EPSILON);

  const regions = [...passages, ...slow];
  return (stripBeat) => {
    const windowStart = stripBeat - behind;
    const windowEnd = stripBeat + ahead;
    let result = floor;
    for (const region of regions) {
      if (region.need <= result) continue;
      // Distance of the region from the window (0 = overlaps it)
      const distance = Math.max(0, windowStart - region.end, region.start - windowEnd);
      if (distance >= ramp) continue;
      const weight = 1 - distance / ramp;
      result = Math.max(result, floor + (region.need - floor) * weight);
    }
    return result;
  };
}

// ---------------------------------------------------------------------------
// Akkord-Spur in Ableton (Clip-Name = Akkord)
// ---------------------------------------------------------------------------

/** Ein Clip der Akkord-Spur, wie ihn die Bridge liest. */
export interface ChordClip {
  name: string;
  timeBeats: number;
  lengthBeats?: number;
}

/** Datei-Kennung für Charts aus der Ableton-Spur (statt eines Dateinamens). */
export const LIVE_CHORDS_FILE_PREFIX = 'live:';

/**
 * Charts aus der Akkord-Spur: pro Song mit mindestens einem gültigen Clip ein
 * Chart mit den Live-Sections (bzw. dem ganzen Song) und `songId`, damit es
 * vor einer JSON-Datei gewinnt. Sections und Akkorde wandern so automatisch
 * mit, wenn in Live verschoben wird. Ungültige Clip-Namen werden ignoriert
 * (`ignored`). Hält ein Akkord über eine Section-Grenze, beginnt die nächste
 * Section mit ihm.
 */
export function chordChartsFromLiveClips(
  songs: readonly Song[],
  clips: readonly ChordClip[],
): { files: ChordChartFile[]; ignored: string[] } {
  const ignored: string[] = [];
  const valid = [...clips]
    .filter((clip) => {
      const ok = isValidChordSymbol(clip.name.trim());
      if (!ok && clip.name.trim()) ignored.push(clip.name.trim());
      return ok;
    })
    .sort((a, b) => a.timeBeats - b.timeBeats);
  const files: ChordChartFile[] = [];
  for (const song of songs) {
    const end = song.startBeat + song.lengthBeats;
    const inSong = valid.filter((clip) => clip.timeBeats >= song.startBeat - EPSILON && clip.timeBeats < end - EPSILON);
    if (inSong.length === 0) continue;
    const sections =
      song.sections.length > 0
        ? song.sections
        : [{ id: `${song.id}#full`, name: song.title, startBeat: song.startBeat, lengthBeats: song.lengthBeats }];
    const chartSections: ChordSection[] = sections.map((section) => {
      const sectionEnd = section.startBeat + section.lengthBeats;
      const chords: ChordEntry[] = inSong
        .filter((clip) => clip.timeBeats >= section.startBeat - EPSILON && clip.timeBeats < sectionEnd - EPSILON)
        .map((clip) => ({ beat: Math.max(0, clip.timeBeats - section.startBeat), chord: clip.name.trim() }));
      if (chords.length === 0 || chords[0].beat > EPSILON) {
        // Akkord, der in die Section hinein klingt (Clip-Länge bekannt)
        const holding = [...inSong]
          .reverse()
          .find(
            (clip) =>
              clip.timeBeats < section.startBeat - EPSILON &&
              clip.lengthBeats !== undefined &&
              clip.timeBeats + clip.lengthBeats > section.startBeat + EPSILON,
          );
        if (holding) chords.unshift({ beat: 0, chord: holding.name.trim() });
      }
      return { name: section.name, lengthBeats: section.lengthBeats, chords };
    });
    files.push({
      file: `${LIVE_CHORDS_FILE_PREFIX}${song.id}`,
      chart: {
        version: CHORD_CHART_VERSION,
        song: song.title,
        songId: song.id,
        timeSig: song.timeSig ?? [4, 4],
        ...(song.musicalKey ? { key: song.musicalKey } : {}),
        source: 'Ableton-Spur „Chords"',
        sections: chartSections,
      },
    });
  }
  return { files, ignored };
}

/**
 * Akkorde aus Chart-Dateien als Clips für die Akkord-Spur — nur für Songs,
 * die dort noch keinen Clip haben (nichts wird doppelt geschrieben).
 */
export function chordClipsForLive(
  songs: readonly Song[],
  files: readonly ChordChartFile[],
  existing: readonly ChordClip[],
): { clips: { startBeats: number; lengthBeats: number; chord: string }[]; songs: string[] } {
  const clips: { startBeats: number; lengthBeats: number; chord: string }[] = [];
  const written: string[] = [];
  for (const song of songs) {
    const end = song.startBeat + song.lengthBeats;
    if (existing.some((clip) => clip.timeBeats >= song.startBeat - EPSILON && clip.timeBeats < end - EPSILON)) continue;
    const chart = chordChartForSong(song, files.filter((file) => !file.file.startsWith(LIVE_CHORDS_FILE_PREFIX)));
    if (!chart) continue;
    const before = clips.length;
    for (const section of buildChordTimeline(song, chart)) {
      for (const chord of section.chords) {
        const lengthBeats = Math.min(chord.endBeat, end) - chord.startBeat;
        if (lengthBeats <= EPSILON || chord.startBeat >= end - EPSILON) continue;
        clips.push({ startBeats: chord.startBeat, lengthBeats, chord: chord.chord });
      }
    }
    if (clips.length > before) written.push(song.title);
  }
  return { clips, songs: written };
}
