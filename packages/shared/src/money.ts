import type { Currency } from './enums.js';

const formatters = new Map<Currency, Intl.NumberFormat>();

/** Display only: 34997 GBP → "£349.97". Arithmetic always stays in integer minor units. */
export function formatMoney(minor: number, currency: Currency): string {
  let f = formatters.get(currency);
  if (!f) {
    f = new Intl.NumberFormat(currency === 'GBP' ? 'en-GB' : 'en-IE', {
      style: 'currency',
      currency,
    });
    formatters.set(currency, f);
  }
  return f.format(minor / 100);
}

/** 2000 bp → "20%", 1250 bp → "12.5%". */
export function formatRate(bp: number): string {
  return `${bp / 100}%`;
}
