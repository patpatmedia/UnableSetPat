# E-Sheet-Transkription – Bericht (11.12.2026)

Ergebnis: **10 Akkord-Dateien** für 10 Songs des Sets „AC_Heilig Abend 2026“,
alle gültig (`pnpm chords:validate`). Bei allen passt jede Section in
Name, Reihenfolge und Länge exakt auf die Live-Sections. 6 Songs haben keine
Datei (siehe unten).

- Quelle: 7 PDFs in `~/Downloads/SHEETS/` (Sheets-Ordner laut
  `docs/planung-heiligabend.md`: `--sheets-dir ~/Downloads/SHEETS`).
- Ziel: `~/Downloads/SHEETS/chords/<slug>.chords.json`. Der Host liest den
  Ordner bei jedem `GET /api/chords`, ein Neustart ist nicht nötig.
- Section-Struktur: Es lief kein Host. Locators und Clips der Spur
  „Sections“ wurden direkt aus `AC_Heilig Abend 2026.als` gelesen und mit
  `buildSongsFromCuePoints` (Bridge) zu Songs und Sections gebaut, also genau
  so wie im Host. Taktarten kommen aus dem AbleSet-Cache des Projekts.
- `song` ist jeweils der Live-Songtitel (z. B. `04.1_Im Stall`), ohne
  `songId`. So bleibt die Zuordnung erhalten, wenn ein Locator verschoben wird.
- Chart-Sections tragen die Namen der Live-Sections, damit sie auf die
  Locators einrasten. Die Wiederholungen der Sheets sind ausgeschrieben.
- Die Akkord-Dateien liegen noch **nicht** im Repo. Das passiert erst, wenn
  Patrick bestätigt, dass sie versioniert werden dürfen.

## Erledigte Songs

| Song (Live) | Datei | PDF | Taktart | Anmerkungen |
|---|---|---|---|---|
| 01.1_I have decided | `01-1-i-have-decided` | IHaveDecided-HörtIhrEngel_Sheet_A | 4/4 | durchgehend A |
| 01.2 Hört die Engel | `01-2-hort-die-engel` | IHaveDecided-HörtIhrEngel_Sheet_A | 4/4 | Live spielt den Chorus nach Vers 2 zweimal, im Sheet steht er nur einmal (gleiche Akkorde übernommen) |
| 02_O holy Night | `02-o-holy-night` | OhHolyNight_Sheet_G | 6/8 (+3/8) | D.S. al Coda ausgeschrieben. Der Sprung zur Coda nach Takt 56 ergibt genau die Live-Länge (76,5 Beats). Takt 1 (Auftakt) liegt im Count in. `G/H` als `G/B` geschrieben |
| 03_Joy to the World/Joy of the Lord | `03-joy-to-the-world-joy-of-the-lord` | JoyToTheWorld_Sheet_G | 4/4 | Live-„Intro“ = 4 Takte Drums (ohne Akkord) + 8 Takte Intro |
| 04.1_Im Stall | `04-1-im-stall` | ImStall_Sheet_D | 3/4 (Live 6/8) | Intro hat im Sheet keine Akkorde (nur Melodie), deshalb leer. „F‘m“ (Takt 52) als `F#m` gelesen. End = 2 Takte 4/4 |
| 04.2_Würdig | `04-2-wurdig` | ImStall_Sheet_D (ab „Ch“) | 4/4 | |
| 05.1_Wie schön du bist | `05-1-wie-schon-du-bist` | WieSchönDuBist_C_Sheet | 6/8 | Vers 2 ist im Sheet nur „16 Takte“, Akkorde von Vers 1 übernommen |
| 05.2_Dein Thron (Bridge) | `05-2-dein-thron-bridge` | WieSchönDuBist_C_Sheet | 6/8 | |
| 05.3._Wie schön du bist (Bridge) | `05-3-wie-schon-du-bist-bridge` | WieSchönDuBist_C_Sheet | 6/8 | Bridge (acapella) als `N.C.` |
| 09_Der König ist geboren | `09-der-konig-ist-geboren` | DerKönigistGeboren | 4/4 | |

## Übersprungene Songs

