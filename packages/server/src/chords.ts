/**
 * Chord charts: `<sheets-dir>/chords/<song-slug>.chords.json`, one file per
 * song (schema and validation in `@unableset/shared`, `parseChordChart`).
 * Read on request (`GET /api/chords`) — the files are small, and reading
 * on demand means a freshly copied file shows up without a restart.
 */

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isChordFileName, parseChordChart, type ChordChartFile } from '@unableset/shared';

export const CHORDS_SUBDIR = 'chords';

export interface InvalidChordFile {
  file: string;
  errors: string[];
}

export interface ChordScan {
  files: ChordChartFile[];
  invalid: InvalidChordFile[];
}

/** Reads and validates every chord file in `dir`. A missing folder is just empty. */
export async function scanChordCharts(dir: string): Promise<ChordScan> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return { files: [], invalid: [] };
  }
  const files: ChordChartFile[] = [];
  const invalid: InvalidChordFile[] = [];
  for (const name of names.filter(isChordFileName).sort()) {
    let json: unknown;
    try {
      json = JSON.parse(await readFile(join(dir, name), 'utf8'));
    } catch (error) {
      invalid.push({ file: name, errors: [`Not readable as JSON: ${error instanceof Error ? error.message : String(error)}`] });
      continue;
    }
    const result = parseChordChart(json);
    if (result.ok) files.push({ file: name, chart: result.chart });
    else invalid.push({ file: name, errors: result.errors });
  }
  return { files, invalid };
}
