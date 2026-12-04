import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  formatMoney,
  formatRate,
  type CouponIneligibilityReason,
  type OrderRequest,
  type QuoteDto,
} from '@fena/shared';
import { api, ApiError, errorMessage, newId } from '../api/client';
import { Alert, Empty, Loading, Money } from '../components/ui';
import { cart, cartStore, emailStore } from '../state/store';
import { useCustomer } from './useCustomer';

const COUPON_REASON: Record<CouponIneligibilityReason, string> = {
  not_owned: 'belongs to another customer',
  expired: 'expired',
  used: 'already used',
  reserved: 'held by another unpaid order',
  no_matching_lines: 'no eligible products in your cart',
};

function useDebounced<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return debounced;
}

export function CheckoutPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const lines = cartStore.use();
  const storedEmail = emailStore.use();
  const [emailDraft, setEmailDraft] = useState(storedEmail);
  const email = useDebounced(emailDraft.trim(), 400);
  const [couponCode, setCouponCode] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | null>(null);

  const products = useQuery({ queryKey: ['products'], queryFn: () => api.products() });
  const customer = useCustomer(email);
  const productName = (id: string) => products.data?.find((p) => p.id === id)?.name ?? id;

  useEffect(() => {
    if (customer.data) emailStore.set(customer.data.email);
  }, [customer.data]);

  const request: OrderRequest | null = useMemo(
    () =>
      customer.data && lines.length > 0
        ? { email: customer.data.email, items: lines, ...(couponCode ? { couponCode } : {}) }
        : null,
    [customer.data, lines, couponCode],
  );
  const debouncedRequest = useDebounced(request, 250);

  const quote = useQuery({
    queryKey: ['quote', debouncedRequest],
    queryFn: async () => {
      try {
        return await api.quote(debouncedRequest!);
      } catch (err) {
        // A coupon that stopped applying (cart changed) is dropped rather than blocking checkout
        if (
          err instanceof ApiError &&
          err.code === 'coupon_not_eligible' &&
          debouncedRequest?.couponCode
        ) {
          const reason =
            COUPON_REASON[err.details.reason as CouponIneligibilityReason] ?? err.message;
          setNotice(`Coupon ${debouncedRequest.couponCode} was removed: ${reason}.`);
          setCouponCode(undefined);
        }
        throw err;
      }
    },
    enabled: debouncedRequest !== null,
    placeholderData: keepPreviousData,
    retry: false,
  });

  /**
   * One Idempotency-Key per checkout attempt: a double click or a retry after a network error
   * re-sends the same key (no duplicate order); changing the cart starts a new attempt.
   */
  const keyRef = useRef<{ body: string; key: string } | null>(null);
  const idempotencyKeyFor = (body: OrderRequest) => {
    const serialized = JSON.stringify(body);
    if (keyRef.current?.body !== serialized) {
      keyRef.current = { body: serialized, key: newId() };
    }
    return keyRef.current.key;
  };

  const placeOrder = useMutation({
    mutationFn: (q: QuoteDto) => {
      // the exact request this quote was computed for, never a newer cart
      const body: OrderRequest = { ...debouncedRequest!, expectedTotalMinor: q.totalMinor };
      return api.createOrder(body, idempotencyKeyFor(body));
    },
    onSuccess: (order) => {
      cart.clear();
      keyRef.current = null;
      queryClient.setQueryData(['order', order.id], order);
      navigate(`/orders/${order.id}`);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'price_changed') {
        setNotice('Prices changed since you reviewed your order. Please check the new total.');
        void queryClient.invalidateQueries({ queryKey: ['quote'] });
      }
      if (
        error instanceof ApiError &&
        ['insufficient_stock', 'coupon_not_eligible'].includes(error.code)
      ) {
        void queryClient.invalidateQueries({ queryKey: ['quote'] });
        void queryClient.invalidateQueries({ queryKey: ['products'] });
      }
    },
  });

  if (lines.length === 0) {
    return (
      <section>
        <h1>Cart</h1>
        <Empty>
          Your cart is empty. <Link to="/">Browse products</Link>
        </Empty>
      </section>
    );
  }

  const quoteError = quote.error instanceof ApiError ? quote.error : null;
  const problemProductId =
    quoteError && typeof quoteError.details.productId === 'string'
      ? quoteError.details.productId
      : placeOrder.error instanceof ApiError &&
          typeof placeOrder.error.details.productId === 'string'
        ? placeOrder.error.details.productId
        : null;
  const data = quote.data;
  // The shown total must belong to the current cart: block during the debounce / refetch window,
  // otherwise a new cart could be sent with the previous total (→ spurious price_changed).
  const quoteIsCurrent =
    !quote.isPlaceholderData && JSON.stringify(debouncedRequest) === JSON.stringify(request);
  const overStock = lines.filter((l) => {
    const max = products.data?.find((p) => p.id === l.productId)?.availableQuantity;
    return max !== undefined && max !== null && l.quantity > max;
  });
  const canPlace =
    data &&
    quoteIsCurrent &&
    !quote.isFetching &&
    !quoteError &&
    overStock.length === 0 &&
    !placeOrder.isPending;

  return (
    <section className="checkout">
      <h1>Checkout</h1>

      <div className="checkout-grid">
        <div className="stack">
          <div className="card">
            <h2>1. Your details</h2>
            <label className="field">
              Email
              <input
                type="email"
                inputMode="email"
                autoComplete="email"
                placeholder="alice@example.com"
                value={emailDraft}
                onChange={(e) => setEmailDraft(e.target.value)}
              />
            </label>
            {customer.isFetching && <Loading label="Looking you up…" />}
            {customer.error instanceof ApiError && customer.error.code === 'customer_not_found' && (
              <Alert tone="warning">
                No customer is registered with this email. Orders need an existing account.
              </Alert>
            )}
            {customer.isError &&
              !(
                customer.error instanceof ApiError && customer.error.code === 'customer_not_found'
              ) && <Alert>{errorMessage(customer.error)}</Alert>}
            {customer.data && (
              <p className="muted">
                Hi {customer.data.name}. Delivery to{' '}
                <strong>{customer.data.deliveryCountry}</strong>, paying in{' '}
                <strong>{customer.data.orderCurrency}</strong>.
              </p>
            )}
            <p className="hint">
              Test customers: alice@example.com, sean@example.ie, max@example.com…
            </p>
          </div>

          <div className="card">
            <h2>2. Items</h2>
            <ul className="cart-lines">
              {lines.map((l) => (
                <li
                  key={l.productId}
                  className={l.productId === problemProductId ? 'has-problem' : ''}
                >
                  <span className="grow">{productName(l.productId)}</span>
                  <label className="qty">
                    <span className="sr-only">Quantity</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={l.quantity}
                      onChange={(e) => cart.setQuantity(l.productId, Number(e.target.value))}
                    />
                  </label>
                  {(() => {
                    const max = products.data?.find((p) => p.id === l.productId)?.availableQuantity;
                    return max !== undefined && max !== null && l.quantity > max ? (
                      <span className="field-error">Only {max} available</span>
                    ) : null;
                  })()}
                  <button
                    type="button"
                    className="link"
                    onClick={() => cart.setQuantity(l.productId, 0)}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          </div>

          {data && data.couponOptions.length > 0 && (
            <fieldset className="card">
              <legend>3. Discount coupon</legend>
              <label className="radio">
                <input
                  type="radio"
                  name="coupon"
                  checked={!couponCode}
                  onChange={() => setCouponCode(undefined)}
                />
                No coupon
              </label>
              {data.couponOptions.map((c) => (
                <label key={c.code} className={`radio${c.eligible ? '' : ' disabled'}`}>
                  <input
                    type="radio"
                    name="coupon"
                    disabled={!c.eligible && couponCode !== c.code}
                    checked={couponCode === c.code}
                    onChange={() => setCouponCode(c.code)}
                  />
                  <span>
                    <strong>{c.code}</strong> · {c.discountPercentage}% off{' '}
                    {c.category ? `${c.category}` : 'everything'}
                    {!c.eligible && c.reason && (
                      <span className="muted"> — {COUPON_REASON[c.reason]}</span>
                    )}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
        </div>

        <aside className="card summary" aria-live="polite">
          <h2>Order summary</h2>
          {notice && (
            <Alert tone="warning">
              {notice}{' '}
              <button type="button" className="link" onClick={() => setNotice(null)}>
                Dismiss
              </button>
            </Alert>
          )}
          {!customer.data && (
            <p className="muted">Enter your email to see prices, VAT and coupons.</p>
          )}
          {quote.isPending && debouncedRequest && <Loading label="Calculating…" />}
          {quoteError && quoteError.code !== 'coupon_not_eligible' && (
            <Alert>{quoteError.message}</Alert>
          )}
          {data && <Breakdown quote={data} />}
          {placeOrder.isError &&
            !(
              placeOrder.error instanceof ApiError && placeOrder.error.code === 'price_changed'
            ) && <Alert>{errorMessage(placeOrder.error)}</Alert>}
          <button
            type="button"
            className="primary wide"
            disabled={!canPlace}
            onClick={() => data && placeOrder.mutate(data)}
          >
            {placeOrder.isPending
              ? 'Placing order…'
              : data
                ? `Place order · ${formatMoney(data.totalMinor, data.currency)}`
                : 'Place order'}
          </button>
          <p className="hint">You'll have 10 minutes to pay after placing the order.</p>
        </aside>
      </div>
    </section>
  );
}

export function Breakdown({
  quote,
}: {
  quote: Pick<
    QuoteDto,
    | 'lines'
    | 'currency'
    | 'subtotalMinor'
    | 'discountMinor'
    | 'vatMinor'
    | 'totalMinor'
    | 'vatRateBp'
    | 'coupon'
  >;
}) {
  const c = quote.currency;
  return (
    <div className="breakdown">
      <table className="lines">
        <thead>
          <tr>
            <th scope="col">Item</th>
            <th scope="col" className="num">
              Qty
            </th>
            <th scope="col" className="num">
              Price
            </th>
            <th scope="col" className="num">
              Total
            </th>
          </tr>
        </thead>
        <tbody>
          {quote.lines.map((l) => (
            <tr key={l.productId}>
              <td data-label="Item">
                {l.productName}
                {l.lineDiscountMinor > 0 && (
                  <div className="discount-note">
                    −<Money minor={l.lineDiscountMinor} currency={c} /> discount
                  </div>
                )}
              </td>
              <td data-label="Qty" className="num">
                {l.quantity}
              </td>
              <td data-label="Price" className="num">
                <Money minor={l.unitPriceMinor} currency={c} />
              </td>
              <td data-label="Total" className="num">
                <Money minor={l.lineSubtotalMinor} currency={c} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="totals">
        <dt>Subtotal (excl. VAT)</dt>
        <dd>
          <Money minor={quote.subtotalMinor} currency={c} />
        </dd>
        {quote.discountMinor > 0 && (
          <>
            <dt>Discount{quote.coupon ? ` (${quote.coupon.code})` : ''}</dt>
            <dd>
              −<Money minor={quote.discountMinor} currency={c} />
            </dd>
          </>
        )}
        <dt>VAT {formatRate(quote.vatRateBp)}</dt>
        <dd>
          <Money minor={quote.vatMinor} currency={c} />
        </dd>
        <dt className="grand">Total</dt>
        <dd className="grand">
          <Money minor={quote.totalMinor} currency={c} />
        </dd>
      </dl>
    </div>
  );
}
