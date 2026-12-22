/**
 * Reine Akkord-Ansicht für ein eigenes Gerät (Aufruf: `/?akkorde`, QR-Code in
 * den Settings): nur Songname, Tonart, aktuelle Section und das Akkord-Laufband in
 * groß. Keine Transport-Bedienung — im Stopp lässt sich nur das Laufband ziehen,
 * oben rechts wechselt die Darstellung zwischen Akkorden und Nashville-Nummern,
 * −/+ ändern die Größe (pro Gerät gespeichert). Alles passt immer auf einen
 * Bildschirm: Auf flachen Displays (iPhone quer) schrumpft das Laufband.
 */

import { chordChartForSong, findSongAtBeat, sectionAtBeat } from '@unableset/shared';
import { CHORDS_SCALE_MAX, CHORDS_SCALE_MIN, CHORDS_SCALE_STEP } from '../prefs.js';
import { resolveEntry, selectActiveSetlist, selectCurrentEntry, useAppStore } from '../store.js';
import { useChordCharts } from '../chords/useChordCharts.js';
import { useWakeLock } from '../hooks/useWakeLock.js';
import { FullscreenButton } from '../components/FullscreenButton.js';
import { ChordStrip } from '../components/ChordStrip.js';

export function ChordsOnlyView() {
  const songs = useAppStore((s) => s.songs);
  const connection = useAppStore((s) => s.connection);
  const currentSongId = useAppStore((s) => s.transport.currentSongId);
  const position = useAppStore((s) => s.transport.positionBeats);
  const nashville = useAppStore((s) => s.chordsOnlyNashville);
  const setNashville = useAppStore((s) => s.setChordsOnlyNashville);
  const scale = useAppStore((s) => s.chordsOnlyScale);
  const setScale = useAppStore((s) => s.setChordsOnlyScale);
  const wakeNeedsTap = useWakeLock();

  const song =
    (currentSongId ? songs.find((candidate) => candidate.id === currentSongId) : undefined) ??
    findSongAtBeat(songs, position);
  const section = song ? sectionAtBeat(song, position) : undefined;

  // Tonart aus der Setlist (dort eingetragene schlägt alles), sonst aus der Akkord-Datei
  const setlistKey = useAppStore((state) => {
    if (!song) return undefined;
    const current = selectCurrentEntry(state);
    const entry =
      current?.songId === song.id
        ? current
        : selectActiveSetlist(state)?.entries.find((candidate) => candidate.songId === song.id);
    return (entry ? resolveEntry(state, entry) : song)?.musicalKey;
  });
  const chordsRevision = useAppStore((s) => s.chordsRevision);
  const files = useChordCharts(song ? `${song.id}#${chordsRevision}` : undefined);
  const musicalKey = setlistKey ?? (song ? chordChartForSong(song, files)?.key : undefined);

  return (
    <div
      className="flex h-dvh select-none flex-col justify-center gap-4 overflow-hidden pt-[max(0.75rem,env(safe-area-inset-top))] pr-[max(0.75rem,env(safe-area-inset-right))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] tall:sm:p-6 short:gap-2"
      data-testid="chords-only"
    >
      <header className="flex shrink-0 items-start gap-4">
        <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-4">
        <p className="max-w-full truncate text-3xl font-black tracking-tight tall:sm:text-5xl short:text-2xl" data-testid="chords-only-song">
          {song?.title ?? '—'}
        </p>
        {musicalKey ? (
          <p
            className="max-w-full truncate text-2xl font-bold text-stage-warn tall:sm:text-4xl short:text-xl"
            aria-label={`Tonart ${musicalKey}`}
            data-testid="chords-only-key"
          >
            {musicalKey}
          </p>
        ) : null}
        </div>
        <p className="truncate text-2xl font-semibold text-stage-accent tall:sm:text-4xl short:text-xl" data-testid="chords-only-section">
          {section?.name ?? '\u00a0'}
        </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2 sm:flex-row-reverse">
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
        <div className="flex gap-2">
        <div role="group" aria-label="Größe der Akkorde" className="flex gap-2">
          {[
            { sign: '−', label: 'Kleiner', testId: 'chords-smaller', step: -CHORDS_SCALE_STEP, end: scale <= CHORDS_SCALE_MIN },
            { sign: '+', label: 'Größer', testId: 'chords-larger', step: CHORDS_SCALE_STEP, end: scale >= CHORDS_SCALE_MAX },
          ].map((button) => (
            <button
              key={button.testId}
              type="button"
              aria-label={button.label}
              disabled={button.end}
              onClick={() => setScale(scale + button.step)}
              data-testid={button.testId}
              className="size-11 rounded-full border border-stage-border bg-stage-surface-2 text-2xl font-bold leading-none disabled:opacity-40"
            >
              {button.sign}
            </button>
          ))}
        </div>
        <FullscreenButton />
        </div>
        </div>
      </header>
      <ChordStrip big nashville={nashville} scale={scale} />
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
