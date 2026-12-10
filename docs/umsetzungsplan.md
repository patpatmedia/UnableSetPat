# Umsetzungsplan

Stand: **M0–M6 und M9 geliefert** plus Teile von M7/M8 (QR, mDNS, OSC-Out-
Feed, TTS, Clock-Aktionen, Show-Presets, Zwei-Listen-Prinzip, PWA,
2000+-Marker-Skalierung). Offen: Canvas/Scripting + Electron-Hülle (M7),
Multi-File-Projekte/BandHelper-Import (M8), Lyrics aus MIDI-Clips,
MIDI-Learn-UI, Weg B (Max for Live).
Dieses Dokument hält die Architektur-Entscheidungen und offenen Fragen fest.

**M6-Design:** Die Redundanz spiegelt Kommandos (Play/Stop/Jumps/Position/
Mixer) per OSC an weitere AbletonOSC-Rigs und hält sie über Drift-Messung +
Korrektur (Schwelle 0,25 Beats) in Sync — die Korrektur greift nur über der
Schwelle und „schaltet sich ab", sobald die Rigs synchron laufen. Bewusst
kein eigenes Host-zu-Host-Protokoll: die Backup-Maschine braucht nur Live +
AbletonOSC, keinen zweiten UnableSet-Host.

## Getroffene Entscheidungen (M0)

| Thema | Entscheidung | Begründung |
|---|---|---|
| Ableton-Bridge | **Weg A**: OSC gegen das AbletonOSC-Remote-Script (MIT) | Kein Max for Live/Suite nötig, läuft mit Live 11/12. Hinter dem `AbletonBridge`-Interface gekapselt, Weg B (M4L, beat-genau) später austauschbar. |
| State-Lib Client | **Zustand** | Konsistent mit bestehenden Repos (cable-planner), minimaler Boilerplate, selektive Subscriptions für 10-Hz-Transport-Updates ohne Re-Render-Kaskaden. Redux Toolkit brächte hier nur Zeremonie — der Client hält ohnehin keinen eigenen Wahrheits-State. |
| Server-Framework | Express 4 + `ws` | Battle-tested, riesiges Ökosystem, läuft problemlos auf Pi 5/arm64. |
| Host-Ports | HTTP 4400, OSC 11000/11001 (AbletonOSC-Defaults) | Alles per CLI-Flag änderbar. |
| Positions-Sync | Listener für Tempo/Playing/Taktart, Polling (~10 Hz) für `current_song_time` nur bei laufendem Playback | AbletonOSC liefert keine zuverlässigen Beat-Callbacks; Polling ist im LAN < 1 ms RTT. Beat-genaue Callbacks kommen mit Weg B. |
| Fehlerphilosophie | Bridge/Host loggen und degradieren graceful, crashen nie hart; Heartbeat (2 s) erkennt Live-Verlust, Reconnect ist Normalzustand | Bühnen-Grundsatz aus dem Brief: ein Absturz darf die Show nie stoppen. |
| Song-IDs | `slug@startBeat` | Stabil über Reloads, gleichnamige Songs bleiben unterscheidbar. |

## Paketstruktur

```
packages/
  shared/   Datenmodell, WS-Protokoll, OSC-Adressen, Beat-Mathe (PROTOCOL.md)
  bridge/   AbletonBridge-Interface + OscAbletonBridge (Weg A) + Locator-Parser
  server/   Host: HostStore (Wahrheitsquelle), WS-Broadcast, REST, Static-Serve
  client/   React-PWA: Zustand-Store, WS-Reconnect, Setlist-/Transport-View
```

Später: `apps/desktop` (Electron-Hülle, M7), `packages/bridge-m4l` (Weg B).

## Plan M1–M9 (Kurzfassung)

1. **M1 – Read-Only bühnenstabil:** Restdauer-/Gesamtdauer-Berechnung,
   Performance-View (reduziert), Section-Erkennung, Reconnect-Härtung,
   Langzeit-Test gegen echtes Live. *Erst danach Steuerung.*
2. **M2 – Steuerung & Jumps:** Jump-Modi (quantized/endOfSection/endOfSong/
   dynamic/manual) als reine, unit-getestete Funktionen über
   (Position, Tempo, Taktart, Ziel); Queue + Highlight; Safe Mode; Autoplay/
   STOP/SONG-END-Verhalten; Tastatur-Shortcuts.
3. **M3 – Setlist-Editor:** Drag & Drop, Overrides, Tags/Suche,
   Speichern/Laden als JSON im Live-Projektordner, Plaintext-Import/-Export,
   Song mehrfach, Sets/Gig-Struktur.
4. **M4 – Lyrics/Chords + Views**, **M5 – MIDI/OSC/Mixer**,
   **M6 – Redundanz**, **M7 – Canvas/Scripting/Electron**,
   **M8 – Differenzierer**, **M9 – Politur** — wie im Brief priorisiert.

