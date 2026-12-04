import type { SchemaObject } from '@nestjs/swagger';
import { z } from 'zod';

/** Response schema for Swagger decorators, generated from the same Zod contract the web uses. */
export function openApi(schema: z.ZodType): SchemaObject {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, {
    target: 'openapi-3.0',
    io: 'output',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  return rest as SchemaObject;
}
