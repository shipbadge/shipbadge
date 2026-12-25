import type { ScanReport } from './types';

/** Bounded sessionStorage map of the last scanned scores/finding counts per origin. */
export const SCAN_SNAPSHOTS_KEY = 'shipbadge:last-scans';
const MAX_SNAPSHOTS = 10;

export interface ScanSnapshot {
  scanId: string;
  targetUrl: string;
  securityScore: number;
  aiScore: number | null;
  findingCounts: Record<string, number>;
  completedAt: string;
}

export interface ScanDelta {
  prevSecurity: number;
  nextSecurity: number;
  securityDiff: number;
  prevAi: number | null;
  nextAi: number | null;
  aiDiff: number | null;
  resolvedCount: number;
  addedCount: number;
}

/** Normalized origin key so `https://app.test` and `https://app.test/` share a snapshot. */
export function canonicalScanKey(targetUrl: string): string | null {
  try {
    const u = new URL(targetUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return `${u.protocol}//${u.hostname.toLowerCase()}${u.port ? `:${u.port}` : ''}`;
  } catch {
    return null;
  }
}

function buildFindingCounts(report: ScanReport): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const f of report.findings) {
    if (f.severity === 'info') continue;
    const key = `${f.ruleId ?? f.category}:${f.title}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

function readAllSnapshots(): Record<string, ScanSnapshot> {
  try {
    if (typeof window === 'undefined') return {};
    const raw = window.sessionStorage.getItem(SCAN_SNAPSHOTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, ScanSnapshot>;
  } catch {
    return {};
  }
}

/** Load the previous scan snapshot for an origin, or null if absent or unusable. */
export function loadScanSnapshot(targetUrl: string): ScanSnapshot | null {
  const key = canonicalScanKey(targetUrl);
  if (!key) return null;
  const all = readAllSnapshots();
  const snap = all[key];
  if (!snap || typeof snap !== 'object') return null;
  if (
    typeof snap.scanId !== 'string' ||
    typeof snap.securityScore !== 'number' ||
    !snap.findingCounts ||
    typeof snap.findingCounts !== 'object'
  ) {
    return null;
  }
  return snap;
}

/**
 * Save a compact, evidence-free snapshot (scores and non-info finding counts only) for the
 * scanned origin, keeping at most the 10 most recent entries. Safe when storage is blocked.
 */
export function recordScanSnapshot(report: ScanReport): void {
  const key = canonicalScanKey(report.meta.targetUrl);
  if (!key) return;
  try {
    if (typeof window === 'undefined') return;
    const all = readAllSnapshots();
    const next: Record<string, ScanSnapshot> = {};
    for (const [k, v] of Object.entries(all)) {
      if (k !== key) next[k] = v;
    }
    next[key] = {
      scanId: report.meta.scanId,
      targetUrl: report.meta.targetUrl,
      securityScore: report.summary.score,
      aiScore: report.aiReadiness?.score ?? null,
      findingCounts: buildFindingCounts(report),
      completedAt: report.meta.completedAt,
    };
    const keys = Object.keys(next);
    if (keys.length > MAX_SNAPSHOTS) {
      for (const old of keys.slice(0, keys.length - MAX_SNAPSHOTS)) {
        delete next[old];
      }
    }
    window.sessionStorage.setItem(SCAN_SNAPSHOTS_KEY, JSON.stringify(next));
  } catch {
    /* storage blocked or full */
  }
}

/**
 * Compare a previous snapshot against a newly returned report. Returns null when both refer to
 * the exact same scanId (e.g. a cached repeat of the same scan).
 */
export function computeScanDelta(prev: ScanSnapshot, next: ScanReport): ScanDelta | null {
  if (!prev.scanId || prev.scanId === next.meta.scanId) return null;
  const nextCounts = buildFindingCounts(next);
  const allKeys = new Set([...Object.keys(prev.findingCounts), ...Object.keys(nextCounts)]);
  let resolvedCount = 0;
  let addedCount = 0;
  for (const key of allKeys) {
    const before = prev.findingCounts[key] ?? 0;
    const after = nextCounts[key] ?? 0;
    if (before > after) resolvedCount += before - after;
    else if (after > before) addedCount += after - before;
  }
  const prevAi = typeof prev.aiScore === 'number' ? prev.aiScore : null;
  const nextAi = typeof next.aiReadiness?.score === 'number' ? next.aiReadiness.score : null;
  return {
    prevSecurity: prev.securityScore,
    nextSecurity: next.summary.score,
    securityDiff: next.summary.score - prev.securityScore,
    prevAi,
    nextAi,
    aiDiff: prevAi !== null && nextAi !== null ? nextAi - prevAi : null,
    resolvedCount,
    addedCount,
  };
}
