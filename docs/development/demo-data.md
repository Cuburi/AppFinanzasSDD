# Demo data

`pnpm db:dev:seed` loads one realistic month of demo data into the **local dev database** so every screen of the app is populated. It exists for development, reviews and screenshots; it never touches the personal database.

## Usage

```bash
pnpm env:dev          # select the dev profile (localhost:5433/appfinanzas_dev)
pnpm db:dev:up
pnpm prisma:dev:migrate
pnpm db:dev:reset     # only if the dev database already has data
pnpm db:dev:seed
```

The command prints a short summary in Spanish (the app language) of what it created.

## Guards

The command exits with a non-zero code, a Spanish message and **no writes** when:

- the active root `.env` `DATABASE_URL` is not `localhost:5433/appfinanzas_dev` with schema `public` (the same profile rule used by `pnpm db:dev:reset` and the `prisma:dev:*` scripts; a disposable `demo_seed_t1_*` schema is accepted only for the tests below);
- the dev database already has any user data — a month, a template category, a savings pocket, a debt or a credit card: *"La base de dev ya tiene datos. Corré pnpm db:dev:reset y después pnpm db:dev:seed."*

If the seed fails halfway, run `pnpm db:dev:reset` before retrying.

## What it creates

All records go through the application services of the server modules (monthly cycle, pockets, debts, credit cards), so every domain invariant applies. Dates are relative to today in `America/Bogota`, the current month is opened, and every amount is a whole Colombian peso.

- Budget template with 5 categories / 7 subcategories (Hogar: Arriendo, Servicios; Comida: Mercado, Restaurantes; Transporte; Ocio; Ahorro) and the current month opened from it.
- Two monthly incomes (salario, trabajo extra) and 14 expenses spread across the days up to today, mixing cash, non-cash and credit card. *Comida / Restaurantes* ends overspent so the closure warnings show. One cash withdrawal covers the cash expenses.
- Three savings pockets (one is "Fondo de emergencia" with a goal) with four deposits (from a subcategory, from the month's available money and external).
- Two debts, "Me deben" (Camila Rojas) and "Yo debo" (Andrés Gómez), each with a partial payment.
- One credit card (Visa Bancolombia) whose closing day is the day before today, so the closed statement contains this month's card expenses, plus a partial payment of that statement. On day 1 or 2 of a month the closed statement only covers the first day(s); the full statement appears after the next cut (the command says so).

The shape is deterministic: an empty database always gets the same entities.

## Tests

```bash
node --test scripts/seed-demo-data.test.mjs
```

Without extra setup this runs the guard, plan and CLI tests and **skips** the PostgreSQL test. To run it, point `DATABASE_URL` at a migrated, empty, disposable schema of the dev database (the same convention as `credit-card-statements.postgres.integration.test.ts`):

```bash
export DATABASE_URL="postgresql://<user>:<password>@localhost:5433/appfinanzas_dev?schema=demo_seed_t1_$(date +%s)"   # credentials as in .env.dev.example
pnpm exec prisma migrate deploy --schema prisma/schema.prisma     # creates and migrates the schema
node --test scripts/seed-demo-data.test.mjs
```

The PostgreSQL test seeds a fixed day (2026-03-20), checks the counts and that the month's available money equals incomes minus outflows, and verifies that a second run is refused. Drop the schema afterwards (`DROP SCHEMA demo_seed_t1_<suffix> CASCADE`).
