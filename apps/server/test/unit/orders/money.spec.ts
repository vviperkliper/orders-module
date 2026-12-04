import { applyRate, percentToBp } from '../../../src/modules/orders/domain/index.js';

describe('applyRate (half-up, integer only)', () => {
  it.each([
    // amount, rate bp, expected, why
    [1999, 2000, 400, '399.8 rounds up'],
    [50, 2300, 12, '11.5 is a tie: half-up gives 12'],
    [1995, 1000, 200, '199.5 tie rounds up'],
    [7999, 1500, 1200, '1199.85 rounds up'],
    [999, 500, 50, '49.95 rounds up'],
    [6897, 2300, 1586, '1586.31 rounds down'],
    [1, 4999, 0, '0.4999 rounds down'],
    [1, 5000, 1, '0.5 tie rounds up'],
    [0, 2300, 0, 'zero amount'],
    [24900, 10000, 24900, '100 %'],
  ])('%i × %i bp = %i (%s)', (amount, bp, expected) => {
    expect(applyRate(amount, bp)).toBe(expected);
  });

  it('rejects non-integer or negative inputs instead of silently using floats', () => {
    expect(() => applyRate(10.5, 2000)).toThrow(RangeError);
    expect(() => applyRate(-1, 2000)).toThrow(RangeError);
    expect(() => applyRate(100, 12.5)).toThrow(RangeError);
  });

  it('refuses amounts that would lose precision', () => {
    expect(() => applyRate(Number.MAX_SAFE_INTEGER, 2000)).toThrow(RangeError);
  });

  it('converts whole percents to basis points', () => {
    expect(percentToBp(15)).toBe(1500);
  });
});
