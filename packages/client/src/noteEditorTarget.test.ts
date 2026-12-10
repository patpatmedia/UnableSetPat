import { describe, expect, it } from 'vitest';
import { sectionAtBeat, sectionNoteKey, type Setlist, type SongSetlistEntry, type Song } from '@unableset/shared';
import {
  NOTE_EDITOR_CLOSED,
  applySectionNote,
  noteEditorReducer,
  saveTarget,
  sectionNoteTarget,
  targetSection,
  type NoteEditorState,
} from './noteEditorTarget.js';
import { moveCursor, resolveDisplay } from './editMode.js';

function song(id: string, startBeat: number, names: string[]): Song {
  return {
    id,
    title: id,
    tags: [],
    startBeat,
    lengthBeats: names.length * 16,
    sections: names.map((name, index) => ({
      id: `${id}#${index}`,
      name,
      startBeat: startBeat + index * 16,
      lengthBeats: 16,
    })),
    autoplayNext: false,
    stopAfter: false,
  };
}

const songA = song('a', 0, ['Intro', 'Vers', 'Chorus']);
const songB = song('b', 100, ['Vers', 'Bridge']);
const songs = [songA, songB];
const entry: SongSetlistEntry = { entryId: 'e1', songId: 'a', sectionNotes: { 'Vers#1': 'B bleibt' } };
const setlists: Setlist[] = [
  { id: 's', name: 'Probe', entries: [entry, { entryId: 'e2', songId: 'b' }] },
];
const [sectionA, sectionB] = songA.sections;
const keyA = sectionNoteKey(songA, sectionA);
const keyB = sectionNoteKey(songA, sectionB);

function notesOf(setlist: Setlist | undefined, entryId: string): Record<string, string> | undefined {
  const found = setlist?.entries.find((candidate) => candidate.entryId === entryId);
  return found && 'sectionNotes' in found ? found.sectionNotes : undefined;
}

/** Open the editor on whatever section is current at `positionBeats`. */
function openAt(positionBeats: number): NoteEditorState {
  const current = sectionAtBeat(songA, positionBeats);
  if (!current) throw new Error('no section');
  return noteEditorReducer(NOTE_EDITOR_CLOSED, { type: 'open', target: sectionNoteTarget('s', 'e1', songA, current) });
}

describe('note editor target', () => {
  it('stores the target ids on open and clears them on close', () => {
    const open = openAt(4);
    expect(saveTarget(open)).toEqual({ setlistId: 's', entryId: 'e1', songId: 'a', sectionId: 'a#0' });
    expect(targetSection(songs, saveTarget(open)!)).toBe(sectionA);
    expect(saveTarget(noteEditorReducer(open, { type: 'close' }))).toBeUndefined();
    expect(noteEditorReducer(NOTE_EDITOR_CLOSED, { type: 'close' })).toBe(NOTE_EDITOR_CLOSED);
  });

  it('live: playback moves from A to B while editing → save lands in A, B unchanged', () => {
    const editor = openAt(4); // Intro (A)
    const positionNow = 20; // playback is in Vers (B) when saving
    expect(sectionAtBeat(songA, positionNow)?.id).toBe(sectionB.id);
    const target = saveTarget(editor);
    expect(target?.sectionId).toBe(sectionA.id);

    const updated = applySectionNote(setlists, songs, target!, 'nur Klavier');
    expect(notesOf(updated, 'e1')).toEqual({ [keyA]: 'nur Klavier', [keyB]: 'B bleibt' });
    expect(notesOf(updated, 'e2')).toBeUndefined();
  });

  it('leaving (blur) saves to A as well — same target, closing afterwards', () => {
    let editor = openAt(4);
    // blur: InlineEdit calls onSave (reads the target) and then onClose
    const updated = applySectionNote(setlists, songs, saveTarget(editor)!, 'leise');
    editor = noteEditorReducer(editor, { type: 'close' });
    expect(notesOf(updated, 'e1')?.[keyA]).toBe('leise');
    expect(notesOf(updated, 'e1')?.[keyB]).toBe('B bleibt');
    expect(saveTarget(editor)).toBeUndefined();
  });

  it('edit mode: the view cursor moves to another section/song while editing → note still lands in the opened section', () => {
    const context = { songs, entries: setlists[0].entries };
    let cursor = moveCursor(context, undefined, { kind: 'section', songId: 'a', sectionId: 'a#0', entryId: 'e1' });
    const shown = resolveDisplay('edit', cursor, { entryId: 'e1', songId: 'a', positionBeats: 0 }, context);
    const opened = sectionAtBeat(songA, shown.positionBeats)!;
    const editor = noteEditorReducer(NOTE_EDITOR_CLOSED, {
      type: 'open',
      target: sectionNoteTarget('s', cursor!.entryId!, songA, opened),
    });

    cursor = moveCursor(context, cursor, { kind: 'section', songId: 'a', sectionId: 'a#2' });
    cursor = moveCursor(context, cursor, { kind: 'entry', entryId: 'e2' });
    expect(cursor).toEqual({ entryId: 'e2', songId: 'b' });

    const updated = applySectionNote(setlists, songs, saveTarget(editor)!, 'Einsatz Chor');
    expect(notesOf(updated, 'e1')).toEqual({ [keyA]: 'Einsatz Chor', [keyB]: 'B bleibt' });
    expect(notesOf(updated, 'e2')).toBeUndefined();
  });

  it('uses the latest setlist and drops saves whose target is gone', () => {
    const target = saveTarget(openAt(4))!;
    const newer: Setlist[] = [{ ...setlists[0], name: 'Probe (neu)' }];
    expect(applySectionNote(newer, songs, target, 'x')?.name).toBe('Probe (neu)');
    expect(applySectionNote([], songs, target, 'x')).toBeUndefined();
    expect(applySectionNote(setlists, [songB], target, 'x')).toBeUndefined();
    expect(applySectionNote(setlists, songs, { ...target, sectionId: 'a#9' }, 'x')).toBeUndefined();
    expect(applySectionNote(setlists, songs, { ...target, entryId: 'e2' }, 'x')).toBeUndefined();
  });
});
