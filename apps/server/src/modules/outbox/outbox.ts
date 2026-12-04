import type { Prisma } from '../../generated/prisma/client.js';

/**
 * Transactional outbox: an event row is written in the same transaction as the state change
 * it describes, so "order paid" and "send the confirmation email" can never disagree.
 * The worker's relay later publishes it to a queue (see OutboxRelayService).
 */
export const OUTBOX_EVENTS = {
  /** → order confirmation email */
  orderPaid: 'order.paid',
  /** → refund processing against the (simulated) payment provider */
  refundRequested: 'refund.requested',
  /** → refund confirmation email */
  orderRefunded: 'order.refunded',
} as const;
export type OutboxEventType = (typeof OUTBOX_EVENTS)[keyof typeof OUTBOX_EVENTS];

export interface OrderEventPayload {
  orderId: string;
  refundId?: string;
}

export async function recordOutboxEvent(
  tx: Prisma.TransactionClient,
  event: { type: OutboxEventType; aggregateId: string; payload: OrderEventPayload; at: Date },
): Promise<void> {
  await tx.outboxEvent.create({
    data: {
      type: event.type,
      aggregateId: event.aggregateId,
      payload: event.payload as unknown as Prisma.InputJsonValue,
      createdAt: event.at,
    },
  });
}
