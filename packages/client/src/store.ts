import { create } from 'zustand';
import {
  findSongAtBeat,
  INITIAL_ENGINE,
  INITIAL_MIDI,
  INITIAL_TRANSPORT,
  isProgramEntry,
  isSongEntry,
  songWithOverrides,
  type BridgeStatus,
  type ClockRule,
  type EngineState,
  type MidiState,
  type MirrorTargetStatus,
  type ProjectFileInfo,
  type ServerMessage,
  type Setlist,
  type SetlistEntry,
  type SongSetlistEntry,
  type Section,
  type SheetFile,
  type Song,
  type TrackInfo,
  type TransportState,
} from '@unableset/shared';
import { cursorFromPlayback, effectiveMode, type PlaybackMode, type ViewCursor } from './editMode.js';

import { CHORD_BARS_MAX, CHORD_BARS_MIN,
  clampChordsScale, loadPrefs, savePrefs, type ViewTab } from './prefs.js';

export type { ViewTab } from './prefs.js';
export type ConnectionState = 'connecting' | 'open' | 'closed';

interface AppState {
  connection: ConnectionState;
  latencyMs: number | null;
  serverVersion: string | null;
  bridge: BridgeStatus | null;
  transport: TransportState;
  /** performance.now() when the last transport update arrived (for extrapolation). */
  transportAt: number;
  songs: Song[];
  setlists: Setlist[];
  activeSetlistId: string;
  engine: EngineState;
  tracks: TrackInfo[];
  clockRules: ClockRule[];
  mirrors: MirrorTargetStatus[];
  midi: MidiState;
  projects: ProjectFileInfo[];
  sheets: SheetFile[];
  shared: Record<string, string | number | boolean>;

  view: ViewTab;
  locked: boolean;
  ttsEnabled: boolean;
  performanceSetlist: boolean;
  rehearsalMode: boolean;
  tabletSetlistSidebar: boolean;
  chordStrip: boolean;
  trackLabels: boolean;
  chordBars: number;
  chordAdaptiveZoom: boolean;
  chordStripEco: boolean;
  chordNashvilleBadge: boolean;
  chordsOnlyNashville: boolean;
  chordsOnlyScale: number;
  /** Zählt hoch, wenn Akkorde neu geladen werden sollen (Akkord-Spur geändert). */
  chordsRevision: number;
  /** Setlist-Bearbeiten (Reihenfolge, Einträge) — startet immer gesperrt, nicht gespeichert. */
  setlistEditing: boolean;
  /**
   * Rehearsal mode only: `live` jumps in Ableton, `edit` only moves the local
   * view cursor. Not persisted — every reload starts in `live`.
   */
  playbackMode: PlaybackMode;
  /** Local display position in edit mode (never sent to the host). */
  viewCursor: ViewCursor | undefined;

  setConnection(connection: ConnectionState): void;
  setLatency(latencyMs: number): void;
  applyServerMessage(message: ServerMessage): void;
  setView(view: ViewTab): void;
  setLocked(locked: boolean): void;
  setTtsEnabled(enabled: boolean): void;
  setPerformanceSetlist(enabled: boolean): void;
  setRehearsalMode(enabled: boolean): void;
  setTabletSetlistSidebar(enabled: boolean): void;
  setChordStrip(enabled: boolean): void;
  setTrackLabels(enabled: boolean): void;
  setChordBars(bars: number): void;
  setChordAdaptiveZoom(enabled: boolean): void;
  setChordStripEco(enabled: boolean): void;
  setChordNashvilleBadge(enabled: boolean): void;
  setChordsOnlyNashville(enabled: boolean): void;
  setChordsOnlyScale(scale: number): void;
  bumpChordsRevision(): void;
  setSetlistEditing(editing: boolean): void;
  setPlaybackMode(mode: PlaybackMode): void;
  setViewCursor(cursor: ViewCursor | undefined): void;
}

