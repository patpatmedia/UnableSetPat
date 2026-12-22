import { describe, expect, it } from 'vitest';
import { PlayheadClock } from './playheadClock.js';

const BPM = 120;
const truth = (ms: number) => (ms * BPM) / 60_000;
const at = (ms: number, positionBeats = truth(ms)) => ({ isPlaying: true, bpm: BPM, positionBeats, ms });

/** Spielt Meldungen ab ({gesendet, angekommen}) und liefert die Anzeige pro Frame. */
function run(arrivals: { sent: number; at: number }[], untilMs: number): number[] {
  const clock = new PlayheadClock();
  const queue = [...arrivals];
  const frames: number[] = [];
  for (let now = 0; now <= untilMs; now += 16) {
    while (queue[0] && queue[0].at <= now) {
      const { sent, at: arrived } = queue.shift()!;
      clock.update(at(sent), arrived);
    }
    frames.push(clock.positionAt(now));
  }
  return frames;
}

describe('PlayheadClock', () => {
  it('läuft trotz Zittern und 600-ms-Aussetzer gleichmäßig vorwärts und bleibt nah an der Wahrheit', () => {
    let last = 0;
    const arrivals = Array.from({ length: 100 }, (_, i) => {
      const sent = i * 100;
      last = Math.max(last, sent + ((i * 37) % 60) + (i % 30 === 29 ? 600 : 0));
      return { sent, at: last };
    });
    const frames = run(arrivals, 9900);
    for (let i = 40; i < frames.length; i++) {
      const step = frames[i]! - frames[i - 1]!;
      expect(step).toBeGreaterThan(truth(16) * 0.4);
      expect(step).toBeLessThan(truth(16) * 2);
      expect(Math.abs(frames[i]! - truth(i * 16))).toBeLessThan(0.2);
    }
  });

  it('übernimmt Sprünge vor und zurück sofort', () => {
    const clock = new PlayheadClock();
    clock.update(at(0, 100), 0);
    clock.update(at(100, 32), 100);
    expect(clock.positionAt(100)).toBe(32);
    clock.update(at(200, 64), 200);
    expect(clock.positionAt(200)).toBe(64);
  });

  it('folgt auch einem kleinen Sprung zurück nach kurzer Zeit', () => {
    const clock = new PlayheadClock();
    clock.update(at(0, 10), 0);
    for (let ms = 100; ms <= 800; ms += 100) clock.update(at(ms, 9 + truth(ms)), ms);
    expect(clock.positionAt(800)).toBeCloseTo(9 + truth(800), 1);
  });

  it('ignoriert wiederholte Meldungen derselben Position', () => {
    const clock = new PlayheadClock();
    clock.update(at(0, 8), 0);
    clock.update(at(90, 8), 90);
    expect(clock.positionAt(90)).toBeCloseTo(8 + truth(90));
  });

  it('steht bei Stopp exakt auf der gemeldeten Position und läuft ohne Verbindung nicht davon', () => {
    const clock = new PlayheadClock();
    clock.update(at(0, 0), 0);
    expect(clock.positionAt(60_000)).toBe(truth(2000));
    clock.update({ isPlaying: false, bpm: BPM, positionBeats: 3 }, 60_100);
    expect(clock.positionAt(61_000)).toBe(3);
  });

  it('springt am Loop-Ende selbst zurück und läuft trotz verspäteter Meldungen glatt weiter', () => {
    const clock = new PlayheadClock();
    clock.setLoop({ startBeat: 8, endBeat: 16 });
    const real = (ms: number) => 8 + (truth(ms) % 8);
    let previous = 8;
    for (let now = 0; now <= 12_000; now += 10) {
      // Jede Meldung kommt 80 ms zu spät an
      if (now % 100 === 80) clock.update(at(now - 80, real(now - 80)), now);
      if (now < 1000) continue;
      const shown = clock.positionAt(now);
      expect(shown).toBeGreaterThanOrEqual(8);
      expect(shown).toBeLessThan(16);
      if (now > 1000) {
        const step = (shown - previous + 8) % 8;
        expect(step).toBeGreaterThan(0);
        expect(step).toBeLessThan(truth(10) * 2);
      }
      previous = shown;
    }
  });

  it('läuft nach dem Ende des Loops normal über die Section hinaus', () => {
    const clock = new PlayheadClock();
    clock.setLoop({ startBeat: 8, endBeat: 16 });
    clock.update(at(0, 15.9), 0);
    clock.setLoop(undefined);
    expect(clock.positionAt(500)).toBeCloseTo(16.9);
  });
});
