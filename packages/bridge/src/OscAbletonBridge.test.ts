/**
 * Integrationstest der OSC-Bridge gegen den AbletonOSC-Simulator
 * (echtes UDP auf localhost). Die Bridge läuft unverändert wie gegen ein
 * echtes Ableton Live.
 */

import { createSocket } from 'node:dgram';
import { afterEach, describe, expect, it } from 'vitest';
import { OscAbletonBridge, chordsTrackInsertIndex, isChordsTrackName } from './OscAbletonBridge.js';
import { AbletonOscSimulator } from './AbletonOscSimulator.js';
import type { CuePoint, BridgeStatus, TrackInfo } from '@unableset/shared';

async function freeUdpPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = createSocket('udp4');
    socket.once('error', reject);
    socket.bind(0, () => {
      const { port } = socket.address();
      socket.close(() => resolve(port));
    });
  });
}

describe('OscAbletonBridge (Integration, UDP localhost)', () => {
  let bridge: OscAbletonBridge | null = null;
  let simulator: AbletonOscSimulator | null = null;

  afterEach(async () => {
    await bridge?.disconnect();
    bridge = null;
    simulator?.close();
    simulator = null;
  });

  async function setup(): Promise<{ bridge: OscAbletonBridge; simulator: AbletonOscSimulator }> {
    const simPort = await freeUdpPort();
    const localPort = await freeUdpPort();
    simulator = new AbletonOscSimulator({
      port: simPort,
      tempo: 122.5,
      cuePoints: [
        ['Intro', 0],
        ['*Ignore me', 16],
        ['Main Song {mit Click}', 32],
        ['>Drop', 48],
        ['STOP', 96],
      ],
      songLengthBeats: 128,
      liveVersion: [12, 1],
      tracks: [
        { name: 'Click', volume: 0.85, mute: false, solo: false },
        { name: 'Playback', volume: 0.7, mute: true, solo: false },
      ],
    });
    await simulator.open();
    bridge = new OscAbletonBridge({
      remoteAddress: '127.0.0.1',
      remotePort: simPort,
      localPort,
      heartbeatMs: 200,
      heartbeatTimeoutMs: 400,
      requestTimeoutMs: 400,
    });
    return { bridge, simulator };
  }

  function waitFor<T>(run: (resolve: (value: T) => void) => void, timeoutMs = 3000): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('waitFor-Timeout')), timeoutMs);
      run((value) => {
        clearTimeout(timer);
        resolve(value);
      });
    });
  }

  function waitForConnected(bridge: OscAbletonBridge): Promise<void> {
    return waitFor<void>((resolve) => {
      if (bridge.getStatus().connected) return resolve();
      bridge.on('status', (status) => {
        if (status.connected) resolve();
      });
    });
  }

  it('ein Timeout beim Lesen der Akkord-Spur meldet einen Fehler statt leerer Akkorde', async () => {
    const { bridge, simulator } = await setup();
    simulator.sectionTracks = [{ name: 'Chords', clips: [['Am', 0], ['F', 4]] }];
    await bridge.connect();
    await waitForConnected(bridge);
    expect((await bridge.refreshChordClips()).map((clip) => clip.name)).toEqual(['Am', 'F']);

    const emitted: CuePoint[][] = [];
    bridge.on('chordClips', (clips) => emitted.push(clips));
    simulator.close();
    await expect(bridge.refreshChordClips()).rejects.toThrow(/Timeout/);
    expect(emitted).toEqual([]);
  });

  it('ein Timeout beim Lesen der Sections-Spur meldet keine leeren Sections (ein laufender Loop ginge sonst verloren)', async () => {
    const { bridge: current, simulator: sim } = await setup();
    await current.connect();
    await waitFor<BridgeStatus>((resolve) =>
      current.on('status', (status) => status.connected && resolve(status)),
    );
    let emitted = 0;
    current.on('sectionClips', () => (emitted += 1));
    sim.close();
    simulator = null;
    await new Promise((resolve) => setTimeout(resolve, 50));
    emitted = 0;
    await expect(current.refreshSectionClips()).rejects.toThrow('Timeout');
    expect(emitted).toBe(0);
  });

  it('liest Lyrics- und Sections-Clips über die AbletonOSC-Clip-Adressen, Quantisierung und Locator-Index', async () => {
    const simPort = await freeUdpPort();
    const localPort = await freeUdpPort();
    simulator = new AbletonOscSimulator({
      port: simPort,
      // absichtlich unsortiert: Lives Index muss erhalten bleiben
      cuePoints: [['Song B', 32], ['Song A', 0]],
      songLengthBeats: 64,
      tracks: [{ name: 'Click', volume: 0.85, mute: false, solo: false }],
      lyricTracks: [{ name: 'Lyrics', clips: [['Zeile eins', 0]] }],
      sectionTracks: [{ name: 'Sections', clips: [['Chorus', 8], ['Intro', 0]] }],
      launchQuantization: 4,
    });
    await simulator.open();
    bridge = new OscAbletonBridge({
      remoteAddress: '127.0.0.1',
      remotePort: simPort,
      localPort,
      heartbeatMs: 200,
      heartbeatTimeoutMs: 400,
      requestTimeoutMs: 400,
    });
    const current = bridge;
    const sectionsPromise = waitFor<CuePoint[]>((resolve) => current.on('sectionClips', resolve));
    const lyricsPromise = waitFor<CuePoint[]>((resolve) => current.on('lyricLines', resolve));
    const cuesPromise = waitFor<CuePoint[]>((resolve) => current.on('cuePoints', resolve));
    await current.connect();

    expect(await sectionsPromise).toEqual([
      { name: 'Intro', timeBeats: 0 },
      { name: 'Chorus', timeBeats: 8 },
    ]);
    expect((await lyricsPromise).map((line) => line.name)).toEqual(['Zeile eins']);
    expect(await cuesPromise).toEqual([
      { name: 'Song A', timeBeats: 0, index: 1 },
      { name: 'Song B', timeBeats: 32, index: 0 },
    ]);
    await waitFor<void>((resolve) => {
      const check = () => {
        if (current.getTransport().launchQuantization === 4) resolve();
      };
      check();
      current.on('transport', check);
    });
  });

  it('verbindet sich, liest Version, Tempo und Cue Points', async () => {
    const { bridge } = await setup();

    const statusPromise = waitFor<BridgeStatus>((resolve) => {
      bridge.on('status', (status) => {
        if (status.connected) resolve(status);
      });
    });
    const cuePointsPromise = waitFor<CuePoint[]>((resolve) => {
      bridge.on('cuePoints', resolve);
    });
    const songLengthPromise = waitFor<number>((resolve) => {
      bridge.on('songLength', resolve);
    });

    await bridge.connect();

    const status = await statusPromise;
    expect(status.connected).toBe(true);

    const cuePoints = await cuePointsPromise;
    expect(cuePoints.map((c) => c.name)).toEqual([
      'Intro',
      '*Ignore me',
      'Main Song {mit Click}',
      '>Drop',
      'STOP',
    ]);

    expect(await songLengthPromise).toBe(128);

    await waitFor<void>((resolve) => {
      const check = () => {
        if (bridge.getTransport().bpm === 122.5) resolve();
      };
      bridge.on('transport', check);
      check();
    });
  });

  it('meldet Verbindungsverlust, wenn Live nicht mehr antwortet', async () => {
    const { bridge, simulator } = await setup();
    await bridge.connect();
    await waitForConnected(bridge);

    const disconnected = waitFor<BridgeStatus>((resolve) => {
      bridge.on('status', (status) => {
        if (!status.connected) resolve(status);
      });
    });

    simulator.close();
    const status = await disconnected;
    expect(status.connected).toBe(false);
  });

  it('steuert den simulierten Transport (Play/Position/Stop)', async () => {
    const { bridge, simulator } = await setup();
    await bridge.connect();
    await waitForConnected(bridge);

    bridge.play();
    await waitFor<void>((resolve) => {
      bridge.on('transport', (transport) => {
        if (transport.isPlaying) resolve();
      });
    });
    // Bei laufendem Transport übernimmt Live set/current_song_time sofort
    bridge.setSongPosition(32);
    await waitFor<void>((resolve) => {
      bridge.on('transport', (transport) => {
        if (transport.isPlaying && transport.positionBeats > 32) resolve();
      });
    });
    expect(simulator.isPlaying).toBe(true);
    expect(simulator.positionBeats).toBeGreaterThan(32);

    bridge.stop();
    await waitFor<void>((resolve) => {
      bridge.on('transport', (transport) => {
        if (!transport.isPlaying) resolve();
      });
    });
    expect(simulator.isPlaying).toBe(false);
  });

  it('bei Stop: continue_playing ignoriert gesetzte Position, Locator-Sprung + startPlaying nicht', async () => {
    const { bridge, simulator } = await setup();
    await bridge.connect();
    await waitForConnected(bridge);

    // Wie am echten Live 12 gemessen: Stop-Stelle 8, dann Position 48 setzen
    simulator.resumeBeats = 8;
    simulator.insertMarkerBeats = 0;
    bridge.setSongPosition(48);
    await waitFor<void>((resolve) => {
      const timer = setInterval(() => {
        if (simulator.positionBeats === 48) {
          clearInterval(timer);
          resolve();
        }
      }, 20);
    });
    bridge.continuePlayback();
    await waitFor<void>((resolve) => {
      const timer = setInterval(() => {
        if (simulator.isPlaying) {
          clearInterval(timer);
          resolve();
        }
      }, 5);
    });
    expect(simulator.positionBeats).toBeLessThan(16); // zurück an der Stop-Stelle
    bridge.stop();
    await waitFor<void>((resolve) => {
      const timer = setInterval(() => {
        if (!simulator.isPlaying) {
          clearInterval(timer);
          resolve();
        }
      }, 5);
    });

    // Locator-Sprung setzt bei Stop den Start-Marker; start_playing startet dort
    bridge.jumpToCuePoint(3); // „>Drop" @ 48
    bridge.startPlaying();
    await waitFor<void>((resolve) => {
      const timer = setInterval(() => {
        if (simulator.isPlaying) {
          clearInterval(timer);
          resolve();
        }
      }, 5);
    });
    expect(simulator.positionBeats).toBeGreaterThanOrEqual(48);
    expect(simulator.positionBeats).toBeLessThan(50);
  });

  it('bei stehendem Transport reißt eine verspätete Meldung den gesetzten Song nicht zurück', async () => {
    const { bridge, simulator } = await setup();
    await bridge.connect();
    await waitForConnected(bridge);

    bridge.setSongPosition(48);
    await waitFor<void>((resolve) => {
      const timer = setInterval(() => {
        if (simulator.positionBeats === 48) {
          clearInterval(timer);
          resolve();
        }
      }, 20);
    });
    // Länger als das kurze Schutzfenster (500 ms) für laufenden Transport
    await new Promise((resolve) => setTimeout(resolve, 700));

    // Verspätete Antwort mit der alten Position (z. B. Nachfrage beim Stop)
    (bridge as unknown as { onMessage(packet: unknown): void }).onMessage({
      address: '/live/song/get/current_song_time',
      args: [{ type: 'f', value: 10 }],
    });
    expect(bridge.getTransport().positionBeats).toBe(48);
  });

  it('liest und steuert Mixer-Tracks', async () => {
    const { bridge, simulator } = await setup();
    await bridge.connect();
    await waitForConnected(bridge);

    const tracks: TrackInfo[] = await bridge.refreshTracks();
    expect(tracks.map((t) => [t.index, t.name, t.mute, t.solo])).toEqual([
      [0, 'Click', false, false],
      [1, 'Playback', true, false],
    ]);
    // OSC-Floats sind 32-bit — nur näherungsweise vergleichen
    expect(tracks[0].volume).toBeCloseTo(0.85, 5);
    expect(tracks[1].volume).toBeCloseTo(0.7, 5);

    bridge.setTrackVolume(0, 0.5);
    bridge.setTrackMute(1, false);
    bridge.setTrackSolo(0, true);

    await waitFor<void>((resolve) => {
      const timer = setInterval(() => {
        if (simulator.tracks[0].volume === 0.5 && !simulator.tracks[1].mute) {
          clearInterval(timer);
          resolve();
        }
      }, 20);
    });
    expect(simulator.tracks[0].solo).toBe(true);
  });

  it('liest viele Spuren in Gruppen statt einzeln, in richtiger Reihenfolge', async () => {
    const { bridge, simulator } = await setup();
    simulator.tracks.length = 0;
    for (let i = 0; i < 139; i++) {
      simulator.tracks.push({ name: `Spur ${i}`, volume: i / 200, mute: i % 2 === 0, solo: i % 3 === 0 });
    }
    await bridge.connect();
    await waitForConnected(bridge);
    const inner = bridge as unknown as { request(address: string, ...rest: unknown[]): Promise<unknown[]> };
    const request = inner.request.bind(bridge);
    let open = 0;
    let peak = 0;
    inner.request = (address, ...rest) => {
      if (address !== '/live/track/get/volume') return request(address, ...rest);
      peak = Math.max(peak, ++open);
      return request(address, ...rest).finally(() => open--);
    };
    const tracks = await bridge.refreshTracks();
    expect(peak).toBe(8);
    expect(tracks.map(({ index, name, mute, solo }) => ({ index, name, mute, solo }))).toEqual(
      simulator.tracks.map(({ name, mute, solo }, index) => ({ index, name, mute, solo })),
    );
    tracks.forEach((track, i) => expect(track.volume).toBeCloseTo(i / 200, 5));
  });

  it('meldet den Chain Selector eines Instrument-Racks und den Set-Pfad ohne Polling', async () => {
    const { bridge, simulator } = await setup();
    simulator.tracks[1].rack = { value: 0, chains: ['Pad', 'Strings'] };
    const seen: [number, number, string[]][] = [];
    const files: string[] = [];
    bridge.on('trackChains', (...args) => seen.push(args));
    bridge.on('songFile', (path) => files.push(path));
    await bridge.connect();
    await waitForConnected(bridge);
    await bridge.refreshTracks();
    await expect.poll(() => seen).toEqual([[0, -1, []], [1, 0, ['Pad', 'Strings']]]);
    await expect.poll(() => files).toEqual(['']);
    simulator.setChainSelector(1, 1);
    await expect.poll(() => seen.at(-1)).toEqual([1, 1, ['Pad', 'Strings']]);
  });

  it('meldet Fader-Bewegungen aus Live ohne Polling', async () => {
    const { bridge, simulator } = await setup();
    await bridge.connect();
    await waitForConnected(bridge);
    // Fader von Spur 1 bewegt sich, während die Spuren gelesen werden:
    // die ungefragte Meldung darf nicht als Antwort für Spur 0 gelten
    const reading = bridge.refreshTracks();
    const push = setInterval(() => {
      (bridge as unknown as { onMessage(packet: unknown): void }).onMessage({
        address: '/live/track/get/volume',
        args: [{ type: 'i', value: 1 }, { type: 'f', value: 0.7 }],
      });
    }, 0);
    const tracks = await reading;
    clearInterval(push);
    expect(tracks[0].volume).toBeCloseTo(0.85, 5);

    // Erst wenn die Listener stehen (Live schickt dann den aktuellen Stand)
    await waitFor<void>((resolve) => bridge.on('trackVolume', (index) => index === 0 && resolve()));
    const moved = waitFor<number>((resolve) =>
      bridge.on('trackVolume', (index, volume) => index === 0 && volume < 0.5 && resolve(volume)),
    );
    simulator.setTrackVolume(0, 0.25);
    expect(await moved).toBe(0.25);
  });

  it('bündelt parallele refreshTracks-Aufrufe zu einem einzigen Durchlauf', async () => {
    const { bridge } = await setup();
    await bridge.connect();
    await waitForConnected(bridge);

    let trackEvents = 0;
    bridge.on('tracks', () => {
      trackEvents += 1;
    });
    const [first, second] = await Promise.all([bridge.refreshTracks(), bridge.refreshTracks()]);
    expect(first).toEqual(second);
    expect(first.length).toBeGreaterThan(0);
    expect(trackEvents).toBe(1);
  });

  it('bricht offene Requests beim disconnect sauber ab statt hängen zu bleiben', async () => {
    const { bridge, simulator } = await setup();
    await bridge.connect();
    await waitForConnected(bridge);
    await simulator.close();

    const pending = bridge.refreshCuePoints();
    await bridge.disconnect();
    await expect(pending).rejects.toThrow('Bridge getrennt');
  });

    it('setzt das Loop-Bracket für Section-Loops', async () => {
    const { bridge, simulator } = await setup();
    await bridge.connect();
    await waitForConnected(bridge);

    bridge.setLoop(48, 16, true);
    await waitFor<void>((resolve) => {
      const timer = setInterval(() => {
        if (simulator.loop.enabled) {
          clearInterval(timer);
          resolve();
        }
      }, 20);
    });
    expect(simulator.loop).toEqual({ start: 48, length: 16, enabled: true });

    bridge.setLoopEnabled(false);
    await waitFor<void>((resolve) => {
      const timer = setInterval(() => {
        if (!simulator.loop.enabled) {
          clearInterval(timer);
          resolve();
        }
      }, 20);
    });
  });
});

describe('Akkord-Spur', () => {
  it('erkennt die Spur am Namen', () => {
    expect(isChordsTrackName('Chords')).toBe(true);
    expect(isChordsTrackName('Akkorde Patrick')).toBe(true);
    expect(isChordsTrackName('Keys +CHORDS')).toBe(true);
    expect(isChordsTrackName('39-EG Chords L Track')).toBe(false);
  });

  it('wird direkt unter „Sections" angelegt, ohne Sections-Spur ganz hinten', () => {
    expect(chordsTrackInsertIndex(9)).toBe(10);
    expect(chordsTrackInsertIndex(-1)).toBe(-1);
  });
});