const prefs = loadPrefs();

export const useAppStore = create<AppState>((set, get) => ({
  connection: 'connecting',
  latencyMs: null,
  serverVersion: null,
  bridge: null,
  transport: INITIAL_TRANSPORT,
  transportAt: 0,
  songs: [],
  setlists: [],
  activeSetlistId: 'default',
  engine: INITIAL_ENGINE,
  tracks: [],
  clockRules: [],
  mirrors: [],
  midi: INITIAL_MIDI,
  projects: [],
  sheets: [],
  shared: {},

  view: prefs.view,
  locked: prefs.locked,
  ttsEnabled: prefs.ttsEnabled,
  performanceSetlist: prefs.performanceSetlist,
  rehearsalMode: prefs.rehearsalMode,
  tabletSetlistSidebar: prefs.tabletSetlistSidebar,
  chordStrip: prefs.chordStrip,
  trackLabels: prefs.trackLabels,
  chordBars: prefs.chordBars,
  chordAdaptiveZoom: prefs.chordAdaptiveZoom,
  chordStripEco: prefs.chordStripEco,
  chordNashvilleBadge: prefs.chordNashvilleBadge,
  chordsOnlyNashville: prefs.chordsOnlyNashville,
  chordsOnlyScale: prefs.chordsOnlyScale,
  chordsRevision: 0,
  setlistEditing: false,
  playbackMode: 'live',
  viewCursor: undefined,

  setConnection: (connection) => set({ connection }),
  setLatency: (latencyMs) => set({ latencyMs }),

  applyServerMessage: (message) => {
    switch (message.type) {
      case 'snapshot':
        set({
          serverVersion: message.state.serverVersion,
          bridge: message.state.bridge,
          transport: message.state.transport,
          transportAt: performance.now(),
          songs: message.state.songs,
          setlists: message.state.setlists,
          activeSetlistId: message.state.activeSetlistId,
          engine: message.state.engine,
          tracks: message.state.tracks,
          clockRules: message.state.clockRules,
          mirrors: message.state.mirrors,
          midi: message.state.midi,
          projects: message.state.projects,
          // ältere Hosts kennen keine Sheets
          sheets: message.state.sheets ?? [],
          shared: message.state.shared,
        });
        // Während der Trennung können sich Akkorde geändert haben
        get().bumpChordsRevision();
        break;
      case 'transport':
        set({ transport: message.transport, transportAt: performance.now() });
        break;
      case 'songs':
        set({ songs: message.songs });
        // Verschobene Sections ändern auch die Charts aus der Akkord-Spur
        get().bumpChordsRevision();
        break;
      case 'setlists':
        set({ setlists: message.setlists, activeSetlistId: message.activeSetlistId });
        break;
      case 'engine':
        set({ engine: message.engine });
        break;
      case 'tracks':
        set({ tracks: message.tracks });
        break;
      case 'trackVolumes': {
        const changed = new Map(message.volumes.map(({ index, volume }) => [index, volume]));
        set({
          tracks: get().tracks.map((track) => {
            const volume = changed.get(track.index);
            return volume === undefined ? track : { ...track, volume };
          }),
        });
        break;
      }
      case 'trackChain':
        set({
          tracks: get().tracks.map((track): TrackInfo =>
            track.index === message.index ? { ...track, chain: message.chain ?? undefined } : track,
          ),
        });
        break;
      case 'clockRules':
        set({ clockRules: message.rules });
        break;
      case 'bridge':
        set({ bridge: message.bridge });
        break;
      case 'mirrors':
        set({ mirrors: message.mirrors });
        break;
      case 'midi':
        set({ midi: message.midi });
        break;
      case 'projects':
        set({ projects: message.projects });
        break;
      case 'sheets':
        set({ sheets: message.sheets });
        break;
      case 'chords':
        get().bumpChordsRevision();
        break;
      case 'shared':
        set({ shared: message.values });
        break;
      case 'pong':
        break;
    }
  },

  setView: (view) => {
    set({ view });
    persistPrefs();
  },
  setLocked: (locked) => {
    set({ locked });
    persistPrefs();
  },
  setTtsEnabled: (ttsEnabled) => {
    set({ ttsEnabled });
    persistPrefs();
  },
  setPerformanceSetlist: (performanceSetlist) => {
    set({ performanceSetlist });
    persistPrefs();
  },
  setRehearsalMode: (rehearsalMode) => {
    // Leaving rehearsal mode always returns to live (and drops the cursor)
    set(rehearsalMode ? { rehearsalMode } : { rehearsalMode, playbackMode: 'live', viewCursor: undefined });
    persistPrefs();
  },
  setTabletSetlistSidebar: (tabletSetlistSidebar) => {
    set({ tabletSetlistSidebar });
    persistPrefs();
  },
  setTrackLabels: (trackLabels) => {
    set({ trackLabels });
    persistPrefs();
  },
  setChordStrip: (chordStrip) => {
    set({ chordStrip });
    persistPrefs();
  },
  setChordBars: (bars) => {
    set({ chordBars: Math.min(CHORD_BARS_MAX, Math.max(CHORD_BARS_MIN, Math.round(bars))) });
    persistPrefs();
  },
  setChordAdaptiveZoom: (chordAdaptiveZoom) => {
    set({ chordAdaptiveZoom });
    persistPrefs();
  },
  setChordStripEco: (chordStripEco) => {
    set({ chordStripEco });
    persistPrefs();
  },
  setChordNashvilleBadge: (chordNashvilleBadge) => {
    set({ chordNashvilleBadge });
    persistPrefs();
  },
  setChordsOnlyNashville: (chordsOnlyNashville) => {
    set({ chordsOnlyNashville });
    persistPrefs();
  },
  setChordsOnlyScale: (scale) => {
    set({ chordsOnlyScale: clampChordsScale(scale) });
    persistPrefs();
  },
  bumpChordsRevision: () => set((state) => ({ chordsRevision: state.chordsRevision + 1 })),
  setSetlistEditing: (setlistEditing) => set({ setlistEditing }),
  setPlaybackMode: (playbackMode) =>
    set((state) =>
      playbackMode === 'edit'
        ? {
            playbackMode,
            // Start editing where the playhead is
            viewCursor: cursorFromPlayback({
                entryId: state.engine.currentEntryId,
                songId: state.transport.currentSongId,
                sectionId: state.transport.currentSectionId,
                positionBeats: state.transport.positionBeats,
              }),
          }
        : // Back to live: the display follows the playhead again, cursor discarded
          { playbackMode, viewCursor: undefined },
    ),
  setViewCursor: (viewCursor) => set({ viewCursor }),
}));

