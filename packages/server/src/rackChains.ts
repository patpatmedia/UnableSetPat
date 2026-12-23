/**
 * Welche Chain ist im Instrument-Rack einer Spur gerade gewählt?
 *
 * Lives API liefert nur den Wert des Chain Selectors und die Chain-Namen, nicht
 * die Bereiche der Chains. Die stehen im gespeicherten Set (.als = gzip-XML)
 * und werden daraus einmal gelesen — im Host, nicht in Live. Ohne lesbares Set
 * bleibt nur der Zahlenwert: lieber keinen Namen anzeigen als einen falschen.
 */

import { createReadStream } from 'node:fs';
import { createGunzip } from 'node:zlib';
import type { TrackChain } from '@unableset/shared';

export interface ChainZone {
  name: string;
  min: number;
  max: number;
}

/** Spur im gespeicherten Set; `zones` = Chains des ersten Instrument-Racks mit mehreren Chains. */
export interface SavedTrack {
  name: string;
  zones: ChainZone[];
}

interface OpenRack {
  tag: string;
  chains: Partial<ChainZone>[];
}

const TAGS =
  /<(\/?)(Tracks|MidiTrack|AudioTrack|GroupTrack|\w+GroupDevice|(?:Instrument|Drum|AudioEffect|MidiEffect|Return)Branch|BranchSelectorRange|EffectiveName|Min|Max)(?=[\s/>])([^>]*)>/g;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeXml(value: string): string {
  return value.replace(/&(#x?[\da-f]+|\w+);/gi, (whole, entity: string) => {
    if (!entity.startsWith('#')) return ENTITIES[entity] ?? whole;
    const code = /^#x/i.test(entity) ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** Liest die Spuren samt Chain-Bereichen aus dem Set-XML, Stück für Stück. */
export class SetXmlScanner {
  readonly tracks: SavedTrack[] = [];
  /** Alle Spuren gelesen — der Rest der Datei ist uninteressant. */
  done = false;
  private rest = '';
  private track: { name?: string; zones: ChainZone[] } | undefined;
  private readonly racks: OpenRack[] = [];
  private readonly branches: Partial<ChainZone>[] = [];
  private inRange = false;

  write(chunk: string): void {
    if (this.done) return;
    const text = this.rest + chunk;
    // Angefangenes Tag am Ende für das nächste Stück aufheben
    const lastOpen = text.lastIndexOf('<');
    const cut = lastOpen > text.lastIndexOf('>') ? lastOpen : text.length;
    this.rest = text.slice(cut);
    for (const [, slash, tag, attributes] of text.slice(0, cut).matchAll(TAGS)) {
      if (slash) this.close(tag);
      else if (!attributes.endsWith('/')) this.open(tag);
      else this.value(tag, /\bValue="([^"]*)"/.exec(attributes)?.[1]);
      if (this.done) return;
    }
  }

  private open(tag: string): void {
    if (tag === 'BranchSelectorRange') this.inRange = true;
    else if (tag.endsWith('Track')) this.track = { zones: [] };
    else if (tag.endsWith('GroupDevice')) this.racks.push({ tag, chains: [] });
    else if (tag.endsWith('Branch')) {
      const branch: Partial<ChainZone> = {};
      if (tag !== 'ReturnBranch') this.racks.at(-1)?.chains.push(branch);
      this.branches.push(branch);
    }
  }

  private close(tag: string): void {
    if (tag === 'Tracks') this.done = this.tracks.length > 0;
    else if (tag === 'BranchSelectorRange') this.inRange = false;
    else if (tag.endsWith('Branch')) this.branches.pop();
    else if (tag.endsWith('GroupDevice')) {
      const rack = this.racks.pop();
      // Wie im Remote Script: erstes Instrument-Rack direkt auf der Spur mit mehreren Chains
      if (!rack || this.racks.length > 0 || rack.tag !== 'InstrumentGroupDevice') return;
      if (!this.track || this.track.zones.length > 0 || rack.chains.length < 2) return;
      this.track.zones = rack.chains.map(({ name = '', min = 0, max = 0 }) => ({ name, min, max }));
    } else if (tag.endsWith('Track') && this.track) {
      this.tracks.push({ name: this.track.name ?? '', zones: this.track.zones });
      this.track = undefined;
    }
  }

  private value(tag: string, value: string | undefined): void {
    if (value === undefined) return;
    const branch = this.branches.at(-1);
    if (tag === 'EffectiveName') {
      // Der erste Name nach dem Öffnen gehört der Spur bzw. Chain, spätere den Geräten darin
      const owner = branch ?? this.track;
      if (owner) owner.name ??= decodeXml(value);
    } else if (this.inRange && branch) {
      if (tag === 'Min') branch.min = Number(value);
      else if (tag === 'Max') branch.max = Number(value);
    }
  }
}

export async function readSavedTracks(path: string): Promise<SavedTrack[]> {
  const scanner = new SetXmlScanner();
  const file = createReadStream(path);
  const xml = createGunzip();
  file.on('error', (error) => xml.destroy(error));
  file.pipe(xml);
  xml.setEncoding('utf8');
  try {
    for await (const chunk of xml) {
      scanner.write(chunk as string);
      if (scanner.done) break;
    }
  } finally {
    file.destroy();
  }
  return scanner.tracks;
}

export interface LiveRack {
  value: number;
  names: string[];
}

/**
 * Gewählte Chain; ohne passenden Stand im gespeicherten Set nur der Zahlenwert.
 * `undefined`: Alle Chains liegen auf demselben Bereich und klingen immer
 * zusammen — da gibt es nichts zu wählen, also auch nichts anzuzeigen.
 */
export function activeChain(
  rack: LiveRack,
  trackIndex: number,
  trackName: string,
  saved: readonly SavedTrack[],
): TrackChain | undefined {
  const sameName = saved.filter((track) => track.name === trackName);
  // Ungespeichert verschobene Spuren: der Name entscheidet, wenn er eindeutig ist
  const track = saved[trackIndex]?.name === trackName ? saved[trackIndex] : sameName.length === 1 ? sameName[0] : undefined;
  if (!track || track.zones.length !== rack.names.length) return { value: rack.value };
  const [first] = track.zones;
  if (track.zones.every(({ min, max }) => min === first.min && max === first.max)) return undefined;
  const active = rack.names.filter((_, i) => rack.value >= track.zones[i].min && rack.value <= track.zones[i].max);
  return { value: rack.value, name: active.join(' + ') };
}

/**
 * Chain-Bereiche des offenen Sets. Gelesen wird nur, wenn Live den Set-Pfad
 * meldet: beim Verbinden, beim Neuladen der Spuren und über „Chain-Namen laden".
 */
export class SavedSet {
  tracks: SavedTrack[] = [];
  private path = '';

  constructor(
    private readonly onChange: () => void,
    private readonly log: (message: string) => void,
  ) {}

  async load(path: string): Promise<void> {
    if (path !== this.path) {
      this.path = path;
      this.tracks = [];
      this.onChange();
    }
    if (!path) return;
    try {
      const tracks = await readSavedTracks(path);
      if (path !== this.path) return; // inzwischen ist ein anderes Set offen
      this.tracks = tracks;
      this.onChange();
      this.log(`Chain-Bereiche gelesen: ${tracks.filter((track) => track.zones.length > 0).length} Spur(en) mit Rack`);
    } catch (error) {
      // z. B. Live auf einem anderen Rechner: dann bleibt es beim Zahlenwert
      this.log(`Chain-Bereiche nicht lesbar: ${error instanceof Error ? error.message : error}`);
    }
  }
}
