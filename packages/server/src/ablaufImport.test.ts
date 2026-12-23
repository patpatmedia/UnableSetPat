import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Setlist, Song } from '@unableset/shared';
import { isSongAsProgram } from '@unableset/shared';
import {
  ablaufSearchDirs,
  ablaufSetlistName,
  findAblaufCsvFiles,
  syncAblaufSetlists,
  writeAblaufCsv,
} from './ablaufImport.js';

function song(id: string, title: string, startBeat: number): Song {
  return { id, title, tags: [], startBeat, lengthBeats: 32, sections: [], autoplayNext: true, stopAfter: false };
}

const songs = [song('intro@0', '01_Intro', 0), song('outro@64', '02_Outro', 64)];
const defaultSetlist: Setlist = { id: 'default', name: 'Alle Songs', entries: [] };

const CSV = [
  '"Titel";"Tonart";"Ending";"Notizen";"Danach";"Sheet";"Stop"',
  '"01_Intro";"A-Dur";"Big Ending";"leise starten";"BEGRÜSSUNG – emotional begleiten";"";"ja"',
  '"02_Outro";"G-Dur";"";"";"";"";""',
].join('\n');

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'unableset-ablauf-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('Ablauf-CSV automatisch übernehmen', () => {
  it('findet ablauf*.csv mit Titel-Spalte im Datenordner und im Projektordner', () => {
    const project = tempDir();
    writeFileSync(join(project, 'Gottesdienst.als'), '');
    const dataDir = join(project, 'UnableSet');
    mkdirSync(dataDir);
    writeFileSync(join(dataDir, 'ablauf-heiligabend-2026.csv'), CSV);
    writeFileSync(join(project, 'Ablauf_Probe.csv'), CSV);
    writeFileSync(join(dataDir, 'ablauf-kaputt.csv'), 'nur;irgendwas\n1;2');
    writeFileSync(join(dataDir, 'songs.csv'), CSV);

    const dirsFound = ablaufSearchDirs(dataDir);
    expect(dirsFound).toEqual([dataDir, project]);
    const files = findAblaufCsvFiles(dirsFound).map((file) => file.file);
    expect(files).toEqual(['ablauf-heiligabend-2026.csv', 'Ablauf_Probe.csv']);
  });

  it('ohne Live-Set im Ordner darüber wird nur der Datenordner durchsucht', () => {
    const dataDir = join(tempDir(), 'data');
    mkdirSync(dataDir);
    expect(ablaufSearchDirs(dataDir)).toEqual([dataDir]);
  });

  it('Name aus dem Dateinamen', () => {
    expect(ablaufSetlistName('ablauf-heiligabend-2026.csv')).toBe('Ablauf Heiligabend 2026');
  });

  it('legt die Setlist mit Programmpunkten an und aktiviert sie', () => {
    const dataDir = tempDir();
    writeFileSync(join(dataDir, 'ablauf-heiligabend-2026.csv'), CSV);
    const files = findAblaufCsvFiles([dataDir]);
    const result = syncAblaufSetlists(files, songs, [defaultSetlist], 'default');

    expect(result.changed).toHaveLength(1);
    const setlist = result.setlists.find((candidate) => candidate.id === result.activeSetlistId)!;
    expect(setlist.name).toBe('Ablauf Heiligabend 2026');
    expect(setlist.source?.file).toBe('ablauf-heiligabend-2026.csv');
    expect(setlist.entries.map((entry) => entry.kind ?? 'song')).toEqual(['song', 'program', 'song']);
  });

  it('gleiche Datei: Änderungen aus der App bleiben erhalten', () => {
    const dataDir = tempDir();
    writeFileSync(join(dataDir, 'ablauf.csv'), CSV);
    const first = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), songs, [defaultSetlist], 'default');
    const imported = first.setlists[1];
    const edited: Setlist = { ...imported, name: 'Umbenannt', entries: imported.entries.slice(0, 1) };

    const second = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), songs, [defaultSetlist, edited], 'other');
    expect(second.changed).toEqual([]);
    expect(second.setlists[1]).toBe(edited);
    expect(second.activeSetlistId).toBe('other');
  });

  it('geänderte Datei: neu importieren, Namen und aktive Setlist behalten', () => {
    const dataDir = tempDir();
    writeFileSync(join(dataDir, 'ablauf.csv'), CSV);
    const first = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), songs, [defaultSetlist], 'default');
    const renamed: Setlist = { ...first.setlists[1], name: 'Heiligabend' };

    writeFileSync(join(dataDir, 'ablauf.csv'), CSV.split('\n').slice(0, 2).join('\n'));
    const second = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), songs, [defaultSetlist, renamed], 'default');
    expect(second.changed).toHaveLength(1);
    expect(second.changed[0].reimported).toBe(true);
    expect(second.setlists[1].name).toBe('Heiligabend');
    expect(second.setlists[1].entries.map((entry) => entry.kind ?? 'song')).toEqual(['song', 'program']);
    expect(second.activeSetlistId).toBe('default');
  });

  it('Programmpunkt mit gleichnamigem Live-Song wird zum Song (BEGRÜSSUNG ↔ BEGRUSSUNG)', () => {
    const dataDir = tempDir();
    const csv = [
      '"Programm";"Titel";"Notizen"',
      '"";"01_Intro";""',
      '"BEGRÜSSUNG";"";"emotional begleiten"',
      '"";"02_Outro";""',
    ].join('\n');
    writeFileSync(join(dataDir, 'ablauf.csv'), csv);
    const withGreeting = [...songs, song('begrussung@40', 'BEGRUSSUNG', 40)];
    const result = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), withGreeting, [defaultSetlist], 'default');
    const entries = result.setlists[1].entries;
    expect(entries.map((entry) => entry.songId ?? entry.kind)).toEqual(['intro@0', 'begrussung@40', 'outro@64']);
    expect(entries[1].overrides?.notes).toBe('emotional begleiten');
    // Spielt wie ein Song, sieht aber weiter wie ein Programmpunkt aus
    expect(entries.map(isSongAsProgram)).toEqual([false, true, false]);
  });

  it('findet den Song auch mit Locator-Nummer und ß (BEGRÜSSUNG ↔ 01.3_BEGRÜßUNG)', () => {
    const dataDir = tempDir();
    writeFileSync(join(dataDir, 'ablauf.csv'), '"Programm";"Titel";"Notizen"\n"";"01_Intro";""\n"BEGRÜSSUNG";"";"leise"');
    const withGreeting = [...songs, song('begrüßung@40', '01.3_BEGRÜßUNG', 40)];
    const entries = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), withGreeting, [defaultSetlist], 'default').setlists[1].entries;
    expect(entries[1]).toMatchObject({ songId: 'begrüßung@40', asProgram: true });
  });

  it('neuer Song in Live (gleiche CSV): wird in Arrangement-Reihenfolge eingefügt', () => {
    const dataDir = tempDir();
    writeFileSync(join(dataDir, 'ablauf.csv'), CSV);
    const first = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), songs, [defaultSetlist], 'default');
    expect(first.setlists[1].source?.songIds).toEqual(['intro@0', 'outro@64']);

    const withNew = [songs[0], song('neu@40', '01.5 Neu', 40), songs[1]];
    const second = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), withNew, first.setlists, first.activeSetlistId);
    expect(second.changed).toHaveLength(1);
    expect(second.changed[0].added).toEqual(['01.5 Neu']);
    // Intro → (Programmpunkt BEGRÜSSUNG aus „Danach") → Neu → Outro
    const order = second.setlists[1].entries.map((entry) => entry.songId ?? entry.kind);
    expect(order).toEqual(['intro@0', 'program', 'neu@40', 'outro@64']);
  });

  it('in der App entfernter Song kommt bei späteren Live-Änderungen nicht zurück', () => {
    const dataDir = tempDir();
    const onlyIntro = CSV.split('\n').slice(0, 2).join('\n');
    writeFileSync(join(dataDir, 'ablauf.csv'), onlyIntro);
    const first = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), songs, [defaultSetlist], 'default');
    // Outro steht nicht in der CSV, war beim Abgleich aber schon in Live bekannt
    const withNew = [...songs, song('neu@100', '03 Neu', 100)];
    const second = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), withNew, first.setlists, first.activeSetlistId);
    expect(second.changed[0].added).toEqual(['03 Neu']);
    expect(second.setlists[1].entries.some((entry) => entry.songId === 'outro@64')).toBe(false);
  });

  describe('in Live umbenannt', () => {
    const withSections = (base: Song, ...sections: [string, number][]): Song => ({
      ...base,
      sections: sections.map(([name, offset], i) => ({
        id: `${base.id}#${i}`, name, startBeat: base.startBeat + offset, lengthBeats: 8,
      })),
    });
    const header = '"Programm";"Titel";"Tonart";"Notizen";"Danach";"Sections";"Als Programm"';
    const row = '"";"07.2. Aufruf + Gebet";"H-Dur";"leise";"";"Aufruf#2: raus auf F# | Tag: Drone";""';
    const old = withSections(song('07-2-aufruf-gebet@40', '07.2. Aufruf + Gebet', 40), ['Aufruf', 0], ['Aufruf', 8], ['Tag', 16]);
    const start = () => {
      const dataDir = tempDir();
      writeFileSync(join(dataDir, 'ablauf.csv'), `${header}\n"";"01_Intro";"";"";"";"";""\n${row}\n"";"02_Outro";"";"";"";"";""`);
      const first = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), [songs[0], old, songs[1]], [defaultSetlist], 'default');
      return { dataDir, first };
    };

    it('Song und Sections: Tonart, Notizen und Section-Notizen wandern mit, auch in die CSV', () => {
      const { dataDir, first } = start();
      const fresh = withSections(song('07-2-fürbitte@40', '07.2. Fürbitte', 40), ['Fürbitte', 0], ['Fürbitte', 8], ['Tag', 16]);
      const live = [songs[0], fresh, songs[1]];
      const second = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), live, first.setlists, first.activeSetlistId);
      const [change] = second.changed;
      expect(change).toMatchObject({ added: [], unmatched: [], renamed: ['07.2. Fürbitte'], writeBack: true });
      expect(change.setlist.entries).toHaveLength(3);
      expect(change.setlist.entries[1]).toMatchObject({
        songId: '07-2-fürbitte@40',
        overrides: { musicalKey: 'H-Dur', notes: 'leise' },
        sectionNotes: { 'Fürbitte#2': 'raus auf F#', 'Tag#1': 'Drone' },
      });
      const written = writeAblaufCsv(dataDir, change.setlist, live, new Set());
      expect(readFileSync(join(dataDir, 'ablauf.csv'), 'utf8')).toContain('"07.2. Fürbitte";"H-Dur"');
      const synced = { ...change.setlist, source: { ...change.setlist.source!, hash: written.status === 'written' ? written.hash : '' } };
      expect(syncAblaufSetlists(findAblaufCsvFiles([dataDir]), live, [synced], synced.id).changed).toEqual([]);
    });

    it('nur eine Section: Notiz wandert, der Rest der Setlist bleibt unangetastet', () => {
      const { dataDir, first } = start();
      const live = [songs[0], withSections(old, ['Aufruf', 0], ['Gebet', 8], ['Tag', 16]), songs[1]];
      const [change] = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), live, first.setlists, 'default').changed;
      expect(change).toMatchObject({ reimported: false, writeBack: true });
      expect(change.setlist.entries[1].sectionNotes).toEqual({ 'Gebet#1': 'raus auf F#', 'Tag#1': 'Drone' });
      expect(change.setlist.entries[0]).toBe(first.setlists[1].entries[0]);
    });

    /** Setlist, wie sie nach einem früheren Abgleich aussieht; CSV-Inhalt spielt bei gleichem Hash keine Rolle. */
    const synced = (before: Song[], entries: Setlist['entries']) => {
      const dataDir = tempDir();
      writeFileSync(join(dataDir, 'ablauf.csv'), CSV);
      const files = findAblaufCsvFiles([dataDir]);
      const base = syncAblaufSetlists(files, before, [defaultSetlist], 'default').setlists[1];
      return (after: Song[], ready = true) =>
        syncAblaufSetlists(files, after, [{ ...base, entries }], base.id, ready);
    };
    const ids = (result: ReturnType<typeof syncAblaufSetlists>) => result.setlists[0].entries.map((entry) => entry.songId);

    it('neuer Song an der Stelle eines verschobenen: neu, nicht umbenannt', () => {
      const sync = synced([song('a@0', 'A', 0), song('b@64', 'B', 64)], [
        { entryId: '1', songId: 'a@0' }, { entryId: '2', songId: 'b@64', overrides: { musicalKey: 'G' } },
      ]);
      const result = sync([song('a@0', 'A', 0), song('neu@64', 'Neu', 64), song('b@96', 'B', 96)]);
      expect(ids(result)).toEqual(['a@0', 'neu@64', 'b@96']);
      expect(result.changed[0]).toMatchObject({ added: ['Neu'], renamed: [] });
      expect(result.setlists[0].entries[2].overrides).toEqual({ musicalKey: 'G' });
    });

    it('getauschte Songs behalten ihre eigenen Section-Notizen', () => {
      const a = (beat: number) => withSections(song(`a@${beat}`, 'A', beat), ['Intro', 0], ['Verse', 8]);
      const b = (beat: number) => withSections(song(`b@${beat}`, 'B', beat), ['Verse', 0], ['Chorus', 8]);
      const sync = synced([a(0), b(64)], [
        { entryId: '1', songId: 'a@0' }, { entryId: '2', songId: 'b@64', sectionNotes: { 'Verse#1': 'leise' } },
      ]);
      const result = sync([b(0), a(64)]);
      expect(ids(result)).toEqual(['a@64', 'b@0']);
      expect(result.setlists[0].entries[1].sectionNotes).toEqual({ 'Verse#1': 'leise' });
    });

    it('gleichnamige Songs und Songs als Programmpunkt: nur der umbenannte ändert sich', () => {
      const sync = synced([song('tag@0', 'Tag', 0), song('tag@64', 'Tag', 64)], [
        { entryId: '1', songId: 'tag@0', overrides: { musicalKey: 'G' } },
        { entryId: '2', songId: 'tag@64', overrides: { musicalKey: 'A' }, asProgram: true },
      ]);
      const [first, second] = sync([song('tag@0', 'Tag', 0), song('ende@64', 'Ende', 64)]).setlists[0].entries;
      expect(first).toMatchObject({ songId: 'tag@0', overrides: { musicalKey: 'G' } });
      expect(second).toMatchObject({ songId: 'ende@64', overrides: { musicalKey: 'A' }, asProgram: true });
    });

    it('CSV-Titel weicht vom Live-Titel ab: Umbenennen klappt trotzdem', () => {
      const dataDir = tempDir();
      writeFileSync(join(dataDir, 'ablauf.csv'), '"Titel";"Tonart"\n"01_Intro";""\n"Oh Holy Night";"G"');
      const files = findAblaufCsvFiles([dataDir]);
      const first = syncAblaufSetlists(files, [songs[0], song('o-holy-night@64', 'O Holy Night', 64)], [], '');
      const second = syncAblaufSetlists(files, [songs[0], song('stille-nacht@64', 'Stille Nacht', 64)], first.setlists, '');
      expect(second.setlists[0].entries[1]).toMatchObject({ songId: 'stille-nacht@64', overrides: { musicalKey: 'G' } });
    });

    it('anderes Live-Set: Ablauf bleibt unberührt; einzelner fehlender Song behält seine Angaben', () => {
      const before = [songs[0], songs[1], song('c@128', 'C', 128)];
      const entries = before.map((s, i) => ({ entryId: String(i), songId: s.id, overrides: { notes: s.title } }));
      const sync = synced(before, entries);
      expect(sync([song('demo@0', 'Demo', 0), song('x@500', 'X', 500)]).changed).toEqual([]);
      expect(sync([songs[0], songs[1]]).setlists[0].entries).toEqual(entries);
    });

    it('Section-Notizen: Großschreibung, alte Reste und unvollständige Sections', () => {
      const s = (...names: string[]) => withSections(song('a@0', 'A', 0), ...names.map((n, i): [string, number] => [n, i * 8]));
      const run = (names: string[], notes: Record<string, string>) => {
        const sync = synced([s('verse', 'Solo')], [{ entryId: '1', songId: 'a@0', sectionNotes: notes }]);
        return sync([s(...names)]).setlists[0].entries[0].sectionNotes;
      };
      expect(run(['Verse', 'Solo'], { 'verse#1': 'x' })).toEqual({ 'Verse#1': 'x' });
      expect(run(['Gebet', 'Solo'], { 'verse#1': 'leise', 'Gebet#1': 'alt' })).toEqual({ 'Gebet#1': 'leise' });
      const sync = synced([s('verse', 'Solo')], [{ entryId: '1', songId: 'a@0', sectionNotes: { 'Solo#1': 'x' } }]);
      expect(sync([s('verse')], false).changed).toEqual([]);
    });

    it('von außen bearbeitete CSV: schon richtige Section-Namen bleiben', () => {
      const dataDir = tempDir();
      const path = join(dataDir, 'ablauf.csv');
      const s = (...names: string[]) => withSections(song('a@0', 'A', 0), ...names.map((n, i): [string, number] => [n, i * 8]));
      writeFileSync(path, '"Titel";"Sections"\n"A";""');
      const first = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), [s('Verse', 'Verse', 'Chorus')], [], '');
      writeFileSync(path, '"Titel";"Sections"\n"A";"Chorus: laut"');
      const second = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), [s('Verse', 'Chorus', 'Chorus')], first.setlists, '');
      expect(second.setlists[0].entries[0].sectionNotes).toEqual({ 'Chorus#1': 'laut' });
    });

    it('Zurückschreiben fehlgeschlagen: späterer neuer Song verliert das Umbenannte nicht', () => {
      const { dataDir, first } = start();
      const fresh = song('07-2-fürbitte@40', '07.2. Fürbitte', 40);
      const files = findAblaufCsvFiles([dataDir]);
      const second = syncAblaufSetlists(files, [songs[0], fresh, songs[1]], first.setlists, 'default');
      const third = syncAblaufSetlists(files, [songs[0], fresh, songs[1], song('neu@90', 'Neu', 90)], second.setlists, 'default');
      expect(third.changed[0].writeBack).toBe(true);
      expect(third.setlists[1].entries.map((entry) => entry.songId)).toEqual(['intro@0', fresh.id, 'outro@64', 'neu@90']);
      expect(third.setlists[1].entries[1].overrides?.musicalKey).toBe('H-Dur');
    });

    it('verschobene oder kurz fehlende Sections: Notizen bleiben, wo sie sind', () => {
      const { dataDir, first } = start();
      const notes = first.setlists[1].entries[1].sectionNotes;
      const files = findAblaufCsvFiles([dataDir]);
      const moved = [songs[0], withSections(old, ['Aufruf', 4], ['Aufruf', 12], ['Tag', 20]), songs[1]];
      expect(syncAblaufSetlists(files, moved, first.setlists, 'default').setlists[1].entries[1].sectionNotes).toEqual(notes);
      const empty = [songs[0], { ...old, sections: [] }, songs[1]];
      expect(syncAblaufSetlists(files, empty, first.setlists, 'default').changed).toEqual([]);
    });
  });

  it('ohne Songs aus Live passiert nichts (später erneut)', () => {
    const dataDir = tempDir();
    writeFileSync(join(dataDir, 'ablauf.csv'), CSV);
    const result = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), [], [defaultSetlist], 'default');
    expect(result.changed).toEqual([]);
    expect(result.setlists).toEqual([defaultSetlist]);
  });
});

