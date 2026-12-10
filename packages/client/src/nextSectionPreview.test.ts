import { describe, expect, it } from 'vitest';
import type { Section, Song } from '@unableset/shared';
import {
  MAX_NATURAL_STEP_BEATS,
  nextSectionPreviewAnimation as anim,
  nextSectionPreviewState as state,
} from './nextSectionPreview.js';

function section(id: string, startBeat: number, lengthBeats: number, note?: string): Section {
  return { id, name: id.toUpperCase(), startBeat, lengthBeats, ...(note !== undefined ? { note } : {}) };
}

function song(sections: Section[], id = 'song@0'): Song {
  return {
    id,
    title: 'Song',
    startBeat: 0,
    lengthBeats: 1000,
    sections,
    autoplayNext: false,
    stopAfter: false,
  } as Song;
}

// verse 0–32, chorus 32–64 (Notiz), bridge 64–80 (ohne Notiz), outro 80–96 (Notiz)
const demo = song([
  section('verse', 0, 32, 'leise'),
  section('chorus', 32, 32, 'alle rein'),
  section('bridge', 64, 16),
  section('outro', 80, 16, 'ritardando'),
]);

describe('nextSectionPreviewState', () => {
  it('zeigt die Vorschau genau ab der Hälfte der aktuellen Section', () => {
    expect(state(demo, 15.99, true).showPreview).toBe(false);
    const half = state(demo, 16, true);
    expect(half.showPreview).toBe(true);
    expect(half.currentId).toBe('verse');
    expect(half.next).toEqual({ id: 'chorus', name: 'CHORUS', note: 'alle rein' });
    expect(state(demo, 31.9, true).showPreview).toBe(true);
  });

  it('wechselt am Section-Start auf die nächste Section und blendet die Vorschau aus', () => {
    const s = state(demo, 32, true);
    expect(s.currentId).toBe('chorus');
    expect(s.showPreview).toBe(false);
  });

  it('letzte Section: keine Vorschau', () => {
    const s = state(demo, 95, true);
    expect(s.currentId).toBe('outro');
    expect(s.next).toBeUndefined();
    expect(s.showPreview).toBe(false);
  });

  it('nächste Section ohne Notiz (oder nur Leerzeichen): keine Vorschau', () => {
    expect(state(demo, 60, true).next).toBeUndefined();
    expect(state(demo, 60, true).showPreview).toBe(false);
    const blank = song([section('a', 0, 8), section('b', 8, 8, '   ')]);
    expect(state(blank, 6, true).showPreview).toBe(false);
  });

  it('trimmt die Notiz der nächsten Section', () => {
    const s = song([section('a', 0, 8), section('b', 8, 8, '  2x  ')]);
    expect(state(s, 4, true).next?.note).toBe('2x');
  });

  it('Sections mit Länge 0 sind nie aktuell und werden als „nächste" übersprungen', () => {
    const s = song([section('a', 0, 8), section('marker', 8, 0, 'nie gespielt'), section('b', 8, 8, 'Chor')]);
    expect(state(s, 8, true).currentId).toBe('b');
    expect(state(s, 4, true).next?.id).toBe('b');
    const onlyZero = song([section('z', 0, 0, 'x')]);
    expect(state(onlyZero, 0, true).currentId).toBeUndefined();
    expect(state(onlyZero, 0, true).showPreview).toBe(false);
  });

  it('ohne Song oder außerhalb aller Sections: keine Vorschau', () => {
    expect(state(undefined, 10, true).showPreview).toBe(false);
    expect(state(demo, 500, true).currentId).toBeUndefined();
    expect(state(demo, 500, true).showPreview).toBe(false);
  });
});

describe('nextSectionPreviewAnimation', () => {
  it('fade-in, wenn die Hälfte beim normalen Abspielen erreicht wird', () => {
    expect(anim(state(demo, 15.8, true), state(demo, 16.1, true), false)).toBe('fade-in');
  });

  it('slide beim natürlichen Übergang in die vorgeschaute Section', () => {
    expect(anim(state(demo, 31.8, true), state(demo, 32.1, true), false)).toBe('slide');
  });

  it('keine Animation, solange sich nichts ändert', () => {
    expect(anim(state(demo, 20, true), state(demo, 20.2, true), false)).toBe('none');
    expect(anim(state(demo, 2, true), state(demo, 2.2, true), false)).toBe('none');
  });

  it('Seek/Sprung: kein Fade und kein Slide', () => {
    // vorwärts in die zweite Hälfte gesprungen
    expect(anim(state(demo, 4, true), state(demo, 20, true), false)).toBe('none');
    // Sprung über mehr als MAX_NATURAL_STEP_BEATS in die vorgeschaute Section
    expect(anim(state(demo, 31, true), state(demo, 32 + MAX_NATURAL_STEP_BEATS, true), false)).toBe('none');
    // zurück (z. B. Loop-Rücksprung oder Seek)
    expect(anim(state(demo, 31.9, true), state(demo, 16.5, true), false)).toBe('none');
    expect(anim(state(demo, 40, true), state(demo, 32.1, true), false)).toBe('none');
  });

  it('Songwechsel: keine Animation', () => {
    const other = song(demo.sections, 'other@0');
    expect(anim(state(demo, 31.9, true), state(other, 32.1, true), false)).toBe('none');
  });

  it('gestoppt oder gerade gestartet/gestoppt: keine Animation', () => {
    expect(anim(state(demo, 31.9, false), state(demo, 32.1, false), false)).toBe('none');
    expect(anim(state(demo, 31.9, true), state(demo, 32.1, false), false)).toBe('none');
    expect(anim(state(demo, 15.9, false), state(demo, 16.1, true), false)).toBe('none');
  });

  it('kein vorheriger Zustand (erster Render): keine Animation', () => {
    expect(anim(undefined, state(demo, 16.1, true), false)).toBe('none');
  });

  it('prefers-reduced-motion: nie animieren', () => {
    expect(anim(state(demo, 15.8, true), state(demo, 16.1, true), true)).toBe('none');
    expect(anim(state(demo, 31.8, true), state(demo, 32.1, true), true)).toBe('none');
  });

  it('Übergang in eine Section ohne vorher sichtbare Vorschau: kein Slide', () => {
    // chorus → bridge: bridge hat keine Notiz, also gab es keine Vorschau
    expect(anim(state(demo, 63.9, true), state(demo, 64.1, true), false)).toBe('none');
  });
});
