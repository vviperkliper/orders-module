import { z } from 'zod';

/**
 * Emails are identifiers here (no auth): normalise once at every boundary
 * so "Alice@Example.com " and "alice@example.com" are the same customer.
 * The DB enforces lower-case with a CHECK constraint.
 */
export const emailSchema = z.string().trim().toLowerCase().pipe(z.email());

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
