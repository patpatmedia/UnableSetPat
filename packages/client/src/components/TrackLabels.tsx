/**
 * Die ersten 8 Spuren aus Ableton als Leiste (Performance-Ansicht, unter Play/Stop):
 * oben die Nummer vom Anfang des Spurnamens, darunter der Name. Nur Anzeige.
 */

import { useAppStore } from '../store.js';
import { splitTrackLabel } from '../trackLabel.js';

const TRACK_COUNT = 8;

export function TrackLabels() {
  const tracks = useAppStore((s) => s.tracks);
  if (tracks.length === 0) return null;
  return (
    <ul className="grid grid-cols-8 gap-1 sm:gap-2" aria-label="Spuren 1 bis 8" data-testid="track-labels">
      {tracks.slice(0, TRACK_COUNT).map((track) => {
        const { number, name } = splitTrackLabel(track.name);
        return (
          <li
            key={track.index}
            title={track.name}
            className="min-w-0 rounded-lg border border-stage-border bg-stage-surface px-0.5 py-2 text-center sm:px-1"
          >
            <p className="text-3xl font-black leading-none tabular-nums text-stage-accent">{number || '\u00a0'}</p>
            <p className="mt-1 line-clamp-2 break-words text-[9px] font-semibold leading-tight sm:text-sm">{name}</p>
          </li>
        );
      })}
    </ul>
  );
}
