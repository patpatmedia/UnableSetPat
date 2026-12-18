/**
 * Hinweis bei aktivem Section-Loop (z. B. Auto-Loop „+LOOPFULL" während eines
 * Gebets) mit großem Knopf zum Beenden: der Loop wird gelöst, die Section
 * spielt zu Ende und es geht normal weiter.
 */

import { useEffect, useState } from 'react';
import { selectPlaybackMode, useAppStore } from '../store.js';
import { send } from '../ws.js';

/** Dauer des Auf-/Zuklappens (ms) — bewusst sehr kurz. */
const SLIDE_MS = 180;

/**
 * @param gap Abstand (px) des umgebenden Flex-Containers: wird beim Auf-/Zuklappen
 *            mit animiert, damit der Rest ohne Sprung nach unten/oben gleitet.
 */
export function LoopBanner({ compact = false, gap = 12 }: { compact?: boolean; gap?: number }) {
  const loopSectionId = useAppStore((s) => s.engine.loopSectionId);
  const songs = useAppStore((s) => s.songs);
  const locked = useAppStore((s) => s.locked);
  const editing = useAppStore((s) => selectPlaybackMode(s) === 'edit');

  // Angezeigter Loop bleibt beim Zuklappen stehen, bis die Animation fertig ist
  const [shownId, setShownId] = useState(loopSectionId);
  if (loopSectionId && loopSectionId !== shownId) setShownId(loopSectionId);
  // Aufgeklappt erst einen Frame nach dem ersten Rendern (sonst keine Transition)
  const [entered, setEntered] = useState(loopSectionId !== undefined);
  const open = loopSectionId !== undefined && entered;
  useEffect(() => {
    if (loopSectionId) {
      let second = 0;
      const first = requestAnimationFrame(() => {
        second = requestAnimationFrame(() => setEntered(true));
      });
      return () => {
        cancelAnimationFrame(first);
        cancelAnimationFrame(second);
      };
    }
    const timer = setTimeout(() => {
      setEntered(false);
      setShownId(undefined);
    }, SLIDE_MS + 40);
    return () => clearTimeout(timer);
  }, [loopSectionId]);

  if (!shownId) return null;

  const song = songs.find((candidate) => candidate.sections.some((section) => section.id === shownId));
  const section = song?.sections.find((candidate) => candidate.id === shownId);
  const full = section?.loop?.mode === 'full';

  return (
    <div
      className={`grid ease-out motion-reduce:transition-none ${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}
      style={{
        // Zu: der Flex-Abstand wird mit eingeklappt, damit nichts springt
        marginBottom: open ? 0 : -gap,
        transitionProperty: 'grid-template-rows, opacity, margin-bottom',
        transitionDuration: `${SLIDE_MS}ms`,
      }}
      aria-hidden={!loopSectionId}
    >
    <div className="min-h-0 overflow-hidden">
    <div
      data-testid={loopSectionId ? 'loop-banner' : 'loop-banner-closing'}
      role="status"
      className={`flex flex-wrap items-center gap-3 rounded-xl border border-stage-accent/60 bg-stage-accent/10 ${
        compact ? 'px-3 py-1.5' : 'px-4 py-3'
      }`}
    >
      <span className={compact ? 'text-sm' : 'text-base'}>
        <span className="font-bold text-stage-accent">↻ Loop:</span>{' '}
        <span className="font-semibold">{section?.name ?? 'Section'}</span>
        {full ? <span className="ml-2 text-stage-muted">Sprünge warten aufs Loop-Ende</span> : null}
      </span>
      {loopSectionId && !locked && !editing && song && section ? (
        <button
          type="button"
          data-testid="loop-end"
          onClick={() => send({ type: 'loopSection', songId: song.id, sectionId: section.id, enabled: false })}
          className={`ml-auto rounded-lg bg-stage-accent font-bold text-stage-bg ${compact ? 'px-3 py-1.5 text-sm' : 'px-4 py-2'}`}
        >
          Loop beenden
        </button>
      ) : null}
    </div>
    </div>
    </div>
  );
}