// ---------------------------------------------------------------------------
// Abgeleitete Selektoren
// ---------------------------------------------------------------------------

/** Live or edit: edit only counts while rehearsal mode is on and the view is unlocked. */
export function selectPlaybackMode(state: AppState): PlaybackMode {
  return effectiveMode(state.rehearsalMode && !state.locked, state.playbackMode);
}

export function selectActiveSetlist(state: AppState): Setlist | undefined {
  return state.setlists.find((setlist) => setlist.id === state.activeSetlistId);
}

/** Laufender Song — gemeldet vom Host, sonst der an der aktuellen Position. */
export function selectPlayingSong(state: AppState): Song | undefined {
  const { currentSongId, positionBeats } = state.transport;
  return (
    (currentSongId ? state.songs.find((song) => song.id === currentSongId) : undefined) ??
    findSongAtBeat(state.songs, positionBeats)
  );
}

/** Section, die gerade geloopt wird. */
export function selectLoopedSection(state: AppState): Section | undefined {
  const id = state.engine.loopSectionId;
  if (!id) return undefined;
  for (const song of state.songs) {
    const section = song.sections.find((candidate) => candidate.id === id);
    if (section) return section;
  }
  return undefined;
}

export function selectSongById(state: Pick<AppState, 'songs'>, songId: string | undefined): Song | undefined {
  return songId ? state.songs.find((song) => song.id === songId) : undefined;
}

