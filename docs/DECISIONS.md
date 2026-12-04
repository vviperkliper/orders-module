# Technical decisions & business assumptions

Living document, updated as each part is built. Short by design: what was decided and why.

## Business assumptions

| #   | Topic             | Assumption                                                                                                                                                                                      |
| --- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | VAT rates         | Standard rates: GB 20 %, IE 23 %. Taken from the customer's `deliveryCountry` and snapshotted on the order.                                                                                     |
| B2  | Currency          | Order currency = customer's `orderCurrency`. VAT still follows the delivery country (e.g. a GB customer paying in EUR pays GB VAT).                                                             |
| B3  | Missing price     | A product without a price in the order currency cannot be ordered (`product_not_purchasable`).                                                                                                  |
| B4  | Discount vs VAT   | The discount reduces the net price; VAT is charged on the discounted net (UK/IE practice).                                                                                                      |
| B5  | Category coupons  | `category: null` discounts the whole order. A category coupon needs at least one line of that category and discounts only those lines.                                                          |
| B6  | Coupon ownership  | A coupon can only be used by the customer it belongs to. One coupon per order.                                                                                                                  |
| B7  | Coupon lifecycle  | Single-use. Reserved by an unpaid order at creation, consumed on payment, released if the order expires. `reserved_by_order_id` keeps pointing at the order that consumed it.                   |
| B8  | Zero-total orders | A 100 % coupon gives a total of 0. The order still goes through the (simulated) payment step, so every order follows one state machine.                                                         |
| B9  | Duplicate lines   | The same product sent twice is merged into one line (quantities summed). Max 100 units per product.                                                                                             |
| B10 | Stock             | Reserved (decremented) at order creation, returned on expiry. Products with `allowSellingWhenOutOfStock` may go negative (= backordered units). Refunds do not restock (goods assumed shipped). |
| B11 | Failed payments   | A failed attempt is recorded; the order stays payable until it expires.                                                                                                                         |
| B12 | Customer counters | `completedOrdersCount` +1 on payment, `abandonedOrdersCount` +1 on expiry.                                                                                                                      |
| B13 | Identification    | No authentication is in scope: customers identify themselves by email (normalised: trimmed, lower-case). Known limitation, see below.                                                           |

## Technology choices

| Choice                                           | Why                                                                                                                                                                       |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **NestJS** (Node + TS, required)                 | Modules and DI fit "an Orders module inside an existing app"; first-party BullMQ, config, Swagger integrations; one codebase can boot as an HTTP API or as a worker.      |
| **PostgreSQL**                                   | Money and stock need transactions, row locks, conditional updates, CHECK constraints and `SKIP LOCKED`; all used here.                                                    |
| **Prisma 7**                                     | Typed client and real migrations; raw SQL where precise locking matters.                                                                                                  |
| **Redis + BullMQ**                               | Delayed jobs (per-order expiry), retries with backoff, cluster-wide schedulers (one sweep per interval for N workers), job-id de-duplication. Mature and well understood. |
| **Mailpit**                                      | Real SMTP locally with a web inbox: "simulated" email that is still visible and testable.                                                                                 |
| **Zod in a shared package**                      | One contract for server validation, OpenAPI docs and frontend types.                                                                                                      |
| **React + Vite + TanStack Query + React Router** | Required React; Query handles caching, polling and retries; no UI kit (design is not the focus).                                                                          |
| **Vitest, Supertest, Playwright**                | Unit + integration against real services + a few end-to-end flows in a real browser.                                                                                      |

Deliberately **not** used: microservices, Kafka, Kubernetes manifests, an ORM-level event bus. A modular monolith with a separate worker process covers every requirement with fewer moving parts.

## Technical decisions

### Money & rounding

- Amounts are integer **minor units**; rates are integer **basis points** (2000 = 20 %). No floats touch money.
- Rounding is **half-up, per line**: line discount and line VAT are each rounded, order totals are exact sums of the lines. Lines therefore always add up to the total shown to the customer, and the DB re-checks this arithmetic with CHECK constraints. The trade-off is that the order-level VAT can differ by a minor unit or so from "VAT on the order total"; for an itemised receipt this is the more defensible choice.

### Order state

- One transition table drives everything: allowed transitions, the `availableActions` the API returns to the UI, and the tests.
- **Order status is the single source of truth**; payment status is derived from it (`confirmed` ⇒ `paid`, etc.). The two fields exist because the brief asks for both, but they can't diverge: the domain derives one from the other and a DB CHECK only accepts the legal pairs.
- `pay` is hidden once `expires_at` has passed, even if the expiration job hasn't run yet.

