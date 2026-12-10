import { describe, expect, it } from 'vitest';
import {
  isTabletLandscape,
  resolvePerformanceLayout,
  type PerformanceLayoutInput,
} from './performanceLayout.js';

const IPAD_LANDSCAPE = { viewportWidth: 1180, viewportHeight: 820 };

function input(overrides: Partial<PerformanceLayoutInput> = {}): PerformanceLayoutInput {
  return {
    performanceSetlist: true,
    rehearsalMode: true,
    tabletSetlistSidebar: true,
    ...IPAD_LANDSCAPE,
    ...overrides,
  };
}

describe('isTabletLandscape', () => {
  it.each([
    [1024, 768, true], // iPad mini / 9.7"
    [1180, 820, true], // iPad Air
    [1194, 834, true], // iPad Pro 11"
    [1366, 1024, true], // iPad Pro 12.9"
    [768, 1024, false], // portrait
    [1024, 1366, false], // portrait Pro
    [1023, 700, false], // below range
    [1367, 900, false], // desktop
    [1920, 1080, false], // desktop
    [390, 844, false], // phone
    [1100, 1100, false], // square is not landscape
  ])('%i×%i → %s', (width, height, expected) => {
    expect(isTabletLandscape(width, height)).toBe(expected);
  });
});

describe('resolvePerformanceLayout', () => {
  it('uses the sidebar on iPad landscape in rehearsal mode when enabled', () => {
    expect(resolvePerformanceLayout(input())).toBe('sidebar');
    expect(resolvePerformanceLayout(input({ viewportWidth: 1024, viewportHeight: 768 }))).toBe('sidebar');
    expect(resolvePerformanceLayout(input({ viewportWidth: 1366, viewportHeight: 1024 }))).toBe('sidebar');
  });

  it('keeps the existing layout by default (option off)', () => {
    expect(resolvePerformanceLayout(input({ tabletSetlistSidebar: false }))).toBe('default');
  });

  it('only applies in rehearsal mode', () => {
    expect(resolvePerformanceLayout(input({ rehearsalMode: false }))).toBe('default');
  });

  it('keeps the existing layout in portrait, on phones and on desktop', () => {
    expect(resolvePerformanceLayout(input({ viewportWidth: 820, viewportHeight: 1180 }))).toBe('default');
    expect(resolvePerformanceLayout(input({ viewportWidth: 390, viewportHeight: 844 }))).toBe('default');
    expect(resolvePerformanceLayout(input({ viewportWidth: 1920, viewportHeight: 1080 }))).toBe('default');
  });

  it('hides the setlist when it is switched off, regardless of the sidebar option', () => {
    expect(resolvePerformanceLayout(input({ performanceSetlist: false }))).toBe('hidden');
    expect(
      resolvePerformanceLayout(input({ performanceSetlist: false, tabletSetlistSidebar: false })),
    ).toBe('hidden');
  });
});
