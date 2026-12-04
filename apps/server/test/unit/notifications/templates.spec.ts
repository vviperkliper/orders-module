import { renderEmail, type OrderEmailData } from '../../../src/modules/notifications/templates.js';

const order: OrderEmailData = {
  number: 42,
  customerName: 'Alice <script>',
  currency: 'GBP',
  vatRateBp: 2000,
  couponCode: 'FURNITURE15',
  subtotalMinor: 32899,
  discountMinor: 3735,
  vatMinor: 5833,
  totalMinor: 34997,
  items: [
    { productName: 'Oak Writing Desk', quantity: 1, lineSubtotalMinor: 24900 },
    { productName: 'Arc Floor Lamp', quantity: 1, lineSubtotalMinor: 7999 },
  ],
};

describe('renderEmail', () => {
  it('order confirmation lists lines, discount, VAT and total', () => {
    const email = renderEmail('order_confirmation', order);
    expect(email.subject).toBe('Order confirmation ORD-000042');
    expect(email.text).toContain('Oak Writing Desk × 1: £249.00');
    expect(email.text).toContain('Discount (FURNITURE15): −£37.35');
    expect(email.text).toContain('VAT 20%: £58.33');
    expect(email.text).toContain('Total paid: £349.97');
  });

  it('omits the discount line when there is none', () => {
    const email = renderEmail('order_confirmation', {
      ...order,
      discountMinor: 0,
      couponCode: null,
    });
    expect(email.text).not.toContain('Discount');
  });

  it('refund confirmation states the refunded amount', () => {
    const email = renderEmail('refund_confirmation', order);
    expect(email.subject).toBe('Refund processed for ORD-000042');
    expect(email.text).toContain('Refunded: £349.97');
  });

  it('escapes customer-controlled text in HTML', () => {
    const { html } = renderEmail('order_confirmation', order);
    expect(html).not.toContain('<script>');
    expect(html).toContain('Alice &#60;script&#62;');
  });
});
