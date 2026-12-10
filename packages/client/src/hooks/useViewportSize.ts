/**
 * Current viewport size in CSS px; updates on resize and orientation change
 * (iPad turned from portrait to landscape).
 */

import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  window.addEventListener('orientationchange', onChange);
  return () => {
    window.removeEventListener('resize', onChange);
    window.removeEventListener('orientationchange', onChange);
  };
}

// A single string keeps the snapshot referentially stable between resizes.
const getSnapshot = () => `${window.innerWidth}x${window.innerHeight}`;

export function useViewportSize(): { width: number; height: number } {
  const [width, height] = useSyncExternalStore(subscribe, getSnapshot).split('x').map(Number);
  return { width, height };
}
