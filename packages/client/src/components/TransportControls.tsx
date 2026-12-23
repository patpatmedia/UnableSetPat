/**
 * Transport- und Queue-Steuerung: Play/Stop/Continue, Prev/Next, Jump-Buttons
 * (quantisiert läuft automatisch; „Jetzt" feuert sofort). Große Touch-Ziele.
 */

import { memo } from 'react';
import { useAppStore, selectPlaybackMode, selectSongById } from '../store.js';
import { send } from '../ws.js';
import { stepSong } from '../navigation.js';
import { Button } from './ui.js';
import { LoopBanner } from './LoopBanner.js';

/** @param showLoop Loop-Banner hier zeigen (die Performance-Ansicht zeigt es weiter oben). */
export const TransportControls = memo(function TransportControls({ showLoop = true }: { showLoop?: boolean } = {}) {
  const isPlaying = useAppStore((s) => s.transport.isPlaying);
  const engine = useAppStore((s) => s.engine);
  const locked = useAppStore((s) => s.locked);
  const queuedSong = useAppStore((s) => selectSongById(s, s.engine.queued?.songId));
  // Probemodus „Bearbeiten": Play/Stop/Continue bleiben, Sprünge gehen nicht an Ableton
  const editing = useAppStore((s) => selectPlaybackMode(s) === 'edit');
  // Läuft gerade ein +LOOPFULL-Loop? Dann warten Sprünge bis zum Ende des Durchlaufs
  const loopFull = useAppStore((s) => {
    const id = s.engine.loopSectionId;
    if (!id) return false;
    for (const song of s.songs) {
      const section = song.sections.find((candidate) => candidate.id === id);
      if (section) return section.loop?.mode === 'full';
    }
    return false;
  });

  if (locked) {
    return (
      <div className="rounded-xl border border-stage-border bg-stage-surface-2 px-4 py-3 text-center text-sm text-stage-muted">
        Ansicht gesperrt — Steuerung deaktiviert (Schloss oben rechts)
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          testId="btn-play"
          label={isPlaying ? '❚❚ Läuft' : '▶ Play'}
          ariaLabel="Play"
          // Blau nur, solange wirklich etwas läuft
          variant={isPlaying ? 'accent' : 'default'}
          onClick={() => send({ type: 'command', command: { action: 'play' } })}
        />
        <Button
          testId="btn-stop"
          label="■ Stop"
          ariaLabel="Stop"
          onClick={() => send({ type: 'command', command: { action: 'stop' } })}
        />
        <Button
          label="▶ Continue"
          ariaLabel="Continue"
          onClick={() => send({ type: 'command', command: { action: 'continue' } })}
        />
        <div className="mx-1 h-10 w-px bg-stage-border" aria-hidden />
        <Button
          testId="btn-prev"
          label="⟨ Prev"
          ariaLabel={editing ? 'Vorherigen Eintrag anzeigen' : 'Vorheriger Song'}
          onClick={() => stepSong(-1)}
        />
        <Button
          testId="btn-next"
          label="Next ⟩"
          ariaLabel={editing ? 'Nächsten Eintrag anzeigen' : 'Nächster Song'}
          onClick={() => stepSong(1)}
        />
        {engine.queued ? (
          <div
            data-testid="queue-banner"
            role="status"
            aria-live="polite"
            // In derselben Zeile wie die Transport-Buttons; zu schmal → eigene Zeile
            className="flex min-h-14 min-w-[min(100%,17rem)] flex-1 items-center gap-2 rounded-xl border border-stage-warn/50 bg-stage-warn/10 py-1.5 pl-3 pr-1.5"
          >
            <span
              className="min-w-0 flex-1 truncate text-sm"
              title={queuedSong?.title ?? engine.queued.songId}
            >
              <span className="font-bold text-stage-warn">Gecuet:</span>{' '}
              <span className="font-semibold">{queuedSong?.title ?? engine.queued.songId}</span>
              <span className="ml-2 text-xs text-stage-muted">
                {engine.queued.atNextBar ? (
                  'am nächsten Takt'
                ) : (
                  <>
                    {engine.jumpMode}
                    {loopFull ? ' · Loop läuft zu Ende' : ''}
                  </>
                )}
              </span>
            </span>
            <div className="flex shrink-0 gap-1.5">
              {isPlaying && !engine.queued.atNextBar && (loopFull || engine.jumpMode !== 'quantized') ? (
                <Button
                  testId="btn-jump-next-bar"
                  label="⤳ Takt"
                  ariaLabel="Am nächsten Takt springen"
                  variant="warn"
                  size="sm"
                  disabled={editing}
                  onClick={() => send({ type: 'jumpNextBar' })}
                />
              ) : null}
              <Button
                testId="btn-jump-now"
                label="⤳ Jetzt"
                ariaLabel="Jetzt springen"
                variant="warn"
                size="sm"
                disabled={editing}
                onClick={() => send({ type: 'jumpNow' })}
              />
              <Button
                label="✕"
                ariaLabel="Queue verwerfen"
                size="sm"
                disabled={editing}
                onClick={() => send({ type: 'clearQueue' })}
              />
            </div>
          </div>
        ) : null}
        {engine.safeMode ? (
          <span className="ml-auto rounded-full bg-stage-warn/15 px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-stage-warn">
            Safe Mode
          </span>
        ) : null}
      </div>

      {showLoop ? <LoopBanner /> : null}

    </div>
  );
});
