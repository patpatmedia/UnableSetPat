# Bekannte Bugs: Playback, Loops und Akkord-Ansicht

Stand: 24.12.2026. Playback und Loops (1–7): Gefunden bei der Durchsicht von `setlistEngine.ts`,
nachgestellt mit der Engine und einer Test-Bridge, **nicht** am echten Live.

## Offen

### 1. Locators neu laden, während ein Loop läuft

- **Was passiert:** Section-IDs enthalten den Index im Song (`song@0#1`). Kommt
  vor der geloopten Section eine dazu oder fällt eine weg, zeigt
  `loopSectionId` nach dem Neuladen auf die falsche Section. Ein von Hand
  gesetzter Loop wird dann gelöst, ein Auto-Loop kurz aus- und wieder
  eingeschaltet (der Zähler von `+LOOP:n` beginnt neu).
- **Auch betroffen (aus dem Code):** eine gecuete Section, `queued.sectionId`
  hängt an derselben ID. Der Sprung kann in der falschen Section landen.
- **Bis dahin:** Im laufenden Loop oder mit gecueter Section nicht neu laden.
- **Lösung:** In `setSongs()` Loop und Queue über Song und Startbeat der alten
  Section auf die neue ID umziehen; gibt es sie nicht mehr, sauber lösen.

### 2. Verworfener Sprung wird trotzdem ausgeführt

- **Was passiert:** Liegt ein Locator-Sprung schon bei Live und man drückt ✕,
  springt der Host nach Ablauf der Frist selbst, falls Live nicht springt
  (`followArmedJump`). Springt Live, lässt sich das nicht mehr verhindern.
- **Lösung:** Beim Verwerfen merken, dass der Host nicht nachhelfen darf.

### 3. Kurze Takte: Neustart direkt nach dem Anfang springt doppelt

- **Was passiert:** Bei Takten bis 2 Beats (2/4, 3/8) den Song oder die Section
  kurz nach dem Anfang neu cuen: Position vor und nach Lives Rücksprung liegen
  beide in der Ankunfts-Toleranz (2 Beats). Der Host erkennt den Sprung nicht
  und springt nach der Frist noch einmal.
- **Lösung:** In `followArmedJump` auch bei Locator-Sprüngen einen deutlichen
  Rückschritt ans Ziel als Ankunft werten (wie schon bei der Loop-Klammer).

### 4. `+LOOP:1` spielt zweimal

- **Was passiert:** Der Loop wird erst nach dem ersten Umlauf gelöst.
- **Lösung:** Bei `count === 1` gar keinen Loop setzen, auch in `holdsInLoop`.

### 5. AbleSet `escapeLoop` genau am Loop-Ende wirkt nicht

- **Was passiert:** Meldet Live gerade das Loop-Ende, gilt schon die nächste
  Section als aktuell. Der Befehl trifft dann die falsche, der Auto-Loop wird
  sofort neu gesetzt. Der Knopf „Loop beenden“ ist nicht betroffen.
- **Lösung:** Beim Ausschalten immer den aktiven Loop (`loopSectionId`) nehmen.

### 6. Loop bleibt nach Stop → Programmpunkt → Play stehen

- **Was passiert:** Stop im Loop, Programmpunkt antippen, Play: Liegt der
  nächste Song im Arrangement **vor** dem Loop, bleiben Loop-Klammer und
  Anzeige („↻ Loop“) aktiv.
- **Lösung:** In `startAt()` den Loop lösen, wenn das Ziel außerhalb liegt.

### 7. Nach STOP kurz der falsche Song in der Anzeige

- **Was passiert:** Hält Live etwas hinter der Grenze an und beginnt dort direkt
  der Arrangement-Nachbar, kann die Anzeige auf diesen wechseln, obwohl laut
  Setlist ein anderer folgt. Play startet trotzdem den richtigen Song.
- **Lösung:** Im Stopp bei geparktem Ziel den Eintrag nicht nach der Position
  nachziehen.

### 8. Akkord-Laufband ruckelt am Songanfang hin und her

