import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { customerLookupQuerySchema, customerSchema, type CustomerDto } from '@fena/shared';
import type { z } from 'zod';
import { openApi } from '../../common/openapi.js';
import { CustomersService } from './customers.service.js';

@ApiTags('customers')
@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  /**
   * Checkout uses this to show delivery country, currency and coupons for an email.
   * Unauthenticated by design of the assessment (see DECISIONS: known limitations).
   */
  @Get('lookup')
  @ApiOperation({ summary: 'Find a customer and their coupons by email' })
  @ApiOkResponse({ schema: openApi(customerSchema) })
  lookup(
    @Query({ schema: customerLookupQuerySchema }) query: z.infer<typeof customerLookupQuerySchema>,
  ): Promise<CustomerDto> {
    return this.customers.lookup(query.email);
  }
}
