/**
 * Headless-E2E der kritischen Bühnen-Flows gegen den kompletten Stack
 * (AbletonOSC-Simulator + Host + gebauter Client). Serial, da die Tests
 * denselben Host-State teilen.
 */

import { expect, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

test('Verbinden: Snapshot zeigt Songs und Status', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('current-song-title')).toHaveText(/Neonlicht/);

  await page.getByTestId('tab-setlist').click();
  await expect(page.getByTestId('entry-list')).toBeVisible();
  await expect(page.getByTestId('entry-0')).toContainText('Neonlicht');
  await expect(page.getByTestId('entry-1')).toContainText('Sturmfahrt');
  await expect(page.getByTestId('entry-2')).toContainText('Herzschlag');
  await expect(page.getByTestId('entry-3')).toContainText('Zugabe: Feuerwerk');
  // STOP-Marker aus den Locators ist als Badge sichtbar
  await expect(page.getByTestId('entry-1')).toContainText('STOP');
});

test('Play/Stop: Transport läuft und stoppt', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('tab-performance').click();

  await page.getByTestId('btn-play').click();
  await expect(page.getByText('PLAYING')).toBeVisible();

  const barBeat = page.getByTestId('bar-beat');
  const before = await barBeat.textContent();
  await expect(async () => {
    expect(await barBeat.textContent()).not.toBe(before);
  }).toPass({ timeout: 5000 });

  await page.getByTestId('btn-stop').click();
  await expect(page.getByText('STOPPED')).toBeVisible();
});

test('Queue bei stehendem Transport springt sofort', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('btn-stop').click();

  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('entry-queue-2').click(); // Herzschlag (startBeat 288)

  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Herzschlag/);
});

test('Tap bei stehendem Transport, dann Play: getappter Song läuft von vorn', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('btn-stop').click();
  await expect(page.getByText('STOPPED')).toBeVisible();

  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('entry-queue-0').click(); // Neonlicht (startBeat 0)
  await page.getByTestId('entry-queue-2').click(); // Herzschlag (startBeat 288)

  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Herzschlag/);
  await page.getByTestId('btn-play').click();
  await expect(page.getByText('PLAYING')).toBeVisible();

  // Läuft im getappten Song, am Anfang — nicht an der alten Position
  await expect(page.getByTestId('current-song-title')).toHaveText(/Herzschlag/);
  await expect(page.getByTestId('bar-beat')).toHaveText(/^[1-3]\.\d$/);
  await page.getByTestId('btn-stop').click();
  await expect(page.getByText('STOPPED')).toBeVisible();
});

test('Queue bei laufendem Playback: Banner + sofortiger Sprung per Button', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('btn-play').click();
  await expect(page.getByText('PLAYING')).toBeVisible();

  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('entry-queue-3').click(); // Zugabe (startBeat 448)
  await expect(page.getByTestId('queue-banner')).toBeVisible();
  await expect(page.getByTestId('queue-banner')).toContainText('Zugabe');

  await page.getByTestId('btn-jump-now').click();
  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Zugabe/);
  await page.getByTestId('btn-stop').click();
});

test('Sections: Fortschrittsbalken zeigt Section-Labels', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('btn-stop').click();
  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('entry-queue-0').click(); // Neonlicht mit 5 Sections

  await page.getByTestId('tab-performance').click();
  const progress = page.getByTestId('song-progress');
  await expect(progress).toContainText('Intro');
  await expect(progress).toContainText('Chorus');
});

test('Mixer: Tracks sichtbar, Mute togglet', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('tab-mixer').click();
  await page.getByTestId('mixer-refresh').click();
  await expect(page.getByTestId('track-0')).toContainText('Click');
  await expect(page.getByTestId('track-5')).toContainText('Timecode');

  const muteButton = page.getByTestId('track-1').getByRole('button', { name: 'M' });
  await muteButton.click();
  await page.getByTestId('mixer-refresh').click();
  await expect(muteButton).toHaveClass(/stage-danger/, { timeout: 5000 });
});

