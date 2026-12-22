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

  it('schreibt Akkorde nach Ableton; danach gewinnt die Akkord-Spur', async () => {
    const bridge = new FakeBridge();
    app = createHostApp({ bridge, serverVersion: 'test', sheetsDir: await makeDir() });
    await app.ready;
    await new Promise<void>((resolve) => app!.httpServer.listen(0, resolve));
    const port = (app.httpServer.address() as AddressInfo).port;
    // Song „Neonlicht" mit Section „Intro" ab Beat 0
    bridge.cuePoints = [
      { name: 'Neonlicht', timeBeats: 0, index: 0 },
      { name: '>Intro', timeBeats: 0, index: 1 },
      { name: 'Ende', timeBeats: 32, index: 2 },
    ];
    await bridge.refreshCuePoints();

    const exported = await fetch(`http://127.0.0.1:${port}/api/chords/export-to-live`, { method: 'POST' });
    const result = (await exported.json()) as { written: number; songs: string[] };
    expect(result.written).toBe(1);
    expect(result.songs).toEqual(['Neonlicht']);
    expect(bridge.actions).toContain('writeChordClips:1');

    // Zweiter Lauf: Song hat schon Clips → nichts zu tun
    const again = (await (await fetch(`http://127.0.0.1:${port}/api/chords/export-to-live`, { method: 'POST' })).json()) as {
      written: number;
    };
    expect(again.written).toBe(0);

    const charts = (await (await fetch(`http://127.0.0.1:${port}/api/chords`)).json()) as {
      files: { file: string; chart: { songId?: string } }[];
    };
    expect(charts.files[0].file).toMatch(/^live:/);
    expect(charts.files[0].chart.songId).toBeDefined();
  });

  it('liest die Akkord-Spur im Stopp von selbst neu, beim Abspielen nur auf Knopfdruck', async () => {
    const bridge = new FakeBridge();
    bridge.cuePoints = [
      { name: 'Neonlicht', timeBeats: 0, index: 0 },
      { name: 'Ende', timeBeats: 32, index: 1 },
    ];
    app = createHostApp({ bridge, serverVersion: 'test', chordsPollMs: 10 });
    await app.ready;
    await new Promise<void>((resolve) => app!.httpServer.listen(0, resolve));
    const url = `http://127.0.0.1:${(app.httpServer.address() as AddressInfo).port}/api/chords`;
    await bridge.refreshCuePoints();
    let notified = 0;
    app.store.on('broadcast', (message) => {
      if (message.type === 'chords') notified += 1;
    });
    const wait = () => new Promise((resolve) => setTimeout(resolve, 80));

    bridge.chordClips = [{ name: 'Am', timeBeats: 0, lengthBeats: 4 }];
    await wait();
    expect(notified).toBe(1); // nur bei echter Änderung, nicht bei jedem Lesen
    expect(await (await fetch(url)).text()).toContain('"Am"');

    bridge.transport.isPlaying = true;
    bridge.chordClips = [{ name: 'F', timeBeats: 0, lengthBeats: 4 }];
    await wait();
    expect(notified).toBe(1);

    const response = await fetch(`${url}/refresh`, { method: 'POST' });
    expect(await response.json()).toEqual({ clips: 1 });
    expect(notified).toBe(2);
    expect(await (await fetch(url)).text()).toContain('"F"');
  });

  it('bündelt Fader-Bewegungen und schickt nur die bewegten Spuren', async () => {
    const bridge = new FakeBridge();
    bridge.tracks = [0, 1].map((index) => ({ index, name: `${index + 1} Pad`, volume: 0, mute: false, solo: false }));
    app = createHostApp({ bridge, serverVersion: 'test', chordsPollMs: 0 });
    await app.ready;
    await bridge.refreshTracks();
    const sent: unknown[] = [];
    app.store.on('broadcast', (message) => message.type === 'trackVolumes' && sent.push(message.volumes));
    for (let i = 1; i <= 50; i++) bridge.emit('trackVolume', 1, i / 100);
    bridge.emit('trackVolume', 0, 0); // unverändert
    bridge.emit('trackVolume', 7, 0.5); // unbekannte Spur
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(sent).toEqual([[{ index: 1, volume: 0.5 }]]);
    expect(app.store.getSnapshot().tracks.map((track) => track.volume)).toEqual([0, 0.5]);
  });

  it('übernimmt umbenannte Spuren, Lautstärke und Mute bleiben', async () => {
    const bridge = new FakeBridge();
    bridge.tracks = [{ index: 0, name: '1 Pad', volume: 0.5, mute: true, solo: false }];
    app = createHostApp({ bridge, serverVersion: 'test', chordsPollMs: 0 });
    await app.ready;
    await bridge.refreshTracks();
    bridge.emit('trackNames', ['1 Orgel']);
    expect(app.store.getSnapshot().tracks).toEqual([{ index: 0, name: '1 Orgel', volume: 0.5, mute: true, solo: false }]);
    bridge.emit('trackNames', ['Neu', '1 Orgel']); // andere Anzahl: nicht raten
    expect(app.store.getSnapshot().tracks[0].name).toBe('1 Orgel');
  });
});
