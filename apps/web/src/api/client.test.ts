import { api, ApiError, newId } from './client';

describe('api client', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('turns an API error body into an ApiError with the server code', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            code: 'price_changed',
            message: 'Total changed',
            details: { totalMinor: 1 },
          }),
          { status: 409 },
        ),
      ),
    );
    const error = await api.order('x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, code: 'price_changed', details: { totalMinor: 1 } });
  });

  it('reports network failures distinctly (so idempotency keys are reused on retry)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(api.order('x')).rejects.toMatchObject({ code: 'network_error', status: 0 });
  });

  it('sends the Idempotency-Key header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    await api.pay('order-1', { outcome: 'success' }, 'key-123');
    const headers = fetchMock.mock.calls[0]![1].headers as Headers;
    expect(headers.get('idempotency-key')).toBe('key-123');
  });

  it('generates ids without crypto.randomUUID (plain-http LAN access)', () => {
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array) => a.fill(171) });
    expect(newId()).toBe('ab'.repeat(16));
  });
});
