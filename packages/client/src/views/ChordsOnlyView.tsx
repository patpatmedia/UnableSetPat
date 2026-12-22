/**
 * Reine Akkord-Ansicht für ein eigenes Gerät (Aufruf: `/?akkorde`, QR-Code in
 * den Settings): nur Songname, aktuelle Section und das Akkord-Laufband in
 * groß. Keine Transport-Bedienung — im Stopp lässt sich nur das Laufband ziehen,
 * oben rechts wechselt die Darstellung zwischen Akkorden und Nashville-Nummern.
 */

import { findSongAtBeat, sectionAtBeat } from '@unableset/shared';
import { useAppStore } from '../store.js';
import { useWakeLock } from '../hooks/useWakeLock.js';
import { ChordStrip } from '../components/ChordStrip.js';

export function ChordsOnlyView() {
  const songs = useAppStore((s) => s.songs);
  const connection = useAppStore((s) => s.connection);
  const currentSongId = useAppStore((s) => s.transport.currentSongId);
  const position = useAppStore((s) => s.transport.positionBeats);
  const nashville = useAppStore((s) => s.chordsOnlyNashville);
  const setNashville = useAppStore((s) => s.setChordsOnlyNashville);
  const wakeNeedsTap = useWakeLock();

  const song =
    (currentSongId ? songs.find((candidate) => candidate.id === currentSongId) : undefined) ??
    findSongAtBeat(songs, position);
  const section = song ? sectionAtBeat(song, position) : undefined;

  return (
    <div className="flex min-h-dvh select-none flex-col justify-center gap-4 p-3 sm:p-6" data-testid="chords-only">
      <header className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
        <p className="truncate text-3xl font-black tracking-tight sm:text-5xl" data-testid="chords-only-song">
          {song?.title ?? '—'}
        </p>
        <p className="truncate text-2xl font-semibold text-stage-accent sm:text-4xl" data-testid="chords-only-section">
          {section?.name ?? '\u00a0'}
        </p>
        </div>
        <div
          role="radiogroup"
          aria-label="Darstellung: Akkorde oder Nashville-Nummern"
          className="inline-flex shrink-0 rounded-full border border-stage-border bg-stage-surface-2 p-0.5"
          data-testid="chords-notation-switch"
        >
          {[
            { value: false, label: 'Akkorde' },
            { value: true, label: 'Nashville' },
          ].map((option) => (
            <button
              key={option.label}
              type="button"
              role="radio"
              aria-checked={nashville === option.value}
              onClick={() => setNashville(option.value)}
              data-testid={`chords-notation-${option.value ? 'nashville' : 'letters'}`}
              className={`min-h-10 rounded-full px-4 text-sm font-semibold ${
                nashville === option.value ? 'bg-stage-accent/20 text-stage-accent' : 'text-stage-muted'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </header>
      <ChordStrip big nashville={nashville} />
      {wakeNeedsTap ? (
        <p
          className="pointer-events-none fixed inset-x-0 bottom-4 text-center text-base font-semibold text-stage-warn"
          data-testid="wake-hint"
        >
          Einmal tippen, damit der Bildschirm anbleibt
        </p>
      ) : null}
      {connection !== 'open' ? (
        <p className="text-center text-sm font-bold text-stage-danger">Verbindung zum Host getrennt — Reconnect läuft …</p>
      ) : null}
    </div>
  );
}
