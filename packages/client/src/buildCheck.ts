/**
 * Offene Geräte (iPad als Home-Bildschirm-App) verbinden sich nach einem Update
 * des Hosts nur neu und behielten sonst die alte Oberfläche. Deshalb nach jedem
 * Verbinden prüfen, ob der Host einen neueren Build ausliefert, und neu laden.
 */

const RELOADED_FOR_KEY = 'unableset-build-reload';

/** Dateien mit Build-Hash, die eine index.html lädt. */
export function assetsInHtml(html: string): string[] {
  return [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]);
}

/** Kennung des neuen Builds, oder `undefined`, wenn die Seite aktuell ist. */
export function newerBuild(html: string, loaded: readonly string[]): string | undefined {
  const assets = assetsInHtml(html);
  return assets.some((asset) => !loaded.includes(asset)) ? assets.join(' ') : undefined;
}

function isTyping(): boolean {
  return document.activeElement?.matches('input, textarea, select, [contenteditable="true"]') ?? false;
}

function reloadFor(build: string): void {
  // Wer gerade tippt, verliert nichts: erst nach dem Verlassen des Felds
  if (isTyping()) {
    document.addEventListener('focusout', () => window.setTimeout(() => reloadFor(build), 500), { once: true });
    return;
  }
  try {
    // Pro Build nur einmal, damit nie eine Schleife entsteht
    if (sessionStorage.getItem(RELOADED_FOR_KEY) === build) return;
    sessionStorage.setItem(RELOADED_FOR_KEY, build);
  } catch {
    return;
  }
  window.location.reload();
}

export async function reloadIfOutdated(): Promise<void> {
  if (!import.meta.env.PROD) return;
  try {
    const response = await fetch('/', { cache: 'no-store' });
    if (!response.ok) return;
    const loaded = [...document.querySelectorAll('script[src], link[href]')].map(
      (element) => element.getAttribute('src') ?? element.getAttribute('href') ?? '',
    );
    const build = newerBuild(await response.text(), loaded);
    if (build) reloadFor(build);
  } catch {
    // Host gerade nicht erreichbar: nächster Versuch beim nächsten Verbinden
  }
}
