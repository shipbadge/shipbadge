// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SCAN_SNAPSHOTS_KEY,
  canonicalScanKey,
  computeScanDelta,
  loadScanSnapshot,
  recordScanSnapshot,
} from '@/lib/ui/scanDelta';
import type { ScanReport } from '@/lib/ui/types';

const makeReport = (overrides: {
  scanId?: string;
  targetUrl?: string;
  score?: number;
  aiScore?: number | null;
  findings?: ScanReport['findings'];
}): ScanReport => ({
  meta: {
    scanId: overrides.scanId ?? 's1',
    targetUrl: overrides.targetUrl ?? 'https://my-app.dev/',
    mode: 'quick',
    startedAt: '2026-12-24T00:00:00.000Z',
    completedAt: '2026-12-24T00:00:01.000Z',
    pagesFetched: 3,
    durationMs: 1000,
  },
  summary: {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
    score: overrides.score ?? 54,
  },
  findings: overrides.findings ?? [],
  disclaimers: [],
  ...(overrides.aiScore === null
    ? {}
    : { aiReadiness: { score: overrides.aiScore ?? 70, checks: [], bots: {} } }),
});

describe('scanDelta', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('normalizes origins for canonicalScanKey', () => {
    expect(canonicalScanKey('https://MY-APP.DEV/path?a=1')).toBe('https://my-app.dev');
    expect(canonicalScanKey('http://app.test:8080/foo')).toBe('http://app.test:8080');
    expect(canonicalScanKey('javascript:alert(1)')).toBeNull();
    expect(canonicalScanKey('not-a-url')).toBeNull();
  });

  it('records and loads compact snapshots without storing evidence', () => {
    const report = makeReport({
      findings: [
        {
          id: 'f1',
          severity: 'high',
          category: 'secret',
          ruleId: 'secret.patterns',
          title: 'OpenAI API Key',
          description: 'desc',
          evidence: 'sk-redacted-secret',
          remediation: 'rotate',
        },
        {
          id: 'f2',
          severity: 'info',
          category: 'tls',
          title: 'HTTP redirects to HTTPS',
          description: 'info',
          evidence: 'ok',
          remediation: 'none',
        },
      ],
    });
    recordScanSnapshot(report);
    const snap = loadScanSnapshot('https://my-app.dev/other');
    expect(snap).toMatchObject({
      scanId: 's1',
      securityScore: 54,
      aiScore: 70,
      findingCounts: { 'secret.patterns:OpenAI API Key': 1 },
    });
    expect(window.sessionStorage.getItem(SCAN_SNAPSHOTS_KEY)).not.toContain('sk-redacted-secret');
  });

  it('caps stored snapshots at 10 origins', () => {
    for (let i = 1; i <= 12; i++) {
      recordScanSnapshot(makeReport({ scanId: `s${i}`, targetUrl: `https://site-${i}.dev/` }));
    }
    expect(loadScanSnapshot('https://site-1.dev/')).toBeNull();
    expect(loadScanSnapshot('https://site-2.dev/')).toBeNull();
    expect(loadScanSnapshot('https://site-3.dev/')).not.toBeNull();
    expect(loadScanSnapshot('https://site-12.dev/')).not.toBeNull();
  });

  it('handles blocked sessionStorage gracefully', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => recordScanSnapshot(makeReport({}))).not.toThrow();
    expect(loadScanSnapshot('https://my-app.dev/')).toBeNull();
    vi.restoreAllMocks();
  });

  it('returns null when scanId is unchanged (cached repeat)', () => {
    const first = makeReport({ scanId: 'same', score: 80 });
    recordScanSnapshot(first);
    const prev = loadScanSnapshot('https://my-app.dev/')!;
    expect(computeScanDelta(prev, makeReport({ scanId: 'same', score: 80 }))).toBeNull();
  });

  it('computes score gains, regressions, and resolved/added finding counts (excluding info)', () => {
    const fA = {
      id: 'a',
      severity: 'high' as const,
      category: 'headers' as const,
      ruleId: 'header.csp',
      title: 'Missing CSP',
      description: '',
      evidence: '',
      remediation: '',
    };
    const fB = {
      id: 'b',
      severity: 'low' as const,
      category: 'misconfig' as const,
      ruleId: 'cookies.flags',
      title: 'Cookie missing SameSite',
      description: '',
      evidence: '',
      remediation: '',
    };
    const fC = {
      id: 'c',
      severity: 'medium' as const,
      category: 'cors' as const,
      ruleId: 'cors.wildcard',
      title: 'Wildcard CORS',
      description: '',
      evidence: '',
      remediation: '',
    };
    const info = {
      id: 'i',
      severity: 'info' as const,
      category: 'tls' as const,
      title: 'Info note',
      description: '',
      evidence: '',
      remediation: '',
    };

    recordScanSnapshot(makeReport({ scanId: 's1', score: 54, aiScore: 70, findings: [fA, fB] }));
    const prev = loadScanSnapshot('https://my-app.dev/')!;

    const delta = computeScanDelta(
      prev,
      makeReport({ scanId: 's2', score: 92, aiScore: 95, findings: [fC, info] }),
    );
    expect(delta).toEqual({
      prevSecurity: 54,
      nextSecurity: 92,
      securityDiff: 38,
      prevAi: 70,
      nextAi: 95,
      aiDiff: 25,
      resolvedCount: 2,
      addedCount: 1,
    });
  });
});
