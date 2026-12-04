import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { PAYMENT_FAILURE_REASONS, type OrderDto, type PaymentRequest } from '@fena/shared';
import { api, ApiError, errorMessage, newId } from '../api/client';
import { Alert, Countdown, Loading, Money, StatusBadge } from '../components/ui';
import { Breakdown } from './CheckoutPage';

/** Keep polling only while something asynchronous can still change the order. */
export function isSettling(order: OrderDto): boolean {
  if (order.status === 'pending_payment' || order.status === 'refund_requested') return true;
  if (order.refund?.status === 'pending') return true;
  if (order.notifications.some((n) => n.status === 'pending')) return true;
  // payment / refund just completed: the email is on its way
  const expected = { confirmed: 'order_confirmation', refunded: 'refund_confirmation' } as const;
  const type = expected[order.status as keyof typeof expected];
  return type !== undefined && !order.notifications.some((n) => n.type === type);
}

/** One key per user action; reused only when the previous try never got an answer. */
function useActionKey() {
  const ref = useRef<string | null>(null);
  return {
    get: () => (ref.current ??= newId()),
    settle: (error?: unknown) => {
      if (!(error instanceof ApiError && error.code === 'network_error')) ref.current = null;
    },
  };
}

const fmtTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium' }) : null;

