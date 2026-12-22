/**
 * Ruhig laufende Playhead-Uhr zwischen den ~100-ms-Meldungen aus Live.
 *
 * Meldungen kommen im WLAN ungleichmäßig an (iPads bündeln Pakete zum
 * Stromsparen). Die Uhr läuft deshalb im Songtempo weiter und gleicht
 * Abweichungen weich aus, statt bei jeder Meldung neu anzusetzen. Eine
 * Meldung kann nur zu spät kommen, nie zu früh: Liegt sie vor der Uhr, geht die
 * Uhr nach (zügig aufholen); liegt sie dahinter, war sie meist nur verspätet.
 * Große Abweichungen sind echte Sprünge und gelten sofort.
 */

export interface PlayheadUpdate {
  isPlaying: boolean;
  positionBeats: number;
  bpm: number;
}

/** So lange läuft die Uhr ohne neue Meldung weiter (Verbindung weg → stehen bleiben). */
const MAX_EXTRAPOLATION_MS = 2000;
/** Ab dieser Abweichung (in Songzeit) ist es ein Sprung. */
const JUMP_MS = 900;
/** Korrekturen verteilen sich über diese Zeit. */
const BLEND_MS = 150;
const CATCH_UP = 0.3;
const FALL_BACK = 0.05;
/** Direkt nach Start/Sprung ist die erste Meldung evtl. alt: voll aufholen. */
const SETTLE_MS = 500;
/** So viele deutlich spätere Meldungen in Folge → kleiner Sprung zurück, keine Verspätung. */
const LATE_MS = 250;
const LATE_COUNT = 6;

export class PlayheadClock {
  private last: PlayheadUpdate = { isPlaying: false, positionBeats: 0, bpm: 0 };
  private anchorBeats = 0;
  private anchorAt = 0;
  private correction = 0;
  private snappedAt = 0;
  private lateInARow = 0;

  update(next: PlayheadUpdate, at: number): void {
    const { last } = this;
    // Gleiche Position noch einmal (z. B. weil sich nur die Queue geändert hat): nichts Neues
    if (
      next.isPlaying &&
      last.isPlaying &&
      next.positionBeats === last.positionBeats &&
      next.bpm === last.bpm
    ) {
      return;
    }
    const shown = this.positionAt(at);
    this.last = { isPlaying: next.isPlaying, positionBeats: next.positionBeats, bpm: next.bpm };
    const beatsPerMs = next.bpm / 60_000;
    const error = next.positionBeats - shown;
    this.lateInARow = error < -LATE_MS * beatsPerMs ? this.lateInARow + 1 : 0;

    if (
      !next.isPlaying ||
      !last.isPlaying ||
      next.bpm <= 0 ||
      Math.abs(error) > JUMP_MS * beatsPerMs ||
      this.lateInARow >= LATE_COUNT
    ) {
      this.anchorBeats = next.positionBeats;
      this.correction = 0;
      this.snappedAt = at;
      this.lateInARow = 0;
    } else {
      const catchUp = at - this.snappedAt < SETTLE_MS ? 1 : CATCH_UP;
      this.anchorBeats = shown;
      this.correction = error * (error > 0 ? catchUp : FALL_BACK);
    }
    this.anchorAt = at;
  }

  positionAt(now: number): number {
    const { isPlaying, bpm } = this.last;
    if (!isPlaying || bpm <= 0) return this.anchorBeats;
    const elapsed = Math.min(MAX_EXTRAPOLATION_MS, Math.max(0, now - this.anchorAt));
    return this.anchorBeats + (elapsed * bpm) / 60_000 + this.correction * Math.min(1, elapsed / BLEND_MS);
  }
}