test('Lyrics-Sync: getimte Zeilen aus MIDI-Clips im Teleprompter', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('btn-stop').click();
  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('entry-queue-0').click(); // Neonlicht (hat Lyrics-Track im Simulator)

  await page.getByTestId('tab-lyrics').click();
  await expect(page.getByTestId('lyrics-view')).toContainText('SYNC');
  await expect(page.getByTestId('lyrics-view')).toContainText('Neonlicht über der leeren Stadt');
});

test('Canvas: Command-Button feuert Transport', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('btn-stop').click();
  await page.getByTestId('tab-canvas').click();
  await expect(page.getByTestId('canvas-view')).toBeVisible();
  // Default-Layout enthält einen Play-Button
  await page.getByRole('button', { name: '▶ Play' }).first().click();
  await page.getByTestId('tab-performance').click();
  await expect(page.getByText('PLAYING')).toBeVisible();
  await page.getByTestId('btn-stop').click();
});

test('Sperre: Steuerung deaktiviert, Ansicht bleibt', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('lock-toggle').click();
  await expect(page.getByText('Ansicht gesperrt')).toBeVisible();
  await page.getByTestId('tab-setlist').click();
  await expect(page.getByTestId('entry-list')).toBeVisible();
  // Kein Queue-Button klickbar
  await expect(page.getByTestId('entry-queue-0')).toBeDisabled();
  await page.getByTestId('lock-toggle').click();
  await expect(page.getByTestId('entry-queue-0')).toBeEnabled();
});

test('Setlist-Reorder überlebt einen Reload (Persistenz + Snapshot)', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('tab-setlist').click();

  // Eigene Setlist anlegen (Default ist an die Locator-Reihenfolge gebunden)
  page.on('dialog', (dialog) => void dialog.accept('E2E Show'));
  // Setlist startet gesperrt — erst den Bearbeiten-Modus öffnen
  await expect(page.getByTestId('entry-up-0')).toHaveCount(0);
  await page.getByTestId('setlist-edit-toggle').click();
  await page.getByRole('button', { name: '+ Neu (Kopie)' }).click();
  await expect(page.getByTestId('setlist-select')).toContainText('E2E Show');

  await page.getByTestId('entry-down-0').click();
  await expect(page.getByTestId('entry-0')).toContainText('Sturmfahrt');
  await expect(page.getByTestId('entry-1')).toContainText('Neonlicht');

  await page.reload();
  await page.getByTestId('tab-setlist').click();
  await expect(page.getByTestId('entry-0')).toContainText('Sturmfahrt');
});

