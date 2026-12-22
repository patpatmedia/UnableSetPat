# CPU-Analyse: UnableSet oder Ableton?

Gemessen am 22.12.2026 gegen 21 Uhr, während Live spielte. Rechner: MacBook
Pro M1 Pro (8 Kerne), 16 GB RAM, am Netzteil. Alles nur lesend.

## Ergebnis

Der UnableSet-Host ist nicht das Problem: Er braucht rund **2 % eines Kerns**.
Die meiste Last kommt von Ableton Live selbst. Danach folgt die
Browser-Anzeige auf demselben MacBook. Zum Messzeitpunkt war der Rechner
nicht überlastet (53–59 % frei, keine Temperaturwarnung). Knapp ist eher der
Arbeitsspeicher.

## Messwerte

100 % = ein voller Kern, insgesamt stehen 800 % zur Verfügung.

| Prozess | CPU | Bemerkung |
| --- | --- | --- |
| Ableton Live | 101–132 % | 8,7 GB Speicher |
| Firefox (3 Prozesse) | ca. 65–70 % | Hauptprozess, Grafik, ein Tab |
| WindowServer | ca. 44 % | zeichnet den Bildschirm für alle Programme |
| kernel_task | ca. 30 % | System |
| USB-Netzwerktreiber | ca. 16 % | Netzwerkadapter |
| Dante Virtual Soundcard | ca. 17–24 % | `dvs_ape` und `dvsd` |
| VS Code | ca. 15–25 % | |
| **UnableSet-Host** | **ca. 2 %** | 0,39 s CPU in 20 s, 6 offene Verbindungen |

- **Live-Threads:** Die zwei stärksten lagen bei 28–29 %, fünf weitere bei
  12–15 %. Kein Thread war am Anschlag. Das sind Mittelwerte, kurze Spitzen
  (Knackser) sieht man darin nicht.
- **Speicher:** 15 von 16 GB belegt, 4,8 GB davon komprimiert, dazu 1,2 GB Swap.

## Das Live-Set

- 139 Spuren (107 Audio, 14 MIDI, 18 Gruppen), dazu 7 Returns. Keine eingefroren.
- 385 aktive Geräte, davon 262 Simpler und 25 Plugins (u. a. 2 × Omnisphere).
- Die beiden Cue-Spuren haben zusammen 177 Geräte, `SONG` und `CLICK` je 55.
  Das ist viel, kostet aber vor allem Speicher: Ein Simpler ohne klingende
  Note braucht kaum CPU.
- Am ehesten teuer sind die Live-Pads, vor allem `6 Magic / Strings` und
  `1 STANDARD PAD` (je ein Omnisphere) sowie `4-STUTTERPAD`. Das ist aus den
  Geräten geschlossen, nicht pro Spur gemessen.
- Warp: 189 Clips in „Beats", 138 ohne Warp, nur 8 im teureren „Complex".
  Warp ist also kein Hauptverdächtiger.

## Was UnableSet in Live auslöst

- Position abfragen: etwa alle 100 ms, dazu ein kleiner Heartbeat.
- Akkord-Spur lesen: alle 4 s, **nur im Stopp**, nicht während der Wiedergabe.
- Alle Spuren lesen (4 Abfragen × 139 Spuren): beim Verbinden und beim
  Neuladen im Mixer. Letzteres nicht während der Show drücken.

Wie viel Last diese Abfragen *innerhalb* von Live erzeugen, ist noch offen.
Die 2 % gelten nur für den Host.

## Empfehlungen, wichtigste zuerst

1. **Auf dem Show-MacBook keinen Browser offen lassen.** Die Ansicht auf iPad
   oder Handy öffnen. Das spart bis zu 70 % eines Kerns, dazu wohl einen Teil
   vom WindowServer. Muss es auf dem MacBook sein: Tab in den Hintergrund.
2. **VS Code und andere Programme schließen**, das entlastet auch den Speicher.
3. **Ungenutzte Pads ausschalten** (Geräte deaktivieren, nicht nur Lautstärke
   auf 0) oder feste Pads einfrieren.
4. **Puffergröße prüfen**, falls es knackt: 128 oder 256 statt 64 Samples. Der
   letzte gefundene Log-Eintrag nennt 64 Samples, stammt aber vom Mai 2026.
5. **MacBook vor der Show neu starten.** Es lief seit 12 Tagen.

## Noch offen

- **Gegenprobe:** Denselben Song einmal mit und einmal ohne UnableSet-Host
  spielen und die CPU-Anzeige in Live vergleichen. Erst das zeigt den Anteil
  der Abfragen in Live.
- **Teuerste Spuren:** In der Session-Ansicht von Live die CPU-Anzeige pro
  Spur einblenden, während die Pads gespielt werden.
- **Firefox:** Nicht geprüft ist, ob die Last vom UnableSet-Tab kommt oder von
  einer anderen Seite. Das zeigt `about:processes` in Firefox.
- Kurz vor der Messung liefen auf dem MacBook noch Softwaretests. Sie waren
  beendet, der ältere Load-Average (8–9) enthält sie aber noch.
