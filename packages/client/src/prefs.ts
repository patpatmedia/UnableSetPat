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
}

export const DEFAULT_PREFS: LocalPrefs = {
  view: 'performance',
  locked: false,
  ttsEnabled: false,
  performanceSetlist: true,
  rehearsalMode: false,
  tabletSetlistSidebar: false,
  chordStrip: true,
};

export const PREFS_KEY = 'unableset-prefs';

const BOOLEAN_KEYS = [
  'locked',
  'ttsEnabled',
  'performanceSetlist',
  'rehearsalMode',
  'tabletSetlistSidebar',
  'chordStrip',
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