test('Ablauf-Import mit Programmpunkt: Stopp zeigt die Begrüßung, Play startet den nächsten Song', async ({ page }) => {
  test.setTimeout(75_000);
  await page.goto('/');
  await page.getByTestId('btn-stop').click();
  await page.getByTestId('tab-setlist').click();

  // Tabelle wie aus dem Google-Doc (Tab-getrennt), ein Titel ist unsicher
  const table = [
    'PROGRAMM\tSONGTITEL\tTONART\tARRANGEMENT',
    'Song 1\tNeonlicht\tA-Dur\tfettes Intro / ENDING: Big Ending',
    'Song 2\tSturmfahrt\tG-Dur\t',
    'BEGRÜSSUNG\t\t\temotional begleiten, schon in D',
    'Song 3\tHerzschlag (Ballade)\tD-Dur\t',
    'Song 4\tFeuerwerk\tE-Dur\t',
  ].join('\n');
  await page.getByTestId('setlist-edit-toggle').click();
  await page.getByRole('button', { name: '↑ Import' }).click();
  await page.getByTestId('import-text').fill(table);
  await page.getByTestId('import-check').click();

  // Unsicherer Titel muss bestätigt werden, bevor die Setlist entsteht
  const review = page.getByTestId('import-review');
  await expect(review).toContainText('BEGRÜSSUNG');
  await expect(review).toContainText('UNSICHER');
  await expect(page.getByTestId('import-create')).toBeDisabled();
  await review.getByRole('button', { name: 'Zugabe: Feuerwerk' }).click();
  await page.getByTestId('import-name').fill('Heiligabend E2E');
  await page.getByTestId('import-create').click();
  await expect(page.getByTestId('setlist-select')).toContainText('Heiligabend E2E');
  await page.getByTestId('setlist-edit-toggle').click();

  // Programmpunkt als eigene Zeile, Notizen auch zugeklappt sichtbar
  await expect(page.getByTestId('entry-2')).toHaveAttribute('data-kind', 'program');
  await expect(page.getByTestId('entry-2')).toContainText('BEGRÜSSUNG');
  await expect(page.getByTestId('entry-2')).toContainText('emotional begleiten, schon in D');
  // Zugeklappte Songzeile zeigt Tonart und Ending
  await expect(page.getByTestId('entry-info-0')).toContainText('A-Dur');
  await expect(page.getByTestId('entry-info-0')).toContainText('Big Ending');

  // Sturmfahrt ab Outro spielen → STOP am Songende
  await page.getByTestId('entry-queue-1').click();
  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Sturmfahrt/);
  await page.getByTestId('song-progress').getByRole('button', { name: 'Outro' }).click();
  await page.getByTestId('btn-play').click();
  await expect(page.getByText('PLAYING')).toBeVisible();

  // Nach dem Stopp: Programmpunkt groß, nicht der nächste Song
  await expect(page.getByTestId('performance-program')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('STOPPED')).toBeVisible();
  await expect(page.getByTestId('current-song-title')).toHaveText('BEGRÜSSUNG');
  await expect(page.getByTestId('performance-program-notes')).toContainText('emotional begleiten');
  await expect(page.getByTestId('performance-program-next')).toContainText('Herzschlag');

  // Play startet den nächsten Song von vorn
  await page.getByTestId('btn-play').click();
  await expect(page.getByText('PLAYING')).toBeVisible();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Herzschlag/);
  await expect(page.getByTestId('bar-beat')).toHaveText(/^[1-3]\.\d$/);
  await page.getByTestId('btn-stop').click();
  await expect(page.getByText('STOPPED')).toBeVisible();
});

