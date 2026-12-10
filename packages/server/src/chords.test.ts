import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createHostApp, type HostApp } from './hostApp.js';
import { scanChordCharts } from './chords.js';
import { FakeBridge } from './testUtil.js';

const VALID = JSON.stringify({
  version: 1,
  song: 'Neonlicht',
  sections: [{ name: 'Intro', bars: 1, chords: [{ beat: 0, chord: 'Am' }] }],
});

describe('chord charts on the host', () => {
  let app: HostApp | null = null;
  let dir = '';

  afterEach(async () => {
    await app?.close();
    app = null;
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  async function makeDir(): Promise<string> {
    dir = await mkdtemp(join(tmpdir(), 'unableset-chords-'));
    const chords = join(dir, 'chords');
    await mkdir(chords);
    await writeFile(join(chords, 'neonlicht.chords.json'), VALID);
    await writeFile(join(chords, 'kaputt.chords.json'), '{ nope');
    await writeFile(join(chords, 'falsch.chords.json'), JSON.stringify({ song: 'X', sections: [] }));
    await writeFile(join(chords, 'notes.json'), VALID);
    await writeFile(join(chords, '.hidden.chords.json'), VALID);
    return dir;
  }

  it('reads valid files and reports invalid ones', async () => {
    const scan = await scanChordCharts(join(await makeDir(), 'chords'));
    expect(scan.files.map((f) => f.file)).toEqual(['neonlicht.chords.json']);
    expect(scan.files[0].chart.sections[0].lengthBeats).toBe(4);
    expect(scan.invalid.map((f) => f.file).sort()).toEqual(['falsch.chords.json', 'kaputt.chords.json']);
    expect(scan.invalid.every((f) => f.errors.length > 0)).toBe(true);
    expect(await scanChordCharts(join(dir, 'missing'))).toEqual({ files: [], invalid: [] });
  });

  it('serves them under /api/chords', async () => {
    app = createHostApp({ bridge: new FakeBridge(), serverVersion: 'test', sheetsDir: await makeDir() });
    await app.ready;
    await new Promise<void>((resolve) => app!.httpServer.listen(0, resolve));
    const port = (app.httpServer.address() as AddressInfo).port;
    const response = await fetch(`http://127.0.0.1:${port}/api/chords`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { files: { file: string }[]; invalid: { file: string }[] };
    expect(body.files.map((f) => f.file)).toEqual(['neonlicht.chords.json']);
    expect(body.invalid).toHaveLength(2);
  });
});
