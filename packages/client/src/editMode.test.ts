import { describe, expect, it } from 'vitest';
import type { ClientMessage, Setlist, SetlistEntry, Song, SongSetlistEntry } from '@unableset/shared';
import {
  canEditInMode,
  classifyMessage,
  cursorFromPlayback,
  effectiveMode,
  handleClick,
  isMessageAllowed,
  isNoteOnlyChange,
  moveCursor,
  resolveDisplay,
  stepCursor,
  type NavigationContext,
} from './editMode.js';
import { withSectionNote } from './setlistEdit.js';

function song(id: string, startBeat: number, sectionNames: string[]): Song {
  return {
    id,
    title: id,
    tags: [],
    startBeat,
    lengthBeats: sectionNames.length * 16,
    sections: sectionNames.map((name, index) => ({
      id: `${id}#${index}`,
      name,
      startBeat: startBeat + index * 16,
      lengthBeats: 16,
    })),
    autoplayNext: false,
    stopAfter: false,
  };
}

const songs = [song('a', 0, ['Intro', 'Vers', 'Chorus']), song('b', 100, ['Vers', 'Chorus', 'Bridge'])];
const e1: SongSetlistEntry = { entryId: 'e1', songId: 'a', overrides: { notes: 'alt' } };
const entries: SetlistEntry[] = [
  e1,
  { entryId: 'p1', kind: 'program', title: 'Predigt' },
  { entryId: 'e2', songId: 'b' },
  { entryId: 'e3', songId: 'missing' },
];
const context: NavigationContext = { songs, entries };
const setlist: Setlist = { id: 's', name: 'Gottesdienst', entries };
const playback = { entryId: 'e1', songId: 'a', positionBeats: 20 };

const TRANSPORT: ClientMessage[] = [
  { type: 'command', command: { action: 'play' } },
  { type: 'command', command: { action: 'continue' } },
  { type: 'command', command: { action: 'stop' } },
];

const NAVIGATION_AND_STRUCTURE: ClientMessage[] = [
  { type: 'queue', songId: 'b', entryId: 'e2' },
  { type: 'queue', songId: 'a', sectionId: 'a#1' },
  { type: 'selectEntry', entryId: 'p1' },
  { type: 'jumpNow' },
  { type: 'jumpNextBar' },
  { type: 'clearQueue' },
  { type: 'nextSong' },
  { type: 'prevSong' },
  { type: 'loopSection', songId: 'a', sectionId: 'a#1', enabled: true },
  { type: 'command', command: { action: 'jumpToLocator', locatorIndex: 2 } },
  { type: 'markPlayed', entryId: 'e1', played: true },
  { type: 'resetPlayed' },
  { type: 'setlistUpdate', setlist: { ...setlist, entries: [entries[2], entries[0], entries[1], entries[3]] } },
  { type: 'setlistActivate', setlistId: 'other' },
  { type: 'setlistDelete', setlistId: 's' },
  { type: 'projectOpen', path: '/x.als' },
  { type: 'mixerSet', trackIndex: 0, field: 'mute', value: true },
  { type: 'sendOsc', message: { address: '/live/song/start_playing', args: [] } },
];

describe('effectiveMode', () => {
  it('edit mode only applies inside rehearsal mode', () => {
    expect(effectiveMode(true, 'edit')).toBe('edit');
    expect(effectiveMode(false, 'edit')).toBe('live');
    expect(effectiveMode(true, 'live')).toBe('live');
  });
});

describe('message guard', () => {
  it('Play / Pause (continue) / Stop pass through in edit mode', () => {
    for (const message of TRANSPORT) {
      expect(classifyMessage(message)).toBe('transport');
      expect(isMessageAllowed('edit', message, [setlist])).toBe(true);
    }
  });

  it('blocks every navigation/structure message in edit mode', () => {
    for (const message of NAVIGATION_AND_STRUCTURE) {
      expect(isMessageAllowed('edit', message, [setlist]), message.type).toBe(false);
    }
  });

  it('live mode lets everything through unchanged', () => {
    for (const message of [...TRANSPORT, ...NAVIGATION_AND_STRUCTURE]) {
      expect(isMessageAllowed('live', message, [setlist])).toBe(true);
    }
  });

  it('allows note-only setlist updates and housekeeping in edit mode', () => {
    const noteSave = withSectionNote(e1, songs[0], songs[0].sections[1], 'nur Klavier');
    const updated: Setlist = { ...setlist, entries: [noteSave, ...entries.slice(1)] };
    expect(classifyMessage({ type: 'setlistUpdate', setlist: updated }, [setlist])).toBe('noteEdit');
    expect(isMessageAllowed('edit', { type: 'setlistUpdate', setlist: updated }, [setlist])).toBe(true);
    expect(isMessageAllowed('edit', { type: 'ping', id: 1, sentAt: 0 }, [setlist])).toBe(true);
  });

  it('treats a setlist update for an unknown setlist as structure', () => {
    expect(classifyMessage({ type: 'setlistUpdate', setlist }, [])).toBe('structure');
  });
});

