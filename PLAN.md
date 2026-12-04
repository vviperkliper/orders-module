# Fena — Orders Module: Implementation Plan

> Working plan for the Fena Full-Stack Engineering Assessment.
> Rule: no git commit / push without explicit approval.

## 0. What is being evaluated

1. Identifying gaps in requirements and documenting assumptions.
2. Architectural thinking: multiple instances, background jobs, failures, queues.
3. Reliability of critical flows: 10-minute expiration, no lost emails, race conditions.
4. Well-reasoned test scenarios.
5. Effective AI usage while owning the solution.

Guiding principle: a simple, justified solution over unjustified complexity.

---

## 1. Requirement gaps & assumptions (→ `docs/DECISIONS.md`)

| Topic              | Gap                                             | Assumption / decision                                                                                                                     |
| ------------------ | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| VAT                | Rates not specified                             | GB = 20%, IE = 23%. Rate taken from customer `deliveryCountry`, snapshotted on the order                                                  |
| Currency           | Product without price in customer's currency    | Order currency = `customer.orderCurrency`. Product without a price in it is not purchasable (flagged in catalog, rejected by API)         |
| Stock              | When to decrement                               | Reserve (atomic decrement) on order creation, release on `expired`. `allowSellingWhenOutOfStock = true` allows backorder (negative stock) |
| Stock concurrency  | Two buyers, last item                           | Conditional `UPDATE ... WHERE in_stock >= :q OR allow_selling_when_out_of_stock` inside a transaction                                     |
| Coupon category    | Semantics                                       | `null` → whole order; `furniture`/`electronics` → only matching lines. No matching lines → coupon not eligible                            |
| Coupon ownership   | Whose coupon                                    | Coupon must belong to the ordering customer, not expired, not reserved/used, and category must match ≥ 1 line                             |
| Coupon usage       | Single vs multi use                             | One coupon per order. Single-use: reserved on creation, consumed on payment, released on expiration                                       |
| Calculation order  | Discount before/after VAT                       | Discount on net price, VAT on discounted net (UK/IE standard)                                                                             |
| Rounding           | —                                               | Integers in minor units only, half-up per line. No floats                                                                                 |
| Price snapshot     | Product price may change                        | `order_items` snapshot name, unit price, category, VAT rate, discount                                                                     |
| Identification     | No auth                                         | Customer enters email; order list filtered by email. Documented security limitation                                                       |
| Failed payment     | What happens                                    | Attempt stored in `payment_attempts`; order stays payable until expiry                                                                    |
| Counters           | `completedOrdersCount` / `abandonedOrdersCount` | `completed++` on `paid`, `abandoned++` on `expired`                                                                                       |
| Refund             | Restock? time limits?                           | Full refund only for `paid`. Async: `refund_pending` → `refunded`. No restock (goods assumed shipped)                                     |
| Pay vs expire race | Payment at 10:00.01                             | Conditional `UPDATE ... WHERE payment_status='pending' AND expires_at > now()`. First wins, other gets 409                                |
| Duplicate requests | Double click "Pay"                              | `Idempotency-Key` header on create / pay / refund                                                                                         |

## 2. Status model

- **Order status:** `pending_payment` → `confirmed` → `refund_requested` → `refunded`; or `pending_payment` → `cancelled` (on expiration).
- **Payment status:** `pending` → `paid` | `expired`; `paid` → `refund_pending` → `refunded`.
- Failed attempts stored in `payment_attempts` and do not change payment status.
- Single state-machine function in the domain; API returns `availableActions` derived from it.
- Two fields on purpose: order status = fulfilment lifecycle, payment status = money. They change together only inside the state machine (no independent writes), which keeps them consistent. Documented in DECISIONS.

## 3. Architecture

### Local (docker-compose)

- **PostgreSQL** — primary store, transactions, conditional updates.
- **Redis + BullMQ** — queues, delayed jobs, retry/backoff, repeatable jobs.
- **Mailpit** — local SMTP with web UI (simulated email delivery, visible).
- **server** (`apps/server`) — one NestJS codebase, **two processes**:
  - `main-api.ts` — stateless HTTP API (port 4000, prefix `/api`);
  - `main-worker.ts` — queue processors + scheduler, exposes only `/health` (port 4001) for liveness probes.
  - Why: api and worker share the domain (orders, outbox, Prisma); separate processes still scale independently.
- **web** — React + Vite.

### Key patterns

1. **10-minute expiration (two layers):** delayed `expire-order` job scheduled at creation + reconciliation sweeper (repeatable job, every minute). Both idempotent via conditional update. Independent of the browser.
2. **Email via transactional outbox:** `paid` transition + `outbox_events` row in one transaction → relay → BullMQ → email worker (exponential backoff, ~5 attempts) → DLQ + `notifications.status = failed` with manual retry. Email failures never affect order status. `EMAIL_FAILURE_RATE` env to simulate failures.
3. **Refunds:** outbox → queue → simulated processor (delay + optional failure with retry).
4. **Multiple instances:** stateless API, cluster-wide repeatable jobs, concurrency enforced in the DB.
5. **Different workloads:** api and worker scale independently.

