import { Injectable } from '@nestjs/common';
import type { Currency, ProductDto, StockAvailability } from '@fena/shared';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { Product } from '../../generated/prisma/client.js';

export const LOW_STOCK_THRESHOLD = 3;

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  /** Products sold in `currency` (all products when omitted), sorted by name. */
  async list(currency?: Currency): Promise<ProductDto[]> {
    const where =
      currency === 'GBP'
        ? { priceGbpMinor: { not: null } }
        : currency === 'EUR'
          ? { priceEurMinor: { not: null } }
          : {};
    const products = await this.prisma.product.findMany({ where, orderBy: { name: 'asc' } });
    return products.map(toProductDto);
  }
}

export function availabilityOf(
  p: Pick<Product, 'inStock' | 'allowSellingWhenOutOfStock'>,
): StockAvailability {
  if (p.inStock <= 0) return p.allowSellingWhenOutOfStock ? 'backorder' : 'out_of_stock';
  return p.inStock <= LOW_STOCK_THRESHOLD ? 'low_stock' : 'in_stock';
}

export function toProductDto(p: Product): ProductDto {
  return {
    id: p.id,
    name: p.name,
    shortDescription: p.shortDescription,
    category: p.category,
    availableQuantity: p.allowSellingWhenOutOfStock ? null : Math.max(p.inStock, 0),
    availability: availabilityOf(p),
    prices: { GBP: p.priceGbpMinor, EUR: p.priceEurMinor },
  };
}
