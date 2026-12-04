# Architecture

A **modular monolith with a separate worker process**: one NestJS codebase that starts either as the HTTP API (`main-api.ts`) or as the background worker (`main-worker.ts`). Both share the domain, data access and queue definitions, but run, fail and scale independently.

## Proposed production architecture

```mermaid
flowchart LR
  user([Customer browser])
  staff([Back-office staff])

  subgraph edge[Edge]
    cdn[CDN<br/>static React app]
    lb[Load balancer / TLS]
  end

  subgraph app[Application]
    api[API instances ×N<br/>NestJS HTTP, stateless]
    worker[Worker instances ×M<br/>NestJS, queue consumers]
  end

  subgraph data[Data]
    pg[(PostgreSQL<br/>primary + replica<br/>+ PgBouncer)]
    redis[(Redis<br/>BullMQ queues,<br/>AOF + replica)]
  end

  subgraph ext[External providers]
    psp[Payment provider<br/>e.g. Stripe]
    mail[Email provider<br/>e.g. SES / SendGrid]
  end

  obs[Logs · metrics · traces · alerts]

  user -->|HTTPS| cdn
  user -->|/api| lb --> api
  staff -->|/api/ops| lb
  api -->|SQL, transactions| pg
  api -->|enqueue expiry job| redis
  psp -. payment / refund webhooks .-> lb
  worker -->|claim jobs| redis
  worker -->|outbox relay, expiry, state updates| pg
  worker -->|refund API, idempotency key| psp
  worker -->|send email| mail
  api -. structured logs .-> obs
  worker -. logs, queue metrics .-> obs
```

| Component            | Responsibility                                                                                                                                                                  | Scaling / resilience                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **Web (React SPA)**  | Catalogue, checkout, order page, my orders, operations view. Talks only to `/api`.                                                                                              | Static files on a CDN.                                                                                                  |
| **API**              | Validates requests, prices orders, creates orders, records payments, accepts refunds. Every state change is one DB transaction that also writes an outbox event.                | Stateless → horizontal on CPU / RPS. Readiness checks Postgres and Redis.                                               |
| **Worker**           | Consumes queues: per-order expiry, outbox relay, emails, refunds; runs the periodic sweeper. Takes no customer traffic (health endpoint only).                                  | Horizontal on queue depth. Graceful shutdown finishes in-flight jobs. Periodic jobs run once per interval cluster-wide. |
| **PostgreSQL**       | Source of truth: orders, stock, coupons, payment attempts, refunds, outbox, notifications, idempotency keys. Clock for all deadlines.                                           | Managed, PITR backups, read replica for history / ops views, PgBouncer for connections.                                 |
| **Redis (BullMQ)**   | Delayed expiry jobs, email and refund jobs with retries / backoff, job schedulers. Never the source of truth: everything in it can be rebuilt from Postgres (outbox + sweeper). | Managed, AOF persistence, `noeviction`.                                                                                 |
| **Payment provider** | Real charges / refunds (simulated in this assessment).                                                                                                                          | Idempotency keys = our attempt / refund ids; webhooks drive the same conditional transitions.                           |
| **Email provider**   | Delivery (Mailpit locally).                                                                                                                                                     | Message id = notification id for de-duplication; bounce webhooks later.                                                 |

## Key flows

### Create order and pay

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant A as API
  participant P as PostgreSQL
  participant R as Redis
  participant W as Worker
  participant M as Email (Mailpit)

  B->>A: POST /orders/quote
  A->>P: read customer, products, coupons
  A-->>B: lines, discount, VAT, total, coupon reasons
  B->>A: POST /orders (Idempotency-Key, expectedTotalMinor)
  A->>P: BEGIN · claim key · conditional stock decrements · insert order · reserve coupon · COMMIT
  A->>R: add delayed job expire-{orderId} (after commit, best effort)
  A-->>B: 201 order (expiresAt, serverTime)
  B->>A: POST /orders/:id/payments {outcome: success}
  A->>P: BEGIN · UPDATE … WHERE pending AND expires_at > now() · use coupon · counters · attempt · outbox order.paid · COMMIT
  A-->>B: 201 confirmed / paid
  W->>P: relay: claim unpublished outbox rows (SKIP LOCKED)
  W->>R: add job outbox-{eventId}
  W->>P: build email from the order snapshot, notification row
  W->>M: SMTP send (retries with backoff on failure)
  W->>P: notification sent
```

### Expiry (two layers, one function)

```mermaid
sequenceDiagram
  participant R as Redis
  participant W as Worker
  participant P as PostgreSQL
  Note over R,W: normal path
  R->>W: expire-{orderId} due at deadline + 1 s
  W->>P: UPDATE orders → cancelled WHERE pending AND expires_at <= now()
  alt a row changed
    W->>P: restore stock · release coupon · abandoned + 1 (same transaction)
  else already paid / expired
    W->>W: no-op
  end
  Note over W,P: safety net every 30 s
  W->>P: SELECT overdue … FOR UPDATE SKIP LOCKED → same function
```

Payment (`expires_at > now()`) and expiry (`expires_at <= now()`) use complementary guards on the same database clock and lock the same row, so exactly one of them can win.

## Local implementation vs production

| Concern                                    | This repository                                                         | Production                                    |
| ------------------------------------------ | ----------------------------------------------------------------------- | --------------------------------------------- |
| API, worker, web                           | **Implemented** (`pnpm dev`)                                            | Same code; containers, N / M replicas         |
| Database                                   | **Implemented**: Postgres 17 in Docker, migrations, CHECK constraints   | Managed Postgres, backups, replica, PgBouncer |
| Queues, delayed jobs, schedulers           | **Implemented**: Redis + BullMQ in Docker                               | Managed Redis with persistence                |
| Transactional outbox, idempotency, retries | **Implemented**                                                         | Same                                          |
| Payments                                   | **Simulated** (client chooses success / failure)                        | PSP integration + signed webhooks             |
| Refunds                                    | **Simulated** provider (`REFUND_FAILURE_RATE`)                          | PSP refunds API + webhooks                    |
| Email                                      | **Simulated** delivery to Mailpit over real SMTP (`EMAIL_FAILURE_RATE`) | Email provider, SPF/DKIM, bounce handling     |
| Auth                                       | **Not implemented** (out of scope)                                      | Customer sign-in, staff auth for `/api/ops`   |
| Observability                              | Structured JSON logs (pino), request ids, health / readiness            | Log aggregation, metrics, tracing, alerts     |
| CI                                         | `.github/workflows/ci.yml` (lint, types, unit, integration, e2e)        | Plus image build, migrations step, deploy     |

See [PRODUCTION.md](./PRODUCTION.md) for what it would take to run this for real.
