import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const MAILPIT = `http://localhost:${process.env.MAILPIT_UI_PORT ?? 8025}/api/v1`;

export async function addToCart(page: Page, productName: string, times = 1) {
  const card = page.locator('li.card', { hasText: productName });
  for (let i = 0; i < times; i++) {
    await card.getByRole('button', { name: /add/i }).click();
  }
}

export async function checkoutAs(page: Page, email: string) {
  await page.getByRole('link', { name: /^cart/i }).click();
  await page.getByLabel('Email').fill(email);
}

/** Places the order shown in the summary and returns its reference (ORD-…). */
export async function placeOrder(page: Page): Promise<string> {
  await page.getByRole('button', { name: /place order ·/i }).click();
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
  const heading = await page.getByRole('heading', { level: 1 }).textContent();
  const reference = heading?.match(/ORD-\d+/)?.[0];
  expect(reference).toBeTruthy();
  return reference!;
}

export function emailsCard(page: Page) {
  return page.locator('section.card', {
    has: page.getByRole('heading', { name: 'Emails & refund' }),
  });
}

/** The simulated email provider: messages actually delivered over SMTP to Mailpit. */
export async function mailpitSubjects(request: APIRequestContext, to: string): Promise<string[]> {
  const res = await request.get(`${MAILPIT}/messages?limit=200`);
  const body = (await res.json()) as { messages: { Subject: string; To: { Address: string }[] }[] };
  return body.messages.filter((m) => m.To.some((t) => t.Address === to)).map((m) => m.Subject);
}
