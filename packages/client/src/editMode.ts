/**
 * Rehearsal "edit mode" (Probemodus → Live / Bearbeiten): pure logic, no I/O.
 *
 * - `live`: everything behaves as before; clicks jump in Ableton.
 * - `edit`: clicks only move a local view cursor (song/entry + section). The
 *   display follows the cursor instead of the playback position, notes can be
 *   edited there, and no Ableton/AbleSet command leaves the client — except
 *   Play / Pause (continue) / Stop, which keep working as transport.
 *
 * The UI wires this up in `store.ts`, `ws.ts` (message guard) and the
 * Performance view components.
 */

import {
  isProgramEntry,
  isSongEntry,
  type ClientMessage,
  type Setlist,
  type SetlistEntry,
  type Song,
} from '@unableset/shared';

export type PlaybackMode = 'live' | 'edit';

/** Local "where am I looking" position in edit mode. Never sent to the host. */
export interface ViewCursor {
  /** Setlist entry (song or program item) the cursor points at, if any. */
  entryId?: string | undefined;
  /** Live song id (undefined for program items). */
  songId?: string | undefined;
  /** Section inside the song; undefined = song start / first section. */
  sectionId?: string | undefined;
}

/** Mode that actually applies: edit mode only exists inside rehearsal mode. */
export function effectiveMode(rehearsalMode: boolean, mode: PlaybackMode): PlaybackMode {
  return rehearsalMode ? mode : 'live';
}

// ---------------------------------------------------------------------------
// Action classifier + guard
// ---------------------------------------------------------------------------

/**
 * - `transport`: Play / Continue (pause-resume) / Stop — always allowed.
 * - `navigation`: anything that moves the playhead or the queue in Ableton
 *   (cue, jump, next bar, prev/next song, loop, locator jump, played state).
 * - `noteEdit`: a setlist update that only changes note texts.
 * - `structure`: setlist order/entries/other fields, setlist CRUD, project open,
 *   mixer and raw OSC — changes material or Ableton state.
 * - `session`: connection housekeeping, read-only refreshes, device/host
 *   preferences — never touches Ableton playback or the setlist material.
 */
export type ActionKind = 'transport' | 'navigation' | 'noteEdit' | 'structure' | 'session';

/** Transport actions that pass through in every mode. */
const PASS_THROUGH_TRANSPORT = new Set(['play', 'stop', 'continue']);

export function classifyMessage(message: ClientMessage, currentSetlists: readonly Setlist[] = []): ActionKind {
  switch (message.type) {
    case 'command':
      return PASS_THROUGH_TRANSPORT.has(message.command.action) ? 'transport' : 'navigation';
    case 'queue':
    case 'selectEntry':
    case 'clearQueue':
    case 'jumpNow':
    case 'jumpNextBar':
    case 'nextSong':
    case 'prevSong':
    case 'loopSection':
    case 'markPlayed':
    case 'resetPlayed':
      return 'navigation';
    case 'setlistUpdate': {
      const before = currentSetlists.find((setlist) => setlist.id === message.setlist.id);
      return before && isNoteOnlyChange(before, message.setlist) ? 'noteEdit' : 'structure';
    }
    case 'setlistCreate':
    case 'setlistDelete':
    case 'setlistActivate':
    case 'setlistImportText':
    case 'setlistImportCsv':
    case 'projectOpen':
    case 'mixerSet':
    case 'sendOsc':
      return 'structure';
    case 'hello':
    case 'ping':
    case 'refreshLocators':
    case 'setJumpMode':
    case 'setSafeMode':
    case 'setPreRoll':
    case 'setPreRollOnlyFromStop':
    case 'setGuideAutoMute':
    case 'setHidePlayed':
    case 'setHiddenViews':
    case 'mixerRefresh':
    case 'clockRulesUpdate':
    case 'midiLearnStart':
    case 'midiLearnCancel':
    case 'midiMappingDelete':
    case 'refreshChains':
    case 'refreshLyrics':
    case 'refreshSheets':
    case 'sharedSet':
      return 'session';
    default: {
      // New message types must be classified explicitly; until then block them in edit mode.
      const unknown: never = message;
      void unknown;
      return 'structure';
    }
  }
}

/** May this message be sent in the given mode? Live mode never blocks anything. */
export function isMessageAllowed(
  mode: PlaybackMode,
  message: ClientMessage,
  currentSetlists: readonly Setlist[] = [],
): boolean {
  if (mode === 'live') return true;
  const kind = classifyMessage(message, currentSetlists);
  return kind === 'transport' || kind === 'noteEdit' || kind === 'session';
}