### Domain layer

- Pricing, coupon eligibility, stock checks and the state machine are plain TypeScript with no Nest or Prisma imports: fast unit tests, no mocks.
- Business-rule failures are typed `DomainError`s with a stable `code` (`insufficient_stock`, `coupon_not_eligible`, …) and `details`; the HTTP layer maps codes to status codes.
- Coupon eligibility returns a **reason** (`not_owned`, `expired`, `used`, `reserved`, `no_matching_lines`) so the UI can explain a disabled coupon.
- The in-memory stock check is advisory (friendly error early). The authoritative check is the conditional stock decrement inside the create-order transaction.

### Database

- PostgreSQL + Prisma 7. Constraints Prisma can't model (CHECKs, partial index) are hand-written in migrations: non-negative money, line/order arithmetic, legal status pairs, timestamps required per status, lower-case emails, stock ≥ 0 unless backorders are allowed.
- Time-based rules use **database time** (`now()`), never the app clock, so several instances agree.
- Prisma's `@updatedAt` is client-side only, so `updated_at` also has a DB default for raw-SQL state transitions.

### Orders API

- **One pricing path.** `POST /orders/quote` and `POST /orders` call the same `prepareOrder` (with the root client or inside the create transaction), so the reviewed total is the stored total. The web sends the quoted total as `expectedTotalMinor`; if prices changed meanwhile, creation fails with 409 `price_changed` instead of charging a different amount.
- **Create = one transaction:** claim idempotency key → price → reserve stock → insert order (+ line snapshots) → reserve coupon → store response. Any failure rolls back all of it.
- **Stock** is reserved with a conditional `UPDATE … WHERE in_stock >= qty OR allow_selling_when_out_of_stock`, in product-id order so concurrent orders lock rows in the same sequence (no deadlocks). 0 rows ⇒ 409 `insufficient_stock`. Tested with 8 concurrent buyers for the last unit: exactly one wins.
- **Coupon** reservation is a conditional `UPDATE` (owner, not expired, not used, not reserved), never read-then-write.
- **Idempotency-Key** (optional header on `POST /orders`): the key row is inserted first, inside the same transaction. A concurrent duplicate waits on the unique index and then replays; a key reused with a different body is 422; failed requests are not cached (the rollback frees the key). A replay returns the order's **current** state, not a frozen copy.
- **Expiration scheduling** happens **after commit** and is best effort: if the queue is unavailable the order is still created and the periodic sweeper expires it. (This is the brief's "temporary component failures" case.)
- **Time** for `created_at` / `expires_at` comes from the transaction's `now()`. Prisma's `@default(now())` is evaluated by the client, so business timestamps are always passed explicitly from DB time.
- **Errors** leave the API as `{ code, message, details }`, with one typed `code → HTTP status` table (404 missing, 409 state conflict, 422 invalid request). Prisma 7 + the pg adapter report raw-SQL errors as P2010 with a nested SQLSTATE, so mapping is by SQLSTATE: 23505 → 409, 40001/40P01 → 409 after up to 3 transparent transaction retries, and 23514 (CHECK) deliberately stays a logged 500, because it means a bug the database caught.
- **Validation** uses the shared Zod schemas through Nest 12's `StandardSchemaValidationPipe`; the same schemas generate the Swagger docs (`/api/docs`).

### Payments, expiration and the outbox

- **Simulated payments** (`POST /orders/:id/payments { outcome }`). A success is one transaction: a conditional `UPDATE … WHERE status='pending_payment' AND expires_at > now()`, then — in the same transaction — consume the coupon, `completedOrdersCount + 1`, record the attempt and write an `order.paid` outbox event. A failure records an attempt only while the order is still payable (row-locked). Paying after the deadline is 409 `order_expired`, even if the expiry job hasn't run yet.
- **Expiration has two layers that share one function** (`expireInTransaction`):
  1. a per-order BullMQ **delayed job** (`expire-<orderId>`), enqueued after the create transaction commits, delayed by `expires_at − DB now` + 1 s grace;
  2. a **sweeper** every 30 s (BullMQ job scheduler, one tick per interval however many workers run) that claims overdue orders with `FOR UPDATE SKIP LOCKED`. It is the safety net for lost jobs, worker downtime or a failed enqueue; a non-zero sweep count is logged as a warning.
     The guard `expires_at <= now()` is the exact complement of the payment guard, on the same (database) clock, so an order can't be both paid and expired. Only the transaction that flips the status restores stock (product-id order, same as creation), releases the coupon and counts the order as abandoned; every other run is a no-op. A deterministic race test (row held by a third transaction while a payment and an expiration queue up behind it) shows exactly one wins with consistent stock / coupon / counters.
- **Transactional outbox → queue.** The relay (worker, every 2 s) claims unpublished events with `SKIP LOCKED` and publishes each with job id `outbox-<eventId>`, then marks it processed. A crash between publish and mark re-publishes the same id, which BullMQ ignores while the completed job is retained (24 h). Delivery to consumers is therefore **at-least-once**; consumers must be idempotent.
  - _Trade-off:_ the relay publishes while holding its DB transaction (simple and correct; cost: a longer transaction per batch). It stops the batch at the first publish failure so a Redis outage can't hold locks for long. At higher volume: claim with a lease column and publish outside the transaction.
- **Redis outages.** ioredis queues commands indefinitely while Redis is down, which made `POST /orders` hang (reproduced). Every producer call now has a 2 s timeout; creation succeeds and the sweeper expires the order later. A publish that timed out but lands when Redis returns is harmless (deterministic job ids). Readiness reports which dependency is down.
- BullMQ job ids can't contain `:`, hence `expire-…` / `outbox-…`. Periodic jobs use `attempts: 1` (the next tick is the retry); one-off jobs retry 5× with exponential backoff.

### Emails and refunds (worker)

- **Order confirmation email** is triggered by the `order.paid` outbox event and sent by the worker, so email can never delay or undo a payment. The email is built from the order snapshot in the DB, not from the job payload.
- **De-duplication:** one `notifications` row per (order, type). Already `sent` → the job is a no-op. It is marked `sent` only after the SMTP server accepted the message; a crash between the two can still send twice (**at-least-once**), so every email carries a stable `Message-ID` / `X-Idempotency-Key` = notification id, which real providers can de-duplicate on.
- **Temporary failures** (SMTP down, simulated via `EMAIL_FAILURE_RATE`): attempts and last error are recorded and the job is retried with exponential backoff (5 attempts). After the last one the notification is `failed` and shows up in the operations view (`GET /api/ops`), where it can be re-sent. Payment and order status are never touched by email problems.
- **Backstop:** if the final attempt dies before reaching SMTP (DB blip, stalled job), the worker's `failed` event marks the item failed, so nothing stays `pending` forever. Event handlers catch their own errors: an unhandled rejection would crash the worker.
- **Manual retry gotcha:** a failed BullMQ job keeps its id for 7 days, so re-adding the same id is silently ignored. Retries use a new id (`notify-<id>-r<attempts>`), claim `failed → pending` _before_ enqueueing (concurrent retry → 409) and revert to `failed` if enqueueing fails.
- **Refunds:** `POST /orders/:id/refund` (202) flips `confirmed → refund_requested` with a refund row (one per order) and a `refund.requested` event in one transaction. The worker calls the simulated provider (refund id = provider idempotency key; failures via `REFUND_FAILURE_RATE`), then marks refund + order `refunded` and emits `order.refunded` → refund confirmation email. If every retry fails, the refund is `failed`, the order stays `refund_requested`, and it can be retried from the operations view.
- **Refunds do not restock** (goods assumed shipped; returns would be a separate flow) and **do not decrement `completedOrdersCount`** ("completed" = it was paid).
- Failure injection is a provider (`FailureInjector`), so tests switch failures on and off deterministically instead of relying on randomness.

### Observed in development

- While the worker was crashing at start-up (a missing optional dependency of BullMQ 6), the delayed expiration jobs weren't consumed. Once it was fixed, the **sweeper** immediately expired the orders that had been missed, and order-confirmation events that had waited in the outbox / queue were delivered as soon as the email consumer existed. Both safety nets behaved as designed, unplanned.

### Frontend

- React + Vite, React Router, TanStack Query; plain mobile-first CSS with one breakpoint (no UI kit: visual design isn't the focus). Types and validation come from `@fena/shared`, the same Zod contracts the API uses; money is formatted from integer minor units.
- **No auth:** the customer's email and the cart live in `localStorage`.
- **Checkout** re-quotes (debounced) whenever the cart, email or coupon changes, and shows every coupon with the reason it can't be used. "Place order" is enabled only when the displayed quote belongs to the current cart, and sends `expectedTotalMinor` plus an Idempotency-Key per attempt (reused on a double click or network retry, new when the cart changes). `price_changed` re-quotes with a banner.
- **Order page:** actions are rendered only from the server's `availableActions`. The payment countdown uses the server clock (`serverTime` offset), not the browser clock. The page polls every 2 s only while something asynchronous is still settling (unpaid, refund in progress, email not sent yet); it keeps polling in a background tab because that polling is bounded.
- Checked in the browser at desktop width and at 375 px (tables become cards on narrow screens).

### Testing

**What is tested, and why.** Tests go where a bug costs money or trust: wrong totals, double charges, overselling, lost or duplicate emails, and orders stuck in the wrong state. Coverage percentage is not a goal.

| Layer                               | Scenarios                                                                                                                                                                                                                                                                                                                                                      | Why there                                                                                                                  |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **Domain unit** (server, ~95)       | VAT GB / IE, half-up rounding incl. ties, category vs whole-order coupons, coupon reasons, missing currency price, stock / backorder, every (status, event) pair of the state machine, a 500-cart invariant (lines always add up to totals)                                                                                                                    | Pure functions with hand-computed expectations: fast and exhaustive. Mutation-checked (breaking a rule makes a test fail). |
| **Integration** (API + worker, ~56) | 8 buyers racing for the last unit; two orders racing for one coupon; idempotent create / pay / refund incl. concurrent duplicates; a deterministic pay-vs-expire race; two concurrent sweepers; outbox crash window; email retries → failed → manual retry delivered once; refund provider failing → manual retry; Redis unreachable; a real Postgres deadlock | These are concurrency and failure properties that only exist against real Postgres / Redis / SMTP, so no mocks.            |
| **Web** (14)                        | When the order page polls, server-clock countdown, API error mapping, id generation over plain http                                                                                                                                                                                                                                                            | The client logic that decides what the user sees.                                                                          |
| **End-to-end** (Playwright, 8)      | Full lifecycle in the real UI (coupon → failed pay → pay → email in Mailpit → refund → refund email), expiry with no user action, checkout rules, desktop + mobile viewport                                                                                                                                                                                    | Proves the pieces are wired together the way a customer uses them.                                                         |

**How it runs.**

- Integration tests use the docker-compose services with an isolated `*_test` database and Redis prefix (migrated with the real migrations, truncated + seeded before each test). A Postgres advisory lock makes a second concurrent run fail fast instead of corrupting the first.
- The worker tests boot the real `WorkerModule`. Failure injection is a replaceable provider, so failures are deterministic.
- E2E starts its own stack: `fena_orders_e2e`, ports 4100 / 4101 / 5180, a 60 s payment window.
- Testcontainers would be the natural next step for hermetic, parallel CI runs.

### Repository layout

- One NestJS codebase in `apps/server`, two processes: `main-api.ts` (HTTP) and `main-worker.ts` (queues, scheduled jobs). They share the domain and data access but scale independently.
- `packages/shared` holds enums and Zod schemas used by both server and web.

## Known limitations

- **No authentication** (out of scope per the brief). `GET /orders?email=` and `GET /customers/lookup?email=` return a customer's orders, profile and coupons to anyone who knows the email; `GET /orders/:id` (UUID) is not tied to a session; the operations endpoints (`/api/ops`, manual retries) are open. Production needs customer sign-in (or a magic link), staff auth with an audit log, and rate limiting.
- **Simulated integrations:** payments and refunds are decided by the request / a failure rate; there is no provider, no webhooks, no 3-D Secure. Email goes to Mailpit.
- **At-least-once side effects:** a crash between "SMTP accepted" and "marked sent" can send an email twice (each carries a stable idempotency id).
- **Single currency per order, no FX;** a product without a price in the customer's currency can't be ordered.
- **Only standard VAT rates** (GB 20 %, IE 23 %), hard-coded; no reduced rates, no VAT-exempt customers, no B2B reverse charge.
- **Stock is reserved at order creation** for the payment window; a shop under heavy demand might prefer reserving at payment. No restock on refund.
- **One coupon per order;** no stacking, no minimum order value, no usage limits beyond single-use.
- **Order history pagination** is cursor-based on `(created_at, id)` but there is no search / filtering.
- The relay publishes to Redis inside its DB transaction (see above): fine at this scale, a lease-based relay at higher volume.
- No observability stack beyond structured logs and health endpoints (see PRODUCTION.md).