- **Aufgefallen:** 24.12.2026 bei `06.1_Macht hoch die Tür 1`. Gerät und
  Ansicht sind noch nicht bestätigt.
- **Wahrscheinliche Ursache:** der automatische Zoom (`adaptiveChordZoom`). Der
  Song beginnt mit 6 Beats ohne Akkorde, danach wechseln sie alle 3 Beats. Beim
  Heranzoomen rutschen weiter entfernte Akkorde kurz nach rechts, während die
  vorderen nach links laufen.
- **Gemessen** (reine Akkord-Ansicht, Simulator mit den echten Songdaten):
  iPhone hochkant betroffen, schmalste Kästen 47 → 74 px in 4 s, ab etwa
  Sekunde 13 zurück auf 50 px. iPhone quer und iPad: Zoom konstant, kein
  Ruckeln. Die Meldungen aus Live waren nach dem Songstart 27 s lang sauber
  (am Mac mitgelesen, nicht über WLAN).
- **Offen:** Tritt es in der reinen Akkord-Ansicht auf dem iPad auf, passt die
  Erklärung nicht. In der Performance-Ansicht ändert sich der Zoom laut
  Rechnung auch dort, wenn der adaptive Zoom an ist.
- **Bis dahin:** iPhone quer halten bzw. den adaptiven Zoom ausschalten.
- **Lösung:** Pro Song ein fester Zoom, passend zum engsten Akkord. Nachteil:
  auf dem iPhone hochkant durchgehend etwas weniger Akkorde voraus.

## Todo (noch nicht umsetzen)

### Akkord-Ansicht soll die Länge der MIDI-Clips beachten

- **Heute:** Ein Akkord gilt bis zum nächsten Akkord, höchstens bis zum Ende der
  Section (`buildChordTimeline`). Das Clip-Ende wird ignoriert, eine Lücke
  zwischen zwei Clips ist nicht zu sehen. Die Länge zählt nur an einer Stelle:
  Reicht ein Clip über den Anfang einer Section ohne eigenen Akkord am Anfang,
  beginnt sie mit ihm (`chordChartsFromLiveClips`).
- **Ziel:** Endet ein Clip vor dem nächsten, dort eine Lücke zeigen (kein Akkord).
- **Umsetzung:** optionale Länge pro Akkord im Chart, in `buildChordTimeline`,
  `chordAtPosition` und beim hervorgehobenen Akkord berücksichtigen. Akkorde aus
  JSON-Dateien haben keine Länge und gelten weiter bis zum nächsten.
- **Zuerst prüfen:** AbletonOSC liefert `clip.length`. Bei Clips mit aktivem Loop
  ist das vermutlich die Loop-Länge, nicht die gezogene Länge im Arrangement.
  Dann stattdessen `end_time - start_time` lesen (neues Remote Script nötig).
- **Achtung:** Zu kurz gezogene Clips im bestehenden Set würden dann als Lücken
  auffallen. Kleine Lücken eventuell überbrücken.

## Am echten Live prüfen

- **Verwirft Live einen übergebenen Locator-Sprung,** wenn danach die Position
  gesetzt wird? Der Host nimmt an: nein. Deshalb wartet „Jetzt springen“ in
  diesem Fall auf Lives Sprung an der nächsten Taktgrenze. Verwirft Live ihn
  doch, könnte „Jetzt“ dort wieder sofort springen.
- **Übergabe, dann sofort ein anderes Ziel und „Jetzt“:** Nimmt Live den alten
  Sprung nicht zurück, landet es danach am alten Ziel (nicht nachgestellt).

## Behoben am 23.12.2026

- „Jetzt springen“ sprang mit Locator am Ziel doppelt (Song begann neu).
- Gecueten Sprung kurz vor dem Loop-Ende verworfen: Der Loop kam nicht zurück.
- Cue auf das, was ohnehin als Nächstes kommt: Die Position wurde unnötig neu
  gesetzt (möglicher Ruckler). Jetzt läuft Live einfach durch.
