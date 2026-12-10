/**
 * Where the compact setlist goes in the Performance view. Pure, so it can be
 * unit-tested without a browser.
 *
 * - `hidden`:  setlist switched off on this device.
 * - `default`: existing responsive layout — below the section display, from
 *              Tailwind `xl` (1280 px) on as a 26rem column on the right.
 * - `sidebar`: compact, narrow right sidebar for iPad landscape in rehearsal
 *              mode (opt-in per device).
 */

export type PerformanceLayout = 'hidden' | 'default' | 'sidebar';

/**
 * Width range treated as "iPad landscape": iPad mini/Air/Pro 11" (1024–1210
 * CSS px) up to iPad Pro 12.9"/13" (1366 CSS px). Wider is desktop, narrower
 * is portrait/phone — both keep the existing layout.
 */
export const TABLET_LANDSCAPE_MIN_WIDTH = 1024;
export const TABLET_LANDSCAPE_MAX_WIDTH = 1366;

export interface PerformanceLayoutInput {
  /** Pref „Setlist in der Performance-Ansicht“. */
  performanceSetlist: boolean;
  /** Pref „Probemodus“. */
  rehearsalMode: boolean;
  /** Pref „iPad quer (Probemodus): Songs als Seitenleiste rechts“. */
  tabletSetlistSidebar: boolean;
  /** Viewport size in CSS px (window.innerWidth / innerHeight). */
  viewportWidth: number;
  viewportHeight: number;
}

export function isTabletLandscape(width: number, height: number): boolean {
  return (
    width > height &&
    width >= TABLET_LANDSCAPE_MIN_WIDTH &&
    width <= TABLET_LANDSCAPE_MAX_WIDTH
  );
}

export function resolvePerformanceLayout(input: PerformanceLayoutInput): PerformanceLayout {
  if (!input.performanceSetlist) return 'hidden';
  if (
    input.tabletSetlistSidebar &&
    input.rehearsalMode &&
    isTabletLandscape(input.viewportWidth, input.viewportHeight)
  ) {
    return 'sidebar';
  }
  return 'default';
}
