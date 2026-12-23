/**
 * Settings-View: Jump-Modus, Safe Mode, Pre-Roll, View-Sperre, TTS-Ansage,
 * Clock-Aktionen, QR-Code für den schnellen Client-Zugang, Verbindungs-Infos.
 */

import { ChordsRefreshButton } from '../components/ChordsRefreshButton.js';
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  JUMP_MODES,
  type ClockRule,
  type JumpMode,
  type RemoteActionName,
} from '@unableset/shared';
import { useAppStore } from '../store.js';
import { CHORDS_ONLY_PARAM } from '../chordsOnly.js';
import { send } from '../ws.js';
import { Button, Card, Toggle } from '../components/ui.js';
import { TABS } from '../tabs.js';
import { CHORD_BARS_MAX, CHORD_BARS_MIN } from '../prefs.js';
import { NamingHelpDialog } from '../components/NamingHelp.js';
import { chainLabel } from '../trackLabel.js';

const JUMP_MODE_LABELS: Record<JumpMode, string> = {
  quantized: 'Quantisiert (nächste Taktgrenze)',
  endOfSection: 'Ende der Section',
  endOfSong: 'Ende des Songs',
  dynamic: 'Dynamisch (Section, sonst Takt)',
  manual: 'Manuell (nur „Jetzt"-Button)',
};

