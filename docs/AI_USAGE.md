# How AI was used

**Tool:** Claude Code (Claude Opus), in two roles at once:

- an **implementing session** that planned, wrote code, ran tests and the app;
- a separate **reviewing session** that read the brief, `PLAN.md` and each change as it landed, sent concrete review notes, and independently re-ran the test suites before a stage was accepted.

I owned the decisions: the stack choices, approving each stage before the next started, and **no commit or push without my explicit go-ahead**. The AI did the typing, research and most of the first-pass reasoning; every rule and trade-off in [DECISIONS.md](./DECISIONS.md) was discussed before it was accepted.

## By activity

### Analysing requirements and planning

My first prompt (original in Ukrainian):

> "This is the test task I was given. Create a plan for it. We do nothing except the plan for now and write no code. And no commits or pushes without my permission. I expect a detailed plan."

The AI read the PDF, listed what the brief leaves open (VAT rates, coupon semantics, when stock is reserved, the pay-vs-expiry race, email duplicates…) with a proposed assumption for each, and asked me five questions. My answers: no seed data was provided (write our own), NestJS, no time limit, Docker available, monorepo. That became [PLAN.md](../PLAN.md), which then gained a short checklist per stage from the reviewing session.

### Research and technical exploration

The AI was explicitly asked to verify, not recall, because several libraries were newer than its training data. Representative checks it did against the installed packages:

- **NestJS 12** is ESM-only and validates with Standard Schema (`@Body({ schema })`), so the shared Zod schemas drive validation and Swagger without class-validator.
- **Prisma 7** needs `prisma.config.ts` and a driver adapter. Empirically, raw-SQL errors arrive as `P2010` with the Postgres SQLSTATE nested inside, so error mapping is by SQLSTATE (a `P2002`-only mapping would have missed conflicts).
- **BullMQ 6** made `ioredis` optional and rejects `:` in custom job ids.
- **React Router 8** and TanStack Query 5 APIs checked at runtime before use.

### Implementation

Stage by stage, smallest working slice first, each ending with green tests and a stop for my approval. Pure domain logic (pricing, coupons, state machine) came before any HTTP, so the tricky rules were unit-tested with hand-computed numbers.

### Reviewing, validating and improving

The second session's notes caught real issues. Examples:

- _"With Redis down, ioredis queues commands forever, so `queue.add` never rejects → POST /orders hangs."_ The AI reproduced it (request hung > 15 s with Redis stopped), added producer timeouts and a test that boots the app against an unreachable Redis.
- _"During the 250 ms debounce the user can send the NEW cart with the OLD total."_ Fixed by enabling "Place order" only when the shown quote belongs to the current cart.
- _"If the last attempt dies outside the SMTP call, the notification stays pending forever."_ Added a `failed`-event backstop. A follow-up note pointed out that an exception in that async handler would crash the worker, so it now catches its own errors.
- _"Guard the integration suite against concurrent runs."_ Both sessions once ran it at the same time and broke each other's runs. It now takes a Postgres advisory lock and fails fast with a clear message.

Other validation habits:

- **Mutation checks:** deliberately break a rule (rounding, category coupons, a state transition, the email backstop) and confirm a test fails.
- Running the real app in a browser at desktop and phone width.
- Repeating timing-sensitive tests several times.

### Identifying and correcting issues (including the AI's own mistakes)

- **Test expectations computed wrongly by the AI** (e.g. 39 598 instead of 39 479 minor units). The code was right and the tests failed. Expected values are always hand-checked arithmetic, not copied from output.
- **Business timestamps from the app clock:** Prisma's `@default(now())` runs client-side, so `created_at` came from Node while `expires_at` came from Postgres. Spotted in a live response, fixed by taking both from the transaction's `now()`.
- **BullMQ 6 needs `ioredis` installed explicitly:** the worker crashed at start-up. When it came back, the **sweeper expired the orders the crashed worker had missed** and queued confirmation emails were delivered. The safety nets did their job unplanned, documented in DECISIONS.
- A **schema change** to fix the clock issue caused permanent migration drift; the AI reverted it instead of keeping a workaround.
- Prisma 7 refuses `migrate reset` from AI agents without the user's consent; the AI did not bypass it and used an additive migration instead.

## What I'd keep doing

- An independent reviewer session against the brief, with one checklist per stage.
- Asking the AI to verify library behaviour against installed versions and to reproduce a bug before fixing it.
- Tests with numbers worked out by hand.
