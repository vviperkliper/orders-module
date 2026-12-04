# Fena — Orders Module

Full-stack assessment: an **Orders module** for an e-commerce app. Customers browse products, place orders with coupons (VAT for GB / IE), pay (simulated), get a confirmation email and can request a full refund. Unpaid orders expire after 10 minutes on their own.

**Repository:** https://github.com/vviperkliper/orders-module

**Stack:** NestJS (API + background worker), PostgreSQL, Redis / BullMQ, React (Vite, TanStack Query), TypeScript end to end, pnpm monorepo.

| Document                                     | Contents                                                                |
| -------------------------------------------- | ----------------------------------------------------------------------- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Production architecture diagram, components, flows, local vs production |
| [docs/DECISIONS.md](docs/DECISIONS.md)       | Business assumptions, technology choices, technical decisions, limits   |
| [docs/PRODUCTION.md](docs/PRODUCTION.md)     | What it would take to run this in production                            |
| [docs/AI_USAGE.md](docs/AI_USAGE.md)         | How AI tools were used, with examples                                   |
| [PLAN.md](PLAN.md)                           | The working plan the implementation followed                            |

## Requirements

- Node.js ≥ 22.12 (`.nvmrc`), pnpm 10 (`corepack enable`)
- Docker (runs Postgres, Redis and Mailpit)

## Run it locally

```bash
cp .env.example .env
pnpm install
pnpm bootstrap     # starts Postgres :5440, Redis :6379, Mailpit :1025/:8025, applies migrations, seeds data
pnpm dev       # API :4000, worker :4001, web :5173 (watch mode)
```

| What                   | Where                          |
| ---------------------- | ------------------------------ |
| Shop                   | http://localhost:5173          |
| API docs (Swagger)     | http://localhost:4000/api/docs |
| Sent emails (Mailpit)  | http://localhost:8025          |
| Operations (async ops) | http://localhost:5173/ops      |

Ports differ from the defaults (5440 for Postgres, 4000 for the API) to avoid clashing with other local services; change them in `.env`.

### Try it

1. Add the **Oak Writing Desk** and **Arc Floor Lamp** to the cart and go to checkout.
2. Enter `alice@example.com` and pick the **FURNITURE15** coupon: total **£349.97** (15 % off the desk only, 20 % VAT on the discounted price). The expired coupon is shown but disabled, with the reason.
3. Place the order: you have 10 minutes. Simulate a failed payment, then pay.
4. The confirmation email appears on the order page and in Mailpit within a couple of seconds. Then request a refund.
5. Place another order and don't pay: it expires on its own (or set `ORDER_PAYMENT_TTL_SECONDS=30` in `.env` to see it sooner).

To see retries, set `EMAIL_FAILURE_RATE=0.5` or `REFUND_FAILURE_RATE=0.5` in `.env` and restart: failures are retried with backoff, and permanent ones show up on the Operations page with a Retry button.

### Seed data

`apps/server/prisma/seed/data.json` follows the brief's existing customer and product structures (no data was provided, so it was written to cover the rules: GBP-only and EUR-only products, out of stock with and without backorders, last unit in stock…).

| Customer            | Delivery / currency | Coupons                                         |
| ------------------- | ------------------- | ----------------------------------------------- |
| `alice@example.com` | GB / GBP            | WELCOME10, FURNITURE15, BLACKFRIDAY50 (expired) |
| `sean@example.ie`   | IE / EUR            | ELECTRO20                                       |
| `bob@example.com`   | GB / GBP            | —                                               |
| `niamh@example.ie`  | IE / EUR            | SPRING10 (expired)                              |
| `max@example.com`   | GB / GBP            | STAFF100 (100 %)                                |
| `eva@example.com`   | GB / EUR            | LOYAL5                                          |

## Tests

| Command         | What                                                                                                      | Needs           |
| --------------- | --------------------------------------------------------------------------------------------------------- | --------------- |
| `pnpm test`     | Unit tests: pricing, VAT, rounding, coupons, state machine (server); polling, countdown, API client (web) | —               |
| `pnpm test:int` | API + worker against real Postgres, Redis and Mailpit: concurrency, expiry races, outbox, emails, refunds | `pnpm infra:up` |
| `pnpm test:e2e` | Playwright in Chrome (desktop + mobile viewport) on an isolated stack: full order lifecycle, expiry       | `pnpm infra:up` |

Integration and e2e tests use their own databases (`*_test`, `*_e2e`), Redis key prefixes and ports, so they never touch your dev data. Why these scenarios: see "Testing" in [DECISIONS.md](docs/DECISIONS.md). CI runs all of it: [.github/workflows/ci.yml](.github/workflows/ci.yml).

## Repository layout

```
apps/server      NestJS: one codebase, two processes
  src/main-api.ts      HTTP API
  src/main-worker.ts   queue consumers + scheduled sweeper (health endpoint only)
  src/modules/         catalog, customers, orders (domain / application / http), outbox, notifications, operations
  prisma/              schema, migrations, seed
apps/web         React + Vite
packages/shared  Zod contracts, enums, money formatting (used by server and web)
e2e              Playwright tests + isolated stack launcher
docs             architecture, decisions, production, AI usage
```

## Scripts

| Command                                 | Purpose                                                                                |
| --------------------------------------- | -------------------------------------------------------------------------------------- |
| `pnpm dev`                              | Run everything in watch mode                                                           |
| `pnpm build` / `typecheck` / `lint`     | Across all workspaces                                                                  |
| `pnpm format` / `format:check`          | Prettier                                                                               |
| `pnpm bootstrap`                        | Infra up + migrations + seed (`pnpm setup` is a built-in pnpm command, hence the name) |
| `pnpm infra:up` / `infra:down`          | Start / stop Postgres, Redis, Mailpit                                                  |
| `pnpm infra:reset`                      | Stop infra and wipe its data volumes                                                   |
| `pnpm db:deploy` / `db:seed`            | Apply migrations / idempotent seed (keeps stock & counters)                            |
| `pnpm db:reset`                         | Drop, re-migrate and re-seed the dev database                                          |
| `pnpm db:migrate`                       | Create a new migration (interactive)                                                   |
| `pnpm --filter @fena/web dev -- --host` | Expose the web dev server on your LAN (to try it on a phone)                           |
