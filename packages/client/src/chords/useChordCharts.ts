/**
 * Chord charts from the host (`GET /api/chords`, read from
 * `<sheets-dir>/chords/`). Fetched again whenever `refreshKey` changes (the
 * strip passes the current song id), so new files show up at the next song
 * without a reload. Errors leave the last good list in place.
 */

import { useEffect, useState } from 'react';
import { parseChordChart, type ChordChartFile } from '@unableset/shared';

export function useChordCharts(refreshKey: string | undefined): ChordChartFile[] {
  const [files, setFiles] = useState<ChordChartFile[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/chords')
      .then((response) => (response.ok ? (response.json() as Promise<{ files?: unknown }>) : undefined))
      .then((body) => {
        if (cancelled || !body || !Array.isArray(body.files)) return;
        // Validate again: the client must never crash on odd data from an older/newer host
        const valid: ChordChartFile[] = [];
        for (const raw of body.files as { file?: unknown; chart?: unknown }[]) {
          const result = parseChordChart(raw?.chart);
          if (result.ok && typeof raw.file === 'string') valid.push({ file: raw.file, chart: result.chart });
        }
        setFiles(valid);
      })
      .catch(() => {
        // Host without chord support or offline — keep what we have
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  return files;
}

/** `prefers-reduced-motion: reduce` — live, follows the OS setting. */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true,
  );
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return undefined;
    const onChange = () => setReduced(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  return reduced;
}