// ---------------------------------------------------------------------------
// Note-only setlist change (sections and order stay read-only in edit mode)
// ---------------------------------------------------------------------------

/** Override fields that count as "notes" (same set the rehearsal inline edits use). */
const NOTE_OVERRIDE_KEYS = ['notes', 'description', 'ending', 'afterwards'] as const;

function withoutNotes(entry: SetlistEntry): unknown {
  if (isProgramEntry(entry)) {
    const { title: _title, notes: _notes, ...rest } = entry;
    return rest;
  }
  const { sectionNotes: _sectionNotes, overrides, ...rest } = entry;
  const strippedOverrides: Record<string, unknown> = { ...overrides };
  for (const key of NOTE_OVERRIDE_KEYS) delete strippedOverrides[key];
  return { ...rest, overrides: strippedOverrides };
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const aRecord = a as Record<string, unknown>;
  const bRecord = b as Record<string, unknown>;
  const aKeys = Object.keys(aRecord).filter((key) => aRecord[key] !== undefined);
  const bKeys = Object.keys(bRecord).filter((key) => bRecord[key] !== undefined);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => deepEqual(aRecord[key], bRecord[key]));
}

/**
 * True if `after` differs from `before` only in note texts: song notes,
 * description, ending, „Danach", section notes, program title/notes. Same
 * entries in the same order, same section structure, same everything else.
 */
export function isNoteOnlyChange(before: Setlist, after: Setlist): boolean {
  if (before.id !== after.id || before.entries.length !== after.entries.length) return false;
  const { entries: beforeEntries, ...beforeRest } = before;
  const { entries: afterEntries, ...afterRest } = after;
  if (!deepEqual(beforeRest, afterRest)) return false;
  return beforeEntries.every((entry, index) => {
    const other = afterEntries[index];
    if (!other || other.entryId !== entry.entryId || isProgramEntry(other) !== isProgramEntry(entry)) return false;
    return deepEqual(withoutNotes(entry), withoutNotes(other));
  });
}

// ---------------------------------------------------------------------------
// Edit permissions
// ---------------------------------------------------------------------------

export type EditableField =
  | 'songNotes'
  | 'description'
  | 'ending'
  | 'afterwards'
  | 'sectionNote'
  | 'programTitle'
  | 'programNotes'
  | 'sectionName'
  | 'sectionMove'
  | 'sectionDelete'
  | 'sectionLength'
  | 'setlistOrder';

const NOTE_FIELDS: ReadonlySet<EditableField> = new Set<EditableField>([
  'songNotes',
  'description',
  'ending',
  'afterwards',
  'sectionNote',
  'programTitle',
  'programNotes',
]);

/**
 * Edit mode: notes yes, structure (sections, order) no. Live mode keeps the
 * existing rules (the caller decides via rehearsal/lock state).
 */
export function canEditInMode(mode: PlaybackMode, field: EditableField): boolean {
  return mode === 'live' || NOTE_FIELDS.has(field);
}

// ---------------------------------------------------------------------------
// Click handling + cursor navigation
// ---------------------------------------------------------------------------

/** What the user clicked in the Performance view. */
export type ClickTarget =
  | { kind: 'entry'; entryId: string }
  | { kind: 'section'; songId: string; sectionId: string; entryId?: string | undefined };

export interface NavigationContext {
  songs: readonly Song[];
  entries: readonly SetlistEntry[];
}

export type ClickOutcome =
  | { kind: 'send'; message: ClientMessage }
  | { kind: 'cursor'; cursor: ViewCursor }
  | { kind: 'none' };

/**
 * Live: same messages the components sent before (cue song / select program
 * item / cue section). Edit: only a new cursor, never a message.
 */
export function handleClick(
  mode: PlaybackMode,
  target: ClickTarget,
  context: NavigationContext,
  cursor: ViewCursor | undefined,
): ClickOutcome {
  if (mode === 'edit') {
    const next = moveCursor(context, cursor, target);
    return next ? { kind: 'cursor', cursor: next } : { kind: 'none' };
  }
  if (target.kind === 'section') {
    return { kind: 'send', message: { type: 'queue', songId: target.songId, sectionId: target.sectionId } };
  }
  const entry = context.entries.find((candidate) => candidate.entryId === target.entryId);
  if (!entry) return { kind: 'none' };
  if (isProgramEntry(entry)) return { kind: 'send', message: { type: 'selectEntry', entryId: entry.entryId } };
  if (!context.songs.some((song) => song.id === entry.songId)) return { kind: 'none' };
  return { kind: 'send', message: { type: 'queue', songId: entry.songId, entryId: entry.entryId } };
}