describe('isNoteOnlyChange', () => {
  it('accepts song notes, description, ending, afterwards, section and program notes', () => {
    const after: Setlist = {
      ...setlist,
      entries: [
        { entryId: 'e1', songId: 'a', overrides: { notes: 'neu', ending: 'Big', afterwards: 'Gebet', description: 'd' } },
        { entryId: 'p1', kind: 'program', title: 'Predigt (kurz)', notes: '10 min' },
        { entryId: 'e2', songId: 'b', sectionNotes: { 'Vers#1': 'leise' } },
        entries[3],
      ],
    };
    expect(isNoteOnlyChange(setlist, after)).toBe(true);
  });

  it('rejects reorder, removed entries, other overrides and setlist fields', () => {
    expect(isNoteOnlyChange(setlist, { ...setlist, entries: entries.slice(0, 3) })).toBe(false);
    expect(isNoteOnlyChange(setlist, { ...setlist, entries: [...entries].reverse() })).toBe(false);
    expect(
      isNoteOnlyChange(setlist, {
        ...setlist,
        entries: [{ ...e1, overrides: { notes: 'alt', skip: true } }, ...entries.slice(1)],
      }),
    ).toBe(false);
    expect(
      isNoteOnlyChange(setlist, {
        ...setlist,
        entries: [{ entryId: 'e1', songId: 'b' }, ...entries.slice(1)],
      }),
    ).toBe(false);
    expect(isNoteOnlyChange(setlist, { ...setlist, name: 'neu' })).toBe(false);
  });

  it('rejects section structure changes smuggled in via overrides', () => {
    const moved = { ...songs[0].sections[0], startBeat: 4 };
    expect(
      isNoteOnlyChange(setlist, {
        ...setlist,
        entries: [{ ...e1, overrides: { notes: 'alt', sections: [moved] } }, ...entries.slice(1)],
      }),
    ).toBe(false);
  });
});

describe('canEditInMode', () => {
  it('edit mode: notes editable, sections and order read-only', () => {
    for (const field of ['songNotes', 'sectionNote', 'ending', 'afterwards', 'description', 'programNotes'] as const) {
      expect(canEditInMode('edit', field)).toBe(true);
    }
    for (const field of ['sectionName', 'sectionMove', 'sectionDelete', 'sectionLength', 'setlistOrder'] as const) {
      expect(canEditInMode('edit', field)).toBe(false);
      expect(canEditInMode('live', field)).toBe(true);
    }
  });
});

describe('handleClick', () => {
  it('live mode sends the existing jump messages', () => {
    expect(handleClick('live', { kind: 'entry', entryId: 'e2' }, context, undefined)).toEqual({
      kind: 'send',
      message: { type: 'queue', songId: 'b', entryId: 'e2' },
    });
    expect(handleClick('live', { kind: 'entry', entryId: 'p1' }, context, undefined)).toEqual({
      kind: 'send',
      message: { type: 'selectEntry', entryId: 'p1' },
    });
    expect(handleClick('live', { kind: 'section', songId: 'a', sectionId: 'a#2' }, context, undefined)).toEqual({
      kind: 'send',
      message: { type: 'queue', songId: 'a', sectionId: 'a#2' },
    });
    expect(handleClick('live', { kind: 'entry', entryId: 'e3' }, context, undefined)).toEqual({ kind: 'none' });
  });

  it('edit mode never produces a message, only a cursor', () => {
    const targets = [
      { kind: 'entry', entryId: 'e1' },
      { kind: 'entry', entryId: 'p1' },
      { kind: 'entry', entryId: 'e2' },
      { kind: 'entry', entryId: 'e3' },
      { kind: 'entry', entryId: 'nope' },
      { kind: 'section', songId: 'b', sectionId: 'b#2' },
      { kind: 'section', songId: 'zzz', sectionId: 'zzz#0' },
    ] as const;
    for (const target of targets) {
      expect(handleClick('edit', target, context, cursorFromPlayback(playback)).kind).not.toBe('send');
    }
    expect(handleClick('edit', { kind: 'entry', entryId: 'e2' }, context, undefined)).toEqual({
      kind: 'cursor',
      cursor: { entryId: 'e2', songId: 'b' },
    });
  });
});

