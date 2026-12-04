import type {
  CustomerDto,
  ErrorResponse,
  OpsListQuery,
  OpsOverviewDto,
  OrderDto,
  OrderListDto,
  OrderRequest,
  PaymentRequest,
  PaymentResultDto,
  ProductDto,
  QuoteDto,
} from '@fena/shared';

/** Every non-2xx response from the API, carrying the server's stable error `code`. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Random id for Idempotency-Keys. crypto.randomUUID only exists in secure contexts
 * (https / localhost); opening the dev server from a phone over a LAN IP is plain http.
 */
export function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function request<T>(
  path: string,
  init: RequestInit & { idempotencyKey?: string } = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set('content-type', 'application/json');
  if (init.idempotencyKey) headers.set('idempotency-key', init.idempotencyKey);

  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, 'network_error', 'Cannot reach the server. Check your connection.');
  }
  const body: unknown = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body ?? {}) as Partial<ErrorResponse>;
    throw new ApiError(
      res.status,
      err.code ?? 'http_error',
      err.message ?? `Request failed (${res.status})`,
      err.details ?? {},
    );
  }
  return body as T;
}

const qs = (params: Record<string, string | number | undefined>) => {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== '');
  return entries.length ? `?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)]))}` : '';
};

export const api = {
  products: (currency?: string) => request<ProductDto[]>(`/products${qs({ currency })}`),
  customer: (email: string) => request<CustomerDto>(`/customers/lookup${qs({ email })}`),
  quote: (body: OrderRequest) =>
    request<QuoteDto>('/orders/quote', { method: 'POST', body: JSON.stringify(body) }),
  createOrder: (body: OrderRequest, idempotencyKey: string) =>
    request<OrderDto>('/orders', { method: 'POST', body: JSON.stringify(body), idempotencyKey }),
  order: (id: string) => request<OrderDto>(`/orders/${id}`),
  orders: (email: string, cursor?: string) =>
    request<OrderListDto>(`/orders${qs({ email, cursor, limit: 10 })}`),
  pay: (id: string, body: PaymentRequest, idempotencyKey: string) =>
    request<PaymentResultDto>(`/orders/${id}/payments`, {
      method: 'POST',
      body: JSON.stringify(body),
      idempotencyKey,
    }),
  refund: (id: string, idempotencyKey: string) =>
    request<OrderDto>(`/orders/${id}/refund`, { method: 'POST', idempotencyKey }),
  ops: (query: Partial<OpsListQuery>) =>
    request<OpsOverviewDto>(`/ops${qs({ status: query.status, limit: query.limit })}`),
  retryNotification: (id: string) =>
    request<{ status: string }>(`/ops/notifications/${id}/retry`, { method: 'POST' }),
  retryRefund: (id: string) =>
    request<{ status: string }>(`/ops/refunds/${id}/retry`, { method: 'POST' }),
};

/** User-facing message for an error from any call. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : 'Something went wrong';
}
