import { describe, expect, it } from 'vitest';
import { chainLabel, splitTrackLabel } from './trackLabel.js';

describe('splitTrackLabel', () => {
  it('trennt die Nummer am Anfang samt Trennzeichen ab', () => {
    expect(splitTrackLabel('1 STANDARD PAD')).toEqual({ number: '1', name: 'STANDARD PAD' });
    expect(splitTrackLabel('4-STUTTERPAD')).toEqual({ number: '4', name: 'STUTTERPAD' });
    expect(splitTrackLabel('6 Magic / Strings')).toEqual({ number: '6', name: 'Magic / Strings' });
  });

  it('lässt Namen ohne Nummer ganz', () => {
    expect(splitTrackLabel('live PADS')).toEqual({ number: '', name: 'live PADS' });
  });
});

describe('chainLabel', () => {
  it('zeigt den Chain-Namen, ohne bekannte Bereiche den Wert, ohne Chain einen Strich', () => {
    expect(chainLabel({ value: 2, name: 'Warm Pad' })).toBe('Warm Pad');
    expect(chainLabel({ value: 2 })).toBe('Chain-Wert 2');
    expect(chainLabel({ value: 9, name: '' })).toBe('–');
  });
});