### Implementation rules (agreed during review)

- **Time comes from the DB**, never the app clock: `expires_at` is set and compared with `now()` in SQL.
- Delayed expiration job uses `jobId = expire:<orderId>` (dedupe); sweeper is registered with BullMQ `upsertJobScheduler` (not deprecated repeat options).
- **Successful payment** is one transaction: conditional `UPDATE ... WHERE payment_status='pending' AND expires_at > now()` + consume coupon + `completedOrdersCount++` + insert outbox row. 0 rows updated → 409.
- **Outbox relay is multi-instance safe:** claims rows with `SELECT ... FOR UPDATE SKIP LOCKED`.
- Delivery is **at-least-once**; email send is idempotent per notification id (provider idempotency key / dedupe on `notifications.id`). Documented in DECISIONS.
- Failed refund after all retries: `refunds.status = failed`, order stays `refund_requested`, surfaced in the admin view for manual action.

### Production diagram (Mermaid, `docs/ARCHITECTURE.md`)

Client → CDN (static React) → Load balancer → API (N) → Postgres (primary + replica) / managed Redis → Workers (N): expiration, outbox relay, email, refund → Email provider (SES/SendGrid), Payment provider (webhooks). Plus observability and secrets manager.
Table: implemented / simulated / required for production.

## 4. Tech stack

| Layer      | Choice                                             |
| ---------- | -------------------------------------------------- |
| Monorepo   | pnpm workspaces                                    |
| Backend    | NestJS (api + worker entrypoints)                  |
| ORM        | Prisma                                             |
| DB         | PostgreSQL                                         |
| Queue      | BullMQ + Redis (`@nestjs/bullmq`)                  |
| Validation | Zod (shared between api and web)                   |
| API docs   | `@nestjs/swagger` (`/docs`)                        |
| Health     | `@nestjs/terminus`                                 |
| Logging    | pino (structured JSON, correlation id)             |
| Frontend   | React + Vite + TS, TanStack Query, React Router    |
| Tests      | Vitest/Jest, Supertest, Testcontainers, Playwright |

## 5. Data model

- `customers`, `discount_coupons` (`customer_id`, `code`, `expired`, `discount_percentage`, `category`, `reserved_by_order_id`, `used_at`)
- `products` (`price_gbp_minor`, `price_eur_minor` nullable)
- `orders` (`customer_id`, `currency`, `delivery_country`, `vat_rate_bp`, `subtotal_minor`, `discount_minor`, `vat_minor`, `total_minor`, `coupon_code`, `order_status`, `payment_status`, `expires_at`, `paid_at`, `created_at`, `version`)
- `order_items` (snapshot: `product_name`, `category`, `unit_price_minor`, `quantity`, `line_discount_minor`, `line_vat_minor`, `line_total_minor`)
- `payment_attempts`, `refunds`, `outbox_events`, `notifications`, `idempotency_keys`

**DB-level guards (not only app logic):** `CHECK (quantity > 0)`; `CHECK (... >= 0)` on money columns; `UNIQUE (customer_id, code)` on coupons; `UNIQUE (email)` on customers; index `orders (payment_status, expires_at)` for the sweeper; partial index on `outbox_events` `WHERE processed_at IS NULL` for the relay.

## 6. API

```
GET    /products
POST   /orders/quote
POST   /orders                     (Idempotency-Key)
GET    /orders?email=...
GET    /orders/:id                 (+ availableActions)
POST   /orders/:id/payments        { simulate: "success" | "failure" } (Idempotency-Key)
POST   /orders/:id/refund          (Idempotency-Key)
GET    /customers/:email/coupons
GET    /health, /ready
```

Unified error format (`code`, `message`, `details`); 404 / 409 / 422.

## 7. Frontend

1. Catalog + cart.
2. Checkout: email → country/currency/coupons → live quote → create order.
3. Order details: lines, breakdown, statuses, expiry countdown, simulate success/failure, request refund, attempts history, email status. Polling.
4. My orders (by email).
5. Notifications / Outbox admin view (status, attempts, last error, retry from DLQ).
6. Mobile-first responsive; loading / error / empty states.

## 8. Test strategy

