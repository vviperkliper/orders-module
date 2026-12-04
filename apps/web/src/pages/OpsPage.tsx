import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import type { OpsListQuery } from '@fena/shared';
import { api, errorMessage } from '../api/client';
import { Alert, Empty, Loading, Money, StatusBadge } from '../components/ui';

const FILTERS: { label: string; value: OpsListQuery['status'] }[] = [
  { label: 'Failed', value: 'failed' },
  { label: 'Pending', value: 'pending' },
  { label: 'All', value: undefined },
];

/** Back-office view of asynchronous work (emails, refunds, outbox). Not authenticated here. */
export function OpsPage() {
  const [status, setStatus] = useState<OpsListQuery['status']>('failed');
  const queryClient = useQueryClient();
  const ops = useQuery({
    queryKey: ['ops', status],
    queryFn: () => api.ops({ status }),
    refetchInterval: 3_000,
  });

  const retry = useMutation({
    mutationFn: ({ kind, id }: { kind: 'notification' | 'refund'; id: string }) =>
      kind === 'notification' ? api.retryNotification(id) : api.retryRefund(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['ops'] }),
  });

  return (
    <section className="stack">
      <div className="page-head">
        <div>
          <h1>Operations</h1>
          <p className="muted">
            Emails and refunds processed in the background, and the outbox backlog.
          </p>
        </div>
        <div className="segmented" role="group" aria-label="Filter by status">
          {FILTERS.map((f) => (
            <button
              key={f.label}
              type="button"
              aria-pressed={status === f.value}
              onClick={() => setStatus(f.value)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {ops.isPending && <Loading />}
      {ops.isError && <Alert>{errorMessage(ops.error)}</Alert>}
      {retry.isError && <Alert>{errorMessage(retry.error)}</Alert>}

      {ops.data && (
        <>
          <div className="card stat">
            <span>Outbox events waiting to be published</span>
            <strong>{ops.data.outbox.pending}</strong>
            {ops.data.outbox.oldestPendingAt && (
              <span className="muted">
                oldest since {new Date(ops.data.outbox.oldestPendingAt).toLocaleTimeString('en-GB')}
              </span>
            )}
          </div>

          <h2>Emails</h2>
          {ops.data.notifications.length === 0 ? (
            <Empty>Nothing here.</Empty>
          ) : (
            <table className="responsive">
              <thead>
                <tr>
                  <th scope="col">Order</th>
                  <th scope="col">Email</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="num">
                    Attempts
                  </th>
                  <th scope="col">Last error</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {ops.data.notifications.map((n) => (
                  <tr key={n.id}>
                    <td data-label="Order">
                      <Link to={`/orders/${n.orderId}`}>{n.orderReference}</Link>
                    </td>
                    <td data-label="Email">
                      {n.type.replaceAll('_', ' ')} → {n.recipient}
                    </td>
                    <td data-label="Status">
                      <StatusBadge status={n.status} />
                    </td>
                    <td data-label="Attempts" className="num">
                      {n.attempts}
                    </td>
                    <td data-label="Last error" className="muted">
                      {n.lastError ?? '—'}
                    </td>
                    <td data-label="">
                      {n.status === 'failed' && (
                        <button
                          type="button"
                          disabled={retry.isPending}
                          onClick={() => retry.mutate({ kind: 'notification', id: n.id })}
                        >
                          Retry
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <h2>Refunds</h2>
          {ops.data.refunds.length === 0 ? (
            <Empty>Nothing here.</Empty>
          ) : (
            <table className="responsive">
              <thead>
                <tr>
                  <th scope="col">Order</th>
                  <th scope="col" className="num">
                    Amount
                  </th>
                  <th scope="col">Status</th>
                  <th scope="col" className="num">
                    Attempts
                  </th>
                  <th scope="col">Last error</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {ops.data.refunds.map((r) => (
                  <tr key={r.id}>
                    <td data-label="Order">
                      <Link to={`/orders/${r.orderId}`}>{r.orderReference}</Link>
                    </td>
                    <td data-label="Amount" className="num">
                      <Money minor={r.amountMinor} currency={r.currency} />
                    </td>
                    <td data-label="Status">
                      <StatusBadge status={r.status} />
                    </td>
                    <td data-label="Attempts" className="num">
                      {r.attempts}
                    </td>
                    <td data-label="Last error" className="muted">
                      {r.lastError ?? '—'}
                    </td>
                    <td data-label="">
                      {r.status === 'failed' && (
                        <button
                          type="button"
                          disabled={retry.isPending}
                          onClick={() => retry.mutate({ kind: 'refund', id: r.id })}
                        >
                          Retry
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}
