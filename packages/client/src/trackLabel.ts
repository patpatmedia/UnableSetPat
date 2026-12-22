/** Spurname für die Leiste in der Performance-Ansicht: Nummer am Anfang getrennt vom Rest. */
export interface TrackLabel {
  /** Erstes Zeichen, wenn es eine Ziffer ist — sonst leer. */
  number: string;
  name: string;
}

/** `1 STANDARD PAD` → 1 / STANDARD PAD, `4-STUTTERPAD` → 4 / STUTTERPAD. */
export function splitTrackLabel(trackName: string): TrackLabel {
  const match = /^(\d)[\s\-_.:]*(.*)$/.exec(trackName.trim());
  return match ? { number: match[1], name: match[2] } : { number: '', name: trackName.trim() };
}