test('Song nachträglich als Programmpunkt markieren: sieht so aus, spielt weiter', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('setlist-select').selectOption({ label: 'Alle Songs' });
  // Umschalten läuft über den Host: erst weiter, wenn die Liste da ist
  await expect(page.getByRole('heading', { name: /^Alle Songs/ })).toBeVisible();
  await page.getByTestId('setlist-edit-toggle').click();
  await page.getByTestId('entry-edit-0').click();
  const chip = page.getByTestId('entry-editor-0').getByRole('switch', { name: 'Als Programmpunkt anzeigen' });
  await chip.click();
  await expect(page.getByTestId('entry-as-program-0')).toBeVisible();
  // Bleibt gespeichert und ist weiter spielbar
  await page.reload();
  await page.getByTestId('tab-setlist').click();
  await expect(page.getByTestId('entry-as-program-0')).toBeVisible();
  await page.getByTestId('entry-queue-0').click();
  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Neonlicht/);
  await expect(page.getByTestId('current-song-label')).toHaveText('Programmpunkt');
  await expect(page.getByTestId('performance-entry-0')).toContainText('PROGRAMM');
  await page.getByTestId('btn-play').click();
  await expect(page.getByText('PLAYING')).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/programm-song.png` });
  await page.getByTestId('btn-stop').click();
  // Und wieder zurück
  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('setlist-edit-toggle').click();
  await page.getByTestId('entry-edit-0').click();
  await chip.click();
  await expect(page.getByTestId('entry-as-program-0')).toHaveCount(0);
});

test('Play, Stop und sofort wieder Play: das zweite Play geht nicht verloren', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('btn-stop').click();
  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('setlist-select').selectOption({ label: 'Alle Songs' });
  await page.getByTestId('entry-queue-0').click();
  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Neonlicht/);
  for (let i = 0; i < 3; i++) {
    await page.getByTestId('btn-play').click();
    await expect(page.getByText('PLAYING')).toBeVisible();
    await page.getByTestId('btn-stop').click();
    await expect(page.getByText('STOPPED')).toBeVisible();
    // Neu cuen, damit wieder derselbe Startpunkt gilt
    await page.getByTestId('performance-entry-0').click();
  }
});

test('Probemodus: Notizen und Section-Notiz direkt in der Performance-Ansicht bearbeiten', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('btn-stop').click();
  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('setlist-select').selectOption({ label: 'Alle Songs' });
  await page.getByTestId('entry-queue-0').click(); // Neonlicht, Playhead im Intro

  // Ohne Probemodus nichts bearbeitbar
  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('edit-notes')).toHaveCount(0);

  await page.getByTestId('tab-settings').click();
  await page.getByTestId('rehearsal-toggle').check();
  await page.getByTestId('tab-performance').click();

  // Song-Notiz: Klick, tippen, ⌘/Strg+Enter
  await page.getByTestId('edit-notes').click();
  await page.getByTestId('edit-notes-input').fill('Probe: Einsatz Chor nach 4 Takten');
  await page.getByTestId('edit-notes-input').press('Control+Enter');
  await expect(page.getByTestId('edit-notes')).toContainText('Probe: Einsatz Chor nach 4 Takten');

  // Esc verwirft
  await page.getByTestId('edit-ending').click();
  await page.getByTestId('edit-ending-input').fill('verworfen');
  await page.getByTestId('edit-ending-input').press('Escape');
  await expect(page.getByTestId('edit-ending')).not.toContainText('verworfen');

  // Section-Notiz: groß in der Ansicht und klein im Balken
  await page.getByTestId('edit-section-note').click();
  await page.getByTestId('edit-section-note-input').fill('nur Klavier, leise');
  await page.getByTestId('edit-section-note-input').press('Control+Enter');
  await expect(page.getByTestId('performance-section-note')).toContainText('nur Klavier, leise');
  // Notizen nutzen die ganze Kartenbreite (nicht nur die Spalte neben dem Taktzähler)
  const progressBox = (await page.getByTestId('song-progress').boundingBox())!;
  for (const testId of ['performance-section-note', 'edit-notes']) {
    const box = (await page.getByTestId(testId).boundingBox())!;
    expect(box.width).toBeGreaterThan(progressBox.width * 0.95);
  }
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/notizen.png` });
  await expect(page.getByTestId('section-note-mini').first()).toHaveText('nur Klavier, leise');

  // Bleibt nach einem Reload (gespeichert am Setlist-Eintrag)
  await page.reload();
  await expect(page.getByTestId('performance-section-note')).toContainText('nur Klavier, leise');

  // Probemodus wieder aus: Text bleibt sichtbar, aber nicht mehr klickbar
  await page.getByTestId('tab-settings').click();
  await page.getByTestId('rehearsal-toggle').uncheck();
  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('edit-notes')).toHaveCount(0);
  await expect(page.getByTestId('performance-view').getByText('Probe: Einsatz Chor nach 4 Takten').first()).toBeVisible();
});

test('Vorschau nächste Section: ab Sectionhälfte „→ Name + Notiz", beim Übergang wird sie zur aktuellen Notiz', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('btn-stop').click();
  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('setlist-select').selectOption({ label: 'Alle Songs' });
  await page.getByTestId('entry-queue-0').click(); // Neonlicht, Playhead im Intro (Beat 0–16)

  // Notiz für „Verse 1" (Beat 16–48) im Probemodus setzen
  await page.getByTestId('tab-settings').click();
  await page.getByTestId('rehearsal-toggle').check();
  await page.getByTestId('tab-performance').click();
  const segments = page.getByTestId('song-progress').getByRole('button');
  await segments.filter({ hasText: 'Verse 1' }).click();
  await page.getByTestId('edit-section-note').click();
  await page.getByTestId('edit-section-note-input').fill('Chor setzt ein');
  await page.getByTestId('edit-section-note-input').press('Control+Enter');
  await page.getByTestId('tab-settings').click();
  await page.getByTestId('rehearsal-toggle').uncheck();
  await page.getByTestId('tab-performance').click();

  // Zurück an den Intro-Anfang: vor der Hälfte keine Vorschau
  await segments.filter({ hasText: 'Intro' }).click();
  await expect(page.getByTestId('next-section-preview')).toHaveCount(0);

  // 120 BPM: Hälfte des Intros nach ~4 s, Übergang nach ~8 s
  await page.getByTestId('btn-play').click();
  const preview = page.getByTestId('next-section-preview');
  await expect(preview).toBeVisible({ timeout: 8000 });
  await expect(page.getByTestId('next-section-preview-name')).toHaveText('Verse 1');
  await expect(page.getByTestId('next-section-preview-note')).toHaveText('Chor setzt ein');

  // Übergang: Verse 1 ist aktuell, ihre Notiz steht vorn; Chorus hat keine Notiz → keine Vorschau
  await expect(page.getByTestId('performance-section-note')).toContainText('Chor setzt ein', { timeout: 8000 });
  await expect(preview).toHaveCount(0);
  await page.getByTestId('btn-stop').click();
});

