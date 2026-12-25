import { useEffect, useState } from 'react';
import { freeScansLabel } from '@/lib/limits';
import { FREE_SCANS_LABEL } from '@/lib/ui/siteConfig';

export const FREE_SCANS_STORAGE_KEY = 'shipbadge:free-scans-label';
const FREE_SCANS_CACHE_MS = 5 * 60_000;

/** Looked up once per page load; every component then shares the answer. */
let liveLabel: string | null = null;
/** Reset on failure (see fetchLiveLabel) so a later mount retries. */
let pending: Promise<string | null> | null = null;

function readStoredLabel(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.sessionStorage.getItem(FREE_SCANS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { label?: unknown; at?: unknown } | null;
    if (
      typeof parsed?.label === 'string' &&
      typeof parsed?.at === 'number' &&
      Date.now() - parsed.at < FREE_SCANS_CACHE_MS
    ) {
      return parsed.label;
    }
    return null;
  } catch {
    return null;
  }
}

function storeLabel(label: string): void {
  try {
    if (typeof window === 'undefined') return;
    window.sessionStorage.setItem(
      FREE_SCANS_STORAGE_KEY,
      JSON.stringify({ label, at: Date.now() }),
    );
  } catch {
    /* storage blocked */
  }
}

function fetchLiveLabel(): Promise<string | null> {
  const stored = readStoredLabel();
  if (stored) {
    liveLabel = stored;
    return Promise.resolve(stored);
  }
  pending ??= (async () => {
    try {
      const res = await fetch('/api/capabilities', {
        headers: { accept: 'application/json' },
        keepalive: true,
      });
      if (!res.ok) {
        pending = null;
        return null;
      }
      const n: unknown = (await res.json())?.pricing?.freeQuick?.dailyScansPerIp;
      if (typeof n === 'number' && Number.isInteger(n) && n >= 1) {
        const label = freeScansLabel(n);
        storeLabel(label);
        return label;
      }
      return null;
    } catch {
      pending = null;
      return null;
    }
  })();
  return pending;
}

/**
 * "N free scans a day" from the service's live SCAN_DAILY_LIMIT. The first paint (and any failed
 * lookup) shows the default, so the page never waits on the request.
 */
export function useFreeScansLabel(): string {
  const [label, setLabel] = useState(liveLabel ?? FREE_SCANS_LABEL);
  useEffect(() => {
    if (liveLabel) return;
    let active = true;
    void fetchLiveLabel().then((l) => {
      if (!l) return;
      liveLabel = l;
      if (active) setLabel(l);
    });
    return () => {
      active = false;
    };
  }, []);
  return label;
}
