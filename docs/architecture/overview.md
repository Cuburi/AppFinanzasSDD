# Architecture overview

AppFinanzasSDD is a **personal monthly budget app** (UI in Spanish, amounts in COP). One person runs it locally against their own PostgreSQL. This page explains how it is built; the decisions behind it are in [`docs/adr/`](../adr/README.md).

## What the system does

- **Monthly cycle**: open a month from a budget **template** (categories/subcategories with planned amounts), register **incomes** and **expenses**, track **cash** withdrawals. See `server/src/modules/monthly-cycle/`.
- **Savings pockets**: deposits and withdrawals with a goal. See `server/src/modules/pockets/`.
- **Debts**: money I owe / owed to me, with partial payments. See `server/src/modules/debts/`.
- **Credit cards**: closing/due days, closed statement, in-progress cycle, statement payments. See `server/src/modules/credit-cards/`.
- **Guided monthly closure**: review → destination → confirm; the next month opens with the carried amount. See `docs/product/monthly-closure.md`.
- **Reports**: basic month report and a unified ledger (`server/src/modules/monthly-cycle/application/use-cases/reports-use-cases.ts`, `ledger-use-cases.ts`).

## Stack

| Layer | Technology | Evidence |
|---|---|---|
| Client | React 18, React Router 6, Vite 5, TypeScript | `client/package.json` |
| Server | Node 22, Express 5, TypeScript, `tsx` for dev | `server/package.json`, root `package.json` (`engines`) |
| Data | PostgreSQL 16 via Prisma 6 | `prisma/schema.prisma`, `docker-compose.yml` |
| Local infra | Docker Compose (two databases: dev `5433`, personal `5434`) | `docker-compose.yml` |
| Tests | `node:test` (server), Vitest + Testing Library (client), Playwright (e2e) | `server/package.json`, `client/package.json`, `client/playwright.config.ts` |
| Tooling | pnpm workspace, GitHub Actions | `pnpm-workspace.yaml`, `.github/workflows/ci.yml` |

## Server: modular monolith, hexagonal modules

One Express process (`server/src/index.ts`) mounts four modules under `/api` (`server/src/app.ts`): `monthly-cycle`, `pockets`, `debts`, `credit-cards`. Modules do not share a database layer; each builds its own Prisma adapters.

```text
server/src/modules/<module>/
  <module>.module.ts     composition root: builds adapters -> use cases -> router
  http/                  routes + schemas/presenters (inbound adapter, no Prisma)
  application/
    use-cases/           behavior; depends only on ports
    ports/               contracts the application needs (repositories, tx runner)
  domain/                entities, errors, pure rules (pockets, debts, credit-cards)
  infrastructure/prisma/ Prisma adapters implementing the ports
```

Rules are written in `.opencode/skills/appfinanzas-architecture-guard/SKILL.md`: `*.module.ts` only wires; routes never import Prisma; use cases never import Express or the generated client; ports expose no Prisma types.

Module notes:

- `pockets`, `debts`, `credit-cards` follow the layout above closely (`server/src/modules/pockets/`, `debts/`, `credit-cards/`).
- `monthly-cycle` is the largest. It uses `application/use-cases/*` and `application/ports/monthly-cycle-ports.ts`, plus `dto/` (input parsing), `mappers/`, `workflows/` (transactional services reused by use cases), `balance-calculator.ts`, and `monthly-cycle-service-contract.ts` (wiring-only composition of use cases). Its pure rules live in `shared/` and `balance-calculator.ts` rather than a `domain/` folder, so it is the least "pure" module.
- Cross-cutting code: `server/src/lib/idempotency.ts`, `server/src/lib/prisma.ts`, `server/src/shared/business-date.ts`.

### Request flow: registering an expense

`POST /api/months/:id/expenses`

1. **Client** `api.recordExpense` (`client/src/lib/api.ts`) sends JSON with an `Idempotency-Key` header; Vite proxies `/api` to `localhost:3001` (`client/vite.config.ts`).
2. **Route** (`server/src/modules/monthly-cycle/routes.ts`) wraps the call in `runIdempotentCreate` (scope `POST /api/months/:id/expenses`), parses the body with `parseRecordExpenseInput` (`dto/expenses.dto.ts`).
3. **Service contract** (`monthly-cycle-service-contract.ts`) forwards to `movementUseCases.recordExpense` (`application/use-cases/movement-use-cases.ts`).
4. **Workflow** (`workflows/movement-service.ts`, `recordExpense`) runs a transaction through `MonthlyCyclePorts`: locks the active month, checks the subcategory, that the date is inside the month (`server/src/shared/business-date.ts`), enough cash for cash expenses, and an active card if one is linked.
5. **Adapter** (`infrastructure/prisma/monthly-cycle-prisma-adapters.ts`) persists a `Movement` (`Decimal(12,2)`, `@db.Date`).
6. The mapper builds the updated `MonthView` (balances from `balance-calculator.ts`); the route answers `201` and the idempotency store saves the response for replays.

A statement payment follows the same shape in `credit-cards/` (`http/credit-cards.routes.ts` -> `application/use-cases/credit-card-use-cases.ts` -> `infrastructure/prisma/credit-card-statement-prisma-repository.ts`).

## Client structure

React SPA (`client/src/main.tsx`, `App.tsx`, routes via React Router).

