# Architecture Decision Records

Short records of the main technical choices, written for reviewers and for the author. Overview: [`../architecture/overview.md`](../architecture/overview.md).

Template: Status, Context, Decision, Consequences, Alternatives considered.

| # | Decision | Status |
|---|---|---|
| [0001](0001-modular-monolith-hexagonal-modules.md) | Modular monolith with hexagonal modules (ports/adapters, Prisma at the edge) | Accepted |
| [0002](0002-business-dates-as-calendar-days.md) | Business dates as calendar days (`@db.Date`, `YYYY-MM-DD`, America/Bogota) | Accepted |
| [0003](0003-money-decimal-and-integer-cents.md) | Money in `Decimal(12,2)` and integer-cent comparisons | Accepted |
| [0004](0004-idempotency-keys-for-financial-creates.md) | Idempotency keys for financial creates | Accepted |
| [0005](0005-closure-warns-instead-of-blocking.md) | Guided monthly closure warns instead of blocking | Accepted |
| [0006](0006-frozen-statements-payments-as-records.md) | Credit card statements frozen on first read; payments are records | Accepted |
| [0007](0007-dev-and-personal-database-profiles.md) | Separate dev and personal database profiles with guarded resets | Accepted |

Each decision was made by the author; the originating specs under `odd/tasks/` quote the choices.
