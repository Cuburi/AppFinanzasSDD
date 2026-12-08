# ADR 0002: Business dates as calendar days

## Status

Accepted (2026-11-12 migration `prisma/migrations/20261112000000_date_only_business_dates`).

## Context

Movements, incomes, debts and debt payments used to store instants (`TIMESTAMP`). A user bug appeared at month end: registering an expense on 31 October was rejected as outside the active month, while the 30th worked, because UTC conversion moved the instant across the month boundary. A date the user picks ("this expense was on the 31st") is a calendar day, not a moment in time. The app is used in Colombia (UTC-5).

## Decision

Business dates are **calendar days**:

- Prisma fields use `@db.Date`: `Movement.occurredAt`, `MonthlyIncome.receivedAt`, `Debt.originDate`, `DebtPayment.paidAt` (`prisma/schema.prisma`). System timestamps (`createdAt`, `Month.openedAt`, `closedAt`) stay instants.
- The API exchanges `YYYY-MM-DD` strings. `server/src/shared/business-date.ts` validates them (`parseBusinessDate`), converts at the Prisma edge (`businessDateToPrisma`, `businessDateFromPrisma`) and decides month membership from the year and month (`isBusinessDateInMonth`) with no timezone math.
- "Today" is computed in `America/Bogota` (`APP_TIME_ZONE`, `todayInBogota`). Generated movements use day 1 (carryover) or today (closure).
- Existing data was converted with `AT TIME ZONE 'America/Bogota'` in the migration.
- The client formats days without converting timezones (`client/src/lib/businessDate.ts`) and the ledger shows no time.

## Consequences

- The month-end bug class disappears: comparing dates is comparing strings (`statement-status.ts` compares due dates lexically).
- Contracts are simple and deterministic in tests (`server/src/shared/business-date.test.ts`, `business-date-contract.test.ts`).
- Information is lost: no time of day. Same-day movements are ordered by `createdAt`.
- The conversion migration moved date-only values stored at UTC midnight one day earlier; this was accepted explicitly in `odd/tasks/date-only-business-dates.md` (S5) and tested with an isolated-schema migration test (`server/src/migrations/date-only-business-dates.migration.test.ts`).
- Single time zone: multi-timezone use would need a rethink.

## Alternatives considered

- **Keep instants and fix the month-end comparison** (an interim fix branch was discarded): treats the symptom; every future date feature would need timezone care.
- **Store instants in UTC and convert in the UI**: still ambiguous for "which day did I spend this".
- **Store the date as text**: loses database date semantics and ordering checks; `date` gives both.
