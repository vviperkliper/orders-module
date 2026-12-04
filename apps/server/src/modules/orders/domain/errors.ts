/**
 * Typed business-rule violations. The HTTP layer maps `code` to a status
 * (e.g. not_found → 404, conflicts → 409, invalid input → 422) without
 * the domain knowing anything about HTTP.
 */
export type DomainErrorCode =
  | 'invalid_quantity'
  | 'product_not_purchasable'
  | 'insufficient_stock'
  | 'coupon_not_eligible'
  | 'invalid_transition';

export class DomainError extends Error {
  constructor(
    readonly code: DomainErrorCode,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'DomainError';
  }
}