| Song (Live) | Grund |
|---|---|
| 06.1_Macht hoch die Tür 1 | „Macht hoch die Tür H-Dur.pdf“ ist ein Textblatt mit Akkorden über den Silben, ohne Takte. Wo die Akkorde im Takt liegen, wäre geraten. Es braucht ein Lead-Sheet mit Takten oder Patricks Angaben |
| 07_Macht hoch die Tür 2 | wie oben |
| 08.1_Macht hoch die Tür 3 | wie oben |
| 06.2_Aufruf + Gebet, 07.2. Aufruf + Gebet | kein Sheet |
| 08.2 I Have decided | Das Sheet enthält nur das Intro in A. Für den Schluss-Chorus (nach Macht hoch die Tür in H) gibt es weder Akkorde noch Tonart |

## Offene oder unklare Stellen

- **Optionale Akkorde in Klammern** sind weggelassen, nur die Hauptakkorde
  stehen drin. Betroffen: Joy to the World, Zwischenspiel `(Am) G`,
  `(D/F#) G` (Takte 43–45); Wie schön du bist, Chorus `(C/E)` (Takt 58);
  Wie schön du bist (Bridge), Instrumental `(G)`, `(G/B)` (Takte 123, 125).
- **05.3 Bridge 2 (Cymbal Wash):** Live hat 16 Takte, das Sheet („Big Wash“,
  Takte 107–113) nur 7. Eingetragen ist das 2-Takt-Muster F – Am – C – G/B
  zweimal. Die Instrumental-Section (16 Takte) entspricht den Takten
  114–129 des Sheets.
- **Joy to the World, Ende:** Im Sheet fehlt das Start-Wiederholungszeichen
  für das Outro. Outro (2 Takte) = G Am G/B | C D; Big Ending = Pause nach
  dem übergebundenen D, ab Takt 2 G. Bitte am Set gegenhören.
- **Würdig, Chorus (All in) / Big Ending:** 2. Klammer = Bm, ab Beat 3 A.
  Danach G im Big Ending.
- **Im Stall, Intro und Z1:** Im Sheet hat das Intro keine Akkorde, Z1 schon.
  Das Intro bleibt deshalb leer.
- **Taktarten:** Sie stammen aus dem AbleSet-Projektcache vom 11.11.2026. Alle
  Section-Längen gehen damit exakt auf. Wurden Taktwechsel im Set später
  geändert, bitte prüfen.

## Nachtrag 17.12.2026: I speak Jesus statt Macht hoch die Tür 3 / I have decided

Das Set wurde geändert (`AC_Heilig Abend 2026 Project` liegt jetzt auf dem
Desktop). `08.1_Macht hoch die Tür 3` und `08.2 I Have decided` gibt es nicht
mehr. Neu sind `08.1 I speak Jesus Aufruf + Gebet` (4725, Section
`+LOOPFULL`, 16 Beats) und `08.2. I speak Jesus` (4741–4981, 4/4, 74 BPM).
Das 07.2-Gebet hat jetzt `+LOOPFULL` (12 Beats) und „Last Time“ (10 Beats).

- **Ablauf-CSV:** Die Zeilen 08.1/08.2 zeigen auf die neuen Locators.
  Mit der alten CSV wären beide zu Programmpunkten ohne Playback geworden.
- **Längere Enden:** O holy Night `End` 20→21, Joy to the World
  `Big Ending` 20→40, Wie schön du bist (Bridge) `Big Ending` 21→63 Beats.
  In den Akkord-Dateien ist nur die Länge angepasst (letzter Akkord bleibt liegen).
- **Neue Akkord-Dateien** aus „Macht hoch die Tür + I speak Jesus.pdf“
  (handschriftlich, Nashville-Zahlen, „B-Dur“ als H-Dur gelesen):
  06.1, 06.2, 07, 07.2, 08.1, 08.2. Ein Takt im Sheet entspricht in 6/8
  zwei Live-Takten (6 Beats). Alle 16 Dateien passen exakt auf die Live-Sections.
- **Unsicher:** 06.1 Vers 1, Zeile 2, Takt 3 (1 oder 4, überschrieben; als 1
  gelesen wie in V2/V3). 07.2 `+LOOPFULL` (12 Beats) und „Last Time“
  (10 Beats): Das Sheet zeigt nur den 4-Takt-Loop 4 | 4 | 5 | 5, eingetragen
  ist jeweils E (4) → F# (5). 07 „Teaser“ 21 + „Hold“ 6 Beats gegenüber
  4 Sheet-Takten (24): Es ist ohnehin nur H/Hsus4.
