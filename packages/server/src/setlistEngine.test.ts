import { beforeEach, describe, expect, it } from 'vitest';
import type { Section, Setlist, Song } from '@unableset/shared';
import { SetlistEngine } from './setlistEngine.js';
import { FakeBridge } from './testUtil.js';

function makeSection(id: string, startBeat: number, lengthBeats: number): Section {
  return { id, name: id, startBeat, lengthBeats };
}

function makeSong(id: string, startBeat: number, lengthBeats: number, extra: Partial<Song> = {}): Song {
  return {
    id,
    title: id.toUpperCase(),
    tags: [],
    startBeat,
    lengthBeats,
    sections: [],
    autoplayNext: true,
    stopAfter: false,
    ...extra,
  };
}

// Arrangement: A[0,32) B[32,32) — Lücke — C[80,32)
const songA = makeSong('a', 0, 32, {
  sections: [makeSection('a#0', 0, 16), makeSection('a#1', 16, 16)],
});
const songB = makeSong('b', 32, 32);
const songC = makeSong('c', 80, 32);

// Setlist-Reihenfolge weicht vom Arrangement ab: A → C → B
const setlist: Setlist = {
  id: 'test',
  name: 'Test',
  entries: [
    { entryId: 'e-a', songId: 'a' },
    { entryId: 'e-c', songId: 'c' },
    { entryId: 'e-b', songId: 'b' },
  ],
};

