import { useEffect } from 'react';
import { useAppStore } from './store.js';
import { TABS } from './tabs.js';
import { useShortcuts } from './hooks/useShortcuts.js';
import { useWakeLock } from './hooks/useWakeLock.js';
import { StatusBadge } from './components/ui.js';
import { RehearsalModeSwitch } from './components/RehearsalModeSwitch.js';
import { PerformanceView } from './views/PerformanceView.js';
import { SetlistView } from './views/SetlistView.js';
import { LyricsView } from './views/LyricsView.js';
import { SheetsView } from './views/SheetsView.js';
import { MixerView } from './views/MixerView.js';
import { CanvasView } from './views/CanvasView.js';
import { SettingsView } from './views/SettingsView.js';


export default function App() {
  const connection = useAppStore((s) => s.connection);
  const bridge = useAppStore((s) => s.bridge);
  const latencyMs = useAppStore((s) => s.latencyMs);
  const view = useAppStore((s) => s.view);
  const setView = useAppStore((s) => s.setView);
  const locked = useAppStore((s) => s.locked);
  const setLocked = useAppStore((s) => s.setLocked);
  const hiddenViews = useAppStore((s) => s.engine.hiddenViews);
  // In den Settings deaktivierte Tabs ausblenden (Settings selbst nie)
  const tabs = TABS.filter((tab) => tab.id === 'settings' || !(hiddenViews ?? []).includes(tab.id));

  // Aktueller Tab wurde deaktiviert: auf den ersten sichtbaren wechseln
  useEffect(() => {
    if (!tabs.some((tab) => tab.id === view)) setView(tabs[0]?.id ?? 'settings');
  }, [tabs, view, setView]);

  useShortcuts();
  useWakeLock();

  return (
    <div
      // Alle Tabs in voller Browserbreite — Kopf und Tab-Leiste bleiben so an
      // derselben Stelle (Sheets zusätzlich mit weniger Rand oben/unten)
      className={`flex min-h-dvh flex-col gap-3 p-3 sm:px-5 sm:py-4 ${view === 'sheets' ? 'sm:py-3' : ''}`}
    >
      <header className="flex flex-wrap items-center gap-2 sm:gap-3">
        <h1 className="text-xl font-black tracking-tight sm:text-2xl">UnableSet</h1>
        <div className="flex flex-wrap gap-2">
          <StatusBadge
            label="Host"
            ok={connection === 'open'}
            detail={connection === 'open' && latencyMs !== null ? `${latencyMs} ms` : connection}
          />
          <StatusBadge
            label="Ableton"
            ok={bridge?.connected ?? false}
            detail={bridge?.liveVersion ? `Live ${bridge.liveVersion}` : undefined}
          />
        </div>
        <RehearsalModeSwitch />
        {/* Tabs: ab lg in derselben Zeile wie der Kopf (spart Höhe), sonst eigene Zeile */}
        <nav className="order-last flex basis-full gap-1 overflow-x-auto rounded-xl border border-stage-border bg-stage-surface p-1 lg:order-none lg:min-w-0 lg:flex-1 lg:basis-auto">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              data-testid={`tab-${tab.id}`}
              onClick={() => setView(tab.id)}
              className={`min-h-11 flex-1 whitespace-nowrap rounded-lg px-3 text-sm font-semibold transition-colors lg:min-h-9 ${
                view === tab.id
                  ? 'bg-stage-accent/15 text-stage-accent'
                  : 'text-stage-muted hover:bg-stage-surface-2'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>
        <button
          type="button"
          data-testid="lock-toggle"
          onClick={() => setLocked(!locked)}
          title={locked ? 'Ansicht entsperren' : 'Ansicht sperren (gegen versehentliche Bedienung)'}
          className={`ml-auto flex h-11 w-11 shrink-0 items-center lg:h-10 lg:w-10 justify-center rounded-full border text-lg ${
            locked
              ? 'border-stage-warn bg-stage-warn/15 text-stage-warn'
              : 'border-stage-border bg-stage-surface-2 text-stage-muted'
          }`}
        >
          {locked ? '🔒' : '🔓'}
        </button>
      </header>

      {bridge && !bridge.connected && (bridge.setupWarnings?.length ?? 0) > 0 && (
        <div
          data-testid="setup-warning-banner"
          className="rounded-xl border border-stage-warn bg-stage-warn/15 p-3 text-sm text-stage-warn"
        >
          {bridge.setupWarnings!.map((warning) => (
            <p key={warning}>⚠ {warning}</p>
          ))}
        </div>
      )}


      <main className="flex-1">
        {view === 'performance' ? <PerformanceView /> : null}
        {view === 'setlist' ? <SetlistView /> : null}
        {view === 'sheets' ? <SheetsView /> : null}
        {view === 'lyrics' ? <LyricsView /> : null}
        {view === 'mixer' ? <MixerView /> : null}
        {view === 'canvas' ? <CanvasView /> : null}
        {view === 'settings' ? <SettingsView /> : null}
      </main>

      {connection !== 'open' ? (
        <div className="fixed inset-x-0 bottom-0 bg-stage-danger px-4 py-2 text-center font-bold text-white">
          Verbindung zum Host getrennt — Reconnect läuft …
        </div>
      ) : null}
    </div>
  );
}