**Unit:** pricing (VAT GB/IE, category/whole-order coupons, rounding, missing currency price), coupon eligibility, state machine.
**Integration (Testcontainers):** unknown email → 404; insufficient stock → 409; backorder; concurrent orders on last item (one wins); pay vs expire race; sweeper expiration releases stock & coupon; paid → outbox; email failure keeps `paid`, retry delivers; idempotent payment; refund only for paid, double refund → 409.
**E2E (Playwright):** catalog → checkout with coupon → failed payment → successful payment → email in Mailpit → refund; expiration with short TTL.

### Stage 3 domain checklist (from review)

- Domain is pure TS (no Prisma / Nest imports) → fast unit tests.
- Zero-total order (STAFF100) still goes through the simulated payment step: one uniform state machine. Documented in DECISIONS.
- Coupon eligibility returns a **reason** (`expired`, `used`, `reserved_by_other_order`, `not_owned`, `no_matching_lines`), so the UI can explain a disabled coupon.
- Category coupon on mixed cart (FURNITURE15: desk + lamp) discounts only matching lines; VAT on discounted net per line; assert Σ lines == order totals exactly.
- Rounding cases: 1999 × 3 at IE 23%; 7999 with 15%; mug 999 with LOYAL5 for eva (GB VAT 20%, EUR prices).
- Missing price in order currency (kettle for EUR, rug for GBP) → typed `not_purchasable` error.
- Stock: bookshelf (0, backorder) OK; sofa (0, no backorder) rejected; monitor qty 2 with stock 1 rejected.
- State machine: table-driven test over every (status, action) pair; `availableActions` derived from the same table.

### Stage 4 API checklist (from review)

- Create-order txn: conditional stock decrements in deterministic order (sorted by `product_id`) to avoid deadlocks; 0 rows → `insufficient_stock` 409, full rollback.
- Coupon reservation is a conditional UPDATE (owner, not expired, not used, not reserved), not read-then-write; `evaluateCoupon` serves quote / early messages only.
- `expires_at = now() + make_interval(secs => ttl)` in SQL; `availableActions` uses DB time returned by the query, never the browser clock.
- Delayed expire job enqueued **after commit**; enqueue failure is logged, the sweeper is the safety net (DECISIONS).
- Idempotency-Key row inserted at the start of the same txn: concurrent duplicate → 409 `idempotency_in_progress`; same key + different body → 422; response stored on commit. Scope: POST /orders and payments.
- One global exception filter: DomainError code → HTTP (404 / 409 / 422), Prisma P2002 / P2034 mapped, unknown → 500 without internals. Shape `{ code, message, details }`.
- Zod validation from `@fena/shared` (same schemas as web). Quote and create share one pricing path; test that quote totals == created totals.
- `GET /orders?email=` is an unauthenticated lookup: known limitation, prod would use auth / magic link (DECISIONS).

### Stage 5 checklist (from review)

- BullMQ job ids must not contain `:` → `expire-<orderId>`, `outbox-<eventId>`; test scheduling against real Redis.
- **Pay success** = one txn (with `withTransactionRetry`): conditional `UPDATE … WHERE status='pending_payment' AND expires_at > now()`; 0 rows → re-read → 409. Same txn: consume coupon (`used_at`), `completed_orders_count++`, payment attempt row, outbox `order.paid`. **Pay failure** records an attempt only if the order is still payable.
- **Expire** = one idempotent function for both the delayed job and the sweeper: conditional `UPDATE … WHERE status='pending_payment' AND expires_at <= now() RETURNING`; if a row: restore stock (product-id order), release coupon (if not used), `abandoned_orders_count++`; else no-op. Delay = `expiresAt − DB now` (≥ 0) + ~1 s grace.
- **Sweeper:** `upsertJobScheduler` every 30–60 s, batches claimed with `FOR UPDATE SKIP LOCKED LIMIT 100`; log the count (non-zero = delayed path missed something → metric in PRODUCTION.md).
- **Outbox relay:** claim with `SKIP LOCKED`, `queue.add(…, { jobId: 'outbox-'+id })`, then mark `processed_at`. Keep completed jobs ~24 h so jobId dedupe still covers a crash between add and mark. Handlers check `notifications.status` before sending (at-least-once).
- **Tests:** expire by moving `expires_at` into the past, then calling the service; race pay vs expire → exactly one wins, stock / coupon / counters consistent; one tiny-TTL test through the real BullMQ delayed job.
- **Readiness:** Redis ping in `/health/ready` for both processes; graceful worker shutdown (`await worker.close()`).

### Stage 6 checklist (from review)

