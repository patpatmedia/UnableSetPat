/**
 * Kompakte Setlist in der Performance-Ansicht: zeigt standardmäßig den
 * Eintrag davor und die nächsten Einträge und scrollt live mit. Von Hand
 * scrollen pausiert das Mitlaufen kurz; Tippen springt wie in der Setlist
 * (Song cuen bzw. Programmpunkt auswählen). Reines Frontend, pro Gerät
 * abschaltbar (Settings → Dieses Gerät).
 *
 * `compact`: schmale Seitenleiste fürs iPad quer — einzeilige
 * Zeilen (Titel + Tonart), bleibt beim Scrollen der Ansicht stehen.
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isProgramEntry, isSongAsProgram, isSongEntry, songWithOverrides } from '@unableset/shared';
import { selectActiveSetlist, selectPlaybackMode, useAppStore } from '../store.js';
import { navigate } from '../navigation.js';
import { formatBeatsAsDuration } from '../format.js';

/** So lange folgt die Liste nach eigenem Scrollen nicht mehr automatisch. */
const MANUAL_SCROLL_PAUSE_MS = 8000;

export const PerformanceSetlist = memo(function PerformanceSetlist({ compact = false }: { compact?: boolean } = {}) {
  const setlist = useAppStore(selectActiveSetlist);
  const songs = useAppStore((s) => s.songs);
  const engine = useAppStore((s) => s.engine);
  const locked = useAppStore((s) => s.locked);
  const bpm = useAppStore((s) => s.transport.bpm);
  // Probemodus „Bearbeiten": Tippen setzt nur die Ansicht, markiert wird der angezeigte Eintrag
  const viewEntryId = useAppStore((s) => (selectPlaybackMode(s) === 'edit' ? s.viewCursor?.entryId : undefined));
  const songsById = useMemo(() => new Map(songs.map((song) => [song.id, song])), [songs]);
  // Stabile Referenz: sonst würde jede Positionsmeldung neu scrollen
  const entries = useMemo(() => setlist?.entries ?? [], [setlist]);
  const currentIndex = entries.findIndex((entry) => entry.entryId === engine.currentEntryId);
  const queuedEntryId = engine.queued?.entryId;

  const listRef = useRef<HTMLOListElement>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const manualUntil = useRef(0);
  const [following, setFollowing] = useState(true);

  /** Eintrag davor oben, aktueller und die nächsten darunter. */
  const scrollToCurrent = useCallback(
    (smooth: boolean) => {
      const list = listRef.current;
      if (!list || currentIndex < 0) return;
      const anchor = entries[Math.max(0, currentIndex - 1)];
      const row = anchor ? rowRefs.current.get(anchor.entryId) : undefined;
      if (!row) return;
      // Die Liste ist `relative` → offsetTop zählt schon ab Listenanfang
      list.scrollTo({ top: row.offsetTop, behavior: smooth ? 'smooth' : 'auto' });
    },
    [currentIndex, entries],
  );

  // Live mitscrollen, solange nicht gerade von Hand gescrollt wird
  useEffect(() => {
    if (Date.now() < manualUntil.current) return;
    scrollToCurrent(true);
  }, [scrollToCurrent, engine.currentEntryId]);

  // Nach der Pause wieder an die aktuelle Stelle
  useEffect(() => {
    if (following) return undefined;
    const timer = setTimeout(() => {
      setFollowing(true);
      scrollToCurrent(true);
    }, MANUAL_SCROLL_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [following, scrollToCurrent]);

  const onManualScroll = () => {
    manualUntil.current = Date.now() + MANUAL_SCROLL_PAUSE_MS;
    setFollowing(false);
  };

  if (!setlist) return null;

  return (
    <section
      className={`flex min-w-0 flex-col rounded-2xl border border-stage-border bg-stage-surface ${
        compact ? 'sticky top-2 p-2' : 'p-3'
      }`}
      data-testid="performance-setlist"
      data-compact={compact ? 'true' : undefined}
    >
      <div className="mb-2 flex items-center justify-between gap-2 px-1">
        <h2
          className={`truncate font-bold uppercase tracking-wider text-stage-muted ${compact ? 'text-xs' : 'text-sm'}`}
        >
          {setlist.name}
        </h2>
        {!following ? (
          <button
            type="button"
            onClick={() => {
              manualUntil.current = 0;
              setFollowing(true);
              scrollToCurrent(true);
            }}
            className="shrink-0 rounded-lg border border-stage-border px-2 py-1 text-xs text-stage-accent hover:bg-stage-surface-2"
          >
            {compact ? '↧ Aktuell' : '↧ Aktuelle Position'}
          </button>
        ) : null}
      </div>
      <ol
        ref={listRef}
        onWheel={onManualScroll}
        onTouchMove={onManualScroll}
        className={`relative space-y-1 overflow-y-auto overscroll-contain pr-1 ${
          compact ? 'max-h-[calc(100dvh-10rem)]' : 'max-h-[19.5rem] xl:max-h-[calc(100dvh-14rem)]'
        }`}
      >
        {entries.map((entry, index) => {
          const isCurrent = index === currentIndex;
          const isQueued = entry.entryId === queuedEntryId;
          const isViewed = entry.entryId === viewEntryId;
          const played = engine.playedEntryIds.includes(entry.entryId);
          const program = isProgramEntry(entry) ? entry : undefined;
          // Auch Songs, die als Programmpunkt markiert sind, sehen so aus
          const programLook = program !== undefined || isSongAsProgram(entry);
          const baseSong = isSongEntry(entry) ? songsById.get(entry.songId) : undefined;
          const song = baseSong && isSongEntry(entry) ? songWithOverrides(baseSong, entry) : undefined;
          const title = program ? program.title || 'Programmpunkt' : (song?.title ?? 'Song fehlt');
          const detail = program ? program.notes : song?.notes;
          return (
            <li
              key={entry.entryId}
              ref={(element) => {
                if (element) rowRefs.current.set(entry.entryId, element);
                else rowRefs.current.delete(entry.entryId);
              }}
            >
              <button
                type="button"
                disabled={locked || (!program && !song)}
                data-testid={`performance-entry-${index}`}
                aria-current={isCurrent ? 'true' : undefined}
                onClick={() => navigate({ kind: 'entry', entryId: entry.entryId })}
                className={`flex w-full rounded-lg border text-left transition-colors ${
                  compact ? 'min-h-10 items-center gap-1.5 px-2 py-1.5' : 'items-start gap-2 px-2.5 py-2'
                } ${
                  isQueued
                    ? 'border-stage-warn bg-stage-warn/10'
                    : isCurrent
                      ? programLook
                        ? 'border-stage-warn bg-stage-warn/15'
                        : 'border-stage-accent bg-stage-accent/10'
                      : programLook
                        ? 'border-dashed border-stage-border bg-stage-surface-2/60'
                        : 'border-stage-border bg-stage-surface hover:bg-stage-surface-2'
                } ${played && !isCurrent ? 'opacity-50' : ''} ${
                  isViewed ? 'outline-2 outline-dashed outline-offset-1 outline-stage-accent' : ''
                }`}
              >
                <span
                  className={`shrink-0 text-right font-mono text-stage-muted ${
                    compact ? 'w-5 text-xs' : 'w-6 pt-0.5 text-sm'
                  }`}
                >
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    {programLook ? (
                      <span
                        className="shrink-0 rounded bg-stage-warn/15 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-stage-warn"
                        title="Programmpunkt"
                      >
                        {compact ? 'P' : 'PROGRAMM'}
                      </span>
                    ) : null}
                    <span
                      className={`truncate ${isCurrent ? 'font-bold' : 'font-semibold'} ${
                        isCurrent && !compact ? 'text-base' : 'text-sm'
                      }`}
                    >
                      {played ? <span className="mr-1 text-stage-ok">✓</span> : null}
                      {title}
                    </span>
                    {song?.stopAfter ? (
                      <span className="shrink-0 rounded bg-stage-warn/15 px-1.5 py-0.5 text-[10px] font-bold text-stage-warn">
                        STOP
                      </span>
                    ) : null}
                    {isQueued ? (
                      <span className="shrink-0 text-xs font-bold text-stage-warn" title="als Nächstes">
                        {compact ? '⤳' : '⤳ als Nächstes'}
                      </span>
                    ) : null}
                    {isViewed ? (
                      <span className="shrink-0 text-xs font-bold text-stage-accent" data-testid="performance-entry-viewed">
                        ✎ angezeigt
                      </span>
                    ) : null}
                  </span>
                  {!compact && (song?.musicalKey || detail) ? (
                    <span className="block truncate text-xs text-stage-muted">
                      {song?.musicalKey ? (
                        <span className="mr-2 font-bold text-stage-accent">{song.musicalKey}</span>
                      ) : null}
                      {detail}
                    </span>
                  ) : null}
                </span>
                {compact ? (
                  song?.musicalKey ? (
                    <span className="shrink-0 text-xs font-bold text-stage-accent">{song.musicalKey}</span>
                  ) : null
                ) : song ? (
                  <span className="shrink-0 pt-0.5 font-mono text-xs text-stage-muted tabular-nums">
                    {song.lengthBeats > 0 ? formatBeatsAsDuration(song.lengthBeats, song.bpm ?? bpm) : ''}
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
});
