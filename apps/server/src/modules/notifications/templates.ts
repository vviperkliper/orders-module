import {
  formatMoney,
  formatOrderReference,
  formatRate,
  type Currency,
  type NotificationType,
} from '@fena/shared';

/** The data an email needs, read from the order snapshot in the DB (never from the job). */
export interface OrderEmailData {
  number: number;
  customerName: string;
  currency: Currency;
  vatRateBp: number;
  couponCode: string | null;
  subtotalMinor: number;
  discountMinor: number;
  vatMinor: number;
  totalMinor: number;
  items: { productName: string; quantity: number; lineSubtotalMinor: number }[];
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function renderEmail(type: NotificationType, order: OrderEmailData): RenderedEmail {
  const ref = formatOrderReference(order.number);
  const money = (minor: number) => formatMoney(minor, order.currency);

  const rows: [string, string][] = [
    ...order.items.map((i): [string, string] => [
      `${i.productName} × ${i.quantity}`,
      money(i.lineSubtotalMinor),
    ]),
    ['Subtotal (excl. VAT)', money(order.subtotalMinor)],
    ...(order.discountMinor > 0
      ? [
          [
            `Discount${order.couponCode ? ` (${order.couponCode})` : ''}`,
            `−${money(order.discountMinor)}`,
          ] as [string, string],
        ]
      : []),
    [`VAT ${formatRate(order.vatRateBp)}`, money(order.vatMinor)],
    [type === 'refund_confirmation' ? 'Refunded' : 'Total paid', money(order.totalMinor)],
  ];

  const intro =
    type === 'refund_confirmation'
      ? `Your refund for order ${ref} has been processed. The full amount will be returned to your original payment method.`
      : `Thank you for your order. Payment for ${ref} was successful and your order is confirmed.`;
  const subject =
    type === 'refund_confirmation' ? `Refund processed for ${ref}` : `Order confirmation ${ref}`;

  const text = [
    `Hi ${order.customerName},`,
    '',
    intro,
    '',
    ...rows.map(([label, value]) => `${label}: ${value}`),
    '',
    'Fena Shop',
  ].join('\n');

  const html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;color:#222">
<p>Hi ${escapeHtml(order.customerName)},</p>
<p>${escapeHtml(intro)}</p>
<table cellpadding="6" style="border-collapse:collapse">
${rows
  .map(
    ([label, value], i) =>
      `<tr${i === rows.length - 1 ? ' style="font-weight:bold;border-top:1px solid #ccc"' : ''}><td>${escapeHtml(label)}</td><td align="right">${escapeHtml(value)}</td></tr>`,
  )
  .join('\n')}
</table>
<p>Fena Shop</p>
</body></html>`;

  return { subject, text, html };
}
