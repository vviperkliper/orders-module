import { Injectable } from '@nestjs/common';
import type { CustomerDto } from '@fena/shared';
import { AppError } from '../../common/errors.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { DiscountCoupon } from '../../generated/prisma/client.js';

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  /** Email is already normalised by the request schema. */
  async findByEmailOrThrow(email: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { email },
      include: { coupons: { orderBy: { code: 'asc' } } },
    });
    if (!customer) {
      throw new AppError('customer_not_found', 'No customer is registered with this email', {
        email,
      });
    }
    return customer;
  }

  async lookup(email: string): Promise<CustomerDto> {
    const c = await this.findByEmailOrThrow(email);
    return {
      id: c.id,
      name: c.name,
      email: c.email,
      deliveryCountry: c.deliveryCountry,
      orderCurrency: c.orderCurrency,
      coupons: c.coupons.map((coupon) => ({
        code: coupon.code,
        discountPercentage: coupon.discountPercentage,
        category: coupon.category,
        status: couponStatus(coupon),
      })),
    };
  }
}

function couponStatus(c: DiscountCoupon): CustomerDto['coupons'][number]['status'] {
  if (c.expired) return 'expired';
  if (c.usedAt) return 'used';
  if (c.reservedByOrderId) return 'reserved';
  return 'available';
}