test('Probemodus Bearbeiten: woanders hinspringen und Notizen schreiben, ohne Ableton zu bewegen', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('btn-stop').click();
  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('setlist-select').selectOption({ label: 'Alle Songs' });
  await page.getByTestId('entry-queue-0').click(); // Neonlicht
  await page.getByTestId('tab-settings').click();
  await page.getByTestId('rehearsal-toggle').check();
  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Neonlicht/);

  await page.getByTestId('rehearsal-mode-edit').click();
  await expect(page.getByTestId('rehearsal-mode-edit')).toHaveAttribute('aria-checked', 'true');

  // In einen anderen Song und dort in eine Section: nur die Anzeige wechselt
  await page.getByTestId('performance-entry-1').click();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Sturmfahrt/);
  await page.getByTestId('song-progress').getByRole('button').nth(1).click(); // Drop
  await expect(page.getByTestId('queue-banner')).toHaveCount(0);

  await page.getByTestId('edit-section-note').click();
  await page.getByTestId('edit-section-note-input').fill('Drop: alle rein');
  await page.getByTestId('edit-section-note-input').press('Control+Enter');
  await expect(page.getByTestId('performance-section-note')).toContainText('Drop: alle rein');

  // Play/Stop gehen weiter an Ableton, die Anzeige bleibt beim Cursor
  await page.getByTestId('btn-play').click();
  await expect(page.getByText('PLAYING')).toBeVisible();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Sturmfahrt/);
  await page.getByTestId('btn-stop').click();
  await expect(page.getByText('STOPPED')).toBeVisible();

  // Zurück auf Live: Anzeige wieder an der Playback-Position, nichts wurde gecuet
  await page.getByTestId('rehearsal-mode-live').click();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Neonlicht/);
  await expect(page.getByTestId('queue-banner')).toHaveCount(0);

  await page.getByTestId('tab-settings').click();
  await page.getByTestId('rehearsal-toggle').uncheck();
});

test('Probemodus Bearbeiten im Setlist-Tab: Tippen zeigt nur an, ohne in Ableton zu cuen', async ({ page }) => {
  const sent: string[] = [];
  page.on('websocket', (ws) => {
    ws.on('framesent', (frame) => sent.push(String(frame.payload)));
  });
  await page.goto('/');
  await page.getByTestId('btn-stop').click();
  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('setlist-select').selectOption({ label: 'Alle Songs' });
  await page.getByTestId('entry-queue-0').click(); // Neonlicht
  await page.getByTestId('tab-settings').click();
  await page.getByTestId('rehearsal-toggle').check();
  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Neonlicht/);
  await page.getByTestId('tab-setlist').click();

  // Umbau-Modus offen lassen: Im Modus „Bearbeiten" muss er verschwinden
  await page.getByTestId('setlist-edit-toggle').click();
  await expect(page.getByTestId('entry-up-0')).toBeVisible();
  await page.getByTestId('rehearsal-mode-edit').click();
  await expect(page.getByTestId('setlist-view-only-hint')).toBeVisible();
  await expect(page.getByTestId('entry-up-0')).toHaveCount(0);
  await expect(page.getByTestId('setlist-edit-toggle')).toBeDisabled();
  await expect(page.getByTestId('setlist-select')).toBeDisabled();

  const before = sent.length;
  await page.getByTestId('entry-queue-1').click(); // Sturmfahrt
  await expect(page.getByTestId('entry-1').getByTestId('setlist-entry-viewed')).toBeVisible();
  await expect(page.getByTestId('setlist-entry-viewed')).toHaveCount(1);
  expect(sent.slice(before).filter((payload) => /"(queue|selectEntry)"/.test(payload))).toEqual([]);

  // Die Performance-Ansicht zeigt den gewählten Song, zurück auf Live wieder die Playback-Position
  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Sturmfahrt/);
  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('rehearsal-mode-live').click();
  await expect(page.getByTestId('setlist-entry-viewed')).toHaveCount(0);
  await page.getByTestId('setlist-edit-toggle').click();
  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Neonlicht/);

  await page.getByTestId('tab-settings').click();
  await page.getByTestId('rehearsal-toggle').uncheck();
});

