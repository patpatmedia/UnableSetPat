/**
 * Die ersten 8 Spuren aus Ableton als Leiste (Performance-Ansicht, unter Play/Stop):
 * oben die Nummer vom Anfang des Spurnamens, darunter der Name. Der Kasten füllt
 * sich hellblau bis zum Fader-Stand in Live: ganz zu (−∞ dB) bleibt er dunkel,
 * bei 0 dB ist er voll, darüber wird er rot. Hat die Spur ein Instrument-Rack mit
 * mehreren Chains, steht darunter die gewählte.
 * Nur Anzeige.
 */

import { memo } from 'react';
import { LABELED_TRACK_COUNT, type TrackInfo } from '@unableset/shared';
import { useAppStore } from '../store.js';
import { chainLabel, splitTrackLabel } from '../trackLabel.js';

/** Fader-Wert, der in Live 0 dB entspricht (1.0 = +6 dB). */
const UNITY_GAIN = 0.85;
/** Live meldet 0 dB als float32 (0.85000002…), das ist noch nicht „über 0 dB". */
const UNITY_TOLERANCE = 0.001;

export const TrackLabels = memo(function TrackLabels() {
  const tracks = useAppStore((s) => s.tracks);
  if (tracks.length === 0) return null;
  return (
    <ul className="grid grid-cols-8 gap-1 sm:gap-2" aria-label="Spuren 1 bis 8" data-testid="track-labels">
      {tracks.slice(0, LABELED_TRACK_COUNT).map((track) => (
        <TrackLabel key={track.index} track={track} />
      ))}
    </ul>
  );
});

/** memo: Bewegt sich ein Fader, wird nur sein Kasten neu gezeichnet. */
const TrackLabel = memo(function TrackLabel({ track }: { track: TrackInfo }) {
  const { number, name } = splitTrackLabel(track.name);
  const level = Math.min(1, Math.max(0, track.volume / UNITY_GAIN));
  const over = track.volume > UNITY_GAIN + UNITY_TOLERANCE;
  return (
    <li
      title={track.name}
      data-level={level.toFixed(2)}
      data-over={over}
      className={`relative min-w-0 overflow-hidden rounded-lg border bg-stage-surface px-0.5 py-2 text-center sm:px-1 ${
        over ? 'border-stage-danger' : level > 0 ? 'border-stage-accent/70' : 'border-stage-border'
      }`}
    >
      {/* transform/opacity: läuft über die Grafikkarte, ohne neues Layout */}
      <div
        aria-hidden
        className={`absolute inset-0 origin-bottom transition-[transform,opacity] duration-100 ease-linear ${
          over ? 'bg-stage-danger' : 'bg-stage-accent'
        }`}
        style={{ transform: `scaleY(${level})`, opacity: over ? 0.7 : level > 0 ? 0.15 + 0.3 * level : 0 }}
      />
      <p className={`relative text-3xl font-black leading-none tabular-nums ${level > 0 ? 'text-stage-text' : 'text-stage-accent'}`}>
        {number || '\u00a0'}
      </p>
      <p className="relative mt-1 line-clamp-2 break-words text-[9px] font-semibold leading-tight sm:text-sm">{name}</p>
      {track.chain ? (
        <p
          data-testid="track-chain"
          title={chainLabel(track.chain)}
          className="relative mt-1 line-clamp-2 break-words rounded bg-stage-bg/70 px-0.5 py-0.5 text-[9px] font-bold leading-tight text-stage-accent sm:text-xs"
        >
          {chainLabel(track.chain)}
        </p>
      ) : null}
    </li>
  );
});
