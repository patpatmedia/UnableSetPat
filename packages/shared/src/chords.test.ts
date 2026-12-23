import { describe, expect, it } from 'vitest';
import {
  buildChordStrip,
  buildChordTimeline,
  chordAtPosition,
  chordChartForSong,
  chordFileSlug,
  chordStripOffset,
  continuesIntoNextSong,
  currentChordItemKey,
  isChordFileName,
  isValidChordSymbol,
  loopStripView,
  markLoopInStrip,
  parseChordChart,
  readablePixelsPerBeat,
  stripBeatAt,
  visibleChordStripItems,
  type ChordChart,
  type ChordChartFile,
  type ChordStripViewport,
  adaptiveChordPixelsPerBeat,
  chordChartsFromLiveClips,
  chordClipsForLive,
  chordStripBasePixelsPerBeat,
  nashvilleNumber,
} from './chords.js';
import type { Section, Song } from './types.js';

function section(name: string, startBeat: number, lengthBeats: number): Section {
  return { id: `${name}@${startBeat}`, name, startBeat, lengthBeats };
}

function song(title: string, startBeat: number, sections: Section[], extra: Partial<Song> = {}): Song {
  const end = sections.length > 0 ? Math.max(...sections.map((s) => s.startBeat + s.lengthBeats)) : startBeat + 16;
  return {
    id: `${title}@${startBeat}`,
    title,
    tags: [],
    startBeat,
    lengthBeats: end - startBeat,
    sections,
    autoplayNext: true,
    stopAfter: false,
    ...extra,
  };
}

function chart(input: unknown): ChordChart {
  const result = parseChordChart(input);
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.chart;
}

// Song at beat 100: Intro (8 beats), Verse (16), Chorus (16)
const songA = song('Neonlicht', 100, [
  section('Intro', 100, 8),
  section('Verse', 108, 16),
  section('Chorus', 124, 16),
]);
const chartA = chart({
  song: 'Neonlicht',
  timeSig: [4, 4],
  sections: [
    { name: 'Intro', bars: 2, chords: [{ beat: 0, chord: 'Am' }, { beat: 4, chord: 'F' }] },
    { name: 'Verse', bars: 4, chords: [{ beat: 0, chord: 'C' }, { beat: 8, chord: 'G/B' }] },
    { name: 'Chorus', bars: 4, chords: [{ beat: 0, chord: 'F' }, { beat: 6.5, chord: 'G' }] },
  ],
});
const songB = song('Sturmfahrt', 140, [section('Intro', 140, 8), section('Drop', 148, 16)]);
const chartB = chart({
  song: 'Sturmfahrt',
  sections: [
    { name: 'Intro', bars: 2, chords: [] },
    { name: 'Drop', bars: 4, chords: [{ beat: 0, chord: 'Em' }] },
  ],
});