## Offene Entscheidungen (bitte klären)

Die sechs Punkte aus dem Brief, mit Empfehlung:

1. **Ableton-Bridge:** Empfehlung: bei Weg A bleiben, Weg B (Max for Live) als
   M2/M4-Zusatz für beat-genaue Quantisierung. → *Umgesetzt: Weg A, Interface
   ist austauschbar.*
2. **Live-Version(en):** Empfehlung: Live 11 + 12, nur Arrangement-View bis
   einschließlich M5; Session-View-Support als separates Post-M5-Thema.
3. **Electron für v1:** Empfehlung: nein — reiner Server-Prozess (Pi-freundlich),
   Electron-Hülle in M7.
4. **State-Lib:** Zustand (siehe oben) — Veto möglich, Wechsel wäre jetzt noch billig.
5. **Scope:** Empfehlung: M0–M5 strikt zuerst; aus M8 einzig die
   Clock-Aktionen vorziehen (klein, hoher Nutzen), Rest nach Parität.
6. **Produktname:** `UnableSet` bleibt Platzhalter; Repo-/Package-Namen sind
   darauf ausgelegt, einmalig global umbenannt zu werden (vor M3 entscheiden,
   danach wird es teurer).

## Risiken

- **AbletonOSC-Antwortformate** (z. B. `cue_points`) sind nicht formal
  spezifiziert — der Parser ist tolerant gebaut; gegen echtes Live 11 und 12
  verifizieren (M1).
- **Quantisierung ohne Beat-Callbacks** (Weg A) hängt an der Genauigkeit von
  Tempo + Polling-Position; Latenz wird ab M2 gemessen und geloggt.
- **iPadOS-PWA-Eigenheiten** (Wake-Lock, WS im Hintergrund) werden ab M4 auf
  echter Hardware getestet.

## Open job: Edit mode in rehearsal mode (Probemodus)

*Self-contained job description for a future Claude Code run (English on
purpose). Requested by Patrick, 10.12.2026. Base logic is delivered on branch
`feat/rehearsal-edit-mode`; see "Delivered" vs "Remaining" below.*

### Goal

Patrick wants to prepare notes anywhere in the set during rehearsal without
moving Ableton. In rehearsal mode (Settings → Dieses Gerät → Probemodus)
there is a toggle **Live / Bearbeiten** in the Performance view.

- **Live mode** (default): behaves as before. Clicking a song (setlist panel)
  or a section (progress bar) cues/jumps in Ableton.
- **Edit mode („Bearbeiten“)**: you can jump anywhere — songs and sections,
  including other songs — **without changing Ableton**. The display shows the
  state at the jumped-to position (song, section, song notes, section notes,
  ending, „Danach“, later chords …). Section notes and song notes can be
  edited there. The sections themselves are **read-only** (no rename, move,
  delete or length change; no setlist reorder).
- **Transport exception:** in edit mode **Play, Pause (= Continue) and Stop**
  stay fully functional and keep sending their transport commands to Ableton,
  because they do not change the material. **All other clicks** in edit mode
  are navigation (local view cursor) or note editing only and send no
  Ableton/AbleSet command (no cue, jump, „Jetzt“, „Nächster Takt“, Prev/Next,
  loop, played-marker, setlist structure change, project open, mixer, raw OSC).
- **Note editor target binding (live and edit mode):** when the section-note
  editor opens, it stores its target (setlist, entry, `songId`, `sectionId`)
  of the section it was opened on. If playback moves on to the next section
  while typing (live mode) or the view cursor moves (edit mode), the open
  field stays with the original section, and saving or leaving (blur) writes
  the note to that **original** section, not to the section shown now. The
  display itself may keep following the current section in live mode.

### Acceptance criteria

1. In rehearsal mode (unlocked view) the Performance view shows a
   Live/Bearbeiten switch (`role="radiogroup"`, German labels). Without
   rehearsal mode, or with the view locked, the app behaves exactly as before
   (effective mode is always `live`).
2. Live mode: every click sends the same messages as before (song entry →
   `queue`, program item → `selectEntry`, section → `queue` with `sectionId`).
3. Edit mode: clicking a setlist entry or a section only moves a local view
   cursor (`entryId` + `songId` + `sectionId`); no message is sent to the host.
4. Edit mode: jumping into another song works; the display (title, section,
   notes, ending, „Danach“, progress bar highlight) follows the cursor.
   Unknown/out-of-range ids leave the cursor unchanged; an unknown section in
   a known song falls back to the song start.
5. Edit mode: Play, Continue and Stop (buttons, Space/S shortcuts, canvas
   commands) still reach Ableton; the display stays on the cursor.
6. Edit mode: queue/jump/next-bar/prev/next/loop/markPlayed/setlist structure
   messages are never sent, whatever code path tries (central guard).
