/**
 * Guide-Spuren wie in AbleSet (ableset.com/docs/guide-tracks): Flags im
 * Spurnamen steuern, wann eine Spur (z. B. Cue-Ansagen) hörbar ist.
 *
 * - `+GUIDE`: normal hörbar; stumm, solange die aktuelle Section loopt oder
 *   ein Sprung (nicht die natürlich nächste Section) gecuet ist.
 * - `+LOOPGUIDE` (auch `+GUIDELOOP`): nur hörbar, solange geloopt wird.
 * - `+JUMPGUIDE`: nur hörbar, solange ein Sprung gecuet ist.
 *
 * Flags sind case-sensitiv (wie AbleSet), mehrere pro Spur sind möglich.
 * Geschaltet wird nur beim Wechsel des Soll-Zustands — eine Hand-Einstellung
 * im Mixer bleibt bis zum nächsten Wechsel stehen.
 */

import { jumpTargetBeats, sectionAtBeat, type EngineState, type Song, type TrackInfo } from '@unableset/shared';

export interface GuideFlags {
  guide: boolean;
  loop: boolean;
  jump: boolean;
}

const flag = (name: string, token: string) => new RegExp(`(^|\\s)\\+${token}(?=\\s|$)`).test(name);

/** Guide-Flags im Spurnamen, oder `undefined` für normale Spuren. */
export function guideFlags(trackName: string): GuideFlags | undefined {
  const flags: GuideFlags = {
    guide: flag(trackName, 'GUIDE'),
    loop: flag(trackName, 'LOOPGUIDE') || flag(trackName, 'GUIDELOOP'),
    jump: flag(trackName, 'JUMPGUIDE'),
  };
  return flags.guide || flags.loop || flags.jump ? flags : undefined;
}

export interface GuideSituation {
  looping: boolean;
  jumping: boolean;
}

/** Soll die Spur stumm sein? */
export function guideMuted(flags: GuideFlags, situation: GuideSituation): boolean {
  const audible =
    (flags.guide && !situation.looping && !situation.jumping) ||
    (flags.loop && situation.looping) ||
    (flags.jump && situation.jumping);
  return !audible;
}

const EPSILON = 1e-6;

/**
 * Loop: ein Section-Loop ist aktiv. Sprung: gecuet ist etwas anderes als das,
 * was ohnehin als Nächstes kommt (die nächste Section bzw. der nächste Song
 * der Setlist aus der letzten Section heraus).
 */
export function guideSituation(
  engine: Pick<EngineState, 'loopSectionId' | 'queued'>,
  songs: readonly Song[],
  positionBeats: number,
  nextSongId: string | undefined,
): GuideSituation {
  const looping = engine.loopSectionId !== undefined;
  const queued = engine.queued;
  if (!queued) return { looping, jumping: false };
  const target = songs.find((song) => song.id === queued.songId);
  if (!target) return { looping, jumping: false };
  const current = songs.find(
    (song) => positionBeats >= song.startBeat - EPSILON && positionBeats < song.startBeat + song.lengthBeats - EPSILON,
  );
  const section = current ? sectionAtBeat(current, positionBeats) : undefined;
  if (!current || !section) return { looping, jumping: true };
  const sectionEnd = section.startBeat + section.lengthBeats;
  const isLastSection = sectionEnd >= current.startBeat + current.lengthBeats - EPSILON;
  const targetSection = queued.sectionId ? target.sections.find((s) => s.id === queued.sectionId) : undefined;
  const targetBeat = jumpTargetBeats(target, targetSection, 0, [4, 4]);
  // Nächste Section im selben Song (oder direkt anschließender Song)
  if (Math.abs(targetBeat - sectionEnd) < EPSILON) return { looping, jumping: false };
  // Aus der letzten Section in den nächsten Song der Setlist (ohne Section-Wahl)
  if (isLastSection && !queued.sectionId && target.id === nextSongId) return { looping, jumping: false };
  return { looping, jumping: true };
}

/** Schaltet Guide-Spuren bei Zustandswechseln stumm/laut. */
export class GuideTrackController {
  /** Zuletzt gesetzter Soll-Zustand je Spurname (Indizes verschieben sich, Namen nicht). */
  private readonly applied = new Map<string, boolean>();

  /** Nach dem Wiedereinschalten einmal alles setzen (von Hand Geändertes ist hier unbekannt). */
  private forceNext = false;

  constructor(private readonly setMute: (trackIndex: number, mute: boolean) => void) {}

  /** Automatik aus: nichts mehr schalten, Stand vergessen. */
  release(): void {
    this.applied.clear();
    this.forceNext = true;
  }

  /** Gibt die geschalteten Spuren zurück (für Log/Tests). */
  update(tracks: readonly TrackInfo[], situation: GuideSituation): { name: string; mute: boolean }[] {
    const changed: { name: string; mute: boolean }[] = [];
    const seen = new Set<string>();
    for (const track of tracks) {
      const flags = guideFlags(track.name);
      if (!flags) continue;
      seen.add(track.name);
      const mute = guideMuted(flags, situation);
      const previous = this.applied.get(track.name);
      if (previous === mute) continue;
      this.applied.set(track.name, mute);
      // Beim ersten Blick nur schalten, wenn Live anders steht; danach bei
      // jedem Wechsel (die Spurliste kann veraltet sein)
      if (previous === undefined && track.mute === mute && !this.forceNext) continue;
      this.setMute(track.index, mute);
      changed.push({ name: track.name, mute });
    }
    this.forceNext = false;
    for (const name of [...this.applied.keys()]) if (!seen.has(name)) this.applied.delete(name);
    return changed;
  }
}
