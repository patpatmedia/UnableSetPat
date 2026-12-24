/**
 * Verdrahtet Bridge, State-Store, Setlist-Engine, Persistenz, HTTP (Express)
 * und WebSocket-Server. Von index.ts (CLI) und von Tests genutzt.
 */

import { createServer, type IncomingMessage, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import {
  WS_PATH,
  isProgramEntry,
  normalizeSetlistEntries,
  parseClientMessage,
  setlistFromCsv,
  serializeMessage,
  setlistFromText,
  setlistToText,
  type BridgeStatus,
  type ClientMessage,
  type CuePoint,
  type ProjectFileInfo,
  type ServerMessage,
  type Setlist,
  type Song,
  type TrackInfo,
} from '@unableset/shared';
import { SavedSet, activeChain, type LiveRack } from './rackChains.js';
import { buildSongsFromCuePoints, type AbletonBridge } from '@unableset/bridge';
import { HostStore } from './hostStore.js';
import { SetlistEngine } from './setlistEngine.js';
import { Persistence } from './persistence.js';
import { ClockScheduler } from './clockActions.js';
import { OscOut, type OscOutTarget } from './oscOut.js';
import { OSC_OUT, chordChartsFromLiveClips, chordClipsForLive } from '@unableset/shared';
import { MidiManager } from './midiMapping.js';
import { readJsonWithBackup } from './util/atomicWrite.js';
import { AblesetCompatServer } from './ablesetCompat.js';
import { createSheetLibrary } from './sheets.js';
import { CHORDS_SUBDIR, scanChordCharts } from './chords.js';
import { GuideTrackController, guideSituation } from './guideTracks.js';
import { ablaufSearchDirs, findAblaufCsvFiles, syncAblaufSetlists, writeAblaufCsv } from './ablaufImport.js';
import { watch, type FSWatcher } from 'node:fs';

/** Startseite für die reine Akkord-Ansicht: eigenes Manifest und eigener Name. */
export function chordsOnlyHtml(html: string): string {
  return html
    .replace('/manifest.webmanifest', '/akkorde.webmanifest')
    .replace(/<title>.*?<\/title>/, '<title>UnableSet Akkorde</title>');
}

export interface HostAppOptions {
  bridge: AbletonBridge;
  serverVersion: string;
  /** Pfad zum gebauten Client (wird statisch ausgeliefert, wenn vorhanden). */
  clientDistPath?: string;
  /** Datenordner für Setlists/Settings; ohne Angabe keine Persistenz (Tests). */
  dataDir?: string;
  /** Ziele für den OSC-Out-Feed (Floor-Displays, Licht, Video). */
  oscOutTargets?: OscOutTarget[];
  /** UDP-Port für die AbleSet-Companion-Kompatibilität (0 = aus). */
  ablesetPort?: number;
  /** Ordner mit PDF-Sheets; Standard `<dataDir>/sheets`, ohne beides keine Sheets. */
  sheetsDir?: string;
  /**
   * Prüft die Einrichtung (z. B. ausgelagertes AbletonOSC in OneDrive); läuft
   * beim Start und bei jedem Wechsel des Bridge-Status.
   */
  checkSetup?: () => string[];
  /** Abstand, in dem die Akkord-Spur im Stopp neu gelesen wird (0 = aus, Standard 4 s). */
  chordsPollMs?: number;
  /** Abstand bis zum nächsten Versuch, wenn Live die Spuren nicht liefert (Default 3000). */
  tracksRetryMs?: number;
  /** Abstand der Lebenszeichen-Prüfung für WS-Clients (Standard 10 s). */
  clientCheckMs?: number;
  log?: (message: string) => void;
}

export interface HostApp {
  httpServer: Server;
  store: HostStore;
  engine: SetlistEngine;
  /** Wartet Persistenz-Load ab (vor listen() aufrufen). */
  ready: Promise<void>;
  /** Fährt WS, HTTP, Scheduler und Bridge sauber herunter. */
  close(): Promise<void>;
}

export function createHostApp(options: HostAppOptions): HostApp {
  const { bridge, serverVersion } = options;
  const log = options.log ?? (() => {});

  // Einrichtungswarnungen hängen am Bridge-Status, damit die UI sie neben
  // „Ableton getrennt“ zeigen kann
  let lastWarningsKey = '';
  const withSetupWarnings = (status: BridgeStatus): BridgeStatus => {
    const warnings = options.checkSetup?.() ?? [];
    const key = warnings.join('\n');
    if (key !== lastWarningsKey) {
      lastWarningsKey = key;
      for (const warning of warnings) log(`WARNUNG: ${warning}`);
    }
    return warnings.length > 0 ? { ...status, setupWarnings: warnings } : status;
  };

  const store = new HostStore(serverVersion, withSetupWarnings(bridge.getStatus()));
  const engine = new SetlistEngine(bridge, log);
  const persistence = options.dataDir ? new Persistence(options.dataDir, log) : null;

  // --- Persistenz-Hilfen ------------------------------------------------------
  const persistSetlists = () => {
    persistence?.saveSetlists({
      activeSetlistId: store.getActiveSetlistId(),
      setlists: store.getSetlists(),
    });
  };
  const persistSettings = () => {
    const engineState = engine.getState();
    persistence?.saveSettings({
      jumpMode: engineState.jumpMode,
      safeMode: engineState.safeMode,
      preRollBars: engineState.preRollBars,
      preRollOnlyFromStop: engineState.preRollOnlyFromStop,
      guideAutoMute: engineState.guideAutoMute,
      hidePlayed: engineState.hidePlayed,
      hiddenViews: engineState.hiddenViews,
      clockRules: store.getClockRules(),
    });
  };

  // --- Ablauf-CSV im Datenordner automatisch übernehmen ------------------------
  let persistedStateLoaded = false;
  /** Beim Verbinden kommen die Locators vor den Section-Clips — bis dahin sind Sections unvollständig. */
  let sectionsReady = false;
  const syncAblaufCsv = () => {
    if (!options.dataDir || !persistedStateLoaded) return;
    const files = findAblaufCsvFiles(ablaufSearchDirs(options.dataDir));
    if (files.length === 0) return;
    const setlistsBefore = store.getSetlists().length;
    const result = syncAblaufSetlists(
      files,
      store.getSongs(),
      store.getSetlists(),
      store.getActiveSetlistId(),
      sectionsReady,
    );
    if (result.changed.length === 0) return;
    // Neue und umbenannte Songs/Sections aus Live in die CSV übernehmen
    let setlists = result.setlists;
    for (const { setlist, added, renamed, writeBack } of result.changed) {
      if (!writeBack) continue;
      try {
        const written = writeAblaufCsv(options.dataDir, setlist, store.getSongs(), csvBackedUp);
        if (written.status === 'written' || written.status === 'unchanged') {
          const { unsaved: _unsaved, ...source } = setlist.source!;
          setlists = setlists.map((candidate) =>
            candidate.id === setlist.id ? { ...candidate, source: { ...source, hash: written.hash } } : candidate,
          );
          if (added.length > 0) log(`Ablauf-CSV um neue Songs aus Live ergänzt: ${added.join(', ')}`);
          if (renamed.length > 0) log(`Ablauf-CSV: in Live umbenannt, Notizen behalten: ${renamed.join(', ')}`);
        }
      } catch (error) {
        log(`Ablauf-CSV zurückschreiben fehlgeschlagen: ${(error as Error).message}`);
      }
    }
    store.setSetlists(setlists, result.activeSetlistId);
    engine.setActiveSetlist(store.getActiveSetlist());
    persistSetlists();
    for (const { setlist, unmatched, reimported } of result.changed) {
      if (!reimported && result.setlists.length === setlistsBefore) continue; // nur Sections-Stand
      log(
        `Ablauf ${reimported ? 'geändert — neu importiert' : 'übernommen'}: ${setlist.source?.file} → „${setlist.name}" (${setlist.entries.length} Einträge)` +
          (unmatched.length > 0 ? `, ohne Song: ${unmatched.join(', ')}` : ''),
      );
    }
  };
  /** Pro Host-Lauf nur ein Backup je CSV (vor dem ersten Zurückschreiben). */
  const csvBackedUp = new Set<string>();
  let ablaufTimer: NodeJS.Timeout | null = null;
  const ablaufWatchers: FSWatcher[] = [];
  const scheduleAblaufSync = () => {
    if (ablaufTimer) clearTimeout(ablaufTimer);
    ablaufTimer = setTimeout(() => {
      ablaufTimer = null;
      syncAblaufCsv();
    }, 500);
  };

  // --- Guide-Spuren (+GUIDE/+LOOPGUIDE/+JUMPGUIDE) ------------------------------
  let lastTracks: TrackInfo[] = [];
  const guides = new GuideTrackController((trackIndex, mute) => bridge.setTrackMute(trackIndex, mute));
  const updateGuides = () => {
    const engineState = engine.getState();
    // Abgeschaltet: Spuren bleiben, wie sie gerade sind
    if (!engineState.guideAutoMute) {
      guides.release();
      return;
    }
    if (lastTracks.length === 0) return;
    const situation = guideSituation(
      engineState,
      store.getSongs(),
      bridge.getTransport().positionBeats,
      engine.nextSongId(),
    );
    for (const { name, mute } of guides.update(lastTracks, situation)) {
      log(`Guide-Spur „${name}" ${mute ? 'stumm' : 'hörbar'}`);
    }
  };

  // --- Engine → Store ---------------------------------------------------------
  engine.on('changed', (state) => {
    store.setEngineState(state);
    updateGuides();
  });

  // --- Bridge → Store/Engine --------------------------------------------------
  let songLengthBeats: number | undefined;
  let lastCuePoints: CuePoint[] = [];
  let lastLyricLines: CuePoint[] = [];
  let lastSectionClips: CuePoint[] = [];
  /** Clips der Akkord-Spur in Live (Clip-Name = Akkord). */
  let lastChordClips: CuePoint[] = [];

  /** Lyric-Zeilen (aus MIDI-Clips) den Songs zeitlich zuordnen. */
  const attachTimedLyrics = (songs: Song[]): Song[] => {
    if (lastLyricLines.length === 0) return songs;
    return songs.map((song) => {
      const end = song.startBeat + song.lengthBeats;
      const lines = lastLyricLines
        .filter((line) => line.timeBeats >= song.startBeat && line.timeBeats < end)
        .map((line) => ({ beat: line.timeBeats, text: line.name }));
      return lines.length > 0 ? { ...song, timedLyrics: lines } : song;
    });
  };

  const rebuildSongs = () => {
    const songs = attachTimedLyrics(buildSongsFromCuePoints(lastCuePoints, songLengthBeats, lastSectionClips));
    // Engine zuerst — store.setSongs broadcastet sofort und der OSC-Out-Feed
    // löst Songs über engine.resolvedSong auf
    engine.setSongs(songs);
    store.setSongs(songs);
    engine.setActiveSetlist(store.getActiveSetlist());
    // Erst mit Songs aus Live lassen sich Ablauf-Titel zuordnen
    syncAblaufCsv();
  };

  let bridgeWasConnected = bridge.getStatus().connected;
  // Antwortet Live beim Verbinden nicht rechtzeitig (z. B. Set lädt noch), so
  // lange wiederholen, bis die Spuren da sind — sonst bliebe die Leiste leer.
  let tracksRetry: NodeJS.Timeout | undefined;
  let closing = false;
  const loadTracks = () => {
    clearTimeout(tracksRetry);
    bridge.refreshTracks().catch((error: Error) => {
      if (closing || !bridgeWasConnected) return;
      log(`Spuren nicht lesbar, neuer Versuch folgt: ${error.message}`);
      clearTimeout(tracksRetry);
      tracksRetry = setTimeout(loadTracks, options.tracksRetryMs ?? 3000);
    });
  };
  bridge.on('status', (status) => {
    store.setBridgeStatus(withSetupWarnings(status));
    const justConnected = status.connected && !bridgeWasConnected;
    bridgeWasConnected = status.connected;
    if (!status.connected) {
      clearTimeout(tracksRetry);
      sectionsReady = false;
    }
    if (justConnected) {
      // Nach (Re)Connect Mixer-Zustand einmalig nachziehen (nicht erneut beim Version-Update)
      loadTracks();
    }
  });
  bridge.on('transport', (transport) => {
    engine.handleTransportTick(transport);
    // Ein Sprung im Tick (teleport) hat die Bridge-Position bereits geändert —
    // deshalb den frischen Zustand anwenden statt des Event-Snapshots, sonst
    // blitzt in der UI kurz die alte Position auf (Playhead-Zittern).
    store.applyBridgeTransport(bridge.getTransport());
    // Sprung-Zustand hängt an der aktuellen Section (nächste Section = kein Sprung)
    updateGuides();
  });
  bridge.on('cuePoints', (cuePoints) => {
    lastCuePoints = cuePoints;
    rebuildSongs();
  });
  bridge.on('lyricLines', (lines) => {
    lastLyricLines = lines;
    if (lastCuePoints.length > 0) rebuildSongs();
  });
  bridge.on('chordClips', (clips) => {
    const changed = JSON.stringify(clips) !== JSON.stringify(lastChordClips);
    lastChordClips = clips;
    if (changed) store.emit('broadcast', { type: 'chords' });
  });
  // AbletonOSC meldet Clip-Änderungen nicht von selbst — deshalb regelmäßig
  // lesen, aber nur im Stopp: Während der Wiedergabe bekommt Live keine Extra-Last.
  let readingChords = false;
  const chordsPollMs = options.chordsPollMs ?? 4000;
  const chordsTimer =
    chordsPollMs > 0
      ? setInterval(() => {
          if (readingChords || !bridge.getStatus().connected || bridge.getTransport().isPlaying) return;
          readingChords = true;
          bridge
            .refreshChordClips()
            .catch(() => undefined) // alter Stand bleibt, nächster Versuch folgt
            .finally(() => {
              readingChords = false;
            });
        }, chordsPollMs)
      : undefined;
  bridge.on('sectionClips', (clips) => {
    sectionsReady = true;
    lastSectionClips = clips;
    if (lastCuePoints.length > 0) rebuildSongs();
  });
  bridge.on('songLength', (length) => {
    if (length !== songLengthBeats) {
      songLengthBeats = length;
      if (lastCuePoints.length > 0) rebuildSongs();
    }
  });
  // Fader-Bewegungen bündeln: Automation meldet jeden Zwischenwert, für die
  // Anzeige reichen 10 Updates pro Sekunde.
  const movedVolumes = new Map<number, number>();
  let volumeTimer: NodeJS.Timeout | null = null;
  bridge.on('trackVolume', (index, volume) => {
    const track = lastTracks[index];
    if (!track || track.volume === volume) return;
    lastTracks = lastTracks.map((other) => (other === track ? { ...track, volume } : other));
    movedVolumes.set(index, volume);
    volumeTimer ??= setTimeout(() => {
      volumeTimer = null;
      if (movedVolumes.size === 0) return;
      store.setTrackVolumes([...movedVolumes].map(([i, value]) => ({ index: i, volume: value })));
      movedVolumes.clear();
    }, 100);
  });
  // --- Gewählte Chain im Instrument-Rack (Label unter der Spur) ----------------
  const racks = new Map<number, LiveRack>();
  const withChain = (track: TrackInfo): TrackInfo => {
    const rack = racks.get(track.index);
    const chain = rack && activeChain(rack, track.index, track.name, savedSet.tracks);
    if (chain?.value === track.chain?.value && chain?.name === track.chain?.name) return track;
    return { ...track, chain };
  };
  const updateChains = () => {
    lastTracks = lastTracks.map((track) => {
      const updated = withChain(track);
      if (updated !== track) store.setTrackChain(track.index, updated.chain);
      return updated;
    });
  };
  const savedSet = new SavedSet(updateChains, log);
  bridge.on('songFile', (path) => void savedSet.load(path));
  bridge.on('trackChains', (index, value, names) => {
    if (value < 0) racks.delete(index);
    else racks.set(index, { value, names });
    updateChains();
  });
  bridge.on('tracks', (tracks) => {
    movedVolumes.clear();
    lastTracks = tracks.map(withChain);
    store.setTracks(lastTracks);
    updateGuides();
  });
  // Umbenannte Spuren übernehmen. Bei anderer Spuranzahl passen die Indizes
  // nicht mehr zu Volume/Mute — dann hilft nur das volle Neuladen im Mixer.
  bridge.on('trackNames', (names) => {
    if (names.length !== lastTracks.length || names.every((name, i) => name === lastTracks[i].name)) return;
    lastTracks = lastTracks.map((track, i) => withChain({ ...track, name: names[i] }));
    store.setTracks(lastTracks);
    updateGuides();
  });
  bridge.on('mirrors', (mirrors) => store.setMirrors(mirrors));
  bridge.on('bridgeError', (error) => log(`Bridge-Fehler (ignoriert): ${error.message}`));

  // --- OSC-Out-Feed (Floor-Displays, Licht/Video) + oscOnEnter pro Song ------
  const oscOut = new OscOut(options.oscOutTargets ?? [], log);
  void oscOut.open().catch((error: Error) => log(`OSC-Out nicht verfügbar: ${error.message}`));

  let feedSongId: string | undefined;
  let feedSectionId: string | undefined;
  let feedPlaying: boolean | undefined;
  store.on('broadcast', (message) => {
    if (message.type !== 'transport') return;
    const transport = message.transport;

    if (transport.isPlaying !== feedPlaying) {
      feedPlaying = transport.isPlaying;
      oscOut.send({ address: OSC_OUT.playing, args: [transport.isPlaying ? 1 : 0] });
    }

    if (transport.currentSongId !== feedSongId) {
      feedSongId = transport.currentSongId;
      const setlist = store.getActiveSetlist();
      const engineState = engine.getState();
      let entryIndex = setlist.entries.findIndex(
        (entry) =>
          entry.entryId === engineState.currentEntryId &&
          entry.songId === transport.currentSongId,
      );
      if (entryIndex < 0) {
        // Engine hat (noch) keinen Eintrag — Fallback über die Song-ID
        entryIndex = setlist.entries.findIndex(
          (entry) => entry.songId === transport.currentSongId,
        );
      }
      const entry = entryIndex >= 0 ? setlist.entries[entryIndex] : undefined;
      const song = entry
        ? engine.resolvedSong(entry)
        : store.getSongs().find((candidate) => candidate.id === transport.currentSongId);

      oscOut.send({
        address: OSC_OUT.song,
        args: [entryIndex, song?.title ?? ''],
      });
      // Nächster Song: Programmpunkte dazwischen zählen nicht
      const nextSong = setlist.entries
        .slice(entryIndex + 1)
        .map((candidate) => engine.resolvedSong(candidate))
        .find((candidate) => candidate !== undefined && candidate.skip !== true);
      oscOut.send({ address: OSC_OUT.next, args: [nextSong?.title ?? ''] });

      // Getimte externe Befehle des Songs (Licht-Preset, Video-Cue, …)
      if (song?.oscOnEnter && song.oscOnEnter.length > 0) {
        oscOut.sendAll(song.oscOnEnter);
      }
    }

    if (transport.currentSectionId !== feedSectionId) {
      feedSectionId = transport.currentSectionId;
      const song = store.getSongs().find((candidate) => candidate.id === transport.currentSongId);
      const section = song?.sections.find((candidate) => candidate.id === transport.currentSectionId);
      oscOut.send({ address: OSC_OUT.section, args: [section?.name ?? ''] });
    }
  });

  // --- Clock-Aktionen ----------------------------------------------------------
  const clock = new ClockScheduler(
    () => store.getClockRules(),
    (action) => {
      switch (action) {
        case 'play':
          engine.startPlayback('play', store.getTransport().timeSig);
          break;
        case 'stop':
          bridge.stop();
          break;
        case 'continue':
          engine.startPlayback('continue', store.getTransport().timeSig);
          break;
        case 'nextSong':
          engine.nextSong(store.getTransport().timeSig);
          break;
      }
    },
    log,
  );
  clock.start();

  // --- AbleSet-Companion-Kompatibilität (OSC, Port 39051) -----------------------
  const ablesetCompat =
    options.ablesetPort && options.ablesetPort > 0
      ? new AblesetCompatServer(store, engine, bridge, { port: options.ablesetPort, log })
      : null;

  // --- MIDI (Learn-Modus; Hardware optional) ------------------------------------
  const remoteAction = (action: string) => {
    switch (action) {
      case 'play':
        engine.startPlayback('play', store.getTransport().timeSig);
        break;
      case 'stop':
        bridge.stop();
        break;
      case 'continue':
        engine.startPlayback('continue', store.getTransport().timeSig);
        break;
      case 'nextSong':
        engine.nextSong(store.getTransport().timeSig);
        break;
      case 'prevSong':
        engine.prevSong(store.getTransport().timeSig);
        break;
      case 'jumpNow':
        engine.jumpNow(store.getTransport().timeSig);
        break;
    }
  };
  const midi = options.dataDir
    ? new MidiManager(options.dataDir, remoteAction, (state) => store.setMidi(state), log)
    : null;

  // --- Multi-File-Projekte (<data-dir>/projects.json) ----------------------------
  const openProject = (path: string) => {
    // Nur registrierte Projektdateien (Allowlist) — nie beliebige Pfade öffnen
    const project = store.getProjects().find((candidate) => candidate.path === path);
    if (!project) {
      log(`projectOpen abgelehnt (nicht in projects.json): ${path}`);
      return;
    }
    const [command, args] =
      process.platform === 'darwin'
        ? ['open', [project.path]]
        : process.platform === 'win32'
          ? ['cmd', ['/c', 'start', '', project.path]]
          : ['xdg-open', [project.path]];
    try {
      const child = spawn(command, args, { detached: true, stdio: 'ignore' });
      child.on('error', (error) => log(`Projekt öffnen fehlgeschlagen: ${error.message}`));
      child.unref();
      log(`Öffne Live-Projekt: ${project.name} (${project.path})`);
    } catch (error) {
      log(`Projekt öffnen fehlgeschlagen: ${error instanceof Error ? error.message : error}`);
    }
  };

  // --- Sheets (PDF-Charts für die Sheets-View) -----------------------------------
  const sheetsDir =
    options.sheetsDir ?? (options.dataDir ? join(options.dataDir, 'sheets') : undefined);
  const sheetLibrary = sheetsDir
    ? createSheetLibrary(
        sheetsDir,
        (sheets) => {
          store.setSheets(sheets);
          log(`Sheets: ${sheets.length} PDF(s) in ${sheetsDir}`);
        },
        log,
      )
    : null;

  // --- Persistierten Zustand laden ---------------------------------------------
  const ready = (async () => {
    if (options.dataDir) {
      const projects = await readJsonWithBackup<ProjectFileInfo[]>(
        join(options.dataDir, 'projects.json'),
      );
      if (Array.isArray(projects)) {
        store.setProjects(
          projects.filter(
            (project) =>
              typeof project?.name === 'string' && typeof project?.path === 'string',
          ),
        );
      }
      await midi?.start();
    }
    if (!persistence) return;
    const [setlists, settings] = await Promise.all([
      persistence.loadSetlists(),
      persistence.loadSettings(),
    ]);
    if (setlists) {
      // Alte Dateien ohne `kind` bleiben Song-Einträge
      store.setSetlists(
        setlists.setlists.map((setlist) => ({ ...setlist, entries: normalizeSetlistEntries(setlist.entries) })),
        setlists.activeSetlistId,
      );
      engine.setActiveSetlist(store.getActiveSetlist());
      log(`${setlists.setlists.length} Setlist(s) geladen`);
    }
    if (settings) {
      engine.restoreSettings({
        ...(settings.jumpMode ? { jumpMode: settings.jumpMode } : {}),
        ...(settings.safeMode !== undefined ? { safeMode: settings.safeMode } : {}),
        ...(settings.preRollBars !== undefined ? { preRollBars: settings.preRollBars } : {}),
        ...(typeof settings.preRollOnlyFromStop === 'boolean' ? { preRollOnlyFromStop: settings.preRollOnlyFromStop } : {}),
        ...(typeof settings.guideAutoMute === 'boolean' ? { guideAutoMute: settings.guideAutoMute } : {}),
        ...(settings.hidePlayed !== undefined ? { hidePlayed: settings.hidePlayed } : {}),
      });
      if (Array.isArray(settings.hiddenViews)) engine.setHiddenViews(settings.hiddenViews);
      if (Array.isArray(settings.clockRules)) store.setClockRules(settings.clockRules);
    }
  })().then(async () => {
    persistedStateLoaded = true;
    if (options.dataDir) {
      syncAblaufCsv();
      for (const dir of ablaufSearchDirs(options.dataDir)) {
        try {
          ablaufWatchers.push(
            watch(dir, (_event, name) => {
              if (!name || /^ablauf.*\.csv$/i.test(String(name))) scheduleAblaufSync();
            }),
          );
        } catch {
          // Ordner nicht beobachtbar — Übernahme dann beim nächsten Locator-Refresh
        }
      }
    }
    // Nach dem Laden des Zustands: AbleSet-Kompatibilitäts-Server öffnen
    await ablesetCompat?.open().catch((error: Error) => {
      log(`AbleSet-Kompatibilität nicht verfügbar: ${error.message}`);
    });
  });

  // --- Client-Kommandos ---------------------------------------------------------
  const timeSig = () => store.getTransport().timeSig;

  function handleClientMessage(message: ClientMessage, socket: WebSocket): void {
    switch (message.type) {
      case 'hello':
        log(`Client angemeldet: ${message.deviceName ?? 'unbenannt'} (${message.role ?? '-'})`);
        break;
      case 'ping':
        socket.send(
          serializeMessage({
            type: 'pong',
            id: message.id,
            sentAt: message.sentAt,
            serverTime: Date.now(),
          }),
        );
        break;
      case 'command':
        switch (message.command.action) {
          case 'play':
            engine.startPlayback('play', timeSig());
            break;
          case 'stop':
            bridge.stop();
            break;
          case 'continue':
            engine.startPlayback('continue', timeSig());
            break;
          case 'jumpToLocator':
            // Bewusst woandershin — Play soll nicht zum zuletzt gecueten Song zurück
            engine.forgetParkedPosition();
            bridge.jumpToCuePoint(message.command.locatorIndex);
            break;
        }
        break;
      case 'refreshLocators':
        bridge.refreshCuePoints().catch((error: Error) => {
          log(`Cue-Point-Refresh fehlgeschlagen: ${error.message}`);
        });
        bridge.refreshLyricLines().catch(() => undefined);
        bridge.refreshSectionClips().catch(() => undefined);
        bridge.refreshChordClips().catch(() => undefined);
        break;
      case 'refreshChains':
        bridge.refreshTrackChains();
        break;
      case 'refreshLyrics':
        bridge.refreshLyricLines().catch((error: Error) => {
          log(`Lyrics-Refresh fehlgeschlagen: ${error.message}`);
        });
        break;

      // --- MIDI-Learn ---
      case 'midiLearnStart':
        midi?.learn(message.action);
        break;
      case 'midiLearnCancel':
        midi?.cancelLearn();
        break;
      case 'midiMappingDelete':
        midi?.deleteMapping(message.index);
        break;

      // --- Multi-File-Projekte ---
      case 'projectOpen':
        openProject(message.path);
        break;

      // --- Sheets ---
      case 'refreshSheets':
        void sheetLibrary?.refresh();
        break;

      // --- Canvas & Scripting ---
      case 'sendOsc':
        if (
          typeof message.message?.address === 'string' &&
          message.message.address.startsWith('/') &&
          message.message.address.length <= 200
        ) {
          oscOut.send(message.message);
        }
        break;
      case 'sharedSet': {
        const valueOk =
          typeof message.value !== 'string' || message.value.length <= 1024;
        // Schlüsselanzahl deckeln (unbegrenztes Wachstum verhindern)
        const keyExists = message.key in store.getSnapshot().shared;
        const underCap = keyExists || Object.keys(store.getSnapshot().shared).length < 256;
        if (typeof message.key === 'string' && message.key.length <= 64 && valueOk && underCap) {
          store.setShared(message.key, message.value);
        }
        break;
      }

      // --- Queue & Jumps ---
      case 'queue':
        engine.queue(message.songId, message.entryId, message.sectionId, timeSig());
        break;
      case 'selectEntry':
        if (typeof message.entryId === 'string') engine.selectEntry(message.entryId);
        break;
      case 'clearQueue':
        engine.clearQueue();
        break;
      case 'jumpNextBar':
        engine.jumpAtNextBar();
        break;
      case 'jumpNow':
        engine.jumpNow(timeSig());
        break;
      case 'nextSong':
        engine.nextSong(timeSig());
        break;
      case 'prevSong':
        engine.prevSong(timeSig());
        break;
      case 'setJumpMode':
        engine.setJumpMode(message.mode);
        persistSettings();
        break;
      case 'setSafeMode':
        engine.setSafeMode(message.enabled);
        persistSettings();
        break;
      case 'setPreRoll':
        engine.setPreRoll(message.bars);
        persistSettings();
        break;
      case 'setPreRollOnlyFromStop':
        engine.setPreRollOnlyFromStop(message.enabled);
        persistSettings();
        break;
      case 'setGuideAutoMute':
        engine.setGuideAutoMute(message.enabled);
        persistSettings();
        break;
      case 'setHidePlayed':
        engine.setHidePlayed(message.enabled);
        persistSettings();
        break;
      case 'setHiddenViews':
        engine.setHiddenViews(message.views);
        persistSettings();
        break;
      case 'resetPlayed':
        engine.resetPlayed();
        break;
      case 'markPlayed':
        engine.markPlayed(message.entryId, message.played);
        break;
      case 'loopSection':
        engine.loopSection(message.songId, message.sectionId, message.enabled);
        break;

      // --- Setlist-Editor ---
      case 'setlistUpdate': {
        const previous = store.getSetlists().find((setlist) => setlist.id === message.setlist.id);
        const { source: _clientSource, ...fromClient } = message.setlist;
        let updated: Setlist = {
          ...fromClient,
          // Herkunft (Ablauf-CSV) kennt nur der Host — ein Client-Stand kann veraltet sein
          ...(previous?.source ? { source: previous.source } : {}),
          entries: normalizeSetlistEntries(message.setlist.entries),
        };
        // Änderungen aus der App in die Ablauf-CSV zurückschreiben
        if (options.dataDir && updated.source) {
          try {
            const result = writeAblaufCsv(options.dataDir, updated, store.getSongs(), csvBackedUp);
            if (result.status === 'written') {
              const { unsaved: _unsaved, ...source } = updated.source;
              updated = { ...updated, source: { ...source, hash: result.hash } };
              if (result.backup) log(`Ablauf-CSV: Original gesichert → ${result.backup}`);
              log(`Ablauf-CSV aktualisiert: ${result.path}`);
            } else if (result.status === 'conflict') {
              log(`Ablauf-CSV wurde extern geändert — nicht überschrieben, wird neu eingelesen: ${result.path}`);
              scheduleAblaufSync();
            }
          } catch (error) {
            log(`Ablauf-CSV zurückschreiben fehlgeschlagen: ${(error as Error).message}`);
          }
        }
        const setlists = store.getSetlists().map((setlist) =>
          setlist.id === updated.id ? updated : setlist,
        );
        store.setSetlists(setlists, store.getActiveSetlistId());
        if (updated.id === store.getActiveSetlistId()) {
          engine.setActiveSetlist(updated);
        }
        persistSetlists();
        break;
      }
      case 'setlistCreate': {
        const source = message.copyFromId
          ? store.getSetlists().find((setlist) => setlist.id === message.copyFromId)
          : undefined;
        const newSetlist: Setlist = {
          id: `setlist-${Date.now().toString(36)}`,
          name: message.name || 'Neue Setlist',
          entries: source
            ? source.entries.map((entry, index) => ({
                ...entry,
                entryId: `copy-${index}-${isProgramEntry(entry) ? 'program' : entry.songId}`,
              }))
            : [],
        };
        store.setSetlists([...store.getSetlists(), newSetlist], newSetlist.id);
        engine.setActiveSetlist(newSetlist);
        persistSetlists();
        break;
      }
      case 'setlistDelete': {
        if (message.setlistId === 'default') break; // Default ist nicht löschbar
        const remaining = store.getSetlists().filter((s) => s.id !== message.setlistId);
        const active =
          store.getActiveSetlistId() === message.setlistId
            ? 'default'
            : store.getActiveSetlistId();
        store.setSetlists(remaining, active);
        engine.setActiveSetlist(store.getActiveSetlist());
        persistSetlists();
        break;
      }
      case 'setlistActivate':
        store.setSetlists(store.getSetlists(), message.setlistId);
        engine.setActiveSetlist(store.getActiveSetlist());
        persistSetlists();
        break;
      case 'setlistImportText':
      case 'setlistImportCsv': {
        const result =
          message.type === 'setlistImportCsv'
            ? setlistFromCsv(message.csv, store.getSongs(), message.resolutions ?? {})
            : setlistFromText(message.text, store.getSongs());
        if (result.unmatched.length > 0) {
          log(
            message.type === 'setlistImportCsv'
              ? `Import: ${result.unmatched.length} Zeile(n) ohne bestätigten Song — als markierte Programmpunkte angelegt: ${result.unmatched.join(', ')}`
              : `Import: ${result.unmatched.length} Zeile(n) ohne Song-Match ignoriert`,
          );
        }
        const imported: Setlist = {
          id: `setlist-${Date.now().toString(36)}`,
          name: message.name || 'Import',
          entries: result.entries,
        };
        store.setSetlists([...store.getSetlists(), imported], imported.id);
        engine.setActiveSetlist(imported);
        persistSetlists();
        break;
      }

      // --- Mixer ---
      case 'mixerRefresh':
        bridge.refreshTracks().catch(() => undefined);
        break;
      case 'mixerSet':
        if (message.field === 'volume' && typeof message.value === 'number') {
          bridge.setTrackVolume(message.trackIndex, message.value);
        } else if (message.field === 'mute') {
          bridge.setTrackMute(message.trackIndex, message.value === true);
        } else if (message.field === 'solo') {
          bridge.setTrackSolo(message.trackIndex, message.value === true);
        }
        break;

      // --- Clock-Regeln ---
      case 'clockRulesUpdate':
        store.setClockRules(message.rules);
        persistSettings();
        break;
    }
  }

  // --- HTTP ---------------------------------------------------------------------
  const app = express();
  app.disable('x-powered-by');
  // Sicherheits-Header (ohne externe Deps). Die CSP erlaubt bewusst blob:
  // (Canvas-Script-Worker) und data: (QR-Code), aber keine Fremd-Hosts.
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' blob:",
        "worker-src 'self' blob:",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "connect-src 'self' ws: wss:",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'",
      ].join('; '),
    );
    next();
  });
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, version: serverVersion });
  });
  app.get('/api/state', (_req, res) => {
    res.json(store.getSnapshot());
  });
  /** LAN-Adressen für QR-Code/Verbindungshinweis in den Clients. */
  app.get('/api/info', (req, res) => {
    const port = req.socket.localPort ?? 80;
    const urls: string[] = [];
    for (const entries of Object.values(networkInterfaces())) {
      for (const entry of entries ?? []) {
        if (entry.family === 'IPv4' && !entry.internal) {
          urls.push(`http://${entry.address}:${port}`);
        }
      }
    }
    res.json({ urls, version: serverVersion });
  });
  /** Plaintext-Export der aktiven Setlist (eine Zeile = ein Song). */
  app.get('/api/setlist/export.txt', (_req, res) => {
    res
      .type('text/plain')
      .send(setlistToText(store.getActiveSetlist(), store.getSongs()));
  });
  /**
   * Sheet-PDF ausliefern — nur Dateien aus der eingelesenen Liste (Allowlist),
   * der Name aus der URL wird nie als Pfad benutzt.
   */
  app.get('/api/sheets/:file', (req, res) => {
    const sheet = store.getSheets().find((candidate) => candidate.file === req.params.file);
    if (!sheetsDir || !sheet) {
      res.status(404).json({ error: 'Sheet nicht gefunden' });
      return;
    }
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.type('application/pdf');
    res.sendFile(join(sheetsDir, sheet.file), (error) => {
      if (error && !res.headersSent) res.status(404).json({ error: 'Sheet nicht lesbar' });
    });
  });
  /**
   * Chord charts for the chord strip: all valid `*.chords.json` from
   * `<sheets-dir>/chords/`, plus the invalid ones with their errors.
   */
  app.get('/api/chords', async (_req, res) => {
    const scan = sheetsDir ? await scanChordCharts(join(sheetsDir, CHORDS_SUBDIR)) : { files: [], invalid: [] };
    // Akkord-Spur in Live zuerst: Charts mit songId gewinnen vor JSON-Dateien
    const live = chordChartsFromLiveClips(store.getSongs(), lastChordClips);
    res.setHeader('Cache-Control', 'no-cache');
    res.json({ files: [...live.files, ...scan.files], invalid: scan.invalid, liveIgnored: live.ignored });
  });
  /** Akkord-Spur sofort neu lesen (Knopf „Akkorde neu laden", auch während der Wiedergabe). */
  app.post('/api/chords/refresh', async (_req, res) => {
    if (!bridge.getStatus().connected) {
      res.status(409).json({ error: 'Keine Verbindung zu Ableton Live' });
      return;
    }
    try {
      const clips = await bridge.refreshChordClips();
      res.json({ clips: clips.length });
    } catch (error) {
      log(`Akkorde neu laden fehlgeschlagen: ${(error as Error).message}`);
      res.status(504).json({ error: 'Ableton hat nicht geantwortet — bitte noch einmal versuchen' });
    }
  });
  /**
   * Akkorde aus den JSON-Dateien als Clips auf die Akkord-Spur in Live
   * schreiben (Spur wird bei Bedarf angelegt). Songs mit Clips bleiben unberührt.
   */
  app.post('/api/chords/export-to-live', async (_req, res) => {
    if (!sheetsDir) {
      res.status(400).json({ error: 'Kein Sheets-Ordner konfiguriert' });
      return;
    }
    if (!bridge.getStatus().connected) {
      res.status(409).json({ error: 'Keine Verbindung zu Ableton Live' });
      return;
    }
    try {
      const existing = await bridge.refreshChordClips().catch(() => lastChordClips);
      const scan = await scanChordCharts(join(sheetsDir, CHORDS_SUBDIR));
      const plan = chordClipsForLive(store.getSongs(), scan.files, existing);
      if (plan.clips.length === 0) {
        res.json({ written: 0, failed: 0, trackCreated: false, songs: [] });
        return;
      }
      log(`Akkorde → Ableton: ${plan.clips.length} Clips für ${plan.songs.length} Songs`);
      const result = await bridge.writeChordClips(plan.clips);
      // Neue Spur verschiebt die Indizes (Mixer, Guide-Spuren)
      if (result.trackCreated) bridge.refreshTracks().catch(() => undefined);
      if (result.error) log(`Akkorde → Ableton: ${result.error}`);
      res.json({ ...result, songs: plan.songs });
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });
  if (options.clientDistPath) {
    const clientDistPath = options.clientDistPath;
    // „Zum Home-Bildschirm" aus der Akkord-Ansicht (`/?akkorde`): iOS liest das
    // Manifest aus dem ausgelieferten HTML. Ein Tausch per JavaScript kommt zu
    // spät, das Icon öffnete sonst die volle App (start_url `/`).
    app.get('/', (req, res, next) => {
      if (!('akkorde' in req.query)) {
        next();
        return;
      }
      readFile(join(clientDistPath, 'index.html'), 'utf8')
        .then((html) => res.set('Cache-Control', 'no-cache').type('html').send(chordsOnlyHtml(html)))
        .catch(next);
    });
    app.use(express.static(clientDistPath));
  }

  const httpServer = createServer(app);

  // --- WebSocket ------------------------------------------------------------------
  // maxPayload begrenzt einzelne Frames (Schutz gegen Speicher-Missbrauch);
  // 256 KB reichen für die größten legitimen Nachrichten (Setlist-Updates).
  // verifyClient: a browser always sends its page's Origin. Our own client
  // connects to location.host, so Origin and Host match; a foreign web page
  // open on any device in the LAN (or on the host itself) would not —
  // without this check it could drive transport and setlists (cross-site
  // WebSocket hijacking). Non-browser clients send no Origin and pass.
  const wss = new WebSocketServer({
    server: httpServer,
    path: WS_PATH,
    maxPayload: 262_144,
    verifyClient: ({ req }: { req: IncomingMessage }) => isSameOriginUpgrade(req.headers.origin, req.headers.host),
  });

  const broadcast = (message: ServerMessage) => {
    const frame = serializeMessage(message);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) client.send(frame);
    }
  };
  store.on('broadcast', broadcast);

  // Still verschwundene Geräte (WLAN weg, iPad im Standby) trennen, sonst sammeln
  // sich für sie Nachrichten im Speicher. Browser beantworten den Ping selbst.
  const answered = new WeakSet<WebSocket>();
  const clientCheck = setInterval(() => {
    for (const client of wss.clients) {
      if (!answered.delete(client)) client.terminate();
      else client.ping();
    }
  }, options.clientCheckMs ?? 10_000);

  wss.on('connection', (socket) => {
    answered.add(socket);
    socket.on('pong', () => answered.add(socket));
    // Voller Snapshot bei jedem (Re)Connect — Grundprinzip des Protokolls
    socket.send(serializeMessage({ type: 'snapshot', state: store.getSnapshot() }));

    // Grobe Ratenbegrenzung: ein amoklaufender Client (Bug/Angriff) darf den
    // Host nicht lahmlegen. 400 Nachrichten/Sekunde sind weit über jedem
    // legitimen Bedarf (10-Hz-Ping + Bedienung).
    let windowStart = 0;
    let countInWindow = 0;

    socket.on('message', (data) => {
      // Date.now steht im Server-Kontext zur Verfügung (kein Workflow-Sandbox)
      const now = Date.now();
      if (now - windowStart > 1000) {
        windowStart = now;
        countInWindow = 0;
      }
      countInWindow += 1;
      if (countInWindow > 400) {
        if (countInWindow === 401) log('WS-Client überschreitet Ratenlimit — Frames verworfen');
        return;
      }

      const message = parseClientMessage(
        typeof data === 'string' ? data : new Uint8Array(data as Buffer),
      );
      if (!message) {
        log('Ungültiger WS-Frame ignoriert');
        return;
      }
      try {
        handleClientMessage(message, socket);
      } catch (error) {
        // Kein Client-Kommando darf den Host crashen
        log(`Kommando-Fehler (${message.type}): ${error instanceof Error ? error.message : error}`);
      }
    });

    socket.on('error', (error) => log(`WS-Client-Fehler: ${error.message}`));
  });

  return {
    httpServer,
    store,
    engine,
    ready,
    close: async () => {
      closing = true;
      clearTimeout(tracksRetry);
      if (chordsTimer) clearInterval(chordsTimer);
      if (volumeTimer) clearTimeout(volumeTimer);
      clearInterval(clientCheck);
      clock.stop();
      midi?.stop();
      sheetLibrary?.close();
      for (const watcher of ablaufWatchers) watcher.close();
      if (ablaufTimer) clearTimeout(ablaufTimer);
      ablesetCompat?.close();
      oscOut.close();
      store.off('broadcast', broadcast);
      for (const client of wss.clients) client.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await persistence?.flush();
      await bridge.disconnect();
    },
  };
}

/** True when a WebSocket upgrade has no Origin (non-browser) or its Origin's host equals the Host header. */
export function isSameOriginUpgrade(origin: string | undefined, host: string | undefined): boolean {
  if (origin === undefined) return true;
  if (!host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}