7. Edit mode: song notes, description, ending, „Danach“, section notes and
   program-item title/notes can be edited at the cursor position and are saved
   through the existing `setlistUpdate` path; a setlist update that changes
   anything else (order, entries, other overrides, `sections`) is blocked.
8. Prev/Next (buttons, ←/→, N/P) in edit mode step the cursor through the
   setlist instead of cueing in Ableton.
9. Switching back to Live discards the cursor; the display returns to the
   playback position. Leaving rehearsal mode also resets to Live.
10. The edit mode is not persisted: a reload always starts in Live.
11. Note editor binding: open the section-note editor in section A, playback
    (live) or the view cursor (edit) moves to section B, then save (Enter /
    ⌘/Strg+Enter) or leave (blur) → the note lands in A, B's note is
    unchanged. If the target no longer exists (locator reload), nothing is
    written.

### Delivered by the base-logic PR (`feat/rehearsal-edit-mode`)

- `packages/client/src/editMode.ts` (pure, no I/O) + `editMode.test.ts`:
  `classifyMessage` / `isMessageAllowed` (transport / navigation / noteEdit /
  structure / session), `isNoteOnlyChange`, `canEditInMode`, `handleClick`,
  `moveCursor`, `stepCursor`, `resolveDisplay`, `cursorFromPlayback`.
- Store: `playbackMode` (`live | edit`, not persisted), `viewCursor`,
  `selectPlaybackMode` (edit only while rehearsal mode is on and unlocked).
- `ws.ts`: central send guard — in edit mode only transport (play / continue /
  stop), note-only setlist updates and housekeeping (ping, settings, refreshes)
  leave the client.
- `navigation.ts`: `navigate()` / `stepSong()` used by the setlist panel,
  progress bar, Prev/Next buttons and ←/→ shortcuts.
- Performance view: Live/Bearbeiten switch, display driven by the cursor,
  playhead only on the playing song, „✎ angezeigt“ marker in the setlist
  panel, jump buttons in the queue banner and „Loop beenden“ disabled/hidden.
- E2E: `Probemodus Bearbeiten: …` in `e2e/stage-flows.spec.ts`.
- **Criterion 11 (note editor target binding) — delivered** for section
  notes: `packages/client/src/noteEditorTarget.ts` (pure reducer
  `noteEditorReducer` open/close, `saveTarget`, `sectionNoteTarget`,
  `applySectionNote`) + `noteEditorTarget.test.ts`; `InlineEdit` got
  `onOpen`/`onClose` and compares the draft with the value at open time;
  the Performance view saves through the stored target. E2E `Probemodus
  Live: Section-Notiz landet in der Section, in der der Editor geöffnet
  wurde`.

### Remaining

- UI polish: clearer visual difference between playing and viewed position
  (e.g. second marker in the progress bar), a „zur Live-Position“ shortcut
  inside edit mode, indicator on other tabs while edit mode is active (the
  guard is global, the switch only lives in the Performance view).
- Show chords at the cursor once the chord-scroll PR (`feat/chord-scroll`)
  lands; Lyrics/Sheets views could follow the cursor too.
- Test against real Ableton Live (AbletonOSC) on stage hardware.
- iPad/touch: tap targets in the progress bar, no accidental edit opening while
  navigating, long-press behaviour.
- Decide whether to persist the mode (currently deliberately not persisted).
- Keyboard shortcut to toggle Live/Bearbeiten; ↑/↓ for prev/next section.
- Same binding for the song-level fields (song notes, description, ending,
  „Danach“): they are still saved to the entry that is current when saving;
  if playback crosses into the next song while typing, they could land on
  the next song. Not part of criterion 11; extend `noteEditorTarget` to
  entry-level targets.
- Edge cases: cursor after a locator reload when ids change (currently falls
  back to the playback display), duplicate songs in a setlist (cursor keeps
  the clicked entry), MIDI/OSC remote actions (`oscRemote`, MIDI mappings) run
  on the host and are **not** affected by the client-side guard.

## Deferred / not decided

Ideas that Patrick has explicitly parked. Nothing here is planned or in
progress; do not build it unless Patrick asks again.

### Control pads with Ableton (to-do item „Pads steuern mit ableset?“)

Status: **deferred, not decided.** Patrick does not want to build this for now.

The idea as it was noted:

- The first eight tracks of the Live set, with their volume controllable from
  the app (and thus in Ableton).
- Track names shown small and compact in the performance view.
- Optionally a level meter per track (unclear whether the bridge/AbletonOSC can
  deliver this at all).
- Two or three parameters per track that can be changed from the app.

Open questions if it is picked up later: which tracks count as „pads“ (fixed
first eight vs. configurable), what the AbletonOSC bridge can read and write for
volume, meters and device parameters, and where this fits in the performance
layout without crowding the transport and section views.
