# AppFinanzasSDD

Personal monthly budget app: plan a month from a template, track expenses, incomes and cash, manage savings pockets, debts and credit cards, and close the month with guidance.

**Status:** v1.0 — personal use, runs locally (no hosting, no authentication). The UI is in **Spanish (Colombia, amounts in COP)**.

![Active month with demo data](docs/assets/screenshots/active-month.png)

*Active month with demo data. [Mobile view](docs/assets/screenshots/active-month-mobile.png).*

## Resumen en español

AppFinanzasSDD es una app de finanzas personales para organizar el presupuesto mensual: ciclo mensual a partir de una plantilla, gastos, ingresos y efectivo, bolsillos de ahorro, deudas, tarjetas de crédito con extractos congelados y pagos, cierre mensual guiado y reportes. La interfaz está en español (Colombia, montos en COP). Es de uso personal y se ejecuta localmente con PostgreSQL en Docker; no hay demo en línea (planeada para v1.1). Podés cargar un mes de datos de ejemplo con `pnpm db:dev:seed` (ver [cómo correrla](#run-it-locally-with-demo-data)). La configuración local detallada está en [docs/development/local-setup.md](docs/development/local-setup.md).

## What it does

- **Monthly cycle & template** — open each month from a budget template of categories and subcategories with planned amounts.
- **Expenses, incomes and cash** — history with filters; cash is derived from withdrawals and cash expenses.
- **Savings pockets** — deposits and withdrawals with an optional goal.
- **Debts** — money owed to you and by you, with partial payments.
- **Credit cards** — closing and due days, statements frozen on first read, statement payments.
- **Guided monthly closure** — review → destination → confirm; it **warns instead of blocking** on overspending or negative balances ([ADR 0005](docs/adr/0005-closure-warns-instead-of-blocking.md)).
- **Reports** — month report and unified ledger.

| | | |
|---|---|---|
| ![Template](docs/assets/screenshots/template.png)<br>Template | ![Pockets](docs/assets/screenshots/pockets.png)<br>Pockets | ![Debts](docs/assets/screenshots/debts.png)<br>Debts |
| ![Credit cards](docs/assets/screenshots/credit-cards.png)<br>Credit cards | ![Close month](docs/assets/screenshots/close-month.png)<br>Close month | ![Reports](docs/assets/screenshots/reports.png)<br>Reports |

## Tech stack

| Layer | Technology |
|---|---|
| Client | React 18, React Router 6, Vite 5, TypeScript |
| Server | Node 22, Express 5, TypeScript |
| Data | PostgreSQL 16, Prisma 6 |
| Local infra | Docker Compose (separate dev and personal databases) |
| Tests | `node:test` (server), Vitest + Testing Library (client), Playwright (e2e) |
| Tooling | pnpm workspace, GitHub Actions |

## Architecture

- One Express process, a **modular monolith** with four modules: `monthly-cycle`, `pockets`, `debts`, `credit-cards`.
- Modules follow a **hexagonal** layout: HTTP routes → use cases → ports → Prisma adapters; routes never import Prisma.
- React SPA, one page per screen, Vite proxies `/api` to the server.
- Money is `Decimal(12,2)`; business dates are calendar days (`YYYY-MM-DD`, `America/Bogota`).
- Financial creates are idempotent (`Idempotency-Key`).
- Separate dev and personal databases with guarded resets.

Details: [Architecture overview](docs/architecture/overview.md) · [All ADRs](docs/adr/README.md)

1. [Modular monolith with hexagonal modules](docs/adr/0001-modular-monolith-hexagonal-modules.md)
2. [Business dates as calendar days](docs/adr/0002-business-dates-as-calendar-days.md)
3. [Money as Decimal(12,2) and integer-cent comparisons](docs/adr/0003-money-decimal-and-integer-cents.md)
4. [Idempotency keys for financial creates](docs/adr/0004-idempotency-keys-for-financial-creates.md)
5. [Guided monthly closure warns instead of blocking](docs/adr/0005-closure-warns-instead-of-blocking.md)
6. [Credit card statements frozen on first read; payments are records](docs/adr/0006-frozen-statements-payments-as-records.md)
7. [Separate dev and personal database profiles with guarded resets](docs/adr/0007-dev-and-personal-database-profiles.md)

## Run it locally with demo data

**Prerequisites:** Node.js 22, pnpm (via Corepack), Docker Desktop.

```bash
corepack enable
pnpm install
cp .env.example .env        # PowerShell: Copy-Item -LiteralPath ".env.example" -Destination ".env"
pnpm env:dev                # select the dev profile (localhost:5433)
pnpm db:dev:up              # start PostgreSQL dev in Docker
pnpm prisma:dev:generate
pnpm prisma:dev:migrate
pnpm db:dev:reset           # only if the dev database already has data
pnpm db:dev:seed            # load one month of demo data (dev only)
pnpm dev                    # client + server
```

Open <http://localhost:5173>. The seed refuses any database other than the local dev one and never touches the personal database ([demo data](docs/development/demo-data.md)).

More detail (profiles, guarded resets, manual PostgreSQL fallback, scripts): [docs/development/local-setup.md](docs/development/local-setup.md).

## Testing

| What | Command |
|---|---|
| Server tests | `pnpm --dir server test` |
| Client tests | `pnpm --dir client test` |
| Client typecheck | `pnpm --dir client typecheck` |
| Server typecheck | `pnpm --dir server exec tsc -p tsconfig.json --noEmit` |
| Client full check | `pnpm check:client` |
| End-to-end (Playwright) | `pnpm --dir client test:e2e` |

- Server PostgreSQL integration tests run locally in disposable schemas and refuse to run against anything else.
- **CI** (GitHub Actions) runs: master-promotion source check, README/env contract checks, server (PostgreSQL service, migrations, typecheck, build, tests) and client (typecheck, tests, build). **E2E is not in CI**; run it locally.

## Project workflow

Built with AI assistance under a documented process: each feature has a written spec in `odd/tasks/`, tests come first, and changes go through native code review. Product and technical decisions were made by the author; the specs quote those choices.

## Roadmap (v1.1)

- Credit cards: installment purchases, installments paid and remaining, monthly amount due and paid-in-full status.
- Recurring incomes and expenses.
- Excel export.
- Online demo.
