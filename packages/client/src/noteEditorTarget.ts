/**
 * Section-note editor target binding (pure, no I/O).
 *
 * When the note editor opens, it remembers which section it was opened for
 * (setlist + entry + song + section). Saving or leaving (blur) writes to that
 * section — never to whatever section is "current" by then. That matters in
 * live mode (playback moves on while typing) and in edit mode (the view
 * cursor moves while the editor is open).
 */

import type { Section, Setlist, Song } from '@unableset/shared';
import { withSectionNote } from './setlistEdit.js';

export interface SectionNoteTarget {
  setlistId: string;
  entryId: string;
  songId: string;
  sectionId: string;
}

export type NoteEditorState = { status: 'closed' } | { status: 'open'; target: SectionNoteTarget };

export type NoteEditorAction = { type: 'open'; target: SectionNoteTarget } | { type: 'close' };

export const NOTE_EDITOR_CLOSED: NoteEditorState = { status: 'closed' };

export function noteEditorReducer(state: NoteEditorState, action: NoteEditorAction): NoteEditorState {
  switch (action.type) {
    case 'open':
      return { status: 'open', target: { ...action.target } };
    case 'close':
      return state.status === 'closed' ? state : NOTE_EDITOR_CLOSED;
  }
}

/**
 * Where a save/leave writes to: the target stored on open. Takes no playback
 * position or cursor on purpose — those must not influence the result.
 */
export function saveTarget(state: NoteEditorState): SectionNoteTarget | undefined {
  return state.status === 'open' ? state.target : undefined;
}

/** Target for the section the editor is about to open on. */
export function sectionNoteTarget(
  setlistId: string,
  entryId: string,
  song: Pick<Song, 'id'>,
  section: Pick<Section, 'id'>,
): SectionNoteTarget {
  return { setlistId, entryId, songId: song.id, sectionId: section.id };
}

/** Live section a target points at (for labels while the editor is open). */
export function targetSection(songs: readonly Song[], target: SectionNoteTarget): Section | undefined {
  return songs.find((song) => song.id === target.songId)?.sections.find((section) => section.id === target.sectionId);
}

/**
 * Setlist with the note written to the target section, based on the latest
 * setlist state. Undefined if the target no longer exists (setlist, entry,
 * song or section gone, or the entry now points at another song).
 */
export function applySectionNote(
  setlists: readonly Setlist[],
  songs: readonly Song[],
  target: SectionNoteTarget,
  value: string,
): Setlist | undefined {
  const setlist = setlists.find((candidate) => candidate.id === target.setlistId);
  const entry = setlist?.entries.find((candidate) => candidate.entryId === target.entryId);
  const liveSong = songs.find((song) => song.id === target.songId);
  const section = liveSong?.sections.find((candidate) => candidate.id === target.sectionId);
  if (!setlist || !entry || entry.songId !== target.songId || !liveSong || !section) return undefined;
  return {
    ...setlist,
    entries: setlist.entries.map((candidate) =>
      candidate.entryId === target.entryId ? withSectionNote(candidate, liveSong, section, value) : candidate,
    ),
  };
}
