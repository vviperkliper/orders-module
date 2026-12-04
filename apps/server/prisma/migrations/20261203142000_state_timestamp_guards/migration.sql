-- Follow-up guards from schema review: timestamps tied to states, coupon consumption, DB-side updated_at defaults.

-- Timestamps tied to states (status ⇒ when it happened)
ALTER TABLE "orders"
  ADD CONSTRAINT "orders_expired_at_chk" CHECK ("status" <> 'cancelled' OR "expired_at" IS NOT NULL),
  ADD CONSTRAINT "orders_refund_requested_at_chk" CHECK (
    "status" NOT IN ('refund_requested', 'refunded') OR "refund_requested_at" IS NOT NULL),
  ADD CONSTRAINT "orders_refunded_at_chk" CHECK ("status" <> 'refunded' OR "refunded_at" IS NOT NULL);

-- A consumed coupon keeps reserved_by_order_id = the order that used it
ALTER TABLE "discount_coupons"
  ADD CONSTRAINT "discount_coupons_used_chk" CHECK ("used_at" IS NULL OR "reserved_by_order_id" IS NOT NULL);

-- Prisma's @updatedAt is client-side only; raw SQL state transitions rely on this DB default
ALTER TABLE "customers"     ALTER COLUMN "updated_at" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "products"      ALTER COLUMN "updated_at" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "orders"        ALTER COLUMN "updated_at" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "notifications" ALTER COLUMN "updated_at" SET DEFAULT CURRENT_TIMESTAMP;
