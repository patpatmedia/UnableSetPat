// Akkord-Laufband, reine Akkord-Ansicht und stabiler App-Kopf (Demo-Akkorde aus scripts/e2e-stack.mjs)
import { expect, test, type Page } from '@playwright/test';

/** Unabhängig von vorherigen Tests: gestoppt am Anfang von „Neonlicht". */
async function resetToFirstSong(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('tab-performance').click();
  await page.getByTestId('btn-stop').click();
  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('entry-queue-0').click();
  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Neonlicht/);
}

test.beforeEach(async ({ page }) => {
  await resetToFirstSong(page);
});

test.afterEach(async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('tab-performance').click();
  await page.getByTestId('btn-stop').click();
});
test('Tabs bleiben beim Wechseln an derselben Stelle (Probemodus)', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 });
  await page.goto('/');
  await page.getByTestId('tab-settings').click();
  await page.getByTestId('rehearsal-toggle').check();
  await page.getByTestId('tab-performance').click();
  const a = await page.getByTestId('tab-setlist').boundingBox();
  await page.getByTestId('tab-setlist').click();
  const b = await page.getByTestId('tab-setlist').boundingBox();
  expect(b?.x).toBe(a?.x);
});
test('Akkord-Laufband lässt sich im Stopp ziehen, Play setzt zurück; Gecuet-Zeile', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto('/');
  await expect(page.getByTestId('chord-strip')).toBeVisible();
  const vp = page.getByTestId('chord-strip-viewport');
  const box = (await vp.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.8, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.2, box.y + 40, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByTestId('chord-strip-back')).toBeVisible();
  await page.getByTestId('btn-play').click();
  await expect(page.getByTestId('chord-strip-back')).toHaveCount(0);
  await page.getByTestId('btn-next').click();
  await expect(page.getByTestId('queue-banner')).toBeVisible();
});
test('reine Akkord-Ansicht (/?akkorde) ohne Bedienung', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.goto('/?akkorde');
  await expect(page.getByTestId('chords-only-song')).toHaveText('Neonlicht');
  await expect(page.getByTestId('chords-only-section')).toHaveText('Intro');
  await expect(page.getByTestId('chords-only-key')).toHaveText('C'); // Tonart aus der Akkord-Datei
  await expect(page.getByTestId('btn-play')).toHaveCount(0);
  await expect(page.locator('nav')).toHaveCount(0);
  // Demo-Song „Neonlicht" steht in C: C → 1, G → 5, Am → 6m
  await page.getByTestId('chords-notation-nashville').click();
  await expect(page.locator('[data-testid="chord-strip"] [data-active="true"]')).toHaveText('1');
  await expect(page.getByTestId('chord-strip')).toContainText('6m');
  await page.getByTestId('chords-notation-letters').click();
  await expect(page.locator('[data-testid="chord-strip"] [data-active="true"]')).toHaveText('C');
});
test('Settings zeigen einen QR-Code, umschaltbar zwischen voller App und nur Akkorden', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('tab-settings').click();
  const qr = page.getByTestId('qr-code');
  await expect(qr).toHaveCount(1);
  await expect(qr).toContainText('volle App');
  await page.getByTestId('qr-select-chords').click();
  await expect(qr).toHaveCount(1);
  await expect(qr.getByRole('link')).toHaveAttribute('href', /\?akkorde$/);
});
test('Akkord-Ansicht hält den Bildschirm auch ohne Wake-Lock-API wach (http im LAN)', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'wakeLock', { value: undefined, configurable: true });
  });
  await page.goto('/?akkorde');
  await expect(page.getByTestId('wake-hint')).toBeVisible();
  await page.getByTestId('chords-only-song').click();
  await expect(page.getByTestId('wake-hint')).toHaveCount(0);
  const video = page.getByTestId('wake-video');
  // Kurz vor dem Ende wird zurückgespult, es läuft also dauerhaft weiter
  await video.evaluate((el: HTMLVideoElement) => { el.currentTime = 25; });
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => !el.paused && el.currentTime < 20)).toBe(true);
});
test('Akkord-Ansicht passt auf dem iPhone auf einen Bildschirm; −/+ ändern die Größe', async ({ page }) => {
  for (const [width, height] of [[844, 390], [750, 331], [667, 300], [390, 664]]) {
    await page.setViewportSize({ width, height });
    await page.goto('/?akkorde');
    const strip = page.getByTestId('chord-strip-viewport');
    await expect(strip).toBeVisible();
    const fits = async () => {
      const box = (await strip.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      expect(box.height).toBeGreaterThanOrEqual(96);
      expect((await page.getByTestId('chords-only-song').boundingBox())!.y).toBeGreaterThanOrEqual(0);
      expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true);
    };
    await fits();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${width}x${height}.png` });
    const font = () =>
      page.locator('[data-testid="chord-strip"] [data-active="true"] span').first()
        .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const normal = await font();
    for (let i = 0; i < 4; i++) await page.getByTestId('chords-smaller').click();
    await expect.poll(font).toBeLessThan(normal);
    const small = await font();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${width}x${height}-klein.png` });
    await page.reload(); // Größe bleibt gespeichert
    await expect(strip).toBeVisible();
    await expect.poll(font).toBe(small);
    for (let i = 0; i < 15; i++) if (await page.getByTestId('chords-larger').isEnabled()) await page.getByTestId('chords-larger').click();
    await expect(page.getByTestId('chords-larger')).toBeDisabled();
    await fits();
    for (let i = 0; i < 10; i++) await page.getByTestId('chords-smaller').click();
  }
});
test.describe('Akkordnamen auf dem iPhone', () => {
// Der Service Worker würde /api/chords selbst holen, an page.route vorbei
test.use({ serviceWorkers: 'block' });
test('Akkord-Ansicht schneidet auch lange Namen bei schnellen Wechseln nicht ab (quer und hochkant)', async ({ page }) => {
  const names = ['Gsus4', 'B/D#', 'F#m7', 'C', 'A/C#', 'Bsus4', 'D', 'G#m7'];
  await page.route('**/api/chords', async (route) => {
    const body = await (await route.fetch()).json();
    // Zwei Wechsel pro Takt durch den ganzen Song
    for (const section of body.files[0].chart.sections) {
      section.chords = Array.from({ length: section.lengthBeats / 2 }, (_, i) => ({ beat: i * 2, chord: names[i % names.length] }));
    }
    await route.fulfill({ json: body });
  });
  for (const [width, height] of [[844, 390], [667, 300], [390, 664]]) {
    await page.setViewportSize({ width, height });
    await page.goto('/?akkorde');
    const boxes = page.locator('[data-testid="chord-strip-viewport"] [data-active]');
    await expect(boxes.first()).toHaveText('Gsus4');
    const clipped = () =>
      boxes.evaluateAll((elements) =>
        elements
          .filter((el) => el.querySelector('span')!.getBoundingClientRect().right > el.getBoundingClientRect().right)
          .map((el) => el.textContent),
      );
    await expect.poll(clipped).toEqual([]);
    // Genug Vorschau: mindestens die nächsten zwei Akkorde sind ganz im Bild
    const ends = await boxes.evaluateAll((elements) => elements.map((el) => el.getBoundingClientRect().right));
    expect(ends.filter((right) => right <= width).length).toBeGreaterThanOrEqual(3);
  }
});
});
test('Vollbild-Knopf schaltet in App und Akkord-Ansicht um', async ({ page }) => {
  const active = () => page.evaluate(() => document.fullscreenElement !== null);
  for (const [url, width, height] of [['/', 1180, 820], ['/?akkorde', 1180, 820]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(url);
    const button = page.getByTestId('fullscreen-toggle');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/fs-${url.length}.png` });
    await button.click();
    await expect.poll(active).toBe(true);
    await expect(button).toHaveAccessibleName('Vollbild verlassen');
    await button.click();
    await expect.poll(active).toBe(false);
    await expect(button).toHaveAccessibleName('Vollbild');
  }
});
test('iPhone ohne Vollbild-API: Hinweis auf den Home-Bildschirm, Icon öffnet die Akkord-Ansicht', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Document.prototype, 'fullscreenEnabled', { value: undefined, configurable: true });
    Object.defineProperty(Document.prototype, 'webkitFullscreenEnabled', { value: undefined, configurable: true });
  });
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto('/?akkorde');
  await page.getByTestId('fullscreen-toggle').click();
  await expect(page.getByTestId('fullscreen-hint')).toContainText('Zum Home-Bildschirm');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/fs-hint.png` });
  await page.getByTestId('fullscreen-hint').click();
  await expect(page.getByTestId('fullscreen-hint')).toHaveCount(0);
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  const manifest = await (await page.request.get(href!)).json();
  expect(manifest.start_url).toBe('/?akkorde');
  // iOS liest das Manifest aus dem ausgelieferten HTML, nicht aus dem per JavaScript geänderten DOM
  const chordsHtml = await (await page.request.get('/?akkorde')).text();
  expect(chordsHtml).toContain('href="/akkorde.webmanifest"');
  expect(chordsHtml).not.toContain('href="/manifest.webmanifest"');
  expect(await (await page.request.get('/')).text()).toContain('href="/manifest.webmanifest"');
});
test('Host-Anzeige bleibt bei 1- bis 3-stelliger Latenz gleich breit', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto('/');
  const badge = page.getByRole('status').filter({ hasText: 'Host' });
  await expect(badge).toContainText(/\d+ ms/);
  const widths = await badge.evaluate((el) =>
    ['8 ms', '88 ms', '888 ms'].map((text) => {
      const copy = el.cloneNode(true) as HTMLElement;
      copy.lastElementChild!.textContent = text;
      el.parentElement!.append(copy);
      const width = copy.getBoundingClientRect().width;
      copy.remove();
      return width;
    }),
  );
  expect(new Set(widths).size).toBe(1);
});
test('Laufband: läuft beim Abspielen, nach Stopp steht es exakt an der Host-Position', async ({ page }) => {
  await page.goto('/');
  const x = () =>
    page.locator('[data-testid="chord-strip-viewport"] > div').first()
      .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m41);
  await expect(page.getByTestId('chord-strip')).toBeVisible();
  const start = await x();
  await page.getByTestId('btn-play').click();
  await expect.poll(x).toBeLessThan(start - 60);
  await expect(page.locator('[data-testid="chord-strip"] [data-active="true"]')).toHaveText('G');
  await page.getByTestId('btn-stop').click();
  await page.waitForTimeout(500); // letzte Positionsmeldung abwarten
  const stopped = await x();
  // Maßstab: ein frisch geladenes Band an derselben Host-Position
  await page.reload();
  await expect(page.getByTestId('chord-strip')).toBeVisible();
  await expect.poll(async () => Math.abs((await x()) - stopped)).toBeLessThan(0.5);
});