describe('Ablauf-CSV zurückschreiben', () => {
  function importOnce(dataDir: string) {
    const result = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), songs, [defaultSetlist], 'default');
    return result.setlists[1];
  }

  it('schreibt Änderungen zurück, sichert das Original einmal, liest die eigene Datei nicht neu ein', () => {
    const dataDir = tempDir();
    const path = join(dataDir, 'ablauf.csv');
    writeFileSync(path, CSV);
    const imported = importOnce(dataDir);
    const backedUp = new Set<string>();

    const edited: Setlist = {
      ...imported,
      entries: imported.entries.map((entry) =>
        entry.kind !== 'program' && entry.songId === 'intro@0'
          ? { ...entry, overrides: { ...entry.overrides, notes: 'neu aus der App' }, sectionNotes: { 'Intro#1': 'leise' } }
          : entry,
      ),
    };
    const first = writeAblaufCsv(dataDir, edited, songs, backedUp);
    expect(first.status).toBe('written');
    const written = readFileSync(path, 'utf8');
    expect(written).toContain('neu aus der App');
    expect(written).toContain('Intro: leise');

    // Original liegt unverändert im Backup-Ordner (nicht als Ablauf erkannt)
    const backups = readdirSync(join(dataDir, 'csv-backup'));
    expect(backups).toHaveLength(1);
    expect(readFileSync(join(dataDir, 'csv-backup', backups[0]), 'utf8')).toBe(CSV);
    expect(findAblaufCsvFiles(ablaufSearchDirs(dataDir)).map((file) => file.file)).toEqual(['ablauf.csv']);

    // Mit aktualisiertem Hash: kein Neuimport der eigenen Änderung
    const synced: Setlist = { ...edited, source: { ...edited.source!, hash: first.status === 'written' ? first.hash : '' } };
    const sync = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), songs, [defaultSetlist, synced], synced.id);
    expect(sync.changed).toEqual([]);

    // Zweites Schreiben: kein weiteres Backup
    const again = writeAblaufCsv(
      dataDir,
      { ...synced, name: 'egal', entries: synced.entries.slice(0, 2) },
      songs,
      backedUp,
    );
    expect(again.status).toBe('written');
    expect(readdirSync(join(dataDir, 'csv-backup'))).toHaveLength(1);
  });

  it('von außen geänderte Datei wird nicht überschrieben', () => {
    const dataDir = tempDir();
    const path = join(dataDir, 'ablauf.csv');
    writeFileSync(path, CSV);
    const imported = importOnce(dataDir);
    writeFileSync(path, `${CSV}\n"02_Outro";"";"";"extern";"";"";""`);

    const result = writeAblaufCsv(dataDir, imported, songs, new Set());
    expect(result.status).toBe('conflict');
    expect(readFileSync(path, 'utf8')).toContain('extern');
    expect(existsSync(join(dataDir, 'csv-backup'))).toBe(false);
  });

  it('ohne Quelle oder Datei passiert nichts', () => {
    const dataDir = tempDir();
    expect(writeAblaufCsv(dataDir, defaultSetlist, songs, new Set()).status).toBe('missing');
  });
});
