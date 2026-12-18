/**
 * Per-device, non-critical preferences (localStorage, key `unableset-prefs`).
 * Never synced to the host — every phone/tablet keeps its own.
 */

export type ViewTab =
  | 'performance'
  | 'setlist'
  | 'sheets'
  | 'lyrics'
  | 'mixer'
  | 'canvas'
  | 'settings';

export interface LocalPrefs {
  view: ViewTab;
  locked: boolean;
  ttsEnabled: boolean;
  /** Setlist neben/unter der Performance-Ansicht (Standard: an). */
  performanceSetlist: boolean;
  /** Probemodus: Notizen in der Performance-Ansicht per Klick bearbeiten. */
  rehearsalMode: boolean;
  /**
   * iPad quer im Probemodus: Songs als kompakte Seitenleiste rechts statt
   * darunter (Standard: aus = bisheriges Layout).
   */
  tabletSetlistSidebar: boolean;
  /** Akkord-Laufband in der Performance-Ansicht (nur wenn Akkorde zum Song da sind). */
  chordStrip: boolean;
  /** Akkord-Laufband: sichtbare Takte (Zoom), 2–16. */
  chordBars: number;
  /** Akkord-Laufband: bei schnellen Wechseln automatisch reinzoomen. */
  chordAdaptiveZoom: boolean;
  /** Akkord-Laufband: Nashville-Nummer zusätzlich als kleines Badge. */
  chordNashvilleBadge: boolean;
  /** Reine Akkord-Ansicht: Nashville-Nummern statt Akkordnamen. */
  chordsOnlyNashville: boolean;
}

export const CHORD_BARS_MIN = 2;
export const CHORD_BARS_MAX = 16;

export const DEFAULT_PREFS: LocalPrefs = {
  view: 'performance',
  locked: false,
  ttsEnabled: false,
  performanceSetlist: true,
  rehearsalMode: false,
  tabletSetlistSidebar: false,
  chordStrip: true,
  chordBars: 10,
  chordAdaptiveZoom: false,
  chordNashvilleBadge: false,
  chordsOnlyNashville: false,
};

export const PREFS_KEY = 'unableset-prefs';

const BOOLEAN_KEYS = [
  'locked',
  'ttsEnabled',
  'performanceSetlist',
  'rehearsalMode',
  'tabletSetlistSidebar',
  'chordStrip',
  'chordAdaptiveZoom',
  'chordNashvilleBadge',
  'chordsOnlyNashville',
] as const satisfies readonly (keyof LocalPrefs)[];

type PrefsStorage = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): PrefsStorage | undefined {
  return typeof localStorage === 'undefined' ? undefined : localStorage;
}

/** Stored prefs merged over the defaults; values of the wrong type fall back to the default. */
export function loadPrefs(storage: PrefsStorage | undefined = defaultStorage()): LocalPrefs {
  const prefs = { ...DEFAULT_PREFS };
  try {
    const raw = storage?.getItem(PREFS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : undefined;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return prefs;
    const stored = parsed as Record<string, unknown>;
    if (typeof stored.view === 'string') prefs.view = stored.view as ViewTab;
    for (const key of BOOLEAN_KEYS) {
      if (typeof stored[key] === 'boolean') prefs[key] = stored[key];
    }
    if (typeof stored.chordBars === 'number' && Number.isFinite(stored.chordBars)) {
      prefs.chordBars = Math.min(CHORD_BARS_MAX, Math.max(CHORD_BARS_MIN, Math.round(stored.chordBars)));
    }
  } catch {
    // localStorage kann fehlen (Private Mode) oder kaputt sein — Defaults reichen
  }
  return prefs;
}

export function savePrefs(prefs: LocalPrefs, storage: PrefsStorage | undefined = defaultStorage()): void {
  try {
    storage?.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // unkritisch
  }
}