test('Akkorde neu laden: Knopf liest die Akkord-Spur in Live und meldet Erfolg', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/?akkorde');
  const button = page.getByTestId('chords-refresh');
  await expect(button).toBeInViewport({ ratio: 1 });
  await button.click();
  await expect(button).toHaveAttribute('data-status', 'ok');
  await expect(button).toHaveAttribute('data-status', 'idle');
});

test('Performance-Ansicht zeigt unten die ersten Spuren aus Ableton', async ({ page }) => {
  // Namen wie im echten Set; der Simulator kennt nur Spuren ohne Nummer
  const names = ['1 STANDARD PAD', '2 Conentrate Pad', '3 ARP', '4-STUTTERPAD', '5 Calm Pad', '6 Magic / Strings', '7 Glock', '8 Organ', 'live PADS'];
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((raw) => {
      const message = JSON.parse(String(raw));
      const tracks = names.map((name, index) => ({ index, name, volume: [0, 0.1, 0.3, 0.5, 0.7, 0.85, 1, 0, 0][index], mute: false, solo: false }));
      if (message.type === 'snapshot') message.state.tracks = tracks;
      if (message.type === 'tracks') message.tracks = tracks;
      ws.send(JSON.stringify(message));
    });
  });
  for (const [width, height] of [[1180, 820], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await page.getByTestId('tab-performance').click();
    const items = page.getByTestId('track-labels').getByRole('listitem');
    await expect(items).toHaveCount(8);
    await expect(items.nth(3).locator('p')).toHaveText(['4', 'STUTTERPAD']);
    // Fader-Stand als Füllung, ganz zu = dunkel wie bisher
    await expect(items.nth(0)).toHaveAttribute('data-level', '0.00');
    await expect(items.nth(0).locator('div')).toHaveCSS('opacity', '0');
    await expect(items.nth(3)).toHaveAttribute('data-level', '0.59');
    // 0 dB (Fader-Wert 0.85) = voll, darüber rot
    await expect(items.nth(5)).toHaveAttribute('data-level', '1.00');
    await expect(items.nth(5)).toHaveAttribute('data-over', 'false');
    await expect(items.nth(6)).toHaveAttribute('data-level', '1.00');
    await expect(items.nth(6)).toHaveAttribute('data-over', 'true');
    // Alle in einer Reihe, unterhalb von Play/Stop
    const [first, last, play] = await Promise.all(
      [items.first(), items.last(), page.getByTestId('btn-play')].map((locator) => locator.boundingBox()),
    );
    expect(last!.y).toBe(first!.y);
    expect(first!.y).toBeGreaterThanOrEqual(play!.y + play!.height);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/tracks-${width}.png`, fullPage: true });
  }
  // In den Settings abschaltbar, bleibt gespeichert
  await page.getByTestId('tab-settings').click();
  await page.getByTestId('track-labels-toggle').click();
  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('btn-play')).toBeVisible();
  await expect(page.getByTestId('track-labels')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('btn-play')).toBeVisible();
  await expect(page.getByTestId('track-labels')).toHaveCount(0);
});

test('Spuren-Leiste folgt dem Fader live, ohne Neuladen', async ({ page, context }) => {
  await page.goto('/');
  await page.getByTestId('tab-performance').click();
  const first = page.getByTestId('track-labels').getByRole('listitem').first();
  await expect(first).toHaveAttribute('data-level', '1.00');
  const mixer = await context.newPage();
  await mixer.goto('/');
  await mixer.getByTestId('tab-mixer').click();
  const fader = mixer.getByTestId('track-0').getByRole('slider');
  await fader.fill('0.3');
  await expect(first).toHaveAttribute('data-level', '0.35');
  await fader.fill('0');
  await expect(first).toHaveAttribute('data-level', '0.00');
  await fader.fill('1');
  await expect(first).toHaveAttribute('data-over', 'true');
  await fader.fill('0.85');
  await expect(first).toHaveAttribute('data-over', 'false');
  await expect(first).toHaveAttribute('data-level', '1.00');
});

test.describe('Host-Update', () => {
// Der Service Worker würde die Seite selbst holen, an page.route vorbei
test.use({ serviceWorkers: 'block' });
test('Offenes Gerät lädt nach einem Host-Update von selbst die neue Oberfläche', async ({ page }) => {
  // Die Seite selbst kommt unverändert vom Host (sonst sperrt Chromium die
  // WebSocket-Verbindung). Nur ihre Nachfrage nach dem Build meldet einen neueren.
  let pageLoads = 0;
  await page.route(/:\d+\/$/, async (route) => {
    if (route.request().isNavigationRequest()) {
      pageLoads += 1;
      return route.continue();
    }
    if (pageLoads > 1) return route.continue();
    const response = await route.fetch();
    const body = (await response.text()).replace(/(\/assets\/index-[^"]+\.css)/, '$1?neu');
    return route.fulfill({ response, body });
  });
  await page.goto('/');
  await expect.poll(() => pageLoads).toBe(2);
  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('track-labels').getByRole('listitem').first()).toBeVisible();
  // Aktuell: kein weiteres Neuladen
  await page.waitForTimeout(1000);
  expect(pageLoads).toBe(2);
});
});

test('Laufband im Loop: Section grün mit „Loop“, danach die echte nächste', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('tab-performance').click();
  const badge = page.getByTestId('chord-strip-loop-label');
  const setLoop = (enabled: boolean) =>
    page.evaluate(async (on) => {
      const state = await (await fetch('/api/state')).json();
      const song = state.songs[0];
      const socket = new WebSocket(`ws://${location.host}/ws`);
      await new Promise((resolve) => (socket.onopen = resolve));
      socket.send(JSON.stringify({ type: 'loopSection', songId: song.id, sectionId: song.sections[0].id, enabled: on }));
      setTimeout(() => socket.close(), 500);
    }, enabled);
  const loops = page.getByTestId('chord-strip-loop');
  const strip = page.getByTestId('chord-strip-viewport');
  await expect(loops).toHaveCount(0);
  await expect(badge).toHaveCount(0);
  await setLoop(true);
  await expect(badge).toBeVisible();
  await expect(loops).toHaveCount(1);
  await page.getByTestId('btn-play').click();
  // Hinter dem Intro steht weiter Verse 1, das Intro gibt es nur einmal
  await expect(strip).toContainText('Verse 1');

  // Die Section steht still und ganz im Bild, nur die Linie wandert und springt zurück
  // (Intro = 16 Beats, knapp 8 s). Erst nach dem weichen Übergang messen.
  await page.waitForTimeout(800);
  const seen = await page.evaluate(
    () =>
      new Promise<{ outside: number; hidden: number; moved: boolean; jumpsBack: number; loops: number }>((resolve) => {
        const viewport = document.querySelector('[data-testid="chord-strip-viewport"]')!;
        const line = viewport.lastElementChild!;
        const result = { outside: 0, hidden: 0, moved: false, jumpsBack: 0, loops: 0 };
        const frame = viewport.getBoundingClientRect();
        let markLeft: number | undefined;
        let previous: number | undefined;
        const end = performance.now() + 10_000;
        const step = (now: number) => {
          const marks = viewport.querySelectorAll('[data-testid="chord-strip-loop"]');
          result.loops = Math.max(result.loops, marks.length);
          const mark = marks[0]?.getBoundingClientRect();
          const x = line.getBoundingClientRect().left;
          if (!mark || x < mark.left - 6 || x > mark.right + 6) result.outside += 1;
          if (mark && (mark.left < frame.left || mark.right > frame.right)) result.hidden += 1;
          markLeft ??= mark?.left;
          if (mark && Math.abs(mark.left - markLeft!) > 1) result.moved = true;
          if (previous !== undefined && previous - x > 100) result.jumpsBack += 1;
          previous = x;
          if (now < end) requestAnimationFrame(step);
          else resolve(result);
        };
        requestAnimationFrame(step);
      }),
  );
  expect(seen).toEqual({ outside: 0, hidden: 0, moved: false, jumpsBack: 1, loops: 1 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/loop.png` });

  await setLoop(false);
  await expect(badge).toHaveCount(0);
  await expect(loops).toHaveCount(0);
  await expect(strip).toContainText('Verse 1');
  await page.getByTestId('btn-stop').click();
});

test('Laufband im Loop: passt die Section nicht lesbar ins Bild, bleibt der Zoom groß und das Band scrollt mit', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => {
    const prefs = JSON.parse(localStorage.getItem('unableset-prefs') ?? '{}');
    localStorage.setItem('unableset-prefs', JSON.stringify({ ...prefs, chordAdaptiveZoom: true }));
  });
  await page.goto('/?akkorde');
  await expect(page.getByTestId('chord-strip-viewport')).toBeVisible();
  await page.evaluate(async () => {
    const song = (await (await fetch('/api/state')).json()).songs[0];
    const socket = new WebSocket(`ws://${location.host}/ws`);
    await new Promise((resolve) => (socket.onopen = resolve));
    socket.send(JSON.stringify({ type: 'loopSection', songId: song.id, sectionId: song.sections[0].id, enabled: true }));
    socket.send(JSON.stringify({ type: 'command', command: { action: 'play' } }));
    setTimeout(() => socket.close(), 500);
  });
  await expect(page.getByTestId('chord-strip-loop')).toHaveCount(1);
  await page.waitForTimeout(800); // weicher Übergang
  // Intro = 16 Beats, knapp 8 s: einmal ganz durch
  const seen = await page.evaluate(
    () =>
      new Promise<{ narrowest: number; lineOutside: number; scrolled: number }>((resolve) => {
        const viewport = document.querySelector('[data-testid="chord-strip-viewport"]')!;
        const frame = viewport.getBoundingClientRect();
        const lefts: number[] = [];
        const result = { narrowest: Infinity, lineOutside: 0, scrolled: 0 };
        const end = performance.now() + 9_000;
        const step = (now: number) => {
          const active = viewport.querySelector('[data-active="true"]')?.getBoundingClientRect();
          if (active) result.narrowest = Math.min(result.narrowest, active.width);
          const x = viewport.lastElementChild!.getBoundingClientRect().left;
          if (x < frame.left || x > frame.right) result.lineOutside += 1;
          const mark = viewport.querySelector('[data-testid="chord-strip-loop"]')?.getBoundingClientRect();
          if (mark) lefts.push(mark.left);
          if (now < end) requestAnimationFrame(step);
          else resolve({ ...result, scrolled: Math.max(...lefts) - Math.min(...lefts) });
        };
        requestAnimationFrame(step);
      }),
  );
  expect(seen.narrowest).toBeGreaterThan(90);
  expect(seen.lineOutside).toBe(0);
  expect(seen.scrolled).toBeGreaterThan(30);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/loop-lang.png` });
});

test('Stiller WLAN-Abriss: Gerät verbindet sich von selbst neu', async ({ page }) => {
  let connections = 0;
  await page.routeWebSocket(/\/ws$/, (ws) => {
    connections += 1;
    const server = ws.connectToServer();
    if (connections > 1) return;
    // Erste Verbindung: nach dem Snapshot kommt nichts mehr an, ohne `close`
    let delivered = 0;
    server.onMessage((message) => {
      if (delivered++ === 0) ws.send(message);
    });
    ws.onMessage(() => undefined);
  });
  await page.goto('/');
  await expect.poll(() => connections, { timeout: 15_000 }).toBe(2);
  await expect(page.getByRole('status').filter({ hasText: 'Host' })).toContainText(/\d+ ms/);
  // Die neue Verbindung bleibt bestehen
  await page.waitForTimeout(8000);
  expect(connections).toBe(2);
});

test('Laufband: zeichnet beim Abspielen nur mit ~30 Bildern pro Sekunde', async ({ page }) => {
  await expect(page.getByTestId('chord-strip')).toBeVisible();
  await page.getByTestId('btn-play').click();
  await page.waitForTimeout(500);
  const perSecond = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let changes = 0;
        const band = document.querySelector('[data-testid="chord-strip-viewport"]')!.firstElementChild!;
        new MutationObserver((records) => (changes += records.length)).observe(band, { attributeFilter: ['style'] });
        setTimeout(() => resolve(changes / 2), 2000);
      }),
  );
  expect(perSecond).toBeGreaterThan(10); // läuft
  expect(perSecond).toBeLessThan(40);
});
