import type {
  CouponForPricing,
  CustomerForPricing,
  ProductForPricing,
} from '../../../src/modules/orders/domain/index.js';

/** Mirrors prisma/seed/data.json so test cases read like real scenarios. */
const product = (p: Partial<ProductForPricing> & Pick<ProductForPricing, 'id' | 'name'>) =>
  ({
    category: null,
    inStock: 10,
    allowSellingWhenOutOfStock: false,
    priceGbpMinor: null,
    priceEurMinor: null,
    ...p,
  }) satisfies ProductForPricing;

export const products = {
  oakDesk: product({
    id: 'prd_oak_desk',
    name: 'Oak Writing Desk',
    category: 'furniture',
    inStock: 12,
    priceGbpMinor: 24900,
    priceEurMinor: 28900,
  }),
  ergoChair: product({
    id: 'prd_ergo_chair',
    name: 'Ergonomic Office Chair',
    category: 'furniture',
    inStock: 8,
    priceGbpMinor: 18999,
    priceEurMinor: 21999,
  }),
  walnutBookshelf: product({
    id: 'prd_walnut_bookshelf',
    name: 'Walnut Bookshelf',
    category: 'furniture',
    inStock: 0,
    allowSellingWhenOutOfStock: true,
    priceGbpMinor: 15900,
    priceEurMinor: 18500,
  }),
  sofa: product({
    id: 'prd_three_seat_sofa',
    name: 'Three-Seat Sofa',
    category: 'furniture',
    inStock: 0,
    priceGbpMinor: 89900,
    priceEurMinor: 104900,
  }),
  arcLamp: product({
    id: 'prd_arc_lamp',
    name: 'Arc Floor Lamp',
    inStock: 25,
    priceGbpMinor: 7999,
    priceEurMinor: 9299,
  }),
  headphones: product({
    id: 'prd_nc_headphones',
    name: 'Noise-Cancelling Headphones',
    category: 'electronics',
    inStock: 30,
    priceGbpMinor: 27999,
    priceEurMinor: 32499,
  }),
  monitor: product({
    id: 'prd_4k_monitor',
    name: '27" 4K Monitor',
    category: 'electronics',
    inStock: 1,
    priceGbpMinor: 34999,
    priceEurMinor: 39999,
  }),
  usbCable: product({
    id: 'prd_usbc_cable',
    name: 'USB-C Cable 2 m',
    category: 'electronics',
    inStock: 200,
    priceGbpMinor: 1999,
    priceEurMinor: 2299,
  }),
  kettleUk: product({
    id: 'prd_smart_kettle_uk',
    name: 'Smart Kettle (UK plug)',
    category: 'electronics',
    inStock: 15,
    priceGbpMinor: 4999,
  }),
  woolRugEu: product({ id: 'prd_wool_rug_eu', name: 'Wool Rug', inStock: 6, priceEurMinor: 12900 }),
  mug: product({
    id: 'prd_ceramic_mug',
    name: 'Ceramic Mug',
    inStock: 100,
    priceGbpMinor: 999,
    priceEurMinor: 1199,
  }),
};

export const customers = {
  alice: { id: 'cus_alice', deliveryCountry: 'GB', orderCurrency: 'GBP' },
  sean: { id: 'cus_sean', deliveryCountry: 'IE', orderCurrency: 'EUR' },
  bob: { id: 'cus_bob', deliveryCountry: 'GB', orderCurrency: 'GBP' },
  max: { id: 'cus_max', deliveryCountry: 'GB', orderCurrency: 'GBP' },
  eva: { id: 'cus_eva', deliveryCountry: 'GB', orderCurrency: 'EUR' },
} satisfies Record<string, CustomerForPricing>;

const coupon = (
  c: Partial<CouponForPricing> &
    Pick<CouponForPricing, 'code' | 'customerId' | 'discountPercentage'>,
) =>
  ({
    id: `cpn_${c.code.toLowerCase()}`,
    expired: false,
    category: null,
    reservedByOrderId: null,
    usedAt: null,
    ...c,
  }) satisfies CouponForPricing;

export const coupons = {
  welcome10: coupon({ code: 'WELCOME10', customerId: 'cus_alice', discountPercentage: 10 }),
  furniture15: coupon({
    code: 'FURNITURE15',
    customerId: 'cus_alice',
    discountPercentage: 15,
    category: 'furniture',
  }),
  blackFriday50: coupon({
    code: 'BLACKFRIDAY50',
    customerId: 'cus_alice',
    discountPercentage: 50,
    expired: true,
  }),
  electro20: coupon({
    code: 'ELECTRO20',
    customerId: 'cus_sean',
    discountPercentage: 20,
    category: 'electronics',
  }),
  staff100: coupon({ code: 'STAFF100', customerId: 'cus_max', discountPercentage: 100 }),
  loyal5: coupon({ code: 'LOYAL5', customerId: 'cus_eva', discountPercentage: 5 }),
};
