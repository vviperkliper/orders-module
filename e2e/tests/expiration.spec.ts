import { expect, test } from '@playwright/test';
import { addToCart, checkoutAs, placeOrder } from './helpers';

/**
 * Unpaid orders expire on their own (the e2e stack uses a 60 s payment window instead of
 * 10 minutes). Nothing is clicked after placing the order: the worker's delayed job expires
 * it, and the page only reflects what the server did.
 */
test('an unpaid order expires and can no longer be paid', async ({ page }) => {
  test.setTimeout(150_000);

  await page.goto('/');
  await addToCart(page, 'Ceramic Mug', 2);
  await checkoutAs(page, 'bob@example.com');
  await expect(page.getByRole('button', { name: /place order ·/i })).toBeEnabled();
  await placeOrder(page);

  await expect(page.getByRole('button', { name: /^Pay/ })).toBeVisible();
  await expect(page.getByText(/left to pay/)).toBeVisible();

  await expect(page.locator('.status-block').getByText('cancelled')).toBeVisible({
    timeout: 90_000,
  });
  await expect(page.locator('.status-block').getByText('expired')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Pay/ })).toHaveCount(0);
  await expect(page.getByText(/Expired unpaid/)).toBeVisible();
});