export function SettingsView() {
  const engine = useAppStore((s) => s.engine);
  const locked = useAppStore((s) => s.locked);
  const ttsEnabled = useAppStore((s) => s.ttsEnabled);
  const performanceSetlist = useAppStore((s) => s.performanceSetlist);
  const setPerformanceSetlist = useAppStore((s) => s.setPerformanceSetlist);
  const rehearsalMode = useAppStore((s) => s.rehearsalMode);
  const setRehearsalMode = useAppStore((s) => s.setRehearsalMode);
  const tabletSetlistSidebar = useAppStore((s) => s.tabletSetlistSidebar);
  const setTabletSetlistSidebar = useAppStore((s) => s.setTabletSetlistSidebar);
  const chordStrip = useAppStore((s) => s.chordStrip);
  const setChordStrip = useAppStore((s) => s.setChordStrip);
  const trackLabels = useAppStore((s) => s.trackLabels);
  const setTrackLabels = useAppStore((s) => s.setTrackLabels);
  const chordBars = useAppStore((s) => s.chordBars);
  const setChordBars = useAppStore((s) => s.setChordBars);
  const chordAdaptiveZoom = useAppStore((s) => s.chordAdaptiveZoom);
  const setChordAdaptiveZoom = useAppStore((s) => s.setChordAdaptiveZoom);
  const chordNashvilleBadge = useAppStore((s) => s.chordNashvilleBadge);
  const setChordNashvilleBadge = useAppStore((s) => s.setChordNashvilleBadge);
  const setTtsEnabled = useAppStore((s) => s.setTtsEnabled);
  const clockRules = useAppStore((s) => s.clockRules);
  const bridge = useAppStore((s) => s.bridge);
  const serverVersion = useAppStore((s) => s.serverVersion);
  const latencyMs = useAppStore((s) => s.latencyMs);
  const [helpOpen, setHelpOpen] = useState(false);

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3" data-testid="settings-view">
      <Card title="Hilfe">
        <p className="text-sm text-stage-muted">
          Wie Locators, Clips der Sections-Spur und die Ablauf-CSV benannt werden (Songs, Sections, Loops, Stopps).
        </p>
        <Button label="? Namen in Live" size="sm" testId="naming-help-open" onClick={() => setHelpOpen(true)} />
        {helpOpen ? <NamingHelpDialog onClose={() => setHelpOpen(false)} /> : null}
      </Card>

      <Card title="Tabs">
        <p className="text-xs text-stage-muted">
          Deaktivierte Tabs verschwinden auf allen Geräten aus der Navigation. Gespeichert im
          Datenordner des Projekts (settings.json).
        </p>
        {TABS.filter((tab) => tab.id !== 'settings').map((tab) => {
          const hidden = (engine.hiddenViews ?? []).includes(tab.id);
          return (
            <Toggle
              key={tab.id}
              label={tab.label}
              testId={`view-toggle-${tab.id}`}
              checked={!hidden}
              disabled={locked}
              onChange={(checked) => {
                const others = (engine.hiddenViews ?? []).filter((id) => id !== tab.id);
                send({ type: 'setHiddenViews', views: checked ? others : [...others, tab.id] });
              }}
            />
          );
        })}
      </Card>

      <Card title="Playback & Jumps">
        <label className="block text-sm">
          <span className="text-xs uppercase tracking-wider text-stage-muted">Jump-Modus</span>
          <select
            data-testid="jump-mode-select"
            value={engine.jumpMode}
            disabled={locked}
            onChange={(event) =>
              send({ type: 'setJumpMode', mode: event.target.value as JumpMode })
            }
            className="mt-1 w-full rounded-lg border border-stage-border bg-stage-surface-2 p-3 font-semibold"
          >
            {JUMP_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {JUMP_MODE_LABELS[mode]}
              </option>
            ))}
          </select>
        </label>

        <Toggle
          label="Safe Mode (blockiert Sofort-Sprünge bei laufendem Playback)"
          testId="safe-mode-toggle"
          checked={engine.safeMode}
          disabled={locked}
          onChange={(checked) => send({ type: 'setSafeMode', enabled: checked })}
        />
        <Toggle
          label="Gespielte Songs ausblenden"
          checked={engine.hidePlayed}
          disabled={locked}
          onChange={(checked) => send({ type: 'setHidePlayed', enabled: checked })}
        />
        <label className="block text-sm">
          <span className="text-xs uppercase tracking-wider text-stage-muted">
            Pre-Roll vor Sections (Takte Anlauf): {engine.preRollBars}
          </span>
          <input
            type="range"
            min={0}
            max={8}
            value={engine.preRollBars}
            disabled={locked}
            onChange={(event) => send({ type: 'setPreRoll', bars: Number(event.target.value) })}
            className="mt-2 w-full accent-(--color-stage-accent)"
          />
        </label>
        <Toggle
          label="Pre-Roll nur aus dem Stopp (Section antippen, dann Play) – Sprünge während der Wiedergabe landen direkt auf der Section"
          checked={engine.preRollOnlyFromStop}
          disabled={locked}
          onChange={(checked) => send({ type: 'setPreRollOnlyFromStop', enabled: checked })}
        />
        <Toggle
          label="Guide-Spuren automatisch stumm schalten (+GUIDE, +LOOPGUIDE, +JUMPGUIDE) – aus: UnableSet lässt ihre Mutes in Ableton, wie sie sind"
          testId="guide-auto-mute-toggle"
          checked={engine.guideAutoMute}
          disabled={locked}
          onChange={(checked) => send({ type: 'setGuideAutoMute', enabled: checked })}
        />
      </Card>

      <Card title="Dieses Gerät">
        <Toggle
          label="Probemodus: Beschreibung, Notizen und Section-Notizen in der Performance-Ansicht per Klick bearbeiten"
          testId="rehearsal-toggle"
          checked={rehearsalMode}
          onChange={setRehearsalMode}
        />
        <Toggle
          label="Setlist in der Performance-Ansicht (scrollt mit, Tippen springt)"
          testId="performance-setlist-toggle"
          checked={performanceSetlist}
          onChange={setPerformanceSetlist}
        />
        <Toggle
          label="iPad quer: Songs als schmale Seitenleiste rechts statt darunter"
          testId="tablet-setlist-sidebar-toggle"
          checked={tabletSetlistSidebar}
          disabled={!performanceSetlist}
          onChange={setTabletSetlistSidebar}
        />
        <Toggle
          label="Die ersten 8 Ableton-Spuren unter Play/Stop in der Performance-Ansicht"
          testId="track-labels-toggle"
          checked={trackLabels}
          onChange={setTrackLabels}
        />
        <RackChains />
        <Toggle
          label="Akkord-Laufband in der Performance-Ansicht (nur für Songs mit Akkord-Datei im Ordner sheets/chords)"
          testId="chord-strip-toggle"
          checked={chordStrip}
          onChange={setChordStrip}
        />
        <label className="block text-sm">
          <span className="text-xs uppercase tracking-wider text-stage-muted">
            Akkord-Laufband: sichtbare Takte (weniger = mehr Zoom): {chordBars}
          </span>
          <input
            type="range"
            min={CHORD_BARS_MIN}
            max={CHORD_BARS_MAX}
            value={chordBars}
            disabled={!chordStrip}
            data-testid="chord-bars"
            onChange={(event) => setChordBars(Number(event.target.value))}
            className="mt-2 w-full accent-(--color-stage-accent)"
          />
        </label>
        <Toggle
          label="Akkord-Laufband: adaptiver Zoom (bei schnellen Wechseln automatisch reinzoomen, danach wieder raus; die reine Akkord-Ansicht zoomt auch ohne diesen Schalter, wo Namen sonst nicht passen)"
          testId="chord-adaptive-zoom-toggle"
          checked={chordAdaptiveZoom}
          disabled={!chordStrip}
          onChange={setChordAdaptiveZoom}
        />
        <Toggle
          label="Akkord-Laufband: Nashville-Nummern zusätzlich als Badge (aus der Tonart des Songs)"
          testId="chord-nashville-badge-toggle"
          checked={chordNashvilleBadge}
          disabled={!chordStrip}
          onChange={setChordNashvilleBadge}
        />
        <ChordsToLive disabled={locked} />
        <Toggle
          label="TTS-Ansage bei Songwechsel (In-Ear-Assistenz, lokal)"
          checked={ttsEnabled}
          onChange={setTtsEnabled}
        />
        <QrPanel />
      </Card>

      <Card title="Clock-Aktionen (z. B. Show-Start um 20:00)">
        <ClockRulesEditor rules={clockRules} locked={locked} />
      </Card>

      <MidiCard />
      <ProjectsCard />
      <MirrorsCard />

      <Card title="Verbindung">
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <dt className="text-stage-muted">Host-Version</dt>
          <dd className="font-mono">{serverVersion ?? '–'}</dd>
          <dt className="text-stage-muted">Latenz</dt>
          <dd className="font-mono">{latencyMs !== null ? `${latencyMs} ms` : '–'}</dd>
          <dt className="text-stage-muted">Ableton</dt>
          <dd className="font-mono">
            {bridge?.connected ? `verbunden (Live ${bridge.liveVersion ?? '?'})` : 'getrennt'}
          </dd>
          <dt className="text-stage-muted">OSC-Ziel</dt>
          <dd className="font-mono">
            {bridge ? `${bridge.remoteAddress}:${bridge.remotePort}` : '–'}
          </dd>
        </dl>
        {bridge?.setupWarnings?.map((warning) => (
          <p
            key={warning}
            data-testid="setup-warning"
            className="mt-3 rounded-lg border border-stage-warn bg-stage-warn/15 p-2 text-sm text-stage-warn"
          >
            ⚠ {warning}
          </p>
        ))}
        <p className="mt-3 text-xs text-stage-muted">
          OSC-Fernsteuerung (TouchOSC/Companion): <code>/unableset/play</code>,{' '}
          <code>/unableset/stop</code>, <code>/unableset/next</code>, <code>/unableset/prev</code>,{' '}
          <code>/unableset/jump</code>, <code>/unableset/queue &lt;index&gt;</code> — Details in
          PROTOCOL.md.
        </p>
      </Card>
    </div>
  );
}

