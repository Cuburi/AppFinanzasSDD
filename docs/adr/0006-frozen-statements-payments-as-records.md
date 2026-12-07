# ADR 0006: Credit card statements frozen on first read; payments are records, not movements

## Status

Accepted (decided 2026-12-03; spec `odd/tasks/credit-card-statement-payments.md`; product doc `docs/product/credit-cards.md`).

## Context

A card has a closing day and a due day. The closed statement amount and the in-progress cycle were computed on every request from the card's expenses (`server/src/modules/credit-cards/domain/statement-cycle.ts`) and never stored, so the app could not say whether a statement was paid, and editing an old expense would silently change an old statement. Also, a card purchase already reduces monthly available money when it is registered; counting the payment again would double-count.

## Decision

- **Freeze**: when the current-statements read finds a closed period with no stored row, it inserts a `CreditCardStatement` with the computed amount (upsert on the unique key `creditCardId + cutoffDate`, so concurrent reads create one row). Later expense edits never change a stored `amount`. Earlier periods are not reconstructed.
- **Payments are records**: `CreditCardStatementPayment` is its own table, not a `Movement` (`prisma/schema.prisma`). Paying does not touch the month's available money, the balance calculator or reports. If the money comes from a pocket, the user registers a normal pocket withdrawal.
- **Derived status**: paid, remaining and status (`PENDING | PARTIAL | PAID | OVERDUE | NO_CHARGES`) are computed in integer cents from the stored amount, payments and today (`summarizeStatementPayments` in `server/src/modules/credit-cards/domain/statement-status.ts`). Overpayment and payments on a statement with no charges are rejected (`409`).
- Payment creation uses the idempotency wrapper (ADR 0004). Money is `Decimal(12,2)` and dates are calendar days (ADR 0002, 0003).
- Endpoints: `GET /api/credit-cards/statements/current`, `POST /api/credit-cards/statements/:id/payments`, `GET /api/credit-cards/:id/statements` (`server/src/modules/credit-cards/http/credit-cards.routes.ts`).

## Consequences

- Statement history is stable and auditable; partial payments and overdue states work.
- A GET persists a row. Documented trade-off: there is no scheduler to close statements. A snapshot write failure fails the whole read (known follow-up).
- No cross-check between a payment and a pocket withdrawal; the user records both.
- `paidAt` is not restricted to the statement's period (known follow-up).
- Concurrency is covered by `server/src/modules/credit-cards/credit-card-statements.postgres.integration.test.ts`.

## Alternatives considered

- **Recompute on every read and add a "paid" flag**: edits to old expenses would rewrite history.
- **Record the payment as an expense or movement**: double-counts spending already deducted at purchase.
- **A scheduled job to freeze statements**: more infrastructure than a local single-user app warrants.
