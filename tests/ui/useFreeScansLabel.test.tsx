// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ok = (n: number) =>
  new Response(JSON.stringify({ pricing: { freeQuick: { dailyScansPerIp: n } } }), { status: 200 });

describe('useFreeScansLabel', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    vi.resetModules();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('retries on a later mount after a failed or non-ok lookup and uses keepalive', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('aborted'))
      .mockResolvedValueOnce(new Response('nope', { status: 500 }))
      .mockResolvedValueOnce(ok(7));
    vi.stubGlobal('fetch', fetchMock);
    const { useFreeScansLabel } = await import('@/lib/ui/useFreeScansLabel');
    const { freeScansLabel } = await import('@/lib/limits');

    const first = renderHook(() => useFreeScansLabel());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ keepalive: true });
    first.unmount();
    const second = renderHook(() => useFreeScansLabel());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    second.unmount();
    const third = renderHook(() => useFreeScansLabel());
    await waitFor(() => expect(third.result.current).toBe(freeScansLabel(7)));
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('reuses a fresh sessionStorage label across module resets without refetching', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(ok(12));
    vi.stubGlobal('fetch', fetchMock);
    const firstMod = await import('@/lib/ui/useFreeScansLabel');
    const { freeScansLabel } = await import('@/lib/limits');

    const first = renderHook(() => firstMod.useFreeScansLabel());
    await waitFor(() => expect(first.result.current).toBe(freeScansLabel(12)));
    first.unmount();

    vi.resetModules();
    const secondMod = await import('@/lib/ui/useFreeScansLabel');
    const second = renderHook(() => secondMod.useFreeScansLabel());
    await waitFor(() => expect(second.result.current).toBe(freeScansLabel(12)));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