test('Probemodus Live: Section-Notiz landet in der Section, in der der Editor geöffnet wurde', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('btn-stop').click();
  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('setlist-select').selectOption({ label: 'Alle Songs' });
  await page.getByTestId('entry-queue-0').click(); // Neonlicht, Intro
  await page.getByTestId('tab-settings').click();
  await page.getByTestId('rehearsal-toggle').check();
  await page.getByTestId('tab-performance').click();

  const segments = page.getByTestId('song-progress').getByRole('button');
  await page.getByTestId('btn-play').click();
  await page.getByTestId('edit-section-note').click(); // geöffnet im Intro
  await page.getByTestId('edit-section-note-input').fill('Intro: Pad allein');

  // Playback läuft weiter in „Verse 1", der Editor bleibt offen
  await expect(segments.nth(1)).toHaveClass(/bg-stage-accent\/40/, { timeout: 15_000 });
  await expect(page.getByTestId('edit-section-note-input')).toHaveValue('Intro: Pad allein');
  await page.getByTestId('edit-section-note-input').press('Control+Enter');
  await page.getByTestId('btn-stop').click();

  await expect(segments.nth(0)).toHaveAttribute('title', 'Intro: Intro: Pad allein');
  // „Verse 1" trägt evtl. schon eine eigene Notiz aus dem Vorschau-Test davor
  // (geteilter Host-State, seriell) – entscheidend ist: nicht die Intro-Notiz.
  await expect(segments.nth(1)).toHaveAttribute('title', /^Verse 1(?:: (?!.*Intro: Pad allein).*)?$/);

  await page.getByTestId('tab-settings').click();
  await page.getByTestId('rehearsal-toggle').uncheck();
});

test('Setlist-Tab: „Locators neu laden" sendet refreshLocators, auch im Modus „Bearbeiten"', async ({ page }) => {
  const sent: string[] = [];
  page.on('websocket', (ws) => {
    ws.on('framesent', (frame) => sent.push(String(frame.payload)));
  });
  const refreshes = () => sent.filter((payload) => payload.includes('"refreshLocators"')).length;
  await page.goto('/');
  await page.getByTestId('tab-settings').click();
  await page.getByTestId('rehearsal-toggle').check();
  await page.getByTestId('tab-setlist').click();

  // Nur ein Button: neben Live/Bearbeiten gibt es keinen zweiten
  const button = page.getByRole('button', { name: 'Locators neu laden' });
  await expect(button).toHaveCount(1);
  await button.click();
  await expect.poll(refreshes).toBe(1);

  // Auch im Bearbeiten-Modus geht der Refresh raus (nur Lesen)
  await page.getByTestId('rehearsal-mode-edit').click();
  await expect(page.getByTestId('setlist-view-only-hint')).toBeVisible();
  await button.click();
  await expect.poll(refreshes).toBe(2);
  await page.getByTestId('rehearsal-mode-live').click();

  await page.getByTestId('tab-settings').click();
  await page.getByTestId('rehearsal-toggle').uncheck();
});
