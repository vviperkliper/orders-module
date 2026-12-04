import { expect, test } from '@playwright/test';
import { addToCart, checkoutAs, emailsCard, mailpitSubjects, placeOrder } from './helpers';

/**
 * The main business flow through the real UI, API, worker, queues and SMTP (Mailpit):
 * catalogue → checkout with a coupon → failed payment → payment → confirmation email →
 * refund → refund confirmation email.
 */
/** Coupons are single-use, so each project uses its own customer. */
const SCENARIOS = {
  desktop: {
    email: 'alice@example.com',
    name: 'Alice Carter',
    coupon: 'FURNITURE15',
    expiredCoupon: 'BLACKFRIDAY50',
    // 15 % off the desk only, VAT on the discounted net: same numbers as the domain tests
    total: '£349.97',
  },
  mobile: {
    email: 'max@example.com',
    name: 'Max Fielding',
    coupon: 'STAFF100',
    expiredCoupon: null,
    // 100 % coupon: a zero-total order still goes through the same payment step
    total: '£0.00',
  },
} as const;

test('order lifecycle: coupon, failed and successful payment, emails, refund @mobile', async ({
  page,
  request,
}, testInfo) => {
  const s = SCENARIOS[testInfo.project.name as keyof typeof SCENARIOS];

  await page.goto('/');
  await addToCart(page, 'Oak Writing Desk');
  await addToCart(page, 'Arc Floor Lamp');

  await checkoutAs(page, s.email);
  await expect(page.getByText(`Hi ${s.name}`, { exact: false })).toBeVisible();
  if (s.expiredCoupon) {
    // the expired coupon is listed but explained and disabled
    await expect(page.getByText(new RegExp(`${s.expiredCoupon}.*expired`))).toBeVisible();
    await expect(page.getByRole('radio', { name: new RegExp(s.expiredCoupon) })).toBeDisabled();
  }

  await page.getByRole('radio', { name: new RegExp(s.coupon) }).check();
  const placeButton = page.getByRole('button', { name: `Place order · ${s.total}` });
  await expect(placeButton).toBeEnabled();
  const reference = await placeOrder(page);

  await expect(page.getByText('pending payment').first()).toBeVisible();
  await expect(page.getByText(/left to pay/)).toBeVisible();

  await page.getByRole('button', { name: 'Simulate failed payment' }).click();
  await expect(page.getByText(/Payment failed \(card declined\)/).first()).toBeVisible();

  await page.getByRole('button', { name: `Pay ${s.total}` }).click();
  await expect(page.getByText('Payment successful.', { exact: false })).toBeVisible();
  await expect(page.getByText('confirmed').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Pay/ })).toHaveCount(0);

  // delivered asynchronously by the worker; the page polls until it is sent
  await expect(emailsCard(page).getByText(`Order confirmation to ${s.email}`)).toBeVisible();
  await expect(emailsCard(page).getByText('sent').first()).toBeVisible({ timeout: 20_000 });
  expect(await mailpitSubjects(request, s.email)).toContain(`Order confirmation ${reference}`);

  await page.getByRole('button', { name: 'Request full refund' }).click();
  await page.getByRole('button', { name: 'Yes, refund' }).click();
  await expect(page.getByText('Refund requested.', { exact: false })).toBeVisible();

  await expect(page.locator('.status-block').getByText('refunded').first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(emailsCard(page).getByText(`Refund confirmation to ${s.email}`)).toBeVisible();
  await expect
    .poll(() => mailpitSubjects(request, s.email), { timeout: 20_000 })
    .toContain(`Refund processed for ${reference}`);

  // and it shows up in the customer's order list
  await page.getByRole('navigation').getByRole('link', { name: 'My orders' }).click();
  await expect(page.getByRole('link', { name: reference })).toBeVisible();
});
