# ADR 0003: Money as Decimal(12,2) and integer-cent comparisons

## Status

Accepted.

## Context

Floating-point numbers drift (`0.1 + 0.2`). A finance app must not show or persist a wrong cent, and decisions such as "is this payment above the remaining balance?" or "do carry + excluded equal the available money?" must be exact. Amounts are COP with at most two decimals.

## Decision

- **Storage**: every money column is `Decimal @db.Decimal(12, 2)` in `prisma/schema.prisma` (`Movement.amount`, `MonthlyIncome.amount`, `CreditCardStatement.amount`, `Debt.totalAmount`, ...).
- **At the Prisma edge**: values are written through `Prisma.Decimal` built from a two-decimal string (`toDecimal` in `server/src/modules/debts/shared/money.ts`, `toPrismaDecimal` in `server/src/modules/monthly-cycle/infrastructure/prisma/monthly-cycle-prisma-adapters.ts`).
- **In application code**: amounts are JS numbers rounded to two decimals (`roundMoney` in the modules' `shared/money.ts`), and **comparisons that decide behavior use integer cents**:
  - `toCents` in `server/src/modules/credit-cards/domain/statement-status.ts` (paid vs remaining, overpayment check in `credit-card-use-cases.ts`).
  - `toCents` in `server/src/modules/monthly-cycle/application/use-cases/closure-use-cases.ts` (closure sum `carry + excluded - shortfall = available`, and the warnings key).
- **Client**: formatting and input handling in `client/src/lib/money.ts` (`formatCop`, `normalizeAmountInput`); the closure screen compares exact cents before enabling the next step (`docs/product/monthly-closure.md`).
- Invalid inputs (more than two decimals, negatives) are rejected rather than rounded.

## Consequences

- Persisted values are exact; equality checks are reliable.
- Two representations (Decimal in the database, numbers in use cases) require care at the boundary. Each module has its own small `money.ts`; `toCents` is defined in two places rather than shared.
- 12 digits with 2 decimals caps amounts below 10 billion, which is ample for personal COP budgets.
- There is no currency type: COP is assumed (`Debt.currency` defaults to `"COP"`).

## Alternatives considered

- **Floats everywhere**: simplest, but wrong at the cent level.
- **Integer cents in the database**: exact, but less readable in SQL and Prisma Studio, and migration cost.
- **A decimal library in application code** (e.g. `Prisma.Decimal` or big.js through use cases): exact, but would leak Prisma types into application code against ADR 0001.
