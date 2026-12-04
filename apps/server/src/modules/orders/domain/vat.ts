import type { DeliveryCountry } from '@fena/shared';

/**
 * Standard VAT rates by delivery country (assumption: every product is standard-rated,
 * as the brief states). GB 20 %, IE 23 %. The rate is snapshotted on each order,
 * so a future rate change never rewrites historical orders.
 */
export const STANDARD_VAT_RATE_BP: Readonly<Record<DeliveryCountry, number>> = {
  GB: 2000,
  IE: 2300,
};

export function vatRateFor(country: DeliveryCountry): number {
  return STANDARD_VAT_RATE_BP[country];
}
