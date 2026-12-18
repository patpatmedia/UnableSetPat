import { describe, expect, it } from 'vitest';
import type { Song, TrackInfo } from '@unableset/shared';
import { GuideTrackController, guideFlags, guideMuted, guideSituation } from './guideTracks.js';

const track = (index: number, name: string, mute = false): TrackInfo => ({ index, name, volume: 0.8, mute, solo: false });

const songA: Song = {
  id: 'a', title: 'A', tags: [], startBeat: 0, lengthBeats: 48, autoplayNext: true, stopAfter: false,
  sections: [
    { id: 'a#0', name: 'Vers', startBeat: 0, lengthBeats: 16 },
    { id: 'a#1', name: 'Chorus', startBeat: 16, lengthBeats: 16 },
    { id: 'a#2', name: 'Outro', startBeat: 32, lengthBeats: 16 },
  ],
};
const songB: Song = {
  id: 'b', title: 'B', tags: [], startBeat: 64, lengthBeats: 32, autoplayNext: true, stopAfter: false,
  sections: [{ id: 'b#0', name: 'Intro', startBeat: 64, lengthBeats: 32 }],
};
const songs = [songA, songB];

describe('Guide-Spuren', () => {
  it('liest die Flags aus dem Spurnamen (case-sensitiv, beide Loop-Schreibweisen)', () => {
    expect(guideFlags('CUES +GUIDE')).toEqual({ guide: true, loop: false, jump: false });
    expect(guideFlags('CUES +GUIDELOOP')).toEqual({ guide: false, loop: true, jump: false });
    expect(guideFlags('Cues +LOOPGUIDE')).toEqual({ guide: false, loop: true, jump: false });
    expect(guideFlags('Cues +GUIDE +JUMPGUIDE')).toEqual({ guide: true, loop: false, jump: true });
    expect(guideFlags('19-CUES')).toBeUndefined();
    expect(guideFlags('Cues +guide')).toBeUndefined();
  });

  it('Soll-Zustand je Situation', () => {
    const guide = guideFlags('CUES +GUIDE')!;
    const loop = guideFlags('CUES +GUIDELOOP')!;
    const jump = guideFlags('CUES +JUMPGUIDE')!;
    const normal = { looping: false, jumping: false };
    expect([guideMuted(guide, normal), guideMuted(loop, normal), guideMuted(jump, normal)]).toEqual([false, true, true]);
    const looping = { looping: true, jumping: false };
    expect([guideMuted(guide, looping), guideMuted(loop, looping), guideMuted(jump, looping)]).toEqual([true, false, true]);
    const jumping = { looping: false, jumping: true };
    expect([guideMuted(guide, jumping), guideMuted(loop, jumping), guideMuted(jump, jumping)]).toEqual([true, true, false]);
  });

  it('nächste Section oder nächster Song aus der letzten Section ist kein Sprung', () => {
    const base = { loopSectionId: undefined };
    expect(guideSituation({ ...base, queued: { songId: 'a', sectionId: 'a#1' } }, songs, 4, 'b').jumping).toBe(false);
    expect(guideSituation({ ...base, queued: { songId: 'a', sectionId: 'a#2' } }, songs, 4, 'b').jumping).toBe(true);
    expect(guideSituation({ ...base, queued: { songId: 'a', sectionId: 'a#0' } }, songs, 20, 'b').jumping).toBe(true);
    expect(guideSituation({ ...base, queued: { songId: 'b' } }, songs, 40, 'b').jumping).toBe(false);
    expect(guideSituation({ ...base, queued: { songId: 'b' } }, songs, 4, 'b').jumping).toBe(true);
    expect(guideSituation({ loopSectionId: 'a#1' }, songs, 20, 'b')).toEqual({ looping: true, jumping: false });
  });

  it('schaltet nur bei Wechseln, Hand-Einstellungen bleiben bis zum nächsten Wechsel', () => {
    const calls: string[] = [];
    const controller = new GuideTrackController((index, mute) => calls.push(`${index}:${mute}`));
    const tracks = [track(13, 'CUES +GUIDE'), track(14, 'CUES +GUIDELOOP'), track(15, 'Keys')];

    controller.update(tracks, { looping: false, jumping: false });
    expect(calls).toEqual(['14:true']); // Loop-Spur ist anfangs stumm zu schalten, +GUIDE steht schon richtig

    controller.update(tracks, { looping: false, jumping: false });
    expect(calls).toHaveLength(1); // nichts geändert → nichts gesendet

    controller.update(tracks, { looping: true, jumping: false });
    expect(calls.slice(1)).toEqual(['13:true', '14:false']);

    controller.update(tracks, { looping: false, jumping: false });
    expect(calls.slice(3)).toEqual(['13:false', '14:true']);
  });
});
