import type { Currency, DeliveryCountry, ProductCategory } from '@fena/shared';

/** What pricing needs to know about a product: plain data, no ORM types. */
export interface ProductForPricing {
  id: string;
  name: string;
  category: ProductCategory | null;
  inStock: number;
  allowSellingWhenOutOfStock: boolean;
  priceGbpMinor: number | null;
  priceEurMinor: number | null;
}

export interface CouponForPricing {
  id: string;
  customerId: string;
  code: string;
  expired: boolean;
  discountPercentage: number;
  category: ProductCategory | null;
  reservedByOrderId: string | null;
  usedAt: Date | null;
}

export interface CustomerForPricing {
  id: string;
  deliveryCountry: DeliveryCountry;
  orderCurrency: Currency;
}

export interface RequestedLine {
  productId: string;
  quantity: number;
}

export interface CartLine {
  product: ProductForPricing;
  quantity: number;
}
