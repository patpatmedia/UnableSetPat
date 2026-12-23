/**
 * Automatischer Ablauf-Import: Liegt im Datenordner (oder im Live-Projekt-
 * ordner darüber) eine CSV namens `ablauf*.csv` mit Spalte „Titel", wird sie
 * ohne Import-Dialog zur Setlist. Unbekannte Titel werden – wie beim
 * manuellen Import ohne Entscheidung – markierte Programmpunkte.
 *
 * Beide Richtungen: Änderungen in der App schreibt der Host in die CSV zurück
 * (`writeAblaufCsv`, Original vorher nach `csv-backup/`). Ändert jemand die
 * Datei von außen (anderer Inhalt als zuletzt gelesen/geschrieben), gewinnt
 * die CSV und die Setlist wird neu gebaut.
 */

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { songIdFor } from '@unableset/bridge';
import {
  parseCsvLine,
  parseSetlistRowsFromCsv,
  setlistFromCsv,
  setlistToAblaufCsv,
  type Setlist,
  sectionNoteKey,
  type SetlistEntry,
  type Song,
} from '@unableset/shared';

const ABLAUF_FILE = /^ablauf.*\.csv$/i;
/** Kopfzeile muss eine Titel-Spalte haben (der Parser nähme sonst Spalte 1). */
const TITLE_HEADER = /^(titel|title|songtitel|song)$/i;

function hasTitleHeader(csv: string): boolean {
  const header = csv.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? '';
  return parseCsvLine(header).some((cell) => TITLE_HEADER.test(cell.trim()));
}

export interface AblaufCsvFile {
  path: string;
  /** Dateiname — Schlüssel der Setlist (`ablauf:<name>`). */
  file: string;
  csv: string;
  hash: string;
}

/** Ordner, in denen gesucht wird: Datenordner und der Projektordner darüber. */
export function ablaufSearchDirs(dataDir: string): string[] {
  const parent = dirname(dataDir);
  const hasLiveSet = (() => {
    try {
      return readdirSync(parent).some((name) => name.toLowerCase().endsWith('.als'));
    } catch {
      return false;
    }
  })();
  return hasLiveSet && parent !== dataDir ? [dataDir, parent] : [dataDir];
}

export function findAblaufCsvFiles(dirs: string[]): AblaufCsvFile[] {
  const files: AblaufCsvFile[] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names.sort()) {
      if (!ABLAUF_FILE.test(name) || seen.has(name.toLowerCase())) continue;
      const path = join(dir, name);
      try {
        if (!statSync(path).isFile()) continue;
        const csv = readFileSync(path, 'utf8');
        // Nur Dateien mit Titel-Spalte und mindestens einer Zeile
        if (!hasTitleHeader(csv) || parseSetlistRowsFromCsv(csv).length === 0) continue;
        seen.add(name.toLowerCase());
        files.push({ path, file: name, csv, hash: createHash('sha1').update(csv).digest('hex') });
      } catch {
        // unlesbar → überspringen, beim nächsten Scan erneut versuchen
      }
    }
  }
  return files;
}

/** `ablauf-heiligabend-2026.csv` → „Ablauf Heiligabend 2026". */
export function ablaufSetlistName(file: string): string {
  const stem = basename(file).replace(/\.csv$/i, '');
  const words = stem.split(/[-_\s]+/).filter(Boolean);
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ') || 'Ablauf';
}

export function ablaufSetlistId(file: string): string {
  return `ablauf:${file.toLowerCase()}`;
}

export interface AblaufSyncResult {
  setlists: Setlist[];
  activeSetlistId: string;
  /** Neu angelegte oder neu importierte Setlists (für Log/Persistenz). */
  changed: {
    setlist: Setlist;
    unmatched: string[];
    reimported: boolean;
    /** Neu in Live angelegte Songs, die nicht in der CSV stehen und eingefügt wurden. */
    added: string[];
    /** In Live umbenannte Songs, deren Einträge mitgewandert sind. */
    renamed: string[];
    /** Titel oder Section-Namen haben sich geändert: CSV zurückschreiben. */
    writeBack: boolean;
  }[];
}

