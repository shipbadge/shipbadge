import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FRESH_COOLDOWN_SEC, EXAMPLE_CACHE_TTL_SEC } from '../lib/exampleTargets';
import { callScan, freshIp, resetQuota, uniqueSite } from './helpers/scanRoute';

const m = vi.hoisted(() => ({ runScan: vi.fn(), validate: vi.fn() }));
vi.mock('../lib/scanner/engine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/scanner/engine')>();
  return { ...actual, runExposureScan: (...a: unknown[]) => m.runScan(...a) };
});
vi.mock('../lib/scanner/ssrf', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/scanner/ssrf')>();
  return { ...actual, validateScanTarget: (...a: unknown[]) => m.validate(...a) };
});

const REPORT = {
  meta: { scanId: 's-fresh', targetUrl: 'https://x.test/', mode: 'quick' },
  summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0, score: 100 },
  findings: [],
  disclaimers: [],
};

let db: ReturnType<typeof resetQuota>;

beforeEach(() => {
  db = resetQuota();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  m.validate.mockReset().mockImplementation(async (u: string) => new URL(u));
  m.runScan.mockReset().mockResolvedValue(REPORT);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('POST /api/scan fresh rescan', () => {
  it('uses the 60s cooldown and disables popular TTL for non-example sites', async () => {
    const spy = vi.spyOn(db, 'begin');
    const host = uniqueSite();
    const res = await callScan({ url: `https://${host}/`, fresh: true });
    expect(res.status).toBe(200);
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        cacheTtlSec: FRESH_COOLDOWN_SEC,
        popularTtlSec: 0,
        targetExempt: false,
      }),
    );
  });

  it('ignores fresh: true on built-in example targets', async () => {
    const spy = vi.spyOn(db, 'begin');
    const res = await callScan({ url: 'https://shipbadge.com/', fresh: true });
    expect(res.status).toBe(200);
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        cacheTtlSec: EXAMPLE_CACHE_TTL_SEC,
        targetExempt: true,
      }),
    );
  });

  it('fails fast with 429 RATE_LIMITED when daily limit is already remembered', async () => {
    vi.stubEnv('SCAN_DAILY_LIMIT', '1');
    const viewer = freshIp();
    const first = await callScan({ url: `https://${uniqueSite()}/` }, { viewer });
    expect(first.status).toBe(200);
    const second = await callScan({ url: `https://${uniqueSite()}/` }, { viewer });
    expect(second.status).toBe(429);
    expect(second.body.code).toBe('RATE_LIMITED');

    const spy = vi.spyOn(db, 'begin');
    const freshRetry = await callScan({ url: `https://${uniqueSite()}/`, fresh: true }, { viewer });
    expect(freshRetry.status).toBe(429);
    expect(freshRetry.body.code).toBe('RATE_LIMITED');
    expect(spy).not.toHaveBeenCalled();
  });
});
