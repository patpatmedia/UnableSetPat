import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { SavedSet, SetXmlScanner, activeChain, readSavedTracks, type SavedTrack } from './rackChains.js';
import { createHostApp } from './hostApp.js';
import { FakeBridge } from './testUtil.js';

const name = (value: string) => `<Name>\n<EffectiveName Value="${value}" />\n<UserName Value="" />\n</Name>\n`;
const range = (min: number, max: number) =>
  `<BranchSelectorRange>\n<Min Value="${min}" />\n<Max Value="${max}" />\n<CrossfadeMin Value="${min}" />\n<CrossfadeMax Value="${max}" />\n</BranchSelectorRange>\n`;
const branch = (kind: string, title: string, min: number, max: number, devices = '') =>
  `<${kind}Branch Id="0">\n${name(title)}<DeviceChain><Devices>${devices}</Devices></DeviceChain>\n${range(min, max)}<ZoneSettings><KeyRange><Min Value="5" /><Max Value="99" /></KeyRange></ZoneSettings></${kind}Branch>\n`;
const rack = (kind: string, branches: string) =>
  `<${kind}GroupDevice Id="1">\n<Branches>${branches}</Branches><ReturnBranches><ReturnBranch Id="7">${name('Rtn')}${range(0, 127)}</ReturnBranch></ReturnBranches></${kind}GroupDevice>\n`;
const track = (kind: string, title: string, devices = '') =>
  `<${kind}Track Id="3">\n${name(title)}<Devices>${devices}</Devices></${kind}Track>\n`;

const effects = rack('AudioEffect', branch('AudioEffect', 'Hall', 0, 0) + branch('AudioEffect', 'Echo', 1, 1));
const setXml = (padMax = 0) =>
  `<?xml version="1.0"?><Ableton><LiveSet><Tracks>${track('Group', 'Gruppe')}${track(
    'Midi',
    '1 KEYS &amp; Fl&#xE4;chen',
    effects +
      rack('Instrument', branch('Instrument', 'Pad', 0, padMax, effects) + branch('Instrument', 'Strings &lt;3', padMax + 1, 9)),
  )}${track('Audio', 'Click')}</Tracks><Scenes>${track('Midi', 'nicht mehr lesen')}</Scenes></LiveSet></Ableton>`;

const expected: SavedTrack[] = [
  { name: 'Gruppe', zones: [] },
  { name: '1 KEYS & Flächen', zones: [{ name: 'Pad', min: 0, max: 0 }, { name: 'Strings <3', min: 1, max: 9 }] },
  { name: 'Click', zones: [] },
];

describe('SetXmlScanner', () => {
  it.each([1, 7, 100, 1e6])('liest Spuren und Chain-Bereiche, auch in Stücken zu %i Zeichen', (size) => {
    const scanner = new SetXmlScanner();
    const xml = setXml();
    for (let i = 0; i < xml.length; i += size) scanner.write(xml.slice(i, i + size));
    expect(scanner.tracks).toEqual(expected);
  });
});

describe('activeChain', () => {
  const live = (value: number) => ({ value, names: ['Pad', 'Strings'] });

  it('nimmt die Chain, in deren Bereich der Wert liegt, mit dem Namen aus Live', () => {
    expect(activeChain(live(0), 1, '1 KEYS & Flächen', expected)).toEqual({ value: 0, name: 'Pad' });
    expect(activeChain(live(7), 1, '1 KEYS & Flächen', expected)).toEqual({ value: 7, name: 'Strings' });
    expect(activeChain(live(20), 1, '1 KEYS & Flächen', expected)).toEqual({ value: 20, name: '' });
  });

  it('findet eine verschobene Spur am Namen; unbekannt oder andere Chain-Zahl → nur der Wert', () => {
    expect(activeChain(live(0), 5, '1 KEYS & Flächen', expected)).toEqual({ value: 0, name: 'Pad' });
    expect(activeChain(live(0), 1, 'Neu', expected)).toEqual({ value: 0 });
    expect(activeChain({ value: 0, names: ['a', 'b', 'c'] }, 1, '1 KEYS & Flächen', expected)).toEqual({ value: 0 });
  });

  it('zeigt nichts, wenn alle Chains auf demselben Bereich liegen', () => {
    const layered: SavedTrack[] = [
      { name: 'Layer', zones: [{ name: 'Pad', min: 0, max: 0 }, { name: 'Strings', min: 0, max: 0 }] },
    ];
    expect(activeChain(live(0), 0, 'Layer', layered)).toBeUndefined();
    expect(activeChain(live(5), 0, 'Layer', layered)).toBeUndefined();
  });
});

describe('Set-Datei', () => {
  let dir = '';
  afterEach(async () => fs.rm(dir, { recursive: true, force: true }));

  async function writeSet(padMax?: number): Promise<string> {
    dir ||= await fs.mkdtemp(join(tmpdir(), 'unableset-als-'));
    await fs.mkdir(dir, { recursive: true });
    const path = join(dir, 'Set.als');
    await fs.writeFile(path, gzipSync(setXml(padMax)));
    return path;
  }

  it('liest das gepackte Set; kaputte oder fehlende Dateien werfen nur', async () => {
    const path = await writeSet();
    expect(await readSavedTracks(path)).toEqual(expected);
    await fs.writeFile(path, 'kein gzip');
    await expect(readSavedTracks(path)).rejects.toThrow();
    await expect(readSavedTracks(join(dir, 'fehlt.als'))).rejects.toThrow();
  });

  it('erneutes Laden übernimmt gespeicherte Änderungen; schlägt es fehl, bleibt der alte Stand', async () => {
    const path = await writeSet();
    const savedSet = new SavedSet(() => {}, () => {});
    await savedSet.load(path);
    expect(savedSet.tracks[1].zones[0].max).toBe(0);
    await writeSet(3);
    await savedSet.load(path);
    expect(savedSet.tracks[1].zones[0].max).toBe(3);
    await fs.rm(path);
    await savedSet.load(path);
    expect(savedSet.tracks[1].zones[0].max).toBe(3);
    await savedSet.load('');
    expect(savedSet.tracks).toEqual([]);
  });

  it('Host: Chain-Name hängt an der Spur und folgt dem Chain Selector', async () => {
    const path = await writeSet();
    const bridge = new FakeBridge();
    const app = createHostApp({ bridge, serverVersion: 'test' });
    try {
      const plain = { volume: 0.85, mute: false, solo: false };
      bridge.emit('tracks', [
        { index: 0, name: 'Gruppe', ...plain },
        { index: 1, name: '1 KEYS & Flächen', ...plain },
      ]);
      const chain = () => app.store.getSnapshot().tracks[1].chain;
      bridge.emit('trackChains', 0, -1, []);
      bridge.emit('trackChains', 1, 0, ['Pad', 'Strings']);
      expect(chain()).toEqual({ value: 0 });
      bridge.emit('songFile', path);
      await expect.poll(chain).toEqual({ value: 0, name: 'Pad' });

      const sent: unknown[] = [];
      app.store.on('broadcast', (message) => sent.push(message));
      bridge.emit('trackChains', 1, 2, ['Pad', 'Strings']);
      bridge.emit('trackChains', 1, 2, ['Pad', 'Strings']);
      expect(sent).toEqual([{ type: 'trackChain', index: 1, chain: { value: 2, name: 'Strings' } }]);
      bridge.emit('trackChains', 1, -1, []);
      expect(chain()).toBeUndefined();
    } finally {
      await app.close();
    }
  });
});