describe('moveCursor', () => {
  it('jumps into another song and section', () => {
    const start = cursorFromPlayback({ ...playback, sectionId: 'a#1' });
    const inB = moveCursor(context, start, { kind: 'entry', entryId: 'e2' });
    expect(inB).toEqual({ entryId: 'e2', songId: 'b' });
    expect(moveCursor(context, inB, { kind: 'section', songId: 'b', sectionId: 'b#2' })).toEqual({
      entryId: 'e2',
      songId: 'b',
      sectionId: 'b#2',
    });
    // Section of a different song than the cursor's entry: picks that song's entry
    expect(moveCursor(context, start, { kind: 'section', songId: 'b', sectionId: 'b#1' })).toEqual({
      entryId: 'e2',
      songId: 'b',
      sectionId: 'b#1',
    });
  });

  it('handles unknown ids safely', () => {
    const start = { entryId: 'e1', songId: 'a', sectionId: 'a#1' };
    expect(moveCursor(context, start, { kind: 'entry', entryId: 'nope' })).toBe(start);
    expect(moveCursor(context, start, { kind: 'entry', entryId: 'e3' })).toBe(start); // song missing
    expect(moveCursor(context, start, { kind: 'section', songId: 'zzz', sectionId: 'x' })).toBe(start);
    expect(moveCursor(context, start, { kind: 'section', songId: 'b', sectionId: 'b#99' })).toEqual({
      entryId: 'e2',
      songId: 'b',
      sectionId: undefined,
    });
    expect(moveCursor(context, undefined, { kind: 'entry', entryId: 'nope' })).toBeUndefined();
  });

  it('can point at program items', () => {
    expect(moveCursor(context, undefined, { kind: 'entry', entryId: 'p1' })).toEqual({ entryId: 'p1' });
  });

  it('steps to prev/next entry, skipping entries without a song', () => {
    expect(stepCursor(context, { entryId: 'e1', songId: 'a' }, 1)).toEqual({ entryId: 'p1' });
    expect(stepCursor(context, { entryId: 'e2', songId: 'b' }, 1)).toEqual({ entryId: 'e2', songId: 'b' });
    expect(stepCursor(context, { entryId: 'e2', songId: 'b' }, -1)).toEqual({ entryId: 'p1' });
    expect(stepCursor(context, { entryId: 'e1', songId: 'a' }, -1)).toEqual({ entryId: 'e1', songId: 'a' });
  });
});

describe('resolveDisplay', () => {
  it('edit mode shows the cursor position instead of the playhead', () => {
    const display = resolveDisplay('edit', { entryId: 'e2', songId: 'b', sectionId: 'b#2' }, playback, context);
    expect(display).toEqual({ source: 'cursor', entryId: 'e2', songId: 'b', positionBeats: 132 });
    expect(resolveDisplay('edit', { entryId: 'e2', songId: 'b' }, playback, context).positionBeats).toBe(100);
    expect(resolveDisplay('edit', { entryId: 'p1' }, playback, context)).toMatchObject({
      source: 'cursor',
      entryId: 'p1',
      songId: undefined,
    });
  });

  it('switching back to live returns to the playback position (cursor ignored)', () => {
    const cursor = { entryId: 'e2', songId: 'b', sectionId: 'b#2' };
    expect(resolveDisplay('live', cursor, playback, context)).toEqual({ source: 'playback', ...playback });
  });

  it('falls back to playback for a missing or stale cursor', () => {
    expect(resolveDisplay('edit', undefined, playback, context).source).toBe('playback');
    expect(resolveDisplay('edit', { entryId: 'e3', songId: 'missing' }, playback, context).source).toBe('playback');
    expect(resolveDisplay('edit', { entryId: 'gone' }, playback, context).source).toBe('playback');
  });
});
