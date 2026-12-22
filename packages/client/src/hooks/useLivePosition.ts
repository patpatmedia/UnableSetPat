/**
 * Position, die zwischen den Transport-Meldungen weiterläuft (siehe
 * `PlayheadClock`). Eine gemeinsame Uhr für alle Anzeigen.
 */

import { useEffect, useState } from 'react';
import { selectLoopedSection, useAppStore } from '../store.js';
import { PlayheadClock } from '../playheadClock.js';

const clock = new PlayheadClock();
const initial = useAppStore.getState();
const syncLoop = (state: typeof initial) => {
  const section = selectLoopedSection(state);
  clock.setLoop(section && { startBeat: section.startBeat, endBeat: section.startBeat + section.lengthBeats });
};
syncLoop(initial);
clock.update(initial.transport, initial.transportAt);
useAppStore.subscribe((state, previous) => {
  if (state.engine !== previous.engine || state.songs !== previous.songs) syncLoop(state);
  if (state.transport !== previous.transport) clock.update(state.transport, state.transportAt);
});

/** Aktuelle Position (Beats) für Code, der selbst pro Frame zeichnet. */
export function livePosition(now = performance.now()): number {
  return clock.positionAt(now);
}

/**
 * Aus der laufenden Position abgeleiteter Wert. Rendert nur neu, wenn sich der
 * Wert ändert — `derive` sollte daher etwas Grobes liefern (z. B. „Takt.Schlag").
 */
export function useLiveValue<T extends string | number>(derive: (positionBeats: number) => T): T {
  const isPlaying = useAppStore((s) => s.transport.isPlaying);
  const reported = useAppStore((s) => (s.transport.isPlaying ? null : s.transport.positionBeats));
  const [value, setValue] = useState(() => derive(livePosition()));

  useEffect(() => {
    if (!isPlaying) return undefined;
    let frame = requestAnimationFrame(function step(time) {
      setValue(derive(livePosition(time)));
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [isPlaying, derive]);

  return reported === null ? value : derive(reported);
}