const LEARNABLE_ACTIONS: RemoteActionName[] = [
  'play',
  'stop',
  'continue',
  'nextSong',
  'prevSong',
  'jumpNow',
];

/**
 * Akkorde aus den JSON-Dateien einmalig als Clips auf die Spur „Chords" in
 * Live schreiben. Danach wird in Ableton bearbeitet (Clip-Name = Akkord);
 * Songs mit Clips auf der Spur überspringt der Host.
 */
function ChordsToLive({ disabled }: { disabled: boolean }) {
  const [status, setStatus] = useState<string>();
  const [busy, setBusy] = useState(false);
  const bumpChordsRevision = useAppStore((s) => s.bumpChordsRevision);
  const run = async () => {
    setBusy(true);
    setStatus('Schreibe Akkorde nach Ableton …');
    try {
      const response = await fetch('/api/chords/export-to-live', { method: 'POST' });
      const body = (await response.json()) as {
        error?: string;
        written?: number;
        failed?: number;
        trackCreated?: boolean;
        songs?: string[];
      };
      if (!response.ok || body.error) {
        setStatus(`Fehler: ${body.error ?? response.statusText}`);
      } else if (!body.written && !body.failed) {
        setStatus('Nichts zu tun: alle Songs mit Akkord-Datei haben schon Clips auf der Spur „Chords".');
      } else {
        setStatus(
          `${body.written} Akkord-Clips für ${body.songs?.length ?? 0} Songs geschrieben` +
            (body.trackCreated ? ' (Spur „Chords" neu angelegt)' : '') +
            (body.failed ? `, ${body.failed} fehlgeschlagen` : '') +
            '.',
        );
      }
      bumpChordsRevision();
    } catch (error) {
      setStatus(`Fehler: ${(error as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-1 text-sm">
      <ChordsRefreshButton withLabel />
      <p className="mb-2 text-xs text-stage-muted">
        Im Stopp übernimmt UnableSet Änderungen an der Spur „Chords" nach wenigen Sekunden von selbst, während der
        Wiedergabe nur über diesen Knopf.
      </p>
      <Button
        label={busy ? 'Läuft …' : 'Akkorde nach Ableton schreiben (Spur „Chords")'}
        testId="chords-to-live"
        disabled={disabled || busy}
        onClick={() => void run()}
      />
      <p className="text-xs text-stage-muted">
        Einmalig: Akkorde aus den Dateien werden Clips auf der MIDI-Spur „Chords" (Clip-Name = Akkord). Danach in
        Ableton bearbeiten – die Akkorde wandern mit, wenn Sections verschoben werden, und gelten vor den Dateien.
      </p>
      {status ? (
        <p className="text-xs text-stage-text" role="status" data-testid="chords-to-live-status">
          {status}
        </p>
      ) : null}
    </div>
  );
}

function MidiCard() {
  const midi = useAppStore((s) => s.midi);
  const locked = useAppStore((s) => s.locked);

  return (
    <Card title="MIDI-Controller">
      <p className="text-sm text-stage-muted">
        {midi.available
          ? `Input aktiv: ${midi.inputName ?? '?'}`
          : 'Kein MIDI-Modul geladen — Mappings bleiben editierbar (Aktivierung siehe README).'}
      </p>

      {midi.mappings.length > 0 ? (
        <ul className="space-y-1 text-sm" data-testid="midi-mappings">
          {midi.mappings.map((mapping, index) => (
            <li
              key={`${mapping.action}-${index}`}
              className="flex items-center gap-2 rounded-lg border border-stage-border bg-stage-surface-2 px-3 py-2"
            >
              <span className="font-mono">
                {mapping.event} ch{mapping.channel} {mapping.data1}
              </span>
              <span className="text-stage-muted">→</span>
              <span className="font-semibold">{mapping.action}</span>
              {!locked ? (
                <button
                  type="button"
                  aria-label={`Mapping für ${mapping.action} löschen`}
                  onClick={() => send({ type: 'midiMappingDelete', index })}
                  className="ml-auto text-stage-danger hover:underline"
                >
                  ✕
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-stage-muted">Noch keine Mappings.</p>
      )}

      {!locked ? (
        <div className="flex flex-wrap gap-2">
          {LEARNABLE_ACTIONS.map((action) => (
            <Button
              key={action}
              size="sm"
              label={midi.learning === action ? `… ${action} (warte auf MIDI)` : `Learn: ${action}`}
              variant={midi.learning === action ? 'warn' : 'default'}
              disabled={!midi.available && midi.learning !== action}
              onClick={() =>
                midi.learning === action
                  ? send({ type: 'midiLearnCancel' })
                  : send({ type: 'midiLearnStart', action })
              }
            />
          ))}
        </div>
      ) : null}
      {midi.lastEvent ? (
        <p className="font-mono text-xs text-stage-muted">
          Letztes Event: status {midi.lastEvent.status} · data {midi.lastEvent.data1}/
          {midi.lastEvent.data2}
        </p>
      ) : null}
    </Card>
  );
}

function ProjectsCard() {
  const projects = useAppStore((s) => s.projects);
  const locked = useAppStore((s) => s.locked);
  const bridge = useAppStore((s) => s.bridge);
  if (projects.length === 0) return null;

  return (
    <Card title="Live-Projekte (Multi-File)">
      <ul className="space-y-2 text-sm" data-testid="projects-list">
        {projects.map((project) => (
          <li
            key={project.path}
            className="flex flex-wrap items-center gap-3 rounded-lg border border-stage-border bg-stage-surface-2 px-3 py-2"
          >
            <span className="font-semibold">{project.name}</span>
            <span className="truncate font-mono text-xs text-stage-muted">{project.path}</span>
            {!locked ? (
              <span className="ml-auto">
                <Button
                  size="sm"
                  label="In Live öffnen"
                  onClick={() => send({ type: 'projectOpen', path: project.path })}
                />
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="text-xs text-stage-muted">
        Öffnet die Projektdatei auf dem Host-Rechner (Live fragt ggf. nach Speichern);
        die Bridge verbindet sich automatisch neu{bridge?.connected ? '' : ' — aktuell getrennt'}.
        Registrierung: <code>&lt;data-dir&gt;/projects.json</code>.
      </p>
    </Card>
  );
}

function MirrorsCard() {
  const mirrors = useAppStore((s) => s.mirrors);
  if (mirrors.length === 0) return null;
  return (
    <Card title="Redundanz (Backup-Rigs)">
      <ul className="space-y-2 text-sm" data-testid="mirrors-list">
        {mirrors.map((mirror) => (
          <li
            key={`${mirror.address}:${mirror.port}`}
            className="flex flex-wrap items-center gap-3 rounded-lg border border-stage-border bg-stage-surface-2 px-3 py-2"
          >
            <span
              className={`h-2.5 w-2.5 rounded-full ${mirror.connected ? 'bg-stage-ok' : 'bg-stage-danger'}`}
              aria-hidden
            />
            <span className="font-mono">
              {mirror.address}:{mirror.port}
            </span>
            <span className="ml-auto font-mono text-stage-muted">
              Drift: {mirror.driftBeats !== undefined ? `${mirror.driftBeats.toFixed(3)} Beats` : '–'}
              {' · '}Korrekturen: {mirror.corrections}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-stage-muted">
        Alle Transport-/Mixer-Kommandos werden gespiegelt; Drift über der Schwelle wird
        automatisch korrigiert und stoppt, sobald die Rigs in Sync sind.
      </p>
    </Card>
  );
}

/** QR-Code, umschaltbar: volle App (Standard) oder reine Akkord-Ansicht (für ein Gerät, das nur Akkorde zeigt). */
function QrPanel() {
  const [codes, setCodes] = useState<
    { id: string; tab: string; label: string; hint: string; url: string; dataUrl: string }[]
  >([]);
  const [selected, setSelected] = useState('app');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const info = (await (await fetch('/api/info')).json()) as { urls: string[] };
        const base = (info.urls[0] ?? location.origin).replace(/\/$/, '');
        const targets = [
          { id: 'app', tab: 'Volle App', label: 'Weitere Geräte verbinden', hint: 'volle App', url: base },
          { id: 'chords', tab: 'Nur Akkorde', label: 'Nur Akkorde', hint: 'Songname, Section und Akkorde — ohne Bedienung', url: `${base}/?${CHORDS_ONLY_PARAM}` },
        ];
        const result = await Promise.all(
          targets.map(async (target) => ({ ...target, dataUrl: await QRCode.toDataURL(target.url, { margin: 1, width: 180 }) })),
        );
        if (!cancelled) setCodes(result);
      } catch {
        // offline/kein LAN — QR ist optional
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const code = codes.find((entry) => entry.id === selected);
  if (!code) return null;
  return (
    <div className="flex flex-col items-start gap-3">
      <div
        role="radiogroup"
        aria-label="QR-Code auswählen"
        className="inline-flex rounded-full border border-stage-border bg-stage-surface-2 p-0.5"
      >
        {codes.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="radio"
            aria-checked={entry.id === selected}
            data-testid={`qr-select-${entry.id}`}
            onClick={() => setSelected(entry.id)}
            className={`min-h-9 rounded-full px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stage-accent ${
              entry.id === selected ? 'bg-stage-accent/20 text-stage-accent' : 'text-stage-muted'
            }`}
          >
            {entry.tab}
          </button>
        ))}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-4" data-testid="qr-code">
        <img src={code.dataUrl} alt={`QR-Code: ${code.label}`} className="rounded-lg bg-white p-1" />
        <div className="min-w-0 max-w-64 text-sm">
          <p className="font-semibold">{code.label}</p>
          <p className="text-stage-muted">{code.hint}</p>
          <a href={code.url} className="break-all font-mono text-stage-muted underline">
            {code.url}
          </a>
        </div>
      </div>
    </div>
  );
}

function ClockRulesEditor({ rules, locked }: { rules: ClockRule[]; locked: boolean }) {
  const update = (next: ClockRule[]) => send({ type: 'clockRulesUpdate', rules: next });

  return (
    <div className="space-y-2">
      {rules.length === 0 ? (
        <p className="text-sm text-stage-muted">Keine Regeln definiert.</p>
      ) : (
        rules.map((rule) => (
          <div key={rule.id} className="flex flex-wrap items-center gap-2 text-sm">
            <input
              type="time"
              value={rule.at}
              disabled={locked}
              onChange={(event) =>
                update(rules.map((r) => (r.id === rule.id ? { ...r, at: event.target.value } : r)))
              }
              className="rounded-lg border border-stage-border bg-stage-surface-2 p-2 font-mono"
            />
            <select
              value={rule.action}
              disabled={locked}
              onChange={(event) =>
                update(
                  rules.map((r) =>
                    r.id === rule.id ? { ...r, action: event.target.value as ClockRule['action'] } : r,
                  ),
                )
              }
              className="rounded-lg border border-stage-border bg-stage-surface-2 p-2"
            >
              <option value="play">Play</option>
              <option value="stop">Stop</option>
              <option value="continue">Continue</option>
              <option value="nextSong">Nächster Song</option>
            </select>
            <button
              type="button"
              disabled={locked}
              onClick={() =>
                update(rules.map((r) => (r.id === rule.id ? { ...r, enabled: !r.enabled } : r)))
              }
              className={`min-h-10 rounded-lg border px-3 ${
                rule.enabled
                  ? 'border-stage-ok text-stage-ok'
                  : 'border-stage-border text-stage-muted'
              }`}
            >
              {rule.enabled ? 'aktiv' : 'aus'}
            </button>
            <button
              type="button"
              disabled={locked}
              onClick={() => update(rules.filter((r) => r.id !== rule.id))}
              className="min-h-10 rounded-lg border border-stage-danger/40 px-3 text-stage-danger"
            >
              ✕
            </button>
          </div>
        ))
      )}
      {!locked ? (
        <button
          type="button"
          onClick={() =>
            update([
              ...rules,
              {
                id: `rule-${Date.now().toString(36)}`,
                at: '20:00',
                action: 'play',
                enabled: true,
              },
            ])
          }
          className="min-h-11 rounded-lg border border-stage-border bg-stage-surface-2 px-4 text-sm hover:bg-stage-border/40"
        >
          + Regel hinzufügen
        </button>
      ) : null}
    </div>
  );
}

/** Chain-Namen der Instrument-Racks laden, mit Kontrolle, was gerade gewählt ist. */
function RackChains() {
  const tracks = useAppStore((s) => s.tracks);
  const connected = useAppStore((s) => s.bridge?.connected ?? false);
  const racks = tracks.flatMap((track) => (track.chain ? [{ ...track, chain: track.chain }] : []));
  const unnamed = racks.some(({ chain }) => chain.name === undefined);
  return (
    <div className="flex flex-col items-start gap-2" data-testid="rack-chains">
      <Button
        label="Chain-Namen laden"
        size="sm"
        testId="refresh-chains"
        disabled={!connected}
        onClick={() => send({ type: 'refreshChains' })}
      />
      <p className="text-xs text-stage-muted">
        Zeigt unter der Spur, welche Chain im Instrument-Rack gewählt ist. Nach Änderungen an Chains oder ihren
        Bereichen: Set in Live speichern, dann hier laden.
      </p>
      {racks.length > 0 ? (
        <ul className="text-sm">
          {racks.map(({ index, name, chain }) => (
            <li key={index}>
              {name}: <strong>{chainLabel(chain)}</strong>
            </li>
          ))}
        </ul>
      ) : null}
      {unnamed ? (
        <p className="text-xs text-stage-warn">
          Namen fehlen: Set speichern und neu laden. Geht nur mit Live 12 auf dem Rechner, auf dem UnableSet läuft.
        </p>
      ) : null}
    </div>
  );
}