function sameIds(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

type SectionSnapshot = NonNullable<NonNullable<Setlist['source']>['sections']>;

/**
 * Umbenannte Songs: Die alte ID ist weg, an derselben Stelle im Arrangement
 * steht ein neuer Song. Schlüssel = alte ID.
 */
export function findRenamedSongs(knownSongIds: string[], songs: Song[]): Map<string, Song> {
  const known = new Set(knownSongIds);
  const current = new Set(songs.map((song) => song.id));
  const renamed = new Map<string, Song>();
  for (const id of knownSongIds) {
    if (current.has(id)) continue;
    const beat = Number(id.slice(id.lastIndexOf('@') + 1));
    const song = songs.find((candidate) => candidate.startBeat === beat && !known.has(candidate.id));
    if (song) renamed.set(id, song);
  }
  return renamed;
}

/**
 * Sections-Stand für den nächsten Abgleich. Beim Verbinden kommen die Songs
 * kurz ohne Section-Clips an — dann den alten Stand behalten.
 */
function snapshotSections(songs: Song[], before: SectionSnapshot, renamed: Map<string, Song>): SectionSnapshot {
  const oldIdOf = new Map([...renamed].map(([oldId, song]) => [song.id, oldId]));
  const snapshot: SectionSnapshot = {};
  for (const song of songs) {
    const previous = before[song.id] ?? before[oldIdOf.get(song.id) ?? ''];
    if (song.sections.length > 0) {
      snapshot[song.id] = song.sections.map((section) => [section.name, section.startBeat - song.startBeat]);
    } else if (previous) snapshot[song.id] = previous;
  }
  return snapshot;
}

/**
 * Section-Notizen auf umbenannte Sections umhängen. Nur wenn alle Sections noch
 * an derselben Stelle liegen — sonst wäre nicht sicher, welche welche ist.
 */
function moveSectionNotes(
  notes: Record<string, string>,
  before: [name: string, offsetBeats: number][] | undefined,
  song: Song,
): Record<string, string> {
  if (!before || before.length !== song.sections.length) return notes;
  if (before.some(([, offset], i) => offset !== song.sections[i].startBeat - song.startBeat)) return notes;
  const old = { sections: before.map(([name], i) => ({ id: String(i), name, startBeat: 0, lengthBeats: 0 })) };
  const newKeys = new Map(
    old.sections.map((section, i) => [
      sectionNoteKey(old, section).toLowerCase(),
      sectionNoteKey(song, song.sections[i]),
    ]),
  );
  return Object.fromEntries(
    Object.entries(notes).map(([key, text]) => {
      const next = newKeys.get(key.toLowerCase());
      return [next && next.toLowerCase() !== key.toLowerCase() ? next : key, text];
    }),
  );
}

/**
 * Songs, die seit dem letzten Abgleich in Live dazugekommen sind und in der
 * CSV fehlen, hinter den Eintrag ihres Arrangement-Vorgängers einfügen.
 */
export function insertNewSongs(
  entries: SetlistEntry[],
  songs: Song[],
  knownSongIds: ReadonlySet<string>,
): { entries: SetlistEntry[]; added: Song[] } {
  const referenced = new Set(entries.flatMap((entry) => (entry.songId ? [entry.songId] : [])));
  const fresh = songs
    .filter((song) => !referenced.has(song.id) && !knownSongIds.has(song.id))
    .sort((a, b) => a.startBeat - b.startBeat);
  if (fresh.length === 0) return { entries, added: [] };
  const startOf = new Map(songs.map((song) => [song.id, song.startBeat]));
  const result = [...entries];
  for (const song of fresh) {
    // Letzter Eintrag, dessen Song im Arrangement davor liegt
    let insertAt = 0;
    let best = -Infinity;
    result.forEach((entry, index) => {
      const start = entry.songId ? startOf.get(entry.songId) : undefined;
      if (start !== undefined && start < song.startBeat && start >= best) {
        best = start;
        insertAt = index + 1;
      }
    });
    // Programmpunkte hinter dem Vorgänger (z. B. „Danach") gehören zu ihm
    while (insertAt > 0 && result[insertAt]?.kind === 'program') insertAt += 1;
    result.splice(insertAt, 0, { entryId: `live-${song.id}`, songId: song.id });
  }
  return { entries: result, added: fresh };
}

/**
 * Gleicht die gefundenen CSVs mit den Setlists ab. Rein funktional, damit
 * testbar; Persistieren und Broadcasten übernimmt der Host.
 */
export function syncAblaufSetlists(
  files: AblaufCsvFile[],
  songs: Song[],
  setlists: Setlist[],
  activeSetlistId: string,
): AblaufSyncResult {
  // Ohne Songs aus Live kann nichts zugeordnet werden — später erneut
  if (songs.length === 0) return { setlists, activeSetlistId, changed: [] };
  let nextSetlists = setlists;
  let nextActive = activeSetlistId;
  const changed: AblaufSyncResult['changed'] = [];

  const songIds = songs.map((song) => song.id);
  for (const file of files) {
    const id = ablaufSetlistId(file.file);
    const existing = nextSetlists.find((setlist) => setlist.id === id);
    const known = existing?.source?.songIds;
    const sectionsBefore = existing?.source?.sections ?? {};
    const renamed = findRenamedSongs(known ?? [], songs);
    const sections = snapshotSections(songs, sectionsBefore, renamed);
    // Gleiche Datei und gleiche Songs in Live: App-Änderungen bleiben.
    // Sonst aus der CSV neu bauen (App-Änderungen stehen per Zurückschreiben
    // ohnehin in der CSV) — auch einmalig für ältere Setlists ohne Song-Stand.
    const upToDate = existing?.source?.hash === file.hash && known !== undefined && sameIds(known, songIds);
    if (upToDate && JSON.stringify(sections) === JSON.stringify(sectionsBefore)) continue;
    let unmatched: string[] = [];
    let added: Song[] = [];
    let entries: SetlistEntry[];
    if (upToDate) {
      entries = existing.entries; // nur Sections geändert
    } else {
      const result = setlistFromCsv(file.csv, songs, {}, (title) =>
        [...renamed].find(([oldId, song]) => songIdFor(title, song.startBeat) === oldId)?.[1].id,
      );
      if (result.entries.length === 0) continue;
      ({ entries, unmatched } = result);
      // Neue Songs aus Live nur bei einer bestehenden Setlist ergänzen (beim
      // ersten Import gilt die CSV allein). Umbenannte sind keine neuen.
      if (existing) {
        const notNew = new Set([...(known ?? []), ...[...renamed.values()].map((song) => song.id)]);
        ({ entries, added } = insertNewSongs(entries, songs, notNew));
      }
    }
    const oldIdOf = new Map([...renamed].map(([oldId, song]) => [song.id, oldId]));
    let notesMoved = false;
    entries = entries.map((entry) => {
      if (entry.kind === 'program' || !entry.sectionNotes) return entry;
      const song = songs.find((candidate) => candidate.id === entry.songId);
      if (!song) return entry;
      const before = sectionsBefore[song.id] ?? sectionsBefore[oldIdOf.get(song.id) ?? ''];
      const sectionNotes = moveSectionNotes(entry.sectionNotes, before, song);
      if (JSON.stringify(sectionNotes) === JSON.stringify(entry.sectionNotes)) return entry;
      notesMoved = true;
      return { ...entry, sectionNotes };
    });
    const setlist: Setlist = {
      ...(upToDate ? existing : {}),
      id,
      name: existing?.name ?? ablaufSetlistName(file.file),
      entries,
      source: { file: file.file, hash: file.hash, songIds, sections },
    };
    if (existing) {
      nextSetlists = nextSetlists.map((candidate) => (candidate.id === id ? setlist : candidate));
    } else {
      nextSetlists = [...nextSetlists, setlist];
      // Erste Übernahme: aktivieren, solange nur die Standard-Liste aktiv ist
      if (nextActive === 'default') nextActive = id;
    }
    changed.push({
      setlist,
      unmatched,
      reimported: existing !== undefined && !upToDate,
      added: added.map((song) => song.title),
      renamed: [...renamed.values()].map((song) => song.title),
      writeBack: added.length > 0 || renamed.size > 0 || notesMoved,
    });
  }
  return { setlists: nextSetlists, activeSetlistId: nextActive, changed };
}

function hashOf(text: string): string {
  return createHash('sha1').update(text).digest('hex');
}

function timestamp(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

export type AblaufWriteResult =
  | { status: 'written'; path: string; hash: string; backup?: string }
  | { status: 'unchanged'; path: string; hash: string }
  /** Datei wurde von außen geändert und noch nicht eingelesen — nicht überschreiben. */
  | { status: 'conflict'; path: string }
  | { status: 'missing' };

/**
 * Setlist mit `source` zurück in ihre Ablauf-CSV schreiben. Vor dem ersten
 * Überschreiben pro Datei und Host-Lauf wird das Original nach
 * `<dataDir>/csv-backup/<name>.<Zeitstempel>.csv` kopiert (Unterordner, damit
 * die Kopie nicht selbst als Ablauf eingelesen wird).
 */
export function writeAblaufCsv(
  dataDir: string,
  setlist: Setlist,
  songs: Song[],
  backedUp: Set<string>,
): AblaufWriteResult {
  const source = setlist.source;
  if (!source) return { status: 'missing' };
  const file = findAblaufCsvFiles(ablaufSearchDirs(dataDir)).find((candidate) => candidate.file === source.file);
  if (!file) return { status: 'missing' };
  if (file.hash !== source.hash) return { status: 'conflict', path: file.path };

  const csv = setlistToAblaufCsv(setlist, songs);
  const hash = hashOf(csv);
  if (hash === file.hash) return { status: 'unchanged', path: file.path, hash };

  let backup: string | undefined;
  if (!backedUp.has(file.path)) {
    const backupDir = join(dataDir, 'csv-backup');
    mkdirSync(backupDir, { recursive: true });
    backup = join(backupDir, `${file.file.replace(/\.csv$/i, '')}.${timestamp()}.csv`);
    copyFileSync(file.path, backup);
    backedUp.add(file.path);
  }
  // Atomar: erst tmp (passt nicht auf ablauf*.csv), dann umbenennen
  const tmp = join(dirname(file.path), `.${file.file}.tmp`);
  writeFileSync(tmp, csv, 'utf8');
  renameSync(tmp, file.path);
  return { status: 'written', path: file.path, hash, ...(backup ? { backup } : {}) };
}