describe('SetlistEngine', () => {
  let bridge: FakeBridge;
  let engine: SetlistEngine;

  beforeEach(() => {
    bridge = new FakeBridge();
    engine = new SetlistEngine(bridge);
    engine.setSongs([songA, songB, songC]);
    engine.setActiveSetlist(structuredClone(setlist));
  });

  function tick(positionBeats: number, isPlaying = true): void {
    bridge.transport.isPlaying = isPlaying;
    bridge.transport.positionBeats = positionBeats;
    engine.handleTransportTick({ ...bridge.transport, timeSig: [4, 4] });
  }

  /** Spielt in realistischen Meldeschritten (120 BPM, 100 ms = 0,2 Beats). */
  function playTo(toBeats: number, step = 0.2): void {
    let position = bridge.transport.positionBeats;
    while (position + step < toBeats - 1e-9 && !bridge.actions.some((a) => a.startsWith('pos:'))) {
      position = Math.round((position + step) * 1000) / 1000;
      tick(position);
    }
  }

  function jumps(): number[] {
    return bridge.actions.filter((a) => a.startsWith('pos:')).map((a) => Number(a.slice(4)));
  }

  describe('Queue & Jump-Modi', () => {
    it('Queue bei stehendem Transport positioniert sofort', () => {
      engine.queue('c', 'e-c');
      expect(bridge.actions).toContain('pos:80');
      expect(engine.getState().queued).toBeUndefined();
      expect(engine.getState().currentEntryId).toBe('e-c');
    });

    describe('Tap bei stehendem Transport, dann Play', () => {
      it('Play startet den getappten Song, auch wenn Lives Playhead zurückgesprungen ist', () => {
        tick(10, false); // gestoppt mitten in Song A
        engine.queue('c', 'e-c');
        expect(bridge.actions).toContain('pos:80');

        // Live hat den Sprung nicht übernommen / verspätete Meldung: alte Position
        tick(10, false);
        bridge.actions = [];

        engine.startPlayback('play');
        // Ohne Locator: Anzeige ans Ziel, starten (Live spielt an der
        // Stop-Stelle los) und beim Anlaufen ans Ziel springen
        expect(bridge.actions).toEqual(['pos:80', 'continue']);
        expect(engine.getState().currentEntryId).toBe('e-c');
        bridge.actions = [];
        tick(10.1, true);
        expect(bridge.actions).toEqual(['pos:80']);
        // Danach kein weiterer Eingriff ins laufende Playback
        bridge.actions = [];
        tick(80.2, true);
        tick(80.4, true);
        expect(bridge.actions).toEqual([]);
      });

      it('Continue (Leertaste) startet ebenfalls am getappten Song', () => {
        tick(10, false);
        engine.queue('c', 'e-c');
        tick(10, false);
        bridge.actions = [];

        engine.startPlayback('continue');
        expect(bridge.actions).toEqual(['pos:80', 'continue']);
      });

      it('Tap während der Host den Transport noch für laufend hält: Play springt erst, dann Start', () => {
        tick(10, true);
        engine.queue('c', 'e-c'); // landet nur in der Queue
        expect(engine.getState().queued?.songId).toBe('c');
        tick(10, false); // Stop kommt bei der Bridge an
        bridge.actions = [];

        engine.startPlayback('play');
        expect(bridge.actions).toEqual(['pos:80', 'continue']);
        expect(engine.getState().queued).toBeUndefined();
        expect(engine.getState().currentEntryId).toBe('e-c');
      });

      it('Locator am Ziel: bei stehendem Transport zusätzlich Lives Locator-Sprung', () => {
        bridge.cuePoints = [
          { name: 'A', timeBeats: 0, index: 0 },
          { name: 'C', timeBeats: 80, index: 2 },
        ];
        engine.queue('c', 'e-c');
        expect(bridge.actions).toEqual(['pos:80', 'jump:2']);

        // Play: Locator-Sprung (setzt Lives Start-Marker) + start_playing —
        // continue_playing würde an der Stop-Stelle weiterspielen
        bridge.actions = [];
        engine.startPlayback('play');
        expect(bridge.actions).toEqual(['jump:2', 'start']);
        // Exakt am Locator: kein Folgesprung beim Anlaufen
        bridge.actions = [];
        tick(80.1, true);
        expect(bridge.actions).toEqual([]);
      });

      it('Ziel ohne eigenen Locator (Section mit Vorlauf): Locator davor, Start, dann Sprung', () => {
        bridge.cuePoints = [
          { name: 'A', timeBeats: 0, index: 0 },
          { name: 'C', timeBeats: 80, index: 2 },
        ];
        tick(90, false);
        engine.queue('a', 'e-a', 'a#1'); // Section bei Beat 16
        bridge.actions = [];
        engine.startPlayback('continue');
        expect(bridge.actions).toEqual(['jump:0', 'start']);
        bridge.actions = [];
        tick(0.1, true); // Live läuft am Locator A an
        expect(bridge.actions).toEqual(['pos:16']);
      });

      it('Folgesprung verfällt, wenn Live nicht anläuft — kein Sprung mitten im späteren Playback', () => {
        tick(10, false);
        engine.queue('c', 'e-c');
        engine.startPlayback('play');
        bridge.transport.isPlaying = false;
        tick(10, false);
        // Neuer Tap verwirft den Folgesprung ebenfalls
        engine.queue('b', 'e-b');
        bridge.actions = [];
        bridge.transport.isPlaying = false;
        tick(32, false);
        tick(32.1, true);
        expect(bridge.actions).not.toContain('pos:80');
      });

      it('laufender Transport: Play sendet nur den Bridge-Befehl', () => {
        tick(10, true);
        engine.startPlayback('play');
        expect(bridge.actions).toEqual(['play']);
      });

      it('nach dem Anlaufen ist das Ziel verbraucht: erneutes Stop/Play setzt nicht zurück', () => {
        engine.queue('c', 'e-c');
        engine.startPlayback('play');
        tick(80.2, true);
        tick(90, true);
        tick(90, false);
        bridge.actions = [];
        engine.startPlayback('play');
        expect(bridge.actions).toEqual(['play']);
      });

      it('Locator-Tap verwirft das Ziel', () => {
        engine.queue('c', 'e-c');
        engine.forgetParkedPosition();
        bridge.actions = [];
        engine.startPlayback('play');
        expect(bridge.actions).toEqual(['play']);
      });
    });

    it('quantized: springt an der nächsten Taktgrenze', () => {
      tick(5.0);
      engine.queue('c', 'e-c');
      expect(engine.getState().queued?.songId).toBe('c');

      tick(5.6);
      expect(jumps()).toHaveLength(0);

      // Taktgrenze 8: Sprung geht mit der letzten Meldung davor raus
      playTo(8.2);
      expect(jumps()).toHaveLength(1);
      expect(jumps()[0]).toBeCloseTo(79.8, 1); // Schritt noch vom 0,6er-Sprung geglättet
      expect(engine.getState().queued).toBeUndefined();
    });

    it('Host-Sprung hält das Raster: Ziel um den Rest bis zur Grenze verschoben', () => {
      tick(7.0);
      engine.queue('c', 'e-c');
      tick(7.2);
      tick(7.4);
      expect(jumps()).toHaveLength(0);
      // Live führt den Befehl mit der nächsten Meldung aus, also bei 7,8:
      // 0,2 Beats vor der Grenze 8 → Ziel 80 − 0,2
      tick(7.6);
      expect(jumps()).toHaveLength(1);
      expect(jumps()[0]).toBeCloseTo(79.8, 6);
    });

    it('verpasste Grenze: Ziel liegt entsprechend hinter dem Anfang', () => {
      tick(5.0);
      engine.queue('c', 'e-c');
      tick(5.6);
      tick(8.1); // Meldungen ausgefallen, Grenze schon vorbei
      expect(jumps()).toHaveLength(1);
      expect(jumps()[0]).toBeGreaterThan(80);
      expect(jumps()[0]).toBeLessThanOrEqual(81);
    });

    it('endOfSong: wartet bis zum Songende', () => {
      engine.setJumpMode('endOfSong');
      tick(5.0);
      engine.queue('c', 'e-c');

      playTo(8.4); // Taktgrenze — darf NICHT springen
      expect(jumps()).toHaveLength(0);

      tick(31.0);
      playTo(32.2); // Songende von A
      expect(jumps()).toHaveLength(1);
      expect(jumps()[0]).toBeCloseTo(79.8, 6);
    });

    it('endOfSection: springt am Ende der aktuellen Section', () => {
      engine.setJumpMode('endOfSection');
      tick(5.0);
      engine.queue('c', 'e-c');

      tick(15.0);
      playTo(15.4);
      expect(jumps()).toHaveLength(0);

      playTo(16.2); // Section a#0 endet bei 16
      expect(jumps()).toHaveLength(1);
      expect(jumps()[0]).toBeCloseTo(79.8, 6);
    });

    it('manual: springt nie automatisch, nur per jumpNow', () => {
      engine.setJumpMode('manual');
      tick(5.0);
      engine.queue('c', 'e-c');
      tick(8.1);
      tick(32.1);
      // Songende feuert Autoplay (nächster Eintrag nach e-a ist e-c) — aber kein Queue-Jump davor
      expect(engine.getState().queued?.songId).toBe('c');

      expect(engine.jumpNow([4, 4])).toBe(true);
      expect(bridge.actions).toContain('pos:80');
    });

    it('Section-Jump mit Pre-Roll', () => {
      engine.setPreRoll(2);
      engine.queue('a', 'e-a', 'a#1'); // Section startet bei 16, Pre-Roll 2 Takte = 8 Beats
      expect(bridge.actions).toContain('pos:8');
    });

    it('Pre-Roll „nur aus dem Stopp": greift beim Antippen im Stopp', () => {
      engine.setPreRoll(2);
      engine.setPreRollOnlyFromStop(true);
      tick(5.0, false);
      engine.queue('a', 'e-a', 'a#1');
      expect(bridge.actions).toContain('pos:8');
    });

    it('Pre-Roll „nur aus dem Stopp": kein Pre-Roll bei Sprüngen während der Wiedergabe', () => {
      engine.setPreRoll(2);
      engine.setPreRollOnlyFromStop(true);
      tick(1.0);
      engine.queue('a', 'e-a', 'a#1');
      expect(engine.jumpNow([4, 4])).toBe(true);
      expect(bridge.actions).toContain('pos:16');
      expect(bridge.actions).not.toContain('pos:8');
    });
  });

  describe('Safe Mode', () => {
    it('blockiert jumpNow bei laufendem Playback', () => {
      engine.setSafeMode(true);
      tick(5.0);
      engine.queue('c', 'e-c');
      expect(engine.jumpNow([4, 4])).toBe(false);
      expect(bridge.actions.filter((a) => a.startsWith('pos:'))).toHaveLength(0);
    });

    it('erlaubt jumpNow bei gestopptem Transport', () => {
      engine.setSafeMode(true);
      tick(5.0);
      engine.queue('c', 'e-c'); // Queue läuft — dann stoppen
      tick(6.0, false);
      expect(engine.jumpNow([4, 4])).toBe(true);
    });
  });

  describe('Autoplay über die Setlist-Reihenfolge', () => {
    it('Songende: springt zum nächsten Setlist-Eintrag (nicht Arrangement)', () => {
      tick(31.0); // in A, currentEntry = e-a
      expect(engine.getState().currentEntryId).toBe('e-a');

      tick(32.4); // A-Ende überschritten → nächster Eintrag ist e-c (Song C bei 80)
      expect(bridge.actions).toContain('pos:80');
      expect(engine.getState().currentEntryId).toBe('e-c');
      expect(engine.getState().playedEntryIds).toContain('e-a');
    });

    it('läuft natürlich weiter, wenn der nächste Eintrag der Arrangement-Nachbar ist', () => {
      engine.setActiveSetlist({
        id: 'natural',
        name: 'Natural',
        entries: [
          { entryId: 'n-a', songId: 'a' },
          { entryId: 'n-b', songId: 'b' },
        ],
      });
      tick(31.0);
      tick(32.4); // B beginnt exakt bei 32 → kein Teleport nötig
      expect(bridge.actions.filter((a) => a.startsWith('pos:'))).toHaveLength(0);
      expect(engine.getState().currentEntryId).toBe('n-b');
    });

    it('stopAfter: stoppt und bereitet den nächsten Song vor', () => {
      engine.setSongs([{ ...songA, stopAfter: true }, songB, songC]);
      tick(31.0);
      tick(32.4);
      expect(bridge.actions).toContain('stop');
      expect(bridge.actions).toContain('pos:80'); // nächster Eintrag e-c vorbereitet
      expect(engine.getState().currentEntryId).toBe('e-c');
    });

    it('Ende der Setlist: Stop', () => {
      engine.setActiveSetlist({
        id: 'solo',
        name: 'Solo',
        entries: [{ entryId: 's-a', songId: 'a' }],
      });
      tick(31.0);
      tick(32.4);
      expect(bridge.actions).toContain('stop');
    });

    it('skip-Override wird bei der Navigation übersprungen', () => {
      engine.setActiveSetlist({
        id: 'skip',
        name: 'Skip',
        entries: [
          { entryId: 'k-a', songId: 'a' },
          { entryId: 'k-c', songId: 'c', overrides: { skip: true } },
          { entryId: 'k-b', songId: 'b' },
        ],
      });
      tick(31.0);
      tick(32.4); // e-c ist geskippt → direkt zu B; B beginnt bei 32 → kein Teleport
      expect(engine.getState().currentEntryId).toBe('k-b');
    });
  });

  describe('Navigation', () => {
    it('nextSong/prevSong folgen der Setlist', () => {
      tick(5.0, false);
      expect(engine.getState().currentEntryId).toBe('e-a');
      engine.nextSong([4, 4]); // stehend → sofort
      expect(bridge.actions).toContain('pos:80');
      expect(engine.getState().currentEntryId).toBe('e-c');

      engine.prevSong([4, 4]);
      expect(bridge.actions).toContain('pos:0');
      expect(engine.getState().currentEntryId).toBe('e-a');
    });
  });

  describe('Section-Loop', () => {
    it('legt das Loop-Bracket um die Section und räumt beim Sprung auf', () => {
      engine.loopSection('a', 'a#1', true);
      expect(bridge.loop).toEqual({ start: 16, length: 16, enabled: true });
      expect(engine.getState().loopSectionId).toBe('a#1');

      engine.queue('c', 'e-c'); // stehend → sofortiger Sprung räumt den Loop ab
      expect(bridge.loop.enabled).toBe(false);
      expect(engine.getState().loopSectionId).toBeUndefined();
    });

    it('deaktivieren räumt den State auf', () => {
      engine.loopSection('a', 'a#1', true);
      engine.loopSection('a', 'a#1', false);
      expect(bridge.loop.enabled).toBe(false);
      expect(engine.getState().loopSectionId).toBeUndefined();
    });
  });

  describe('Locator-Sprünge über Lives Quantisierung', () => {
    beforeEach(() => {
      bridge.transport.launchQuantization = 4;
      // Lives Index weicht absichtlich von der Zeit-Reihenfolge ab
      bridge.cuePoints = [
        { name: 'C', timeBeats: 80, index: 0 },
        { name: 'A', timeBeats: 0, index: 1 },
        { name: 'B', timeBeats: 32, index: 2 },
      ];
    });

    function tickAt(positionBeats: number): void {
      bridge.transport.isPlaying = true;
      bridge.transport.positionBeats = positionBeats;
      engine.handleTransportTick({ ...bridge.transport });
    }

    it('Autoplay über eine Lücke: Sprung geht im letzten Takt an Live, kein Host-Sprung', () => {
      tickAt(20);
      expect(bridge.actions).not.toContain('jump:0');
      tickAt(29); // 3 Beats vor dem Songende (A endet bei 32), Setlist: A → C
      expect(bridge.actions).toContain('jump:0');
      tickAt(31.5);
      tickAt(80.2); // Live ist an der Taktgrenze gesprungen
      expect(bridge.actions.filter((action) => action.startsWith('pos:'))).toEqual([]);
      expect(engine.getState().currentEntryId).toBe('e-c');
      expect(engine.getState().playedEntryIds).toContain('e-a');
    });

    it('springt Live nicht, springt der Host selbst (Fallback)', () => {
      tickAt(29);
      expect(bridge.actions).toContain('jump:0');
      tickAt(32.6);
      expect(bridge.actions).toContain('pos:80');
      expect(engine.getState().currentEntryId).toBe('e-c');
    });

    it('quantized: Queue geht sofort an Live, der Queue-Eintrag verschwindet beim Ankommen', () => {
      tickAt(5);
      engine.queue('b', 'e-b');
      tickAt(5.1);
      expect(bridge.actions).toContain('jump:2');
      expect(engine.getState().queued?.songId).toBe('b');
      tickAt(32.1);
      expect(engine.getState().queued).toBeUndefined();
      expect(engine.getState().currentEntryId).toBe('e-b');
    });

    it('endOfSection: erst im letzten Takt vor dem Section-Ende', () => {
      engine.setJumpMode('endOfSection');
      tickAt(4);
      engine.queue('c', 'e-c');
      tickAt(8);
      expect(bridge.actions).not.toContain('jump:0');
      tickAt(13); // Section a#0 endet bei 16
      expect(bridge.actions).toContain('jump:0');
    });

    it('ohne Quantisierung „1 Bar" bleibt es beim Host-Sprung', () => {
      bridge.transport.launchQuantization = 0;
      tickAt(29);
      expect(bridge.actions).not.toContain('jump:0');
      tickAt(32.05);
      expect(bridge.actions).toContain('pos:80');
    });

    it('Stop verwirft den übergebenen Sprung', () => {
      tickAt(29);
      bridge.transport.isPlaying = false;
      engine.handleTransportTick({ ...bridge.transport });
      tickAt(29.5);
      // neu übergeben, weil der alte Sprung mit dem Stop verfallen ist
      expect(bridge.actions.filter((action) => action === 'jump:0')).toHaveLength(2);
    });
  });

  describe('Auto-Loops (+LOOP / +LOOPFULL)', () => {
    // Song D: Gebet-Teil loopt (24 Beats), danach geht es nahtlos weiter
    const loopFull = { enabled: false, count: 'infinite' as const, mode: 'full' as const };
    const songD = makeSong('d', 200, 72, {
      sections: [
        { id: 'd#0', name: 'Aufruf', startBeat: 200, lengthBeats: 24 },
        { id: 'd#1', name: 'Gebet', startBeat: 224, lengthBeats: 24, loop: loopFull },
        { id: 'd#2', name: 'Vers', startBeat: 248, lengthBeats: 24 },
      ],
    });

    beforeEach(() => {
      engine.setSongs([songA, songB, songC, songD]);
      engine.setActiveSetlist({
        id: 't', name: 'T', entries: [{ entryId: 'e-d', songId: 'd' }, { entryId: 'e-a', songId: 'a' }],
      });
      tick(210, false); // Startposition ohne Grenz-Überschreitung
    });

    it('setzt das Loop-Bracket beim Betreten der Section', () => {
      tick(220);
      expect(bridge.loop.enabled).toBe(false);
      tick(224.1);
      expect(bridge.actions).toContain('loop:224:24:true');
      expect(engine.getState().loopSectionId).toBe('d#1');
    });

    it('„Loop beenden" löst den Loop und setzt ihn in derselben Section nicht neu', () => {
      tick(224.1);
      engine.loopSection('d', 'd#1', false);
      tick(230);
      tick(240);
      expect(bridge.loop.enabled).toBe(false);
      expect(engine.getState().loopSectionId).toBeUndefined();
      tick(248.2); // weiter in den Vers
      tick(225); // später wieder in die Gebet-Section: Auto-Loop greift erneut
      expect(engine.getState().loopSectionId).toBe('d#1');
    });

    it('+LOOP:n löst den Loop nach n Durchläufen', () => {
      const counted = makeSong('d', 200, 72, {
        sections: [
          { id: 'd#0', name: 'Aufruf', startBeat: 200, lengthBeats: 24 },
          { id: 'd#1', name: 'Gebet', startBeat: 224, lengthBeats: 24, loop: { enabled: false, count: 2, mode: 'standard' } },
          { id: 'd#2', name: 'Vers', startBeat: 248, lengthBeats: 24 },
        ],
      });
      engine.setSongs([songA, songB, songC, counted]);
      tick(224.1);
      tick(247.9);
      tick(224.05); // erster Rücksprung → zweiter Durchlauf läuft, danach Schluss
      expect(engine.getState().loopSectionId).toBeUndefined();
      expect(bridge.loop.enabled).toBe(false);
    });

    it('+LOOPFULL: quantized wartet bis zum Loop-Ende und löst den Loop davor', () => {
      tick(224.1);
      engine.queue('a', 'e-a');
      tick(229); // nächste Taktgrenze (232) wird ignoriert
      tick(232.2);
      expect(bridge.actions.filter((action) => action.startsWith('pos:'))).toEqual([]);
      // Letzter Takt vor dem Loop-Ende: Das Ziel (0) liegt davor, also wird
      // aus dem Section-Loop die Sprung-Klammer 0–248, und Live springt selbst
      tick(244.5);
      expect(bridge.actions).toContain('loop:0:248:true');
      tick(247.9);
      tick(0.1);
      expect(bridge.loop.enabled).toBe(false);
      expect(jumps()).toEqual([]);
      expect(engine.getState().queued).toBeUndefined();

    });

    it('+LOOPFULL mit „Nächster Takt": springt an der nächsten Taktgrenze statt am Loop-Ende', () => {
      tick(224.1);
      engine.queue('a', 'e-a');
      expect(engine.jumpAtNextBar()).toBe(true);
      expect(engine.getState().queued?.atNextBar).toBe(true);
      tick(228.5); // letzter Takt vor der Grenze 232
      expect(bridge.actions).toContain('loop:0:232:true');
      tick(231.9);
      tick(0.1);
      expect(engine.getState().queued).toBeUndefined();
      expect(engine.getState().currentEntryId).toBe('e-a');
    });

    it('+LOOPFULL am Songende loopt endlos, auch wenn Live beim Umlauf genau das Ende meldet', () => {
      const atEnd = makeSong('d', 200, 48, {
        sections: [
          { id: 'd#0', name: 'Aufruf', startBeat: 200, lengthBeats: 24 },
          { id: 'd#1', name: 'Gebet', startBeat: 224, lengthBeats: 24, loop: loopFull },
        ],
      });
      engine.setSongs([songA, songB, songC, atEnd]);
      tick(224.1);
      for (let pass = 0; pass < 3; pass++) {
        tick(240);
        tick(247.9);
        tick(248); // Live meldet beim Umlauf genau die End-Position
        tick(224.05);
      }
      expect(engine.getState().loopSectionId).toBe('d#1');
      expect(jumps()).toEqual([]);
      expect(bridge.actions).not.toContain('loopEnabled:false');
    });

    it('Songende bei aktivem Loop: läuft Live wirklich weiter, greift Autoplay einen Beat später', () => {
      const atEnd = makeSong('d', 200, 48, {
        sections: [
          { id: 'd#0', name: 'Aufruf', startBeat: 200, lengthBeats: 24 },
          { id: 'd#1', name: 'Gebet', startBeat: 224, lengthBeats: 24, loop: loopFull },
        ],
      });
      engine.setSongs([songA, songB, songC, atEnd]);
      tick(224.1);
      tick(247.9);
      tick(248.1); // Loop wurde in Live ausgeschaltet
      expect(jumps()).toEqual([]);
      tick(248.6);
      expect(jumps()).toEqual([]);
      tick(249.1);
      expect(jumps()).toEqual([0]); // Autoplay: nächster Eintrag e-a
    });

    it('„Nächster Takt" ohne gecueten Song macht nichts', () => {
      expect(engine.jumpAtNextBar()).toBe(false);
    });
  });

  describe('Auto-Loop am Songende mit Lücke zum nächsten Song (Begrüßung → O Holy Night)', () => {
    const loopFull = { enabled: false, count: 'infinite' as const, mode: 'full' as const };

    function setup(loopBeats: number): void {
      const greeting = makeSong('g', 640, loopBeats, {
        sections: [{ id: 'g#0', name: 'Loop', startBeat: 640, lengthBeats: loopBeats, loop: loopFull }],
      });
      engine.setSongs([greeting, makeSong('h', 848, 32)]);
      engine.setActiveSetlist({
        id: 'test',
        name: 'Test',
        entries: [
          { entryId: 'e-g', songId: 'g' },
          { entryId: 'e-h', songId: 'h' },
        ],
      });
      bridge.transport.launchQuantization = 4;
      bridge.cuePoints = [
        { name: 'G', timeBeats: 640, index: 0 },
        { name: 'H', timeBeats: 848, index: 1 },
      ];
      tick(640, false);
      bridge.actions = [];
    }

    // 4 Beats = genau ein Takt: Autoplay wäre schon beim Betreten fällig
    it.each([8, 4])('loopt über %i Beats weiter, bis „Loop beenden" kommt', (loopBeats) => {
      setup(loopBeats);
      for (let round = 0; round < 3; round++) {
        for (let beat = 0.1; beat < loopBeats; beat += 0.2) tick(640 + beat);
      }
      expect(engine.getState().loopSectionId).toBe('g#0');
      expect(bridge.loop.enabled).toBe(true);
      expect(bridge.actions.filter((a) => a.startsWith('jump:'))).toEqual([]);

      // Erst nach dem Beenden geht es per Locator zum nächsten Song
      tick(640.1);
      engine.loopSection('g', 'g#0', false);
      for (let beat = 0.3; beat < loopBeats; beat += 0.2) tick(640 + beat);
      expect(bridge.loop.enabled).toBe(false);
      expect(bridge.actions).toContain('jump:1');
      tick(848.1);
      expect(engine.getState().currentEntryId).toBe('e-h');
    });

    describe('Umlauf-Meldungen aus Live beenden den Loop nicht', () => {
      const stillLooping = () => {
        expect(engine.getState().loopSectionId).toBe('g#0');
        expect(engine.getState().currentEntryId).toBe('e-g');
        expect(bridge.loop.enabled).toBe(true);
        expect(bridge.actions.filter((a) => /^(jump|pos|stop|loopEnabled)/.test(a))).toEqual([]);
      };

      it('zwei Meldungen mit derselben End-Position (z. B. Tempo/Taktart ändert sich am Umlauf)', () => {
        setup(8);
        tick(640.1);
        for (let round = 0; round < 4; round++) {
          tick(647.9);
          tick(648);
          tick(648);
          tick(640.1);
        }
        stillLooping();
      });

      it('mehrere Meldungen knapp hinter dem Ende', () => {
        setup(8);
        tick(640.1);
        for (let round = 0; round < 4; round++) {
          tick(647.9);
          tick(648.05);
          tick(648.25);
          tick(648.45);
          tick(640.6);
        }
        stillLooping();
      });

      it('schließt direkt ein anderer Loop-Song an, übernimmt der nicht', () => {
        setup(8);
        const greeting = makeSong('g', 640, 8, {
          sections: [{ id: 'g#0', name: 'Loop', startBeat: 640, lengthBeats: 8, loop: loopFull }],
        });
        engine.setSongs([
          greeting,
          makeSong('h', 648, 8, {
            sections: [{ id: 'h#0', name: 'Loop 2', startBeat: 648, lengthBeats: 8, loop: loopFull }],
          }),
        ]);
        tick(640.1);
        for (let round = 0; round < 4; round++) {
          tick(647.9);
          tick(648);
          tick(640.1);
        }
        stillLooping();
      });

      it('Umlauf landet minimal vor dem Loop-Anfang: der Song davor gilt nicht als beendet', () => {
        setup(8);
        const greeting = makeSong('g', 640, 8, {
          sections: [{ id: 'g#0', name: 'Loop', startBeat: 640, lengthBeats: 8, loop: loopFull }],
        });
        engine.setSongs([makeSong('v', 600, 40, { stopAfter: true }), greeting, makeSong('h', 848, 32)]);
        tick(640.1);
        for (let round = 0; round < 4; round++) {
          tick(647.9);
          tick(639.9999);
          tick(640.2);
        }
        stillLooping();
      });

      it('läuft Live wirklich über das Ende hinaus, geht es nach einem Beat in den nächsten Song', () => {
        setup(8);
        tick(640.1);
        tick(647.9);
        for (const beat of [648.1, 648.3, 648.5, 648.7, 648.9]) tick(beat);
        expect(jumps()).toEqual([]);
        tick(649.1);
        expect(jumps()).toEqual([848]);
        expect(engine.getState().currentEntryId).toBe('e-h');
      });
    });
  });

  describe('Absicherung für den Live-Betrieb', () => {
    const loopFull = { enabled: false, count: 'infinite' as const, mode: 'full' as const };
    // P[0,32) stoppt am Ende, G[32,16) loopt, N[48,64) = zwei Sections, L[200,16) loopt
    const songP = makeSong('p', 0, 32, { stopAfter: true });
    const songG = makeSong('g', 32, 16, {
      sections: [{ id: 'g#0', name: 'Gebet', startBeat: 32, lengthBeats: 16, loop: loopFull }],
    });
    const songN = makeSong('n', 48, 64, {
      sections: [makeSection('n#0', 48, 32), makeSection('n#1', 80, 32)],
    });
    const songL = makeSong('l', 200, 16, {
      sections: [{ id: 'l#0', name: 'Gebet 2', startBeat: 200, lengthBeats: 16, loop: loopFull }],
    });
    const songs = [songP, songG, songN, songL];

    function withLocators(): void {
      bridge.transport.launchQuantization = 4;
      bridge.cuePoints = songs.map((song, index) => ({ name: song.id, timeBeats: song.startBeat, index }));
    }

    beforeEach(() => {
      engine.setSongs(songs);
      engine.setActiveSetlist({
        id: 't', name: 'T', entries: songs.map((song) => ({ entryId: `e-${song.id}`, songId: song.id })),
      });
      bridge.actions = [];
    });

    it('Klick weiter nach vorn (Locator/Live) gilt nicht als Songende', () => {
      tick(10);
      tick(60.1); // aus P (stoppt am Ende) mitten in N gesprungen
      expect(bridge.actions).not.toContain('stop');
      expect(jumps()).toEqual([]);
      expect(engine.getState().currentEntryId).toBe('e-n');
      expect(engine.getState().playedEntryIds).toEqual([]);
    });

    it('Songende wird auch bei stockenden Meldungen (einige Beats) erkannt', () => {
      tick(29);
      tick(34);
      expect(bridge.actions).toContain('stop');
    });

    it('anderer Song getappt, während der Sprung schon an Live übergeben ist: der letzte Tap gilt', () => {
      withLocators();
      tick(50, false);
      tick(50);
      engine.queue('p', 'e-p');
      tick(50.2);
      expect(bridge.actions).toContain('jump:0');
      engine.queue('l', 'e-l');
      tick(50.4);
      expect(bridge.actions.filter((a) => a.startsWith('jump:'))).toEqual(['jump:0', 'jump:3']);
      tick(200.1);
      expect(engine.getState().currentEntryId).toBe('e-l');
      expect(engine.getState().queued).toBeUndefined();
    });

    it('denselben Song doppelt getappt: der Sprung wird nicht zweimal gesendet', () => {
      withLocators();
      tick(50, false);
      tick(50);
      engine.queue('l', 'e-l');
      tick(50.2);
      engine.queue('l', 'e-l');
      tick(50.4);
      expect(bridge.actions.filter((a) => a.startsWith('jump:'))).toEqual(['jump:3']);
    });

    it('Host-Sprung knapp vor den Songanfang löst weder STOP noch Loop des Nachbarn aus', () => {
      for (const [target, start] of [['g', 32], ['n', 48]] as const) {
        tick(8, false);
        tick(8.2); // P stoppt am Ende (32), G davor loopt bis 48
        bridge.actions = [];
        engine.queue(target, `e-${target}`);
        let position = 8.2;
        while (jumps().length === 0 && position < 20) tick((position += 0.2));
        expect(jumps()).toHaveLength(1);
        tick(start - 0.15);
        tick(start - 0.05);
        tick(start + 0.15);
        tick(start + 0.35);
        expect(bridge.actions).not.toContain('stop');
        expect(engine.getState().currentEntryId).toBe(`e-${target}`);
        expect(engine.getState().loopSectionId).toBe(target === 'g' ? 'g#0' : undefined);
      }
    });

    it('Stop im Loop, denselben Song antippen, Play: der Auto-Loop greift wieder', () => {
      tick(33);
      expect(engine.getState().loopSectionId).toBe('g#0');
      tick(36, false);
      engine.queue('g', 'e-g');
      engine.startPlayback('play');
      tick(32.1);
      tick(32.3);
      expect(engine.getState().loopSectionId).toBe('g#0');
      expect(bridge.loop.enabled).toBe(true);
    });

    it('nach „Loop beenden" denselben Song neu gestartet: der Auto-Loop greift wieder', () => {
      withLocators();
      tick(33);
      engine.loopSection('g', 'g#0', false);
      tick(34);
      engine.queue('g', 'e-g');
      tick(34.2);
      tick(35.9);
      tick(32.1);
      tick(32.3);
      expect(engine.getState().queued).toBeUndefined();
      expect(engine.getState().loopSectionId).toBe('g#0');
    });

    it('Loop per Klick in Live verlassen: der nächste Auto-Loop greift trotzdem', () => {
      tick(33);
      tick(90);
      expect(engine.getState().loopSectionId).toBeUndefined();
      expect(bridge.loop.enabled).toBe(false);
      tick(200.1);
      expect(engine.getState().loopSectionId).toBe('l#0');
      tick(32.1); // zurück in einen früheren Auto-Loop
      expect(engine.getState().loopSectionId).toBe('g#0');
      expect(bridge.loop).toEqual({ start: 32, length: 16, enabled: true });
    });

    it('doppeltes Play (Doppeltipp, prellendes Pedal) startet nur einmal', () => {
      withLocators();
      tick(90, false);
      engine.queue('n', 'e-n');
      bridge.actions = [];
      bridge.startPlaying = () => void bridge.actions.push('start'); // Live meldet den Start verzögert
      engine.startPlayback('play');
      engine.startPlayback('play');
      expect(bridge.actions.filter((a) => a === 'start')).toHaveLength(1);
      expect(bridge.actions.filter((a) => a.startsWith('jump:'))).toHaveLength(1);
    });

    it('Play, Stop und sofort wieder Play am selben Song startet erneut', () => {
      withLocators();
      tick(90, false);
      engine.queue('n', 'e-n');
      bridge.actions = [];
      bridge.startPlaying = () => void bridge.actions.push('start');
      engine.startPlayback('play');
      tick(48.1); // Live meldet den Start …
      tick(48.2, false); // … und gleich darauf den Stopp
      engine.queue('n', 'e-n');
      engine.startPlayback('play');
      expect(bridge.actions.filter((a) => a === 'start')).toHaveLength(2);
    });

    it('Pre-Roll in eine Loop-Section hinein bleibt dort nicht hängen', () => {
      const mixed = makeSong('m', 300, 32, {
        sections: [
          { id: 'm#0', name: 'Gebet', startBeat: 300, lengthBeats: 16, loop: loopFull },
          makeSection('m#1', 316, 16),
        ],
      });
      engine.setSongs([...songs, mixed]);
      engine.setPreRoll(1);
      tick(90, false);
      engine.queue('m', undefined, 'm#1');
      engine.startPlayback('play');
      tick(312.1);
      tick(312.3);
      expect(engine.getState().loopSectionId).toBeUndefined();
      tick(316.1);
      tick(301); // später regulär im Gebet: Loop greift
      expect(engine.getState().loopSectionId).toBe('m#0');
    });
  });

  describe('Rückwärts-Sprung über die Loop-Klammer', () => {
    beforeEach(() => {
      tick(20);
      engine.queue('a', 'e-a', 'a#0'); // zurück an den Anfang von A
    });

    it('legt die Klammer Ziel → Grenze, Live springt selbst', () => {
      tick(20.2);
      expect(bridge.actions).toContain('loop:0:24:true');
      expect(jumps()).toHaveLength(0);

      tick(23.8);
      tick(0.1); // Live ist an der Grenze 24 zurückgesprungen
      expect(bridge.actions).toContain('loopEnabled:false');
      expect(bridge.loop.enabled).toBe(false);
      expect(engine.getState().queued).toBeUndefined();
      expect(engine.getState().currentEntryId).toBe('e-a');
      expect(jumps()).toHaveLength(0);
    });

    it('neu gequeuet: Klammer wird zurückgenommen', () => {
      tick(20.2);
      engine.queue('c', 'e-c');
      expect(bridge.loop.enabled).toBe(false);
    });

    it('springt Live nicht, springt der Host selbst', () => {
      tick(20.2);
      tick(24.6);
      expect(jumps()).toEqual([0]);
      expect(bridge.loop.enabled).toBe(false);
    });

    it('zu knapp vor der Grenze: kein Loop, Host-Sprung mit Raster', () => {
      bridge.actions.length = 0;
      tick(23.7);
      tick(23.9);
      expect(bridge.actions.some((a) => a.startsWith('loop:'))).toBe(false);
      expect(jumps()).toHaveLength(1);
    });
  });

  describe('Sprung nur einmal, Loop zurück, kein Ruckler', () => {
    /** Wie die echte Bridge: setSongPosition meldet die Position sofort zurück. */
    function reportPositionAtOnce(): void {
      const original = bridge.setSongPosition.bind(bridge);
      bridge.setSongPosition = (beats: number) => {
        original(beats);
        engine.handleTransportTick(bridge.getTransport());
      };
    }

    function withLocators(): void {
      bridge.transport.launchQuantization = 4;
      bridge.cuePoints = [
        { name: 'A', timeBeats: 0, index: 0 },
        { name: 'B', timeBeats: 32, index: 1 },
        { name: 'C', timeBeats: 80, index: 2 },
      ];
    }

    it('„Jetzt" direkt nach dem Cuen: Host springt, Live bekommt den Sprung nicht zusätzlich', () => {
      reportPositionAtOnce();
      withLocators();
      tick(9);
      tick(9.2);
      engine.queue('c', 'e-c');
      bridge.actions = [];
      engine.jumpNow();
      tick(80.2);
      tick(80.4);
      expect(bridge.actions).toEqual(['pos:80']);
      expect(engine.getState().queued).toBeUndefined();
      expect(engine.getState().currentEntryId).toBe('e-c');
    });

    it('„Jetzt", wenn der Sprung schon bei Live liegt: nur Lives Sprung, kein zweiter', () => {
      reportPositionAtOnce();
      withLocators();
      tick(9);
      engine.queue('c', 'e-c');
      tick(9.2); // an Live übergeben
      expect(bridge.actions).toContain('jump:2');
      bridge.actions = [];
      engine.jumpNow();
      expect(engine.getState().queued?.atNextBar).toBe(true);
      tick(11.9);
      tick(80.1); // Live springt an der Taktgrenze
      tick(80.3);
      expect(bridge.actions).toEqual([]);
      expect(engine.getState().queued).toBeUndefined();
      expect(engine.getState().currentEntryId).toBe('e-c');
    });

    it('Sprung kurz vor dem Loop-Ende verworfen: der Loop kommt zurück und zählt weiter', () => {
      const loopSong = makeSong('l', 0, 32, {
        sections: [
          { ...makeSection('l#0', 0, 16), loop: { enabled: false, count: 3, mode: 'standard' } },
          makeSection('l#1', 16, 16),
        ],
      });
      engine.setSongs([loopSong, songC]);
      engine.setJumpMode('endOfSection');
      tick(1);
      tick(15.9);
      tick(0.1); // 1. Umlauf
      engine.queue('c');
      tick(13);
      expect(engine.getState().loopSectionId).toBeUndefined();
      bridge.actions = [];
      engine.clearQueue();
      expect(bridge.actions).toEqual(['loop:0:16:true']);
      expect(engine.getState().loopSectionId).toBe('l#0');
      tick(15.9);
      tick(0.1); // 2. Umlauf: letzter von drei Durchläufen
      expect(engine.getState().loopSectionId).toBeUndefined();
    });

    it('„Loop beenden" gilt auch nach einem verworfenen Sprung', () => {
      const loopSong = makeSong('l', 0, 32, {
        sections: [
          { ...makeSection('l#0', 0, 16), loop: { enabled: false, count: 'infinite', mode: 'standard' } },
          makeSection('l#1', 16, 16),
        ],
      });
      engine.setSongs([loopSong, songC]);
      engine.setJumpMode('endOfSection');
      tick(1);
      engine.queue('c');
      tick(13);
      engine.loopSection('l', 'l#0', false);
      engine.clearQueue();
      tick(13.2);
      expect(engine.getState().loopSectionId).toBeUndefined();
    });

    it('gecuet ist die ohnehin nächste Section: läuft durch, ohne die Position neu zu setzen', () => {
      engine.setJumpMode('endOfSection');
      tick(12);
      tick(12.2);
      engine.queue('a', 'e-a', 'a#1');
      bridge.actions = [];
      playTo(16);
      expect(engine.getState().queued?.sectionId).toBe('a#1');
      tick(16.1);
      expect(bridge.actions).toEqual([]);
      expect(engine.getState().queued).toBeUndefined();
    });

    it('gecuet ist der direkt anschließende Song: läuft durch, STOP davor greift nicht', () => {
      engine.setSongs([{ ...songA, stopAfter: true }, songB, songC]);
      engine.setJumpMode('endOfSong');
      tick(31);
      tick(31.2);
      engine.queue('b', 'e-b');
      bridge.actions = [];
      tick(31.9);
      tick(32.1);
      tick(32.3);
      expect(bridge.actions).toEqual([]);
      expect(engine.getState().currentEntryId).toBe('e-b');
    });

    it('nächste Section aus einem Loop heraus: Loop wird gelöst, dann läuft es durch', () => {
      engine.setJumpMode('endOfSection');
      tick(1);
      engine.loopSection('a', 'a#0', true);
      engine.queue('a', 'e-a', 'a#1');
      bridge.actions = [];
      tick(13);
      tick(15.9);
      tick(16.1);
      expect(bridge.actions).toEqual(['loopEnabled:false']);
      expect(engine.getState().queued).toBeUndefined();
    });
  });

  describe('Gespielt zurücksetzen', () => {
    it('löscht alle Markierungen auf einmal', () => {
      engine.markPlayed('e-a', true);
      engine.markPlayed('e-c', true);
      engine.resetPlayed();
      expect(engine.getState().playedEntryIds).toEqual([]);
    });
  });

  describe('Tabs deaktivieren', () => {
    it('übernimmt gültige Tabs, Settings bleiben immer sichtbar', () => {
      engine.setHiddenViews(['lyrics', 'settings', 'lyrics', 42, 'mixer']);
      expect(engine.getState().hiddenViews).toEqual(['lyrics', 'mixer']);
      engine.setHiddenViews('kaputt');
      expect(engine.getState().hiddenViews).toEqual(['lyrics', 'mixer']);
    });
  });

  describe('Programmpunkte (Begrüßung, Predigt, Übergabegebet …)', () => {
    // A stoppt (→ Begrüßung), B läuft ohne Stopp über das Übergabegebet in C
    const programSetlist: Setlist = {
      id: 'p',
      name: 'Programm',
      entries: [
        { entryId: 'e-a', songId: 'a', overrides: { stopAfter: true } },
        { entryId: 'p-1', kind: 'program', title: 'BEGRÜSSUNG', notes: 'emotional begleiten' },
        { entryId: 'e-b', songId: 'b' },
        { entryId: 'p-2', kind: 'program', title: 'ÜBERGABEGEBET' },
        { entryId: 'e-c', songId: 'c' },
      ],
    };

    beforeEach(() => {
      engine.setActiveSetlist(structuredClone(programSetlist));
    });

    it('nach stopAfter steht die Anzeige auf dem Programmpunkt, Playhead am nächsten Song', () => {
      tick(31.0);
      tick(32.4);
      expect(bridge.actions).toContain('stop');
      expect(bridge.transport.positionBeats).toBe(32);
      expect(engine.getState().currentEntryId).toBe('p-1');
      // Positionsmeldungen bei stehendem Transport ändern daran nichts
      tick(32, false);
      tick(32, false);
      expect(engine.getState().currentEntryId).toBe('p-1');
    });

    it('Play am Programmpunkt startet den nächsten Song, nicht den beendeten', () => {
      tick(31.0);
      tick(32.4);
      tick(31.9, false); // verspätete Meldung: Live meldet noch das Ende von A
      bridge.actions = [];
      engine.startPlayback('play');
      expect(bridge.actions).toEqual(['pos:32', 'continue']);
      expect(engine.getState().currentEntryId).toBe('e-b');
    });

    it('Continue (Leertaste, MIDI, AbleSet /global/play) ebenso', () => {
      tick(31.0);
      tick(32.4);
      tick(32, false);
      bridge.actions = [];
      engine.startPlayback('continue');
      expect(bridge.actions).toEqual(['continue']);
      bridge.actions = [];
      tick(31.95, true); // Live läuft an der Stop-Stelle an → Sprung ans Ziel
      expect(bridge.actions).toEqual(['pos:32']);
      expect(engine.getState().currentEntryId).toBe('e-b');
    });

    it('Tap auf einen Programmpunkt bei Stop wählt ihn aus, ohne den Playhead zu bewegen', () => {
      tick(5, false);
      bridge.actions = [];
      engine.selectEntry('p-2');
      expect(bridge.actions).toEqual([]);
      expect(engine.getState().currentEntryId).toBe('p-2');
      tick(5, false);
      expect(engine.getState().currentEntryId).toBe('p-2');

      // Play startet den Song nach dem Programmpunkt
      engine.startPlayback('play');
      expect(bridge.actions).toEqual(['pos:80', 'continue']);
      expect(engine.getState().currentEntryId).toBe('e-c');
    });

    it('queue() mit einem Programmpunkt springt nicht', () => {
      tick(5, false);
      bridge.actions = [];
      engine.queue('a', 'p-1');
      expect(bridge.actions).toEqual([]);
      expect(engine.getState().queued).toBeUndefined();
      expect(engine.getState().currentEntryId).toBe('p-1');
    });

    it('nach dem Programmpunkt: Tap auf einen Song springt wie gewohnt dorthin', () => {
      tick(31.0);
      tick(32.4);
      engine.queue('c', 'e-c');
      expect(bridge.actions).toContain('pos:80');
      expect(engine.getState().currentEntryId).toBe('e-c');
      bridge.actions = [];
      engine.startPlayback('play');
      // Anzeige steht schon am Ziel; Folgesprung beim Anlaufen
      expect(bridge.actions).toEqual(['continue']);
    });

    it('bei laufendem Transport: Tap auf einen Programmpunkt ist wirkungslos', () => {
      tick(40, false);
      tick(40.2);
      bridge.actions = [];
      engine.selectEntry('p-2');
      expect(bridge.actions).toEqual([]);
      expect(engine.getState().currentEntryId).toBe('e-b');
    });

    it('Next/Prev im Lauf überspringen Programmpunkte und queuen Songs', () => {
      tick(40, false);
      tick(40.2); // in B
      expect(engine.getState().currentEntryId).toBe('e-b');
      engine.nextSong();
      expect(engine.getState().queued).toEqual({ songId: 'c', entryId: 'e-c' });
      engine.prevSong();
      expect(engine.getState().queued).toEqual({ songId: 'a', entryId: 'e-a' });
    });

    it('Next/Prev vom Programmpunkt aus: Song danach bzw. davor', () => {
      tick(5, false);
      engine.selectEntry('p-2');
      engine.nextSong();
      expect(engine.getState().currentEntryId).toBe('e-c');
      engine.selectEntry('p-2');
      engine.prevSong();
      expect(engine.getState().currentEntryId).toBe('e-b');
    });

    it('Autoplay läuft über einen Programmpunkt ohne Stopp in den nächsten Song', () => {
      tick(63.0, false);
      tick(63.2); // Ende von B
      tick(64.4);
      expect(bridge.actions).not.toContain('stop');
      expect(bridge.actions).toContain('pos:80');
      expect(engine.getState().currentEntryId).toBe('e-c');
    });

    it('Programmpunkte zählen nicht als Locator-Sprungziel (Autoplay an Live übergeben)', () => {
      bridge.transport.launchQuantization = 4;
      bridge.cuePoints = [
        { name: 'A', timeBeats: 0, index: 0 },
        { name: 'B', timeBeats: 32, index: 1 },
        { name: 'C', timeBeats: 80, index: 2 },
      ];
      tick(61, false);
      tick(61.2);
      expect(bridge.actions).toContain('jump:2');
      tick(80.2);
      expect(engine.getState().currentEntryId).toBe('e-c');
    });

    describe('mit Auto-Loop (Macht hoch die Tür → Übergabegebet)', () => {
      const loopFull = { enabled: false, count: 'infinite' as const, mode: 'full' as const };
      const songD = makeSong('d', 200, 72, {
        sections: [
          { id: 'd#0', name: 'Aufruf', startBeat: 200, lengthBeats: 24 },
          { id: 'd#1', name: 'Aufruf + Gebet', startBeat: 224, lengthBeats: 24, loop: loopFull },
          { id: 'd#2', name: 'Outro', startBeat: 248, lengthBeats: 24 },
        ],
      });

      beforeEach(() => {
        engine.setSongs([songA, songB, songC, songD]);
        engine.setActiveSetlist({
          id: 'l',
          name: 'Loop',
          entries: [
            { entryId: 'e-d', songId: 'd' },
            { entryId: 'p-gebet', kind: 'program', title: 'ÜBERGABEGEBET', notes: 'Begleitung' },
            { entryId: 'e-c', songId: 'c' },
          ],
        });
        tick(210, false);
      });

      it('Loop greift, aktueller Eintrag bleibt der Song, Tap auf den Programmpunkt stört nicht', () => {
        tick(224.1);
        expect(engine.getState().loopSectionId).toBe('d#1');
        expect(engine.getState().currentEntryId).toBe('e-d');
        bridge.actions = [];
        engine.selectEntry('p-gebet');
        tick(247.9);
        tick(224.05); // Live loopt zurück
        expect(bridge.actions).toEqual([]);
        expect(bridge.loop.enabled).toBe(true);
        expect(engine.getState().loopSectionId).toBe('d#1');
        expect(engine.getState().currentEntryId).toBe('e-d');
      });

      it('„Loop beenden" → läuft zu Ende und ohne Stopp in den Song nach dem Programmpunkt', () => {
        tick(224.1);
        engine.loopSection('d', 'd#1', false);
        tick(247.9);
        tick(248.1); // aus dem Loop heraus
        expect(engine.getState().loopSectionId).toBeUndefined();
        tick(271.9);
        tick(272.2); // Songende von D
        expect(bridge.actions).not.toContain('stop');
        expect(bridge.actions).toContain('pos:80');
        expect(engine.getState().currentEntryId).toBe('e-c');
      });

      it('Next im Loop queuet den Song (nicht den Programmpunkt) und wartet das Loop-Ende ab', () => {
        tick(224.1);
        engine.nextSong();
        expect(engine.getState().queued).toEqual({ songId: 'c', entryId: 'e-c' });
        tick(229);
        tick(232.2); // Taktgrenze im +LOOPFULL wird ignoriert
        expect(jumps()).toEqual([]);
      });
    });
  });

  describe('Played-Tracking', () => {
    it('markPlayed togglet', () => {
      engine.markPlayed('e-a', true);
      expect(engine.getState().playedEntryIds).toEqual(['e-a']);
      engine.markPlayed('e-a', false);
      expect(engine.getState().playedEntryIds).toEqual([]);
    });
  });
});
