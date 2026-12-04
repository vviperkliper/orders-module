import { useInfiniteQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { emailSchema } from '@fena/shared';
import { api, ApiError, errorMessage } from '../api/client';
import { Alert, Empty, Loading, Money, StatusBadge } from '../components/ui';
import { emailStore } from '../state/store';

export function OrdersPage() {
  const stored = emailStore.use();
  const [draft, setDraft] = useState(stored);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const email = stored;

  const orders = useInfiniteQuery({
    queryKey: ['orders', email],
    queryFn: ({ pageParam }) => api.orders(email, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: email !== '',
    retry: false,
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = emailSchema.safeParse(draft);
    if (!parsed.success) {
      setFieldError('Enter a valid email address');
      return;
    }
    setFieldError(null);
    emailStore.set(parsed.data);
  };

  const items = orders.data?.pages.flatMap((p) => p.items) ?? [];
  const notFound = orders.error instanceof ApiError && orders.error.code === 'customer_not_found';

  return (
    <section className="stack">
      <h1>My orders</h1>
      <form className="card inline-form" onSubmit={submit} noValidate>
        <label className="field grow">
          Email
          <input
            type="email"
            inputMode="email"
            autoComplete="email"
            value={draft}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={fieldError ? 'email-error' : undefined}
            onChange={(e) => setDraft(e.target.value)}
          />
          {fieldError && (
            <span id="email-error" className="field-error">
              {fieldError}
            </span>
          )}
        </label>
        <button type="submit">Show orders</button>
      </form>

      {email === '' && <p className="muted">Enter the email you order with.</p>}
      {orders.isFetching && !orders.isFetchingNextPage && <Loading />}
      {notFound && <Alert tone="warning">No customer is registered with {email}.</Alert>}
      {orders.isError && !notFound && <Alert>{errorMessage(orders.error)}</Alert>}
      {orders.isSuccess && items.length === 0 && (
        <Empty>
          No orders yet. <Link to="/">Start shopping</Link>
        </Empty>
      )}

      {items.length > 0 && (
        <table className="responsive">
          <thead>
            <tr>
              <th scope="col">Order</th>
              <th scope="col">Placed</th>
              <th scope="col">Status</th>
              <th scope="col">Payment</th>
              <th scope="col" className="num">
                Items
              </th>
              <th scope="col" className="num">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((o) => (
              <tr key={o.id}>
                <td data-label="Order">
                  <Link to={`/orders/${o.id}`}>{o.reference}</Link>
                </td>
                <td data-label="Placed">
                  {new Date(o.createdAt).toLocaleString('en-GB', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </td>
                <td data-label="Status">
                  <StatusBadge status={o.status} />
                </td>
                <td data-label="Payment">
                  <StatusBadge status={o.paymentStatus} />
                </td>
                <td data-label="Items" className="num">
                  {o.itemCount}
                </td>
                <td data-label="Total" className="num">
                  <Money minor={o.totalMinor} currency={o.currency} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {orders.hasNextPage && (
        <button
          type="button"
          disabled={orders.isFetchingNextPage}
          onClick={() => void orders.fetchNextPage()}
        >
          {orders.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
    </section>
  );
}
