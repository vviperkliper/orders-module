import { expect, test } from '@playwright/test';
import { addToCart, checkoutAs } from './helpers';

test('unknown customers cannot order', async ({ page }) => {
  await page.goto('/');
  await addToCart(page, 'Ceramic Mug');
  await checkoutAs(page, 'ghost@example.com');
  await expect(page.getByText(/No customer is registered with this email/)).toBeVisible();
  await expect(page.getByRole('button', { name: /place order/i })).toBeDisabled();
});

test('prices follow the customer currency, VAT the delivery country; coupons explain themselves', async ({
  page,
}) => {
  await page.goto('/');
  await addToCart(page, 'Ceramic Mug', 2);
  // Eva: GB delivery, pays in EUR
  await checkoutAs(page, 'eva@example.com');
  await expect(page.getByText(/Delivery to GB, paying in EUR/)).toBeVisible();
  await expect(page.getByText('VAT 20%')).toBeVisible();
  await expect(page.getByRole('button', { name: /Place order · €28\.78/ })).toBeVisible();

  await page.getByRole('radio', { name: /LOYAL5/ }).check();
  // 5 % off 2 × €11.99, then 20 % VAT on the discounted net
  await expect(page.getByRole('button', { name: /Place order · €27\.34/ })).toBeVisible();
});

test('a category coupon is disabled with a reason when nothing in the cart matches', async ({
  page,
}) => {
  await page.goto('/');
  await addToCart(page, 'Ceramic Mug');
  await checkoutAs(page, 'alice@example.com');
  const furniture = page.getByRole('radio', { name: /FURNITURE15/ });
  await expect(furniture).toBeDisabled();
  await expect(page.getByText(/FURNITURE15.*no eligible products in your cart/)).toBeVisible();
});

test('the operations page shows the async backlog @mobile', async ({ page }) => {
  await page.goto('/ops');
  await expect(page.getByRole('heading', { name: 'Operations' })).toBeVisible();
  await expect(page.getByText('Outbox events waiting to be published')).toBeVisible();
  await page.getByRole('button', { name: 'All' }).click();
  await expect(page.getByRole('heading', { name: 'Emails' })).toBeVisible();
});
