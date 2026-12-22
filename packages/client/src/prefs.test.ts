import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, PREFS_KEY, loadPrefs, savePrefs, type LocalPrefs } from './prefs.js';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe('prefs', () => {
  it('defaults to the existing layout (sidebar off) when nothing is stored', () => {
    expect(loadPrefs(memoryStorage())).toEqual(DEFAULT_PREFS);
    expect(DEFAULT_PREFS.tabletSetlistSidebar).toBe(false);
  });

  it('round-trips tabletSetlistSidebar through storage', () => {
    const storage = memoryStorage();
    const prefs: LocalPrefs = { ...DEFAULT_PREFS, rehearsalMode: true, tabletSetlistSidebar: true };
    savePrefs(prefs, storage);
    expect(JSON.parse(storage.data.get(PREFS_KEY) ?? '')).toMatchObject({ tabletSetlistSidebar: true });
    expect(loadPrefs(storage)).toEqual(prefs);
  });

  it('keeps older stored prefs and fills in the new key with its default', () => {
    const storage = memoryStorage({
      [PREFS_KEY]: JSON.stringify({ view: 'setlist', locked: true, performanceSetlist: false }),
    });
    expect(loadPrefs(storage)).toEqual({
      ...DEFAULT_PREFS,
      view: 'setlist',
      locked: true,
      performanceSetlist: false,
      tabletSetlistSidebar: false,
    });
  });

  it.each(['{not json', 'null', '42', '[true]', '"text"'])('falls back to defaults for corrupt value %s', (raw) => {
    expect(loadPrefs(memoryStorage({ [PREFS_KEY]: raw }))).toEqual(DEFAULT_PREFS);
  });

  it.each([[0.7, 0.7], [9, 2], [0, 0.5], ['x', 1]])('chordsOnlyScale %s → %s', (stored, expected) => {
    const storage = memoryStorage({ [PREFS_KEY]: JSON.stringify({ chordsOnlyScale: stored }) });
    expect(loadPrefs(storage).chordsOnlyScale).toBe(expected);
  });

  it('ignores values of the wrong type', () => {
    const storage = memoryStorage({
      [PREFS_KEY]: JSON.stringify({ tabletSetlistSidebar: 'yes', rehearsalMode: 1, ttsEnabled: true }),
    });
    expect(loadPrefs(storage)).toEqual({ ...DEFAULT_PREFS, ttsEnabled: true });
  });

  it('survives storage that throws (private mode)', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(loadPrefs(broken)).toEqual(DEFAULT_PREFS);
    expect(() => savePrefs(DEFAULT_PREFS, broken)).not.toThrow();
    expect(loadPrefs(undefined)).toEqual(DEFAULT_PREFS);
  });
});
