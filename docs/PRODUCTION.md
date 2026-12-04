# Production readiness

What would still be needed to deploy and operate this for real, in rough priority order. None of it is implemented here (the brief doesn't ask for it).

## Must have before launch

1. **Authentication & authorisation**
   - Customers: sign-in (or magic links) so orders are tied to a session instead of an email typed into a form.
   - Staff: SSO-protected `/api/ops` with an audit log of manual retries.
   - Rate limiting on public endpoints (quote, lookup, create) against abuse and email enumeration.
2. **Real payment provider**
   - Replace the simulated endpoint with the PSP flow (payment intent / redirect, 3-D Secure).
   - Signed webhooks are the source of truth for "paid" / "refunded", applied with the same conditional transitions; our attempt and refund ids are the PSP idempotency keys.
   - Reconciliation job comparing PSP records with our orders.
3. **Real email provider** with verified domain (SPF, DKIM, DMARC), templates, bounce / complaint webhooks.
4. **Deployment**
   - Container images for `api` and `worker` (same image, different command); static web build to a CDN.
   - Migrations run as a separate, single step before new code is rolled out; migrations written to be backward compatible (expand → migrate → contract) so old and new API versions can run side by side.
   - Health checks wired to the orchestrator: liveness `/health`, readiness `/health/ready`.
5. **Managed data stores:** Postgres (backups + PITR, read replica, PgBouncer), Redis with AOF persistence and `noeviction`.
6. **Secrets** in a secret manager (DB / Redis / provider credentials), never in env files in the repo.

## Operations

- **Logs:** ship the JSON logs (they already carry `role` and `x-request-id`) to a central store; propagate the request id into jobs.
- **Metrics & alerts:**
  - Business: orders created / paid / expired, payment failure rate, refunds failed.
  - Async health: queue depth and age per queue, outbox backlog age, notifications / refunds in `failed`, jobs in the failed set.
  - **Sweeper count > 0** (the delayed-job path missed orders), DB pool saturation, p95 API latency, 5xx rate.
- **Tracing:** OpenTelemetry across API → DB → queue → worker.
- **Dead letters:** the operations page is a start; add alerting and a runbook for failed emails / refunds.
- **Data hygiene:** scheduled cleanup of old `idempotency_keys`, processed `outbox_events` and Redis job history; retention policy for personal data (GDPR: emails, names, addresses).

## Scaling notes

- API is stateless: scale on CPU / RPS. Worker: scale on queue depth; email and refund concurrency are independent settings.
- Hot spots: the stock row of a best-selling product (row lock per order). If it ever becomes contended, move to reservation rows or a stock-allocation service.
- The outbox relay publishes inside a DB transaction; at high volume switch to a lease column and publish outside the transaction, or use logical decoding (CDC).
- Read-heavy views (order history, operations) can go to a read replica.

## Testing & release

- CI already runs lint, types, unit, integration (real Postgres / Redis / Mailpit) and Playwright e2e. Add: Testcontainers for hermetic integration runs, a staging environment with provider sandboxes, load tests on checkout / payment, and canary or blue-green deploys.