- **Email consumer:** upsert `notifications (order_id, type)`; if already `sent` → skip. Build the email from the DB (order + line snapshots), not the job payload. nodemailer → Mailpit with `Message-ID` / `X-Idempotency-Key` = notification id. Mark `sent` only after SMTP OK; a crash in between may duplicate (at-least-once, documented).
- **Failures:** attempts + `last_error`, rethrow so BullMQ backs off; on the last attempt mark the notification `failed`. Order / payment status is never touched.
- **Manual retry gotcha:** a failed job keeps its id for 7 days, so re-adding the same id is ignored → retry with `job.retry()` or a new id. Test: fail 5×, retry, delivered once.
- **`EMAIL_FAILURE_RATE`:** injected before the SMTP call via a provider, so tests are deterministic (1 then 0), no `Math.random` in tests.
- **Refund request:** one txn, conditional `UPDATE … WHERE status='confirmed'` → 0 rows → 409; insert `refunds` row (UNIQUE order_id) + outbox `refund.requested`; Idempotency-Key like pay.
- **Refund worker:** simulated PSP keyed by refund id; `REFUND_FAILURE_RATE`; success → txn: refund `succeeded` + conditional order → `refunded`. Exhausted retries → refund `failed`, order stays `refund_requested`, visible in UI with a retry action (same retry gotcha).
- **Decision:** refunds neither restock nor decrement `completedOrdersCount` ("completed" = was paid). One line in DECISIONS.
- Refund confirmation email only if trivial on the same pipeline; otherwise list as a limitation.
- Note the real incident in DECISIONS / AI_USAGE: the sweeper expired orders missed while the worker was down.

## 9. Seed data (own, `apps/server/prisma/seed/data.json`)

**Customers:**

| Email             | Country / currency | Coupons                             | Purpose                             |
| ----------------- | ------------------ | ----------------------------------- | ----------------------------------- |
| alice@example.com | GB / GBP           | 10% all; 15% furniture; expired 50% | Typical GB customer                 |
| sean@example.ie   | IE / EUR           | 20% electronics                     | VAT 23%, EUR                        |
| bob@example.com   | GB / GBP           | —                                   | No coupons                          |
| niamh@example.ie  | IE / EUR           | expired only                        | No eligible coupons                 |
| max@example.com   | GB / GBP           | 100% all                            | Edge: total = 0                     |
| eva@example.com   | GB / EUR           | 5% all                              | Atypical: GB delivery, EUR currency |

**Products (~12):** furniture / electronics / null category; GBP-only and EUR-only prices; `inStock 0` with and without backorder; `inStock 1` for concurrency; prices producing non-trivial VAT rounding (e.g. 1999).
Seed is idempotent (upsert); `db:reset` for a clean start.

## 10. Repository layout

```
apps/
  server/   NestJS, one codebase / two processes
    src/main-api.ts       HTTP API entrypoint
    src/main-worker.ts    worker entrypoint (expiration, outbox-relay, email, refund, sweeper)
    src/modules/          catalog, customers, orders{domain,application,infrastructure,http}, outbox, notifications
    prisma/               schema, migrations, seed (only the server talks to the DB)
  web/      React + Vite (dev proxy /api → :4000)
packages/
  shared/   Zod schemas, DTO types, status enums (used by server and web)
docker-compose.yml        postgres :5440, redis :6379, mailpit :1025/:8025
docs/
.github/workflows/ci.yml
```

## 11. Demo configuration (env)

`ORDER_PAYMENT_TTL_SECONDS` (default 600), `EMAIL_FAILURE_RATE`, `REFUND_FAILURE_RATE`.

## 12. Stages

Priority: core flows first (stages 2–8). Playwright, CI file and the admin outbox view are last-priority extras.

| #   | Stage                                                                  | Done when                                                        |
| --- | ---------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 1   | Monorepo skeleton, docker-compose, tooling, `git init`                 | `docker compose up` + `pnpm dev` start empty api, worker and web |
| 2   | Prisma schema, migrations, seed                                        | `db:reset && db:seed` succeeds                                   |
| 3   | Domain: pricing, coupons, state machine + unit tests                   | Tests green, seed edge cases covered                             |
| 4   | Orders API: quote, create, list, details, idempotency, errors, Swagger | Manual scenarios via Swagger                                     |
| 5   | Payments, expiration (delayed job + sweeper), outbox                   | Integration tests for races and expiration                       |
| 6   | Workers: relay, email (Mailpit, retry, DLQ), refund                    | Email visible in Mailpit; delivered even at 50% failure rate     |
| 7   | Integration tests (Testcontainers)                                     | All scenarios from §8                                            |
| 8   | Frontend                                                               | Works on mobile and desktop                                      |
| 9   | Playwright e2e + CI file                                               | E2E green locally                                                |
| 10  | Docs: README, ARCHITECTURE, DECISIONS, PRODUCTION, AI_USAGE            | Fresh install following README works                             |
| 11  | Final self-review and fixes                                            | —                                                                |

After each stage: show results, propose commit message, commit only after approval.

## 13. Out of scope (documented in PRODUCTION.md)

Auth, real PSP/webhooks, microservices split, Kafka, Kubernetes manifests, multi-region.
