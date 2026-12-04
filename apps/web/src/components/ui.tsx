import { useEffect, useState, type ReactNode } from 'react';
import {
  formatMoney,
  type Currency,
  type NotificationStatus,
  type OrderStatus,
  type PaymentStatus,
  type RefundStatus,
} from '@fena/shared';

export function Money({ minor, currency }: { minor: number; currency: Currency }) {
  return <span className="money">{formatMoney(minor, currency)}</span>;
}

type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const TONE: Record<OrderStatus | PaymentStatus | NotificationStatus | RefundStatus, Tone> = {
  pending_payment: 'warning',
  confirmed: 'success',
  cancelled: 'neutral',
  refund_requested: 'info',
  refunded: 'neutral',
  pending: 'warning',
  paid: 'success',
  expired: 'neutral',
  refund_pending: 'info',
  sent: 'success',
  failed: 'danger',
  succeeded: 'success',
};

export function StatusBadge({ status }: { status: keyof typeof TONE }) {
  return <span className={`badge badge-${TONE[status]}`}>{status.replaceAll('_', ' ')}</span>;
}

export function Alert({
  tone = 'danger',
  title,
  children,
}: {
  tone?: Tone;
  title?: string;
  children: ReactNode;
}) {
  return (
    <div className={`alert alert-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      {title && <strong>{title} </strong>}
      {children}
    </div>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <p className="muted" aria-busy="true">
      {label}
    </p>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

/**
 * Counts down to `expiresAt` using the server's clock: `serverTime` (DB time when the response
 * was built) and the moment it was received give the offset between server and browser clocks.
 */
export function Countdown({
  expiresAt,
  serverTime,
  receivedAt,
  onElapsed,
}: {
  expiresAt: string;
  serverTime: string;
  receivedAt: number;
  onElapsed?: () => void;
}) {
  const offset = Date.parse(serverTime) - receivedAt;
  const remaining = () => Date.parse(expiresAt) - (Date.now() + offset);
  const [ms, setMs] = useState(remaining);

  useEffect(() => {
    const id = setInterval(() => setMs(remaining()), 500);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expiresAt, serverTime, receivedAt]);

  useEffect(() => {
    if (ms <= 0) onElapsed?.();
  }, [ms <= 0]); // eslint-disable-line react-hooks/exhaustive-deps

  if (ms <= 0) return <span className="countdown expired">Payment window closed</span>;
  const total = Math.ceil(ms / 1000);
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return (
    <span className={`countdown${total <= 60 ? ' urgent' : ''}`}>
      {mm}:{ss} left to pay
    </span>
  );
}
