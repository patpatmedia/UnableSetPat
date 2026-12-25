/**
 * Setlist → Ablauf-CSV (Gegenstück zum Import in csvImport.ts). Damit
 * schreibt der Host Änderungen aus der App in die Ablauf-CSV zurück.
 *
 * Format: `Programm;Titel;Tonart;Ending;Notizen;Danach;Sheet;Stop;Sections;Als Programm`.
 * - Songzeile: `Titel` = Live-Locator-Titel, Felder = Setlist-Overrides.
 * - Programmpunkt: eigene Zeile mit `Programm` = Titel, `Notizen`, ohne Titel.
 *   Weil Programmpunkte ausdrücklich dastehen, legt `Danach` beim erneuten
 *   Import keinen zweiten an (und die Stop-Spalte verhindert abgeleitete Stopps).
 * - `Als Programm`: „ja", wenn der Song als Programmpunkt angezeigt wird.
 * - `Sections`: `Intro: nur Klavier | Chorus#2: leise`.
 * - `Danach` = „-": ausdrücklich kein Danach (statt des folgenden Programmpunkts).
 *
 * Felder, die es in der CSV nicht gibt (Farbe, Tags, Beschreibung, OSC …),
 * bleiben nur in der Setlist.
 */

import { AFTERWARDS_NONE_CELL, formatSectionNotesCell } from './csvImport.js';
import { isProgramEntry, type Setlist, type Song } from './types.js';

export const ABLAUF_CSV_HEADER = [
  'Programm',
  'Titel',
  'Tonart',
  'Ending',
  'Notizen',
  'Danach',
  'Sheet',
  'Stop',
  'Sections',
  'Als Programm',
] as const;

function cell(value: string | undefined): string {
  return `"${(value ?? '').replace(/"/g, '""')}"`;
}

export function setlistToAblaufCsv(setlist: Setlist, songs: Song[]): string {
  const byId = new Map(songs.map((song) => [song.id, song]));
  const lines = [ABLAUF_CSV_HEADER.map(cell).join(';')];

  for (const entry of setlist.entries) {
    if (isProgramEntry(entry)) {
      lines.push(
        [entry.title || 'Programmpunkt', '', '', '', entry.notes, '', '', '', '', ''].map(cell).join(';'),
      );
      continue;
    }
    const song = byId.get(entry.songId);
    // Song fehlt in Live: Titel aus der ID, damit alle Angaben erhalten bleiben und
    // der Import ihn wiederfindet, wenn er zurückkommt
    const title = song?.title ?? entry.songId.replace(/@[^@]*$/, '');
    const o = entry.overrides ?? {};
    const stop = o.stopAfter === true ? 'ja' : o.stopAfter === false ? 'nein' : '';
    lines.push(
      [
        '',
        title,
        o.musicalKey,
        o.ending,
        o.notes,
        o.afterwards === '' ? AFTERWARDS_NONE_CELL : o.afterwards,
        o.sheet,
        stop,
        formatSectionNotesCell(entry.sectionNotes),
        entry.asProgram ? 'ja' : '',
      ]
        .map(cell)
        .join(';'),
    );
  }
  return `${lines.join('\n')}\n`;
}
