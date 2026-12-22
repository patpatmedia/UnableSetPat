import { describe, expect, it } from 'vitest';
import { newerBuild } from './buildCheck.js';

const html = (js: string, css: string) =>
  `<link rel="icon" href="/icons/icon-192.png" /><script type="module" crossorigin src="/assets/${js}"></script><link rel="stylesheet" crossorigin href="/assets/${css}">`;

describe('newerBuild', () => {
  const loaded = ['/icons/icon-192.png', '/assets/a.js', '/assets/a.css', '/assets/pdf.js'];

  it('gleicher Build: nichts zu tun', () => {
    expect(newerBuild(html('a.js', 'a.css'), loaded)).toBeUndefined();
  });

  it('erkennt neues Skript und reine CSS-Änderungen', () => {
    expect(newerBuild(html('b.js', 'a.css'), loaded)).toBe('/assets/b.js /assets/a.css');
    expect(newerBuild(html('a.js', 'b.css'), loaded)).toBe('/assets/a.js /assets/b.css');
  });

  it('ignoriert Antworten ohne Build-Dateien', () => {
    expect(newerBuild('<html></html>', loaded)).toBeUndefined();
  });
});