describe('parseChordChart', () => {
  it('normalizes bars to beats and keeps optional fields', () => {
    const result = parseChordChart({
      version: 1,
      song: ' Neonlicht ',
      key: 'Am',
      source: 'Neonlicht_Sheet.pdf',
      timeSig: [6, 8],
      sections: [{ name: 'Verse', bars: 2, chords: [{ beat: 0, chord: 'Am' }, { beat: 1.5, chord: 'C' }] }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.chart.song).toBe('Neonlicht');
    expect(result.chart.key).toBe('Am');
    expect(result.chart.sections[0].lengthBeats).toBe(6); // 6/8 = 3 quarter beats per bar
    expect(result.chart.sections[0].bars).toBe(2);
  });

  it('reports readable errors instead of throwing', () => {
    const result = parseChordChart({
      song: '',
      timeSig: [4, 3],
      sections: [
        { name: 'Verse', bars: 2, lengthBeats: 10, chords: [{ beat: 0, chord: 'H7' }] },
        { name: 'Chorus', bars: 1, chords: [{ beat: 2, chord: 'C' }, { beat: 1, chord: 'G' }, { beat: 4, chord: 'F' }] },
        { bars: 1, chords: 'C G' },
      ],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const text = result.errors.join('\n');
    expect(text).toContain('song: required');
    expect(text).toContain('timeSig');
    expect(text).toContain('"H7" is not a chord symbol');
    expect(text).toContain('strictly increasing');
    expect(text).toContain('outside the section');
    expect(text).toContain('sections[2].name');
    expect(text).toContain('sections[2].chords: required array');
  });

  it('flags disagreeing bars/lengthBeats and missing lengths', () => {
    const result = parseChordChart({ song: 'X', sections: [{ name: 'A', chords: [] }, { name: 'B', bars: 2, lengthBeats: 6, chords: [] }] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join('\n')).toMatch(/needs "bars" or "lengthBeats"/);
    expect(result.errors.join('\n')).toMatch(/disagree/);
  });

  it('rejects non-objects and empty sections', () => {
    expect(parseChordChart(null).ok).toBe(false);
    expect(parseChordChart([]).ok).toBe(false);
    expect(parseChordChart({ song: 'X', sections: [] }).ok).toBe(false);
  });

  it('warns about chord-less sections but accepts them', () => {
    const result = parseChordChart({ song: 'X', sections: [{ name: 'Break', bars: 1, chords: [] }] });
    expect(result.ok).toBe(true);
    expect(result.warnings).toHaveLength(1);
  });
});

describe('chord symbols and file names', () => {
  it('accepts common spellings', () => {
    for (const chord of ['C', 'Am7', 'F/A', 'Bbmaj7', 'C#m7b5', 'Gsus4', 'D7(b9)', 'Bdim', 'N.C.', 'E°', 'Cadd9/E']) {
      expect(isValidChordSymbol(chord), chord).toBe(true);
    }
  });
  it('rejects inconsistent spellings', () => {
    for (const chord of ['am', 'H', 'C G', 'C/', 'Xm', '']) {
      expect(isValidChordSymbol(chord), chord).toBe(false);
    }
  });
  it('slugs titles for file names', () => {
    expect(chordFileSlug('Wie schön du bist + Dein Thron')).toBe('wie-schon-du-bist-dein-thron');
    expect(chordFileSlug('04.2_Würdig')).toBe('04-2-wurdig');
    expect(isChordFileName('neonlicht.chords.json')).toBe(true);
    expect(isChordFileName('../x.chords.json')).toBe(false);
    expect(isChordFileName('.hidden.chords.json')).toBe(false);
    expect(isChordFileName('neonlicht.json')).toBe(false);
  });
});

describe('chordChartForSong', () => {
  const files: ChordChartFile[] = [
    { file: 'neonlicht.chords.json', chart: chartA },
    { file: 'other.chords.json', chart: { ...chartB, song: 'Something else', songId: 'Sturmfahrt@140' } },
    { file: 'herzschlag.chords.json', chart: { ...chartB, song: 'Heart' } },
  ];
  it('matches by song id, title, then file slug', () => {
    expect(chordChartForSong(songA, files)).toBe(chartA);
    expect(chordChartForSong(songB, files)?.song).toBe('Something else');
    expect(chordChartForSong({ id: 'x', title: 'Herzschlag' }, files)?.song).toBe('Heart');
    expect(chordChartForSong({ id: 'y', title: 'Unknown' }, files)).toBeUndefined();
  });
  it('returns nothing for ambiguous titles', () => {
    expect(chordChartForSong(songA, [...files, { file: 'dup.chords.json', chart: chartA }])).toBeUndefined();
  });
});

describe('buildChordTimeline', () => {
  it('anchors chart sections at the matching Live sections', () => {
    const timeline = buildChordTimeline(songA, chartA);
    expect(timeline.map((s) => [s.name, s.startBeat, s.lengthBeats])).toEqual([
      ['Intro', 100, 8],
      ['Verse', 108, 16],
      ['Chorus', 124, 16],
    ]);
    expect(timeline[2].chords).toEqual([
      { chord: 'F', startBeat: 124, endBeat: 130.5 },
      { chord: 'G', startBeat: 130.5, endBeat: 140 },
    ]);
  });

  it('uses name + occurrence, and follows on for unmatched sections', () => {
    const live = song('X', 0, [section('Chorus', 0, 8), section('Verse', 8, 8), section('Chorus', 16, 8)]);
    const c = chart({
      song: 'X',
      sections: [
        { name: 'Chorus', bars: 2, chords: [{ beat: 0, chord: 'C' }] },
        { name: 'Pre', bars: 2, chords: [{ beat: 0, chord: 'D' }] },
        { name: 'Chorus', bars: 2, chords: [{ beat: 0, chord: 'E' }] },
      ],
    });
    expect(buildChordTimeline(live, c).map((s) => s.startBeat)).toEqual([0, 8, 16]);
  });

  it('cuts a section that runs into the next one', () => {
    const live = song('X', 0, [section('A', 0, 4), section('B', 4, 4)]);
    const c = chart({ song: 'X', sections: [{ name: 'A', bars: 2, chords: [{ beat: 0, chord: 'C' }, { beat: 6, chord: 'G' }] }, { name: 'B', bars: 1, chords: [] }] });
    const timeline = buildChordTimeline(live, c);
    expect(timeline[0].lengthBeats).toBe(4);
    expect(timeline[0].chords).toEqual([{ chord: 'C', startBeat: 0, endBeat: 4 }]);
  });

  it('places charts sequentially when Live has no sections', () => {
    const live = song('X', 32, []);
    const timeline = buildChordTimeline(live, chartA);
    expect(timeline.map((s) => s.startBeat)).toEqual([32, 40, 56]);
  });
});

describe('chordAtPosition', () => {
  const timeline = buildChordTimeline(songA, chartA);
  it('finds section and chord', () => {
    const at = chordAtPosition(timeline, 133);
    expect(at.section?.name).toBe('Chorus');
    expect(at.chord?.chord).toBe('G');
    expect(at.nextChord).toBeUndefined();
    expect(chordAtPosition(timeline, 110).chord?.chord).toBe('C');
    expect(chordAtPosition(timeline, 110).nextChord?.chord).toBe('G/B');
  });
  it('has no chord before the first one or after the chart', () => {
    const before = chordAtPosition(timeline, 99);
    expect(before.section).toBeUndefined();
    expect(before.chord).toBeUndefined();
    expect(before.nextChord?.chord).toBe('Am');
    expect(chordAtPosition(timeline, 140).chord).toBeUndefined();
  });
  it('holds the previous chord into a section without a chord on beat 0', () => {
    const live = song('X', 0, [section('A', 0, 4), section('B', 4, 4)]);
    const c = chart({ song: 'X', sections: [{ name: 'A', bars: 1, chords: [{ beat: 0, chord: 'C' }] }, { name: 'B', bars: 1, chords: [{ beat: 2, chord: 'G' }] }] });
    const at = chordAtPosition(buildChordTimeline(live, c), 5);
    expect(at.section?.name).toBe('B');
    expect(at.chord?.chord).toBe('C');
  });
  it('handles empty timelines', () => {
    expect(chordAtPosition([], 10)).toEqual({ sectionIndex: -1 });
  });
});

describe('continuesIntoNextSong', () => {
  it('follows the host autoplay/STOP rules', () => {
    expect(continuesIntoNextSong(songA, songB)).toBe(true);
    expect(continuesIntoNextSong({ ...songA, stopAfter: true }, songB)).toBe(false);
    expect(continuesIntoNextSong({ ...songA, autoplayNext: false }, songB)).toBe(false);
    expect(continuesIntoNextSong(songA, undefined)).toBe(false); // last song
    expect(continuesIntoNextSong(songA, { ...songB, skip: true })).toBe(false);
    expect(continuesIntoNextSong(songA, songB, true)).toBe(false); // queued jump
  });
});

describe('buildChordStrip', () => {
  it('lays out the current song in strip beats with sections', () => {
    const strip = buildChordStrip({ current: { song: songA, chart: chartA } });
    expect(strip.songEndBeat).toBe(40);
    const sections = strip.items.filter((i) => i.kind === 'section');
    expect(sections.map((s) => [s.startBeat, s.endBeat])).toEqual([[0, 8], [8, 24], [24, 40]]);
    expect(strip.items.some((i) => i.kind === 'song')).toBe(false);
  });

  it('appends the next song behind a separator when playback continues', () => {
    const strip = buildChordStrip({ current: { song: songA, chart: chartA }, next: { song: songB, chart: chartB } });
    const separator = strip.items.find((i) => i.kind === 'song');
    expect(separator).toMatchObject({ title: 'Sturmfahrt', startBeat: 40 });
    const nextItems = strip.items.filter((i) => 'songIndex' in i && i.songIndex === 1);
    // empty Intro stays as a labelled gap, then the first chord section (Drop)
    expect(nextItems.map((i) => (i.kind === 'chord' ? i.chord : i.kind === 'section' ? i.name : ''))).toEqual([
      'Intro',
      'Drop',
      'Em',
    ]);
    expect(nextItems.find((i) => i.kind === 'chord')?.startBeat).toBe(48);
  });

  it('shows nothing of a next song without chord data', () => {
    const strip = buildChordStrip({ current: { song: songA, chart: chartA }, next: { song: songB } });
    expect(strip.items.some((i) => i.kind === 'song' || ('songIndex' in i && i.songIndex === 1))).toBe(false);
  });

  it('is empty without chart for the current song', () => {
    expect(buildChordStrip({ current: { song: songA }, next: { song: songB, chart: chartB } }).items).toEqual([]);
  });

  it('cuts chart content past the song end', () => {
    const short = { ...songA, lengthBeats: 30 };
    const strip = buildChordStrip({ current: { song: short, chart: chartA } });
    const max = Math.max(...strip.items.map((i) => (i.kind === 'song' ? i.startBeat : i.endBeat)));
    expect(max).toBe(30);
  });

  it('skips sections that end up empty (past the song end)', () => {
    const live = song('X', 0, [section('A', 0, 4), section('B', 4, 4)]);
    // The second "A" has no locator, follows the first one at beat 12 — past the song end
    const c = chart({ song: 'X', sections: [{ name: 'A', bars: 3, chords: [{ beat: 0, chord: 'C' }] }, { name: 'A', bars: 1, chords: [] }] });
    const strip = buildChordStrip({ current: { song: live, chart: c } });
    expect(strip.items.filter((i) => i.kind === 'section')).toHaveLength(1);
  });
});

describe('layout', () => {
  const strip = buildChordStrip({ current: { song: songA, chart: chartA }, next: { song: songB, chart: chartB } });
  const viewport: ChordStripViewport = { width: 800, pixelsPerBeat: 20, playheadFraction: 0.25 };

  it('derives the offset from the position only', () => {
    expect(stripBeatAt(songA, 110)).toBe(10);
    expect(chordStripOffset(10, viewport)).toBe(10 * 20 - 200);
    // a jump just recomputes
    expect(chordStripOffset(0, viewport)).toBe(-200);
    expect(chordStripOffset(-4, viewport)).toBe(-280); // pre-roll before the song
  });

  it('returns only items intersecting the viewport', () => {
    // At beat 10 the viewport spans strip beats 0..40 (-200..600 px around 200)
    const visible = visibleChordStripItems(strip, 10, viewport);
    const labels = visible.map((p) => p.item.key);
    expect(labels).toContain('0:s1c0'); // C at 8
    expect(labels).not.toContain('1:s1c0'); // Em at 48 is not yet visible
    const c = visible.find((p) => p.item.key === '0:s1c0');
    expect(c).toMatchObject({ x: 160, width: 160 });
  });

  it('shows the start of the next section and next song ahead of time', () => {
    // Near the end of the Verse: the Chorus is already on screen
    expect(visibleChordStripItems(strip, 20, viewport).map((p) => p.item.key)).toContain('0:s2');
    // Near the end of the song: separator + next song's first chord are visible
    const keys = visibleChordStripItems(strip, 36, viewport).map((p) => p.item.key);
    expect(keys).toContain('1:Sturmfahrt@140');
    expect(keys).toContain('1:s1c0');
  });

  it('respects overscan', () => {
    const tight = visibleChordStripItems(strip, 10, { ...viewport, width: 40, playheadFraction: 0 });
    const loose = visibleChordStripItems(strip, 10, { ...viewport, width: 40, playheadFraction: 0, overscan: 400 });
    expect(loose.length).toBeGreaterThan(tight.length);
  });

  it('highlights the current chord', () => {
    expect(currentChordItemKey(strip, 30.5)).toBe('0:s2c1');
    expect(currentChordItemKey(strip, -2)).toBeUndefined();
    expect(currentChordItemKey(buildChordStrip({ current: { song: songA } }), 5)).toBeUndefined();
  });
});

describe('markLoopInStrip', () => {
  const strip = buildChordStrip({ current: { song: songA, chart: chartA } });

  it('markiert die Section, dahinter bleibt die echte nächste stehen', () => {
    const looped = markLoopInStrip(strip, 8, 24);
    expect(looped.items.filter((item) => item.kind !== 'loop')).toEqual(strip.items);
    expect(looped.items.filter((item) => item.kind === 'loop')).toMatchObject([{ startBeat: 8, endBeat: 24 }]);
  });

  it('ohne Akkorde oder Länge keine Markierung', () => {
    const empty = buildChordStrip({ current: { song: songA } });
    expect(markLoopInStrip(empty, 8, 24)).toBe(empty);
    expect(markLoopInStrip(strip, 8, 8)).toBe(strip);
  });
});

describe('loopStripView', () => {
  const loop = { startBeat: 8, endBeat: 24 };
  /** Linker und rechter Rand der Section im Bild. */
  const edges = (beat: number, section: typeof loop, width: number, pixelsPerBeat: number) => {
    const view = loopStripView(beat, section, { width, pixelsPerBeat, playheadFraction: 0.25 });
    const at = (edge: number) => view.playheadX + (edge - beat) * view.pixelsPerBeat;
    return { left: at(section.startBeat), right: at(section.endBeat), ...view };
  };

  it('Section steht still, nur die Linie wandert', () => {
    const start = edges(8, loop, 640, 20);
    const end = edges(24, loop, 640, 20);
    expect(start).toMatchObject({ left: 12, right: 332, pixelsPerBeat: 20, playheadX: 12 });
    expect(end).toMatchObject({ left: 12, right: 332, pixelsPerBeat: 20, playheadX: 332 });
  });

  it('zu breite Section wird passend verkleinert', () => {
    const view = edges(16, loop, 344, 40);
    expect(view.pixelsPerBeat).toBe(20);
    expect(view.left).toBeCloseTo(12);
    expect(view.right).toBeCloseTo(332);
  });

  it('extrem lange Section bleibt lesbar und scrollt nur in ihren Grenzen', () => {
    const long = { startBeat: 0, endBeat: 200 };
    expect(edges(0, long, 400, 40)).toMatchObject({ pixelsPerBeat: 8, left: 12, playheadX: 12 });
    expect(edges(100, long, 400, 40).playheadX).toBe(100);
    expect(edges(200, long, 400, 40).right).toBeCloseTo(388);
  });

  it('lange Section mit schnellen Wechseln bleibt groß genug und scrollt mit', () => {
    const long = { startBeat: 0, endBeat: 64 };
    const view = { width: 400, pixelsPerBeat: 60, playheadFraction: 0.25, minPixelsPerBeat: 40 };
    expect(loopStripView(0, long, view)).toEqual({ pixelsPerBeat: 40, playheadX: 12 });
    expect(loopStripView(32, long, view)).toEqual({ pixelsPerBeat: 40, playheadX: 100 });
    expect(loopStripView(64, long, view)).toEqual({ pixelsPerBeat: 40, playheadX: 388 });
    // Nie größer als außerhalb des Loops
    expect(loopStripView(32, long, { ...view, minPixelsPerBeat: 90 }).pixelsPerBeat).toBe(60);
    // Passt sie lesbar ins Bild, bleibt sie ganz stehen
    expect(loopStripView(32, long, { ...view, minPixelsPerBeat: 5 }).pixelsPerBeat).toBe(8);
  });

  it('readablePixelsPerBeat: der engste Akkord im Loop zählt, andere nicht', () => {
    const chord = (key: string, startBeat: number, endBeat: number, songIndex: 0 | 1 = 0) =>
      ({ kind: 'chord', key, chord: 'C', startBeat, endBeat, songIndex }) as const;
    const strip = {
      songEndBeat: 24,
      items: [chord('a', 0, 0.5), chord('b', 8, 12), chord('c', 12, 13), chord('d', 13, 24), chord('n', 14, 14.25, 1)],
    };
    expect(readablePixelsPerBeat(strip, loop, () => 40)).toBe(40);
    expect(readablePixelsPerBeat(strip, { startBeat: 13, endBeat: 24 }, () => 44)).toBe(4);
    expect(readablePixelsPerBeat(strip, { startBeat: 30, endBeat: 40 }, () => 40)).toBe(0);
  });
});

describe('Akkord-Laufband: Zoom', () => {
  const chord = (key: string, startBeat: number, endBeat: number) =>
    ({ kind: 'chord', key, chord: 'C', startBeat, endBeat, songIndex: 0 }) as const;
  // Ganze Takte, dann ab Beat 32 Achtel-Wechsel (0,5 Beats)
  const strip = {
    songEndBeat: 64,
    items: [
      chord('a', 0, 16),
      chord('b', 16, 32),
      ...Array.from({ length: 8 }, (_, i) => chord(`f${i}`, 32 + i * 0.5, 32.5 + i * 0.5)),
      chord('c', 36, 64),
    ],
  };

  it('Basis-Zoom aus sichtbaren Takten', () => {
    expect(chordStripBasePixelsPerBeat(800, 10)).toBe(20);
    expect(chordStripBasePixelsPerBeat(800, 2)).toBe(100);
  });

  it('zoomt bei langsamen Wechseln raus, höchstens auf die Hälfte', () => {
    expect(adaptiveChordPixelsPerBeat(strip, 2, 20)).toBe(10);
    // Ein Akkord pro Takt: so weit raus, dass jeder noch 72 px hat (72 / 4 Beats)
    const bars = { songEndBeat: 64, items: Array.from({ length: 16 }, (_, i) => chord(`t${i}`, i * 4, i * 4 + 4)) };
    expect(adaptiveChordPixelsPerBeat(bars, 20, 20)).toBe(18);
    expect(adaptiveChordPixelsPerBeat(bars, 20, 20, { minFactor: 1 })).toBe(20);
  });

  it('zoomt bei schnellen Wechseln rein, höchstens maxFactor', () => {
    expect(adaptiveChordPixelsPerBeat(strip, 31, 20)).toBe(60);
    expect(adaptiveChordPixelsPerBeat(strip, 31, 20, { maxFactor: 10 })).toBe(144);
  });

  it('Mindestbreite je Akkord: nur lange Namen zoomen rein', () => {
    const bars = {
      songEndBeat: 80,
      items: [chord('kurz', 0, 2), { ...chord('lang', 60, 62), chord: 'Gsus4' }],
    };
    const options = { minFactor: 1, minChordPx: (item: { chord: string }) => item.chord.length * 20 };
    expect(adaptiveChordPixelsPerBeat(bars, 1, 20, options)).toBe(20);
    expect(adaptiveChordPixelsPerBeat(bars, 60, 20, options)).toBe(50);
  });

  it('blendet weich ein: kein Sprung zwischen benachbarten Positionen', () => {
    let previous = adaptiveChordPixelsPerBeat(strip, 0, 20);
    for (let beat = 0; beat <= 48; beat += 0.25) {
      const value = adaptiveChordPixelsPerBeat(strip, beat, 20);
      expect(Math.abs(value - previous)).toBeLessThan(3);
      previous = value;
    }
    expect(adaptiveChordPixelsPerBeat(strip, 50, 20)).toBe(10);
  });

  // Zwei schnelle Passagen mit ruhiger Lücke dazwischen
  const fast = (prefix: string, from: number) =>
    Array.from({ length: 8 }, (_, i) => chord(`${prefix}${i}`, from + i * 0.5, from + 0.5 + i * 0.5));
  const twoPassages = (gap: number) => ({
    songEndBeat: 200,
    items: [chord('a', 0, 32), ...fast('x', 32), chord('g', 36, 36 + gap), ...fast('y', 36 + gap), chord('z', 40 + gap, 200)],
  });

  it('bleibt drin, wenn gleich die nächste schnelle Stelle kommt (Lücke bis 4 Takte)', () => {
    const close = twoPassages(12);
    for (let beat = 34; beat <= 50; beat += 0.5) {
      expect(adaptiveChordPixelsPerBeat(close, beat, 20)).toBe(60);
    }
  });

  it('zoomt bei langer ruhiger Lücke dazwischen wieder raus', () => {
    const far = twoPassages(40);
    expect(adaptiveChordPixelsPerBeat(far, 34, 20)).toBe(60);
    expect(adaptiveChordPixelsPerBeat(far, 56, 20)).toBe(10);
    expect(adaptiveChordPixelsPerBeat(far, 77, 20)).toBe(60);
    expect(adaptiveChordPixelsPerBeat(far, 56, 20, { holdGapBeats: 64 })).toBe(60);
  });
});

describe('Akkord-Spur in Ableton', () => {
  const liveSong: Song = {
    id: 'koenig@100',
    title: '09_Der König ist geboren',
    tags: [],
    startBeat: 100,
    lengthBeats: 40,
    autoplayNext: true,
    stopAfter: false,
    sections: [
      { id: 'k#0', name: 'Count in', startBeat: 100, lengthBeats: 4 },
      { id: 'k#1', name: 'Instrumental Intro', startBeat: 104, lengthBeats: 8 },
      { id: 'k#2', name: 'Intro', startBeat: 112, lengthBeats: 28 },
    ],
  };

  it('baut aus Clips ein Chart mit den Live-Sections (gültig, gewinnt per songId)', () => {
    const { files, ignored } = chordChartsFromLiveClips(
      [liveSong],
      [
        { name: 'E', timeBeats: 104, lengthBeats: 12 },
        { name: 'A', timeBeats: 120, lengthBeats: 8 },
        { name: 'Clip 3', timeBeats: 130 },
        { name: 'G', timeBeats: 500 }, // außerhalb jedes Songs
      ],
    );
    expect(ignored).toEqual(['Clip 3']);
    expect(files).toHaveLength(1);
    const chart = files[0].chart;
    expect(parseChordChart(chart).ok).toBe(true);
    expect(chart.songId).toBe('koenig@100');
    expect(chart.sections.map((section) => section.name)).toEqual(['Count in', 'Instrumental Intro', 'Intro']);
    // E klingt ins Intro hinein → Intro beginnt mit E, Wechsel auf A bei Beat 8
    expect(chart.sections[2].chords).toEqual([
      { beat: 0, chord: 'E' },
      { beat: 8, chord: 'A' },
    ]);
    expect(chordChartForSong(liveSong, files)).toBe(chart);
  });

  it('schreibt JSON-Akkorde nur für Songs ohne Clips auf der Spur', () => {
    const file = {
      file: '09-der-konig-ist-geboren.chords.json',
      chart: {
        version: 1 as const,
        song: '09_Der König ist geboren',
        timeSig: [4, 4] as [number, number],
        sections: [
          { name: 'Instrumental Intro', lengthBeats: 8, chords: [{ beat: 0, chord: 'E' }] },
          { name: 'Intro', lengthBeats: 16, chords: [{ beat: 0, chord: 'E' }, { beat: 8, chord: 'A' }] },
        ],
      },
    };
    const result = chordClipsForLive([liveSong], [file], []);
    expect(result.songs).toEqual(['09_Der König ist geboren']);
    expect(result.clips).toEqual([
      { startBeats: 104, lengthBeats: 8, chord: 'E' },
      { startBeats: 112, lengthBeats: 8, chord: 'E' },
      { startBeats: 120, lengthBeats: 8, chord: 'A' },
    ]);
    expect(chordClipsForLive([liveSong], [file], [{ name: 'E', timeBeats: 104 }]).clips).toEqual([]);
  });
});

describe('nashvilleNumber', () => {
  it('rechnet Akkorde in Stufen der Tonart um', () => {
    expect(nashvilleNumber('E', 'E')).toBe('1');
    expect(nashvilleNumber('A', 'E')).toBe('4');
    expect(nashvilleNumber('B7', 'E')).toBe('57');
    expect(nashvilleNumber('C#m', 'E')).toBe('6m');
    expect(nashvilleNumber('A/C#', 'E')).toBe('4/6');
    expect(nashvilleNumber('Dsus', 'G')).toBe('5sus');
    expect(nashvilleNumber('F', 'G')).toBe('b7');
    expect(nashvilleNumber('Bb', 'F')).toBe('4');
    expect(nashvilleNumber('Gb', 'Db')).toBe('4');
  });
  it('Moll-Tonarten zählen von der parallelen Dur-Tonart', () => {
    expect(nashvilleNumber('Am', 'Am')).toBe('6m');
    expect(nashvilleNumber('C', 'A-Moll')).toBe('1');
    expect(nashvilleNumber('E', 'c#m')).toBe('1');
  });
  it('ohne Tonart oder bei N.C. keine Nummer', () => {
    expect(nashvilleNumber('E', undefined)).toBeUndefined();
    expect(nashvilleNumber('E', '?')).toBeUndefined();
    expect(nashvilleNumber('N.C.', 'E')).toBeUndefined();
  });
});
