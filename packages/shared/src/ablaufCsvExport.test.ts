import { describe, expect, it } from 'vitest';
import { setlistToAblaufCsv } from './ablaufCsvExport.js';
import { parseSectionNotesCell, setlistFromCsv } from './csvImport.js';
import { afterwardsForEntry, songWithOverrides, type Setlist, type SetlistEntry, type Song } from './types.js';

function song(id: string, title: string, startBeat: number): Song {
  return { id, title, tags: [], startBeat, lengthBeats: 32, sections: [], autoplayNext: true, stopAfter: false };
}

const songs = [
  song('a@0', '01.1_I have decided', 0),
  song('b@32', '01.2 Hört die Engel', 32),
  song('c@64', '02_O holy Night', 64),
];

const setlist: Setlist = {
  id: 'ablauf:ablauf.csv',
  name: 'Ablauf',
  entries: [
    { entryId: 'e1', songId: 'a@0', overrides: { musicalKey: 'A-Dur', notes: 'Cinematischer Ton; dann „Cut"' } },
    {
      entryId: 'e2',
      songId: 'b@32',
      overrides: { ending: 'Big Ending', stopAfter: true, afterwards: 'BEGRÜSSUNG – emotional begleiten' },
      sectionNotes: { 'Intro#1': 'nur Klavier', 'Chorus#2': 'leise | ohne Drums' },
    },
    { entryId: 'p1', kind: 'program', title: 'BEGRÜSSUNG', notes: 'emotional begleiten\nzweite Zeile' },
    { entryId: 'e3', songId: 'c@64', overrides: { stopAfter: false, sheet: 'OhHolyNight.pdf' } },
    { entryId: 'p2', kind: 'program', title: 'PREDIGT' },
    { entryId: 'e4', songId: 'a@0', asProgram: true },
  ],
};

/** Vergleich ohne entryIds (die vergibt der Import neu). */
function shape(entries: SetlistEntry[]) {
  return entries.map(({ entryId: _entryId, ...rest }) => rest);
}

describe('Ablauf-CSV zurückschreiben', () => {
  it('Export → Import ergibt dieselbe Setlist (Overrides, Programmpunkte, Section-Notizen)', () => {
    const csv = setlistToAblaufCsv(setlist, songs);
    const imported = setlistFromCsv(csv, songs);
    expect(imported.unmatched).toEqual([]);
    const expected = shape(setlist.entries).map((entry) =>
      'sectionNotes' in entry && entry.sectionNotes
        ? { ...entry, sectionNotes: { ...entry.sectionNotes, 'Chorus#2': 'leise / ohne Drums' } }
        : entry,
    );
    expect(shape(imported.entries)).toEqual(expected);
  });

  it('kein doppelter Programmpunkt aus „Danach", keine abgeleiteten Stopps', () => {
    const csv = setlistToAblaufCsv(setlist, songs);
    const imported = setlistFromCsv(csv, songs);
    expect(imported.entries.filter((entry) => entry.kind === 'program')).toHaveLength(2);
    expect(imported.entries[0]).not.toHaveProperty('overrides.stopAfter');
  });

  it.each([
    ['Song als Programmpunkt hinter „Danach"', true],
    ['Programmpunkt in der App gelöscht', false],
  ])('wiederholtes Neuladen legt nichts neu an: %s', (_name, withSong) => {
    const live = [...songs, song('d@50', '01.3_BEGRÜßUNG', 50)];
    let entries: SetlistEntry[] = [
      { entryId: 'e1', songId: 'b@32', overrides: { afterwards: 'BEGRÜSSUNG – emotional begleiten' } },
      ...(withSong ? [{ entryId: 'e2', songId: 'd@50', asProgram: true as const }] : []),
      { entryId: 'e3', songId: 'c@64' },
    ];
    const before = shape(entries);
    for (let i = 0; i < 4; i++) {
      entries = setlistFromCsv(setlistToAblaufCsv({ ...setlist, entries }, live), live).entries;
      expect(shape(entries)).toEqual(before);
    }
  });

  it('ausdrücklich leeres Danach übersteht den Round-Trip („-" in der CSV)', () => {
    const entries: SetlistEntry[] = [
      { entryId: 'e1', songId: 'b@32', overrides: { afterwards: '' } },
      { entryId: 'p1', kind: 'program', title: 'BEGRÜSSUNG' },
      { entryId: 'e2', songId: 'c@64' },
    ];
    const csv = setlistToAblaufCsv({ ...setlist, entries }, songs);
    expect(csv.split('\n')[1]).toBe('"";"01.2 Hört die Engel";"";"";"";"-";"";"";"";""');
    const imported = setlistFromCsv(csv, songs).entries;
    expect(shape(imported)).toEqual(shape(entries));
    expect(afterwardsForEntry(imported, imported[0]!.entryId, songWithOverrides(songs[1]!, imported[0]))).toBeUndefined();
  });

  it('„-" in einer eigenen Ablauf-CSV: kein Danach, kein abgeleiteter Programmpunkt', () => {
    const imported = setlistFromCsv('Titel;Danach\n01.2 Hört die Engel;-\n02_O holy Night;\n', songs).entries;
    expect(shape(imported)).toEqual([
      { songId: 'b@32', overrides: { afterwards: '' } },
      { songId: 'c@64' },
    ]);
  });

  it('Programmpunkt mit anderer Nummer wird nicht zum gleichnamigen Song', () => {
    const live = [...songs, song('g@90', '06.2_Aufruf + Gebet', 90)];
    const program = (title: string): Setlist => ({ ...setlist, entries: [{ entryId: 'p', kind: 'program', title }] });
    const reload = (title: string) => setlistFromCsv(setlistToAblaufCsv(program(title), live), live).entries[0];
    expect(reload('07.2. Aufruf + Gebet')).toMatchObject({ kind: 'program', title: '07.2. Aufruf + Gebet' });
    expect(reload('06.2 Aufruf + Gebet')).toMatchObject({ songId: 'g@90', asProgram: true });
    expect(reload('Aufruf + Gebet')).toMatchObject({ songId: 'g@90', asProgram: true });
  });

  it('Song fehlt in Live: Angaben bleiben in der CSV, der Import findet ihn später wieder', () => {
    const entries: SetlistEntry[] = [{ entryId: 'e', songId: '01-2-hört-die-engel@32', overrides: { musicalKey: 'A-Dur' } }];
    const csv = setlistToAblaufCsv({ ...setlist, entries }, []);
    expect(setlistFromCsv(csv, songs).entries[0]).toMatchObject({ songId: 'b@32', overrides: { musicalKey: 'A-Dur' } });
  });

  it('Kopfzeile und Quoting', () => {
    const csv = setlistToAblaufCsv(setlist, songs);
    expect(csv.split('\n')[0]).toBe('"Programm";"Titel";"Tonart";"Ending";"Notizen";"Danach";"Sheet";"Stop";"Sections";"Als Programm"');
    expect(csv).toContain('"Cinematischer Ton; dann „Cut"""');
  });

  it('Sections-Zelle lesen', () => {
    expect(parseSectionNotesCell('Intro: nur Klavier | Chorus#2: leise: wirklich | kaputt')).toEqual({
      'Intro#1': 'nur Klavier',
      'Chorus#2': 'leise: wirklich',
    });
  });
});
