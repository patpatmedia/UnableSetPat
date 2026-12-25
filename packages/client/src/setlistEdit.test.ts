import { describe, expect, it } from 'vitest';
import { afterwardsForEntry, songWithOverrides, type SetlistEntry, type Song } from '@unableset/shared';
import { withSongOverride } from './setlistEdit.js';

const song: Song = {
  id: 'a', title: 'A', tags: [], startBeat: 0, lengthBeats: 8, sections: [], autoplayNext: true, stopAfter: false,
};

describe('withSongOverride', () => {
  const entries: SetlistEntry[] = [
    { entryId: 's', songId: 'a', overrides: { afterwards: 'BEGRÜSSUNG – emotional begleiten' } },
    { entryId: 'p', kind: 'program', title: 'BEGRÜSSUNG', notes: 'emotional begleiten' },
  ];
  const shown = (list: SetlistEntry[]) => afterwardsForEntry(list, 's', songWithOverrides(song, list[0]), [song]);

  it('Danach leeren speichert ausdrücklich leer — kein Programmpunkt als Ersatz', () => {
    const cleared = withSongOverride(entries[0]!, 'afterwards', '   ');
    expect(cleared).toMatchObject({ overrides: { afterwards: '' } });
    expect(shown([cleared, entries[1]!])).toBeUndefined();
  });

  it('auch wenn nur der Programmpunkt-Text angezeigt wurde (kein eigenes Danach)', () => {
    const plain: SetlistEntry = { entryId: 's', songId: 'a' };
    expect(shown([plain, entries[1]!])).toBe('BEGRÜSSUNG – emotional begleiten');
    const cleared = withSongOverride(plain, 'afterwards', '');
    expect(shown([cleared, entries[1]!])).toBeUndefined();
  });

  it('Text setzen und andere Felder leeren wie bisher', () => {
    expect(withSongOverride(entries[0]!, 'afterwards', ' neu ')).toMatchObject({ overrides: { afterwards: 'neu' } });
    const entry: SetlistEntry = { entryId: 's', songId: 'a', overrides: { ending: 'Big Ending' } };
    expect(withSongOverride(entry, 'ending', '')).toEqual({ entryId: 's', songId: 'a', overrides: {} });
  });

  it('Programmpunkte bleiben unverändert', () => {
    expect(withSongOverride(entries[1]!, 'afterwards', '')).toBe(entries[1]);
  });
});
