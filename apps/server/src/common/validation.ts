import { StandardSchemaValidationPipe } from '@nestjs/common';
import { AppError } from './errors.js';

/**
 * Global pipe: params declared with `@Body({ schema })` / `@Query({ schema })` are validated
 * (and transformed: trimmed, lower-cased emails, coerced numbers) by the shared Zod schemas.
 * Failures become a 422 listing every issue with its path.
 */
export function createValidationPipe() {
  return new StandardSchemaValidationPipe({
    exceptionFactory: (issues) =>
      new AppError('validation_failed', 'Request validation failed', {
        issues: issues.map((issue) => ({
          path: (issue.path ?? [])
            .map((p) => (typeof p === 'object' && p !== null ? p.key : p))
            .join('.'),
          message: issue.message,
        })),
      }),
  });
}