/** Song eines Eintrags inkl. Overrides; Programmpunkte haben keinen Song. */
export function resolveEntry(state: Pick<AppState, 'songs'>, entry: SetlistEntry): Song | undefined {
  if (!isSongEntry(entry)) return undefined;
  const song = selectSongById(state, entry.songId);
  return song ? songWithOverrides(song, entry) : undefined;
}

/** Nächster spielbarer Song-Eintrag nach `entryId` (Programmpunkte übersprungen). */
export function selectNextSongEntry(
  state: AppState,
  entryId: string | undefined,
): { entry: SongSetlistEntry; song: Song } | undefined {
  const entries = selectActiveSetlist(state)?.entries ?? [];
  const index = entryId ? entries.findIndex((entry) => entry.entryId === entryId) : -1;
  for (let i = index + 1; i < entries.length; i++) {
    const entry = entries[i];
    const song = resolveEntry(state, entry);
    if (isSongEntry(entry) && song && song.skip !== true) return { entry, song };
  }
  return undefined;
}

export function selectCurrentEntry(state: AppState): SetlistEntry | undefined {
  const setlist = selectActiveSetlist(state);
  return setlist?.entries.find((entry) => entry.entryId === state.engine.currentEntryId);
}

/**
 * Verbleibende Beats: Rest des aktuellen Songs + alle folgenden spielbaren
 * Einträge. Steht die Setlist auf einem Programmpunkt, zählen alle Songs danach.
 */
export function selectRemainingBeats(state: AppState): number {
  const setlist = selectActiveSetlist(state);
  if (!setlist) return 0;
  const currentIndex = setlist.entries.findIndex(
    (entry) => entry.entryId === state.engine.currentEntryId,
  );
  if (currentIndex < 0) return 0;
  const onProgram = isProgramEntry(setlist.entries[currentIndex]);

  let remaining = 0;
  const currentSong = selectSongById(state, state.transport.currentSongId);
  if (currentSong && !onProgram) {
    remaining += Math.max(
      0,
      currentSong.startBeat + currentSong.lengthBeats - state.transport.positionBeats,
    );
  }
  for (let i = currentIndex + 1; i < setlist.entries.length; i++) {
    const entry = setlist.entries[i];
    const song = resolveEntry(state, entry);
    if (song && song.skip !== true && !state.engine.playedEntryIds.includes(entry.entryId)) {
      remaining += song.lengthBeats;
    }
  }
  return remaining;
}

export function selectTotalBeats(state: AppState): number {
  const setlist = selectActiveSetlist(state);
  if (!setlist) return 0;
  return setlist.entries.reduce((sum, entry) => {
    const song = resolveEntry(state, entry);
    return song && song.skip !== true ? sum + song.lengthBeats : sum;
  }, 0);
}

function persistPrefs(): void {
  const {
    view,
    locked,
    ttsEnabled,
    performanceSetlist,
    rehearsalMode,
    tabletSetlistSidebar,
    chordStrip,
    trackLabels,
    chordBars,
    chordAdaptiveZoom,
    chordStripEco,
    chordNashvilleBadge,
    chordsOnlyNashville,
    chordsOnlyScale,
  } = useAppStore.getState();
  savePrefs({
    view,
    locked,
    ttsEnabled,
    performanceSetlist,
    rehearsalMode,
    tabletSetlistSidebar,
    chordStrip,
    trackLabels,
    chordBars,
    chordAdaptiveZoom,
    chordStripEco,
    chordNashvilleBadge,
    chordsOnlyNashville,
    chordsOnlyScale,
  });
}
