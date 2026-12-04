/**
 * Integer money arithmetic. Amounts are minor units (pence / cents); rates are basis points
 * (1 bp = 0.01 %, so 2000 bp = 20 %). No floating point ever touches an amount.
 */

export const BASIS_POINTS_PER_UNIT = 10_000;

/**
 * `amount × rate` rounded half-up to the nearest minor unit.
 * Done in integers: floor((amount × bp + 5000) / 10000), exact for non-negative inputs.
 */
export function applyRate(amountMinor: number, rateBp: number): number {
  assertNonNegativeInt(amountMinor, 'amountMinor');
  assertNonNegativeInt(rateBp, 'rateBp');
  const scaled = amountMinor * rateBp;
  if (!Number.isSafeInteger(scaled)) throw new RangeError('Amount too large for exact arithmetic');
  return Math.floor((scaled + BASIS_POINTS_PER_UNIT / 2) / BASIS_POINTS_PER_UNIT);
}

export function percentToBp(percent: number): number {
  assertNonNegativeInt(percent, 'percent');
  return percent * 100;
}

function assertNonNegativeInt(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer, got ${value}`);
  }
}
