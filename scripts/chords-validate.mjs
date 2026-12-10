/**
 * Validates chord chart files (`*.chords.json`) with the same validator the
 * host uses (`parseChordChart` from @unableset/shared).
 *
 *   pnpm chords:validate <file-or-folder> [more …]
 *
 * Folders are searched (not recursively) for `*.chords.json`. Prints errors
 * and warnings per file plus a short summary per valid file; exits with 1 if
 * any file is invalid. Needs a built shared package (the pnpm script builds it).
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const shared = await import(pathToFileURL(join(root, 'packages/shared/dist/index.js')).href);
const { parseChordChart, isChordFileName, chordFileSlug, CHORD_FILE_SUFFIX } = shared;

const args = process.argv.slice(2).filter((arg) => arg !== '--');
if (args.length === 0) {
  console.error('Usage: pnpm chords:validate <file-or-folder> [more …]');
  process.exit(2);
}

const files = [];
for (const arg of args) {
  let info;
  try {
    info = statSync(arg);
  } catch {
    console.error(`✗ ${arg}: not found`);
    process.exitCode = 1;
    continue;
  }
  if (info.isDirectory()) {
    const found = readdirSync(arg).filter((name) => name.endsWith(CHORD_FILE_SUFFIX)).sort();
    if (found.length === 0) console.warn(`! ${arg}: no *${CHORD_FILE_SUFFIX} files`);
    files.push(...found.map((name) => join(arg, name)));
  } else {
    files.push(arg);
  }
}

let valid = 0;
let invalid = 0;
for (const file of files) {
  const name = basename(file);
  const errors = [];
  const warnings = [];
  if (!isChordFileName(name)) {
    errors.push(`file name must look like <song-slug>${CHORD_FILE_SUFFIX} (lower case letters, digits, - _ .)`);
  }
  let json;
  try {
    json = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    errors.push(`not readable as JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  let chart;
  if (json !== undefined) {
    const result = parseChordChart(json);
    warnings.push(...result.warnings);
    if (result.ok) chart = result.chart;
    else errors.push(...result.errors);
  }
  if (chart && name !== `${chordFileSlug(chart.song)}${CHORD_FILE_SUFFIX}`) {
    warnings.push(`file name differs from the song slug (expected ${chordFileSlug(chart.song)}${CHORD_FILE_SUFFIX}); matching still works via "song"`);
  }

  if (errors.length > 0) {
    invalid += 1;
    console.log(`✗ ${file}`);
    for (const error of errors) console.log(`    error: ${error}`);
  } else {
    valid += 1;
    const bars = chart.sections.reduce((sum, s) => sum + s.lengthBeats, 0) / ((chart.timeSig[0] * 4) / chart.timeSig[1]);
    const chords = chart.sections.reduce((sum, s) => sum + s.chords.length, 0);
    console.log(
      `✓ ${file} — "${chart.song}", ${chart.timeSig.join('/')}, ${chart.sections.length} sections, ${bars} bars, ${chords} chords`,
    );
  }
  for (const warning of warnings) console.log(`    warning: ${warning}`);
}

console.log(`\n${valid} valid, ${invalid} invalid`);
if (invalid > 0) process.exitCode = 1;