export function OrderPage() {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();
  const [failureReason, setFailureReason] =
    useState<(typeof PAYMENT_FAILURE_REASONS)[number]>('card_declined');
  const [confirmRefund, setConfirmRefund] = useState(false);
  const [message, setMessage] = useState<{
    tone: 'success' | 'warning' | 'danger';
    text: string;
  } | null>(null);

  const order = useQuery({
    queryKey: ['order', id],
    queryFn: () => api.order(id),
    refetchInterval: (q) => (q.state.data && isSettling(q.state.data) ? 2_000 : false),
    // Bounded polling (stops once settled), so it may continue in a background tab: the customer
    // often switches to their mailbox right after paying and comes back to an up-to-date page.
    refetchIntervalInBackground: true,
  });

  const setOrder = (o: OrderDto) => queryClient.setQueryData(['order', id], o);
  const onActionError = (error: unknown) => {
    setMessage({ tone: 'danger', text: errorMessage(error) });
    if (error instanceof ApiError && ['order_expired', 'invalid_transition'].includes(error.code)) {
      void order.refetch();
    }
  };

  const payKey = useActionKey();
  const pay = useMutation({
    mutationFn: (body: PaymentRequest) => api.pay(id, body, payKey.get()),
    onSettled: (_d, error) => payKey.settle(error),
    onSuccess: ({ attempt, order: o }) => {
      setOrder(o);
      setMessage(
        attempt.outcome === 'succeeded'
          ? { tone: 'success', text: 'Payment successful. A confirmation email is on its way.' }
          : {
              tone: 'warning',
              text: `Payment failed (${attempt.failureReason?.replaceAll('_', ' ')}). You can try again.`,
            },
      );
    },
    onError: onActionError,
  });

  const refundKey = useActionKey();
  const refund = useMutation({
    mutationFn: () => api.refund(id, refundKey.get()),
    onSettled: (_d, error) => refundKey.settle(error),
    onSuccess: (o) => {
      setOrder(o);
      setConfirmRefund(false);
      setMessage({ tone: 'success', text: 'Refund requested. We’ll process it shortly.' });
    },
    onError: onActionError,
  });

  if (order.isPending) return <Loading label="Loading order…" />;
  if (order.isError) {
    const notFound = order.error instanceof ApiError && [404, 422].includes(order.error.status);
    return (
      <Alert title={notFound ? 'Order not found.' : 'Could not load the order.'}>
        {notFound ? <Link to="/orders">See your orders</Link> : errorMessage(order.error)}
      </Alert>
    );
  }

  const o = order.data;
  const busy = pay.isPending || refund.isPending;
  const can = (action: OrderDto['availableActions'][number]) => o.availableActions.includes(action);

  return (
    <article className="stack">
      <div className="page-head">
        <div>
          <p className="muted">
            <Link to="/orders">← My orders</Link>
          </p>
          <h1>Order {o.reference}</h1>
          <p className="muted">
            {o.customer.name} · {o.customer.email} · placed {fmtTime(o.createdAt)}
          </p>
        </div>
        <div className="status-block">
          <div>
            Order <StatusBadge status={o.status} />
          </div>
          <div>
            Payment <StatusBadge status={o.paymentStatus} />
          </div>
          {o.status === 'pending_payment' && (
            <Countdown
              expiresAt={o.expiresAt}
              serverTime={o.serverTime}
              receivedAt={order.dataUpdatedAt}
              onElapsed={() => void order.refetch()}
            />
          )}
        </div>
      </div>

      {message && <Alert tone={message.tone}>{message.text}</Alert>}

      {(can('pay') || can('request_refund')) && (
        <section className="card actions" aria-label="Actions">
          {can('pay') && (
            <>
              <h2>Payment (simulated)</h2>
              <p className="muted">No real payment is taken. Choose the outcome of the attempt.</p>
              <div className="button-row">
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => pay.mutate({ outcome: 'success' })}
                >
                  Pay <Money minor={o.totalMinor} currency={o.currency} />
                </button>
                <span className="inline-field">
                  <select
                    aria-label="Failure reason"
                    value={failureReason}
                    onChange={(e) => setFailureReason(e.target.value as typeof failureReason)}
                  >
                    {PAYMENT_FAILURE_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r.replaceAll('_', ' ')}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => pay.mutate({ outcome: 'failure', failureReason })}
                  >
                    Simulate failed payment
                  </button>
                </span>
              </div>
            </>
          )}
          {can('request_refund') && (
            <>
              <h2>Refund</h2>
              {confirmRefund ? (
                <div className="button-row">
                  <span>
                    Refund the full <Money minor={o.totalMinor} currency={o.currency} />?
                  </span>
                  <button
                    type="button"
                    className="danger"
                    disabled={busy}
                    onClick={() => refund.mutate()}
                  >
                    {refund.isPending ? 'Requesting…' : 'Yes, refund'}
                  </button>
                  <button type="button" disabled={busy} onClick={() => setConfirmRefund(false)}>
                    Cancel
                  </button>
                </div>
              ) : (
                <button type="button" onClick={() => setConfirmRefund(true)}>
                  Request full refund
                </button>
              )}
            </>
          )}
        </section>
      )}

      <section className="card">
        <h2>Items</h2>
        <Breakdown quote={o} />
      </section>

      <div className="two-col">
        <section className="card">
          <h2>Timeline</h2>
          <ol className="timeline">
            <li>Placed · {fmtTime(o.createdAt)}</li>
            {o.paymentAttempts.map((a) => (
              <li key={a.id} className={a.outcome === 'failed' ? 'failed' : 'ok'}>
                Payment {a.outcome}
                {a.failureReason && ` (${a.failureReason.replaceAll('_', ' ')})`} ·{' '}
                {fmtTime(a.createdAt)}
              </li>
            ))}
            {o.expiredAt && <li className="failed">Expired unpaid · {fmtTime(o.expiredAt)}</li>}
            {o.refundRequestedAt && <li>Refund requested · {fmtTime(o.refundRequestedAt)}</li>}
            {o.refundedAt && <li className="ok">Refunded · {fmtTime(o.refundedAt)}</li>}
          </ol>
        </section>

        <section className="card">
          <h2>Emails & refund</h2>
          {o.notifications.length === 0 && o.status !== 'confirmed' && (
            <p className="muted">No emails yet.</p>
          )}
          {o.notifications.length === 0 && o.status === 'confirmed' && (
            <p className="muted">Confirmation email queued…</p>
          )}
          <ul className="plain">
            {o.notifications.map((n) => (
              <li key={n.id}>
                {n.type === 'order_confirmation' ? 'Order confirmation' : 'Refund confirmation'} to{' '}
                {n.recipient} <StatusBadge status={n.status} />
                {n.attempts > 1 && <span className="muted"> · {n.attempts} attempts</span>}
                {n.status !== 'sent' && n.lastError && (
                  <div className="hint">Last error: {n.lastError}</div>
                )}
              </li>
            ))}
          </ul>
          {o.refund && (
            <p>
              Refund of <Money minor={o.refund.amountMinor} currency={o.currency} />{' '}
              <StatusBadge status={o.refund.status} />
              {o.refund.status === 'failed' && (
                <span className="hint"> · Our team has been notified and will retry it.</span>
              )}
            </p>
          )}
        </section>
      </div>
    </article>
  );
}
