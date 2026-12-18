/**
 * Probemodus-Schalter „Live / Bearbeiten" + ⟳ „Locators neu laden" für den App-Kopf
 * (neben Host/Ableton).
 * Bedienbar nur in der Performance-Ansicht (sonst unsichtbarer Platzhalter) und nur, solange der Probemodus an
 * ist, die Ansicht entsperrt ist und es eine aktive Setlist gibt.
 */

import type { PlaybackMode } from "../editMode.js";
import {
  selectActiveSetlist,
  selectPlaybackMode,
  useAppStore,
} from "../store.js";
import { send } from "../ws.js";

const OPTIONS: { value: PlaybackMode; label: string; hint: string }[] = [
  { value: "live", label: "Live", hint: "Klick springt in Ableton" },
  {
    value: "edit",
    label: "Bearbeiten",
    hint: "Klick zeigt nur an, Ableton bleibt, wo es ist",
  },
];

export function RehearsalModeSwitch() {
  // Auf den anderen Tabs bleibt der Platz frei (unsichtbar), damit die Tabs im
  // Kopf beim Wechseln nicht verrutschen.
  const onPerformance = useAppStore((s) => s.view === "performance");
  const visible = useAppStore(
    (s) =>
      s.rehearsalMode &&
      !s.locked &&
      selectActiveSetlist(s) !== undefined,
  );
  const mode = useAppStore(selectPlaybackMode);
  const setPlaybackMode = useAppStore((s) => s.setPlaybackMode);
  if (!visible) return null;

  return (
    <div
      className={`flex items-center gap-1 ${onPerformance ? "" : "invisible"}`}
      aria-hidden={!onPerformance}
      inert={!onPerformance}
    >
      <div
        role="radiogroup"
        aria-label="Probemodus: Live oder Bearbeiten"
        className="inline-flex rounded-full border border-stage-border bg-stage-surface-2 p-0.5"
        data-testid="rehearsal-mode-switch"
      >
        {OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={mode === option.value}
            title={option.hint}
            data-testid={`rehearsal-mode-${option.value}`}
            onClick={() => setPlaybackMode(option.value)}
            className={`min-h-9 rounded-full px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stage-accent ${
              mode === option.value
                ? option.value === "edit"
                  ? "bg-stage-warn/20 text-stage-warn"
                  : "bg-stage-accent/20 text-stage-accent"
                : "text-stage-muted"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => {
          send({ type: "refreshLocators" });
          // Akkord-Spur wird mitgelesen — danach das Laufband neu laden
          setTimeout(() => useAppStore.getState().bumpChordsRevision(), 1500);
        }}
        aria-label="Locators neu laden"
        title="Locators neu laden"
        data-testid="performance-refresh-locators"
        className="inline-flex h-9 w-9 items-center justify-center rounded-full text-lg text-stage-muted hover:bg-stage-surface-2 hover:text-stage-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stage-accent"
      >
        <span aria-hidden="true">⟳</span>
      </button>
    </div>
  );
}
