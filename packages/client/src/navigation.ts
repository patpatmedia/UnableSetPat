/**
 * Click entry point for the Performance view: in live mode clicks send the
 * usual jump/cue messages, in rehearsal edit mode they only move the local
 * view cursor (see `editMode.ts`).
 */

import { handleClick, stepCursor, type ClickTarget, type NavigationContext } from './editMode.js';
import { selectActiveSetlist, selectPlaybackMode, useAppStore } from './store.js';
import { send } from './ws.js';

function navigationContext(): NavigationContext {
  const state = useAppStore.getState();
  return { songs: state.songs, entries: selectActiveSetlist(state)?.entries ?? [] };
}

export function navigate(target: ClickTarget): void {
  const state = useAppStore.getState();
  const outcome = handleClick(selectPlaybackMode(state), target, navigationContext(), state.viewCursor);
  if (outcome.kind === 'send') send(outcome.message);
  else if (outcome.kind === 'cursor') state.setViewCursor(outcome.cursor);
}

/** Prev/next song: live = host command, edit = move the cursor one entry. */
export function stepSong(direction: 1 | -1): void {
  const state = useAppStore.getState();
  if (selectPlaybackMode(state) === 'edit') {
    state.setViewCursor(stepCursor(navigationContext(), state.viewCursor, direction));
  } else {
    send({ type: direction === 1 ? 'nextSong' : 'prevSong' });
  }
}
