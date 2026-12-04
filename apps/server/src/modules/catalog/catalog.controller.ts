import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { productSchema, productsQuerySchema, type ProductDto } from '@fena/shared';
import { z } from 'zod';
import { openApi } from '../../common/openapi.js';
import { CatalogService } from './catalog.service.js';

@ApiTags('catalog')
@Controller('products')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  @ApiOperation({ summary: 'Browse products, optionally only those sold in a currency' })
  @ApiOkResponse({ schema: openApi(z.array(productSchema)) })
  list(
    @Query({ schema: productsQuerySchema }) query: z.infer<typeof productsQuerySchema>,
  ): Promise<ProductDto[]> {
    return this.catalog.list(query.currency);
  }
}
