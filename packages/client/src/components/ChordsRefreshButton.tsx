/**
 * „Akkorde neu laden": Der Host liest die Akkord-Spur in Live sofort neu —
 * auch während der Wiedergabe (automatisch passiert das nur im Stopp).
 * Zeigt kurz ✓ oder ! als Rückmeldung.
 */

import { useEffect, useState } from 'react';
import { useAppStore } from '../store.js';

type Status = 'idle' | 'busy' | 'ok' | 'error';

const SYMBOL: Record<Status, string> = { idle: '⟳', busy: '…', ok: '✓', error: '!' };

export function ChordsRefreshButton({ withLabel = false }: { withLabel?: boolean }) {
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState('');
  const bumpChordsRevision = useAppStore((s) => s.bumpChordsRevision);

  useEffect(() => {
    if (status !== 'ok' && status !== 'error') return undefined;
    const timer = setTimeout(() => setStatus('idle'), status === 'ok' ? 1500 : 4000);
    return () => clearTimeout(timer);
  }, [status]);

  const run = async () => {
    setStatus('busy');
    try {
      const response = await fetch('/api/chords/refresh', { method: 'POST' });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? 'Akkorde konnten nicht geladen werden');
      }
      setStatus('ok');
    } catch (cause) {
      setError((cause as Error).message);
      setStatus('error');
    }
    // Auch Akkord-Dateien können neu sein
    bumpChordsRevision();
  };

  const label =
    status === 'ok' ? 'Akkorde neu geladen' : status === 'error' ? `Fehler: ${error}` : 'Akkorde neu laden';
  const color =
    status === 'ok' ? 'text-stage-accent' : status === 'error' ? 'text-stage-danger' : '';
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={status === 'busy'}
      onClick={() => void run()}
      data-testid="chords-refresh"
      data-status={status}
      className={`shrink-0 border border-stage-border bg-stage-surface-2 font-bold disabled:opacity-40 ${color} ${
        withLabel ? 'min-h-11 rounded-lg px-3 text-sm' : 'size-11 rounded-full text-2xl leading-none'
      }`}
    >
      <span aria-hidden="true">{SYMBOL[status]}</span>
      {withLabel ? ` ${label}` : null}
    </button>
  );
}