- `client/src/pages/` — one page per screen: `ActiveMonthPage`, `CloseMonthPage`, `TemplatePage`, `PocketsPage`, `DebtsPage`, `CreditCardsPage`, `ReportsPage`.
- `client/src/features/` — feature code extracted from large pages: `monthly-cycle/active-month-dashboard` (`api/`, `model/`, `controllers/`, `components/`), `monthly-cycle/month-closure`, `monthly-cycle/closed-month-dashboard`, `pockets/components`. Direction documented in `docs/frontend/architecture.md` (migration is gradual; not every page is feature-first yet).
- `client/src/components/ui/` — generic primitives (`Button`, `Card`, `KpiCard`, `MoneyInput`, `FeedbackBanner`, ...).
- `client/src/lib/` — `api.ts` (HTTP client), `money.ts` (COP formatting/input normalization), `businessDate.ts` (calendar-day formatting without timezone conversion).

## Data model

Defined in `prisma/schema.prisma`; migrations in `prisma/migrations/`.

```mermaid
erDiagram
  Month ||--o{ MonthCategory : has
  MonthCategory ||--o{ MonthSubcategory : has
  Month ||--o{ MonthlyIncome : has
  Month ||--o{ Movement : records
  Month |o--o| Month : "opening source"
  TemplateCategory ||--o{ TemplateSubcategory : has
  TemplateSubcategory }o--o| SavingsPocket : "default pocket"
  MonthSubcategory ||--o{ Movement : "source/target"
  SavingsPocket ||--o{ Movement : "source/target"
  CreditCard ||--o{ Movement : "expense on card"
  CreditCard ||--o{ CreditCardStatement : freezes
  CreditCardStatement ||--o{ CreditCardStatementPayment : paid_by
  Debt ||--o{ DebtPayment : paid_by
```

Also: `IdempotencyRecord` (stored responses for financial creates, ADR 0004). `Movement.type` is an enum covering expenses, cash, pocket deposits and closure events. Statement payments are **not** movements (ADR 0006).

## Environments

- **dev** (default): `postgres-dev`, port `5433`, database `appfinanzas_dev`. **personal**: `postgres-personal`, port `5434`, `appfinanzas_personal`. Both in `docker-compose.yml`.
- `pnpm env:dev` / `pnpm env:personal` copy a profile into `.env` (`scripts/use-env-profile.mjs`, `.env.dev.example`, `.env.personal.example`).
- Prisma runs through `scripts/run-prisma-with-profile.mjs`, which checks host, port and database name against the chosen profile.
- Resets are guarded (`scripts/reset-local-database.mjs`, `guard-personal-reset.mjs`); personal needs an exact confirmation string. See ADR 0007.
- Branching: work branches -> `dev` -> `master` (`docs/development/local-setup.md`, `docs/delivery/repository-workflow.md`).

## Testing strategy

- **Server unit and route tests**: `node:test`, colocated `*.test.ts`; routes are tested with injected services and an in-memory idempotency store (`server/src/lib/idempotency.ts`). Run: `pnpm --dir server test` (`--test-concurrency=1`).
- **PostgreSQL integration tests** (`*.postgres.integration.test.ts`, `*-concurrency.integration.test.ts`, `server/src/migrations/date-only-business-dates.migration.test.ts`): refuse to run unless `DATABASE_URL` is local dev and the schema is a disposable one (e.g. `credit_card_statements_t1_*`); CI uses an ephemeral database with `schema=public`.
- **Client**: Vitest + Testing Library next to components and pages (`pnpm --dir client test`), plus contract tests such as `client/src/visual-system.contract.test.ts`.
- **E2E**: Playwright specs in `client/e2e/` (`pnpm --dir client test:e2e`). The CI workflow does not run them; they are run locally.
- **CI** (`.github/workflows/ci.yml`): master-promotion source check, README/env contracts, server (Postgres service, migrations, typecheck, build, tests), client (typecheck, tests, build).
- Repo contracts are also tested as scripts: `scripts/reset-dev-database.test.mjs`, `scripts/check-*.mjs`.

## How it was built

The project was built with AI assistance under a documented workflow: each change starts from a written spec in `odd/tasks/*.md`, tests are written first, and changes go through native code reviews recorded in those spec logs. Every product and architecture decision (the ADRs here) was made by the author; the specs quote the author's choices.

## Known limitations / roadmap

- **Single user, no authentication.** Credit cards use a fixed owner (`SINGLE_USER_OWNER_ID = "single-user"` in `server/src/modules/credit-cards/credit-cards.module.ts`); the API is open.
- **Local only**; no hosting. An online demo is deferred (`odd/tasks/v1-freeze.md`, S5).
- **Planned v1.1** (`odd/tasks/personal-use-backlog.md`): recurring incomes and expenses, then Excel export.
- **Follow-ups from the statement-payments work** (`odd/tasks/credit-card-statement-payments.md`, L12): unexpected payment errors are not logged; `paidAt` accepts future or pre-period dates; a snapshot write failure fails the whole current-statements read; some readability notes.
- **Technical debt** (`docs/product/technical-debt.md`): the three credit-card items (statement period split, statement payments, statement history) are resolved in v1.0; remaining follow-ups for statements are listed in `odd/tasks/credit-card-statement-payments.md` (L12).
- `monthly-cycle` still has workflows/shared helpers beside its use cases; moving rules into a `domain/` layer is possible future cleanup, not planned work.