/**
 * Move the cursor to a clicked entry/section. Unknown entries/songs keep the
 * cursor where it is (returns `cursor` unchanged, possibly undefined); an
 * unknown section in a known song falls back to the song start.
 */
export function moveCursor(
  context: NavigationContext,
  cursor: ViewCursor | undefined,
  target: ClickTarget,
): ViewCursor | undefined {
  if (target.kind === 'entry') {
    const entry = context.entries.find((candidate) => candidate.entryId === target.entryId);
    if (!entry) return cursor;
    if (isProgramEntry(entry)) return { entryId: entry.entryId };
    if (!context.songs.some((song) => song.id === entry.songId)) return cursor;
    return { entryId: entry.entryId, songId: entry.songId };
  }
  const song = context.songs.find((candidate) => candidate.id === target.songId);
  if (!song) return cursor;
  const section = song.sections.find((candidate) => candidate.id === target.sectionId);
  // Keep the entry if it belongs to this song; otherwise pick the first entry of the song
  const entryId =
    findSongEntry(context.entries, song.id, target.entryId ?? cursor?.entryId)?.entryId;
  return { entryId, songId: song.id, sectionId: section?.id };
}

function findSongEntry(
  entries: readonly SetlistEntry[],
  songId: string,
  preferredEntryId: string | undefined,
): SetlistEntry | undefined {
  const preferred = entries.find((entry) => entry.entryId === preferredEntryId);
  if (isSongEntry(preferred) && preferred.songId === songId) return preferred;
  return entries.find((entry) => isSongEntry(entry) && entry.songId === songId);
}

/** Prev/next entry from the cursor (edit-mode replacement for Prev/Next song). */
export function stepCursor(
  context: NavigationContext,
  cursor: ViewCursor | undefined,
  direction: 1 | -1,
): ViewCursor | undefined {
  const index = context.entries.findIndex((entry) => entry.entryId === cursor?.entryId);
  for (let i = index + direction; i >= 0 && i < context.entries.length; i += direction) {
    const next = moveCursor(context, undefined, { kind: 'entry', entryId: context.entries[i].entryId });
    if (next) return next;
  }
  return cursor;
}

// ---------------------------------------------------------------------------
// Display source
// ---------------------------------------------------------------------------

/** What the Performance view should show (entry/song/section + reference beat). */
export interface DisplayPosition {
  source: 'playback' | 'cursor';
  entryId: string | undefined;
  songId: string | undefined;
  /** Beat used to find the displayed section. */
  positionBeats: number;
}

export interface PlaybackPosition {
  entryId: string | undefined;
  songId: string | undefined;
  positionBeats: number;
}

/**
 * Live (or no usable cursor): playback position. Edit: the cursor; the
 * section is represented by its start beat so existing `sectionAtBeat`
 * lookups keep working. A stale cursor (song gone after a locator reload)
 * falls back to the playback position.
 */
export function resolveDisplay(
  mode: PlaybackMode,
  cursor: ViewCursor | undefined,
  playback: PlaybackPosition,
  context: NavigationContext,
): DisplayPosition {
  const fromPlayback: DisplayPosition = { source: 'playback', ...playback };
  if (mode === 'live' || !cursor) return fromPlayback;
  if (!cursor.songId) {
    const entry = context.entries.find((candidate) => candidate.entryId === cursor.entryId);
    return isProgramEntry(entry)
      ? { source: 'cursor', entryId: entry.entryId, songId: undefined, positionBeats: playback.positionBeats }
      : fromPlayback;
  }
  const song = context.songs.find((candidate) => candidate.id === cursor.songId);
  if (!song) return fromPlayback;
  const section = song.sections.find((candidate) => candidate.id === cursor.sectionId);
  return {
    source: 'cursor',
    entryId: cursor.entryId,
    songId: song.id,
    positionBeats: section ? section.startBeat : song.startBeat,
  };
}

/** Cursor to start from when switching to edit mode: the current playback position. */
export function cursorFromPlayback(
  playback: PlaybackPosition & { sectionId?: string | undefined },
): ViewCursor {
  return { entryId: playback.entryId, songId: playback.songId, sectionId: playback.sectionId };
}
