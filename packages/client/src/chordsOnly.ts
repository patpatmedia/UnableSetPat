/** Query-Parameter, der die reine Akkord-Ansicht öffnet (`/?akkorde`). */
export const CHORDS_ONLY_PARAM = 'akkorde';

export function isChordsOnlyUrl(search: string): boolean {
  return new URLSearchParams(search).has(CHORDS_ONLY_PARAM);
}
