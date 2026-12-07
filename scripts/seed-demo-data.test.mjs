import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  DemoSeedRefusal,
  EXISTING_DATA_MESSAGE,
  assertDemoSeedTarget,
  buildDemoPlan,
  loadServerModules,
  readDatabaseUrl,
  seedDemoDatabase,
  todayInBogota,
} from "./seed-demo-data.mjs";

const scriptPath = fileURLToPath(new URL("./seed-demo-data.mjs", import.meta.url));
const DEV_URL = "postgresql://postgres:postgres@localhost:5433/appfinanzas_dev?schema=public";
const envFileName = [".", "env"].join("");

// Modules that fail loudly on any use, to prove that refused runs write nothing.
const forbiddenModules = (monthCount = 0, others = {}) => {
  const trap = (name) => new Proxy({}, { get: () => () => { throw new Error("write attempted through " + name); } });
  const counter = (count = 0) => ({ count: async () => count });
  return {
    prisma: {
      month: counter(monthCount),
      templateCategory: counter(others.templateCategory),
      savingsPocket: counter(others.savingsPocket),
      debt: counter(others.debt),
      creditCard: counter(others.creditCard),
      $disconnect: async () => {},
    },
    services: { monthlyCycle: trap("monthlyCycle"), pockets: trap("pockets"), debts: trap("debts"), creditCards: trap("creditCards") },
  };
};

test("refuses every non-dev target in Spanish before touching any module", async () => {
  const targets = [
    "postgresql://postgres:postgres@localhost:5434/appfinanzas_personal",
    "postgresql://postgres:postgres@localhost:5434/appfinanzas_dev",
    "postgresql://postgres:postgres@localhost:5433/appfinanzas_personal",
    "postgresql://postgres:postgres@db.example.com:5433/appfinanzas_dev",
    "postgresql://postgres:postgres@127.0.0.1:5433/appfinanzas_dev",
    "postgresql://postgres:postgres@localhost:5433/appfinanzas_dev?schema=otro",
    "not a url",
    undefined,
  ];
  for (const databaseUrl of targets) {
    await assert.rejects(
      () => seedDemoDatabase({ databaseUrl, modules: forbiddenModules() }),
      (error) => error instanceof DemoSeedRefusal && /^Me niego a cargar datos de demo/.test(error.message),
      "expected refusal for " + databaseUrl,
    );
  }
});

test("accepts the dev database in public or a disposable demo_seed_t1_ schema", () => {
  assert.doesNotThrow(() => assertDemoSeedTarget(DEV_URL));
  assert.doesNotThrow(() => assertDemoSeedTarget("postgresql://postgres:postgres@localhost:5433/appfinanzas_dev"));
  assert.doesNotThrow(() => assertDemoSeedTarget(DEV_URL.replace("schema=public", "schema=demo_seed_t1_abc123")));
});

test("the command exits non-zero with a Spanish message when the active profile is personal", () => {
  const directory = mkdtempSync(join(tmpdir(), "seed-demo-"));
  try {
    const envPath = join(directory, envFileName);
    writeFileSync(envPath, 'DATABASE_URL="postgresql://postgres:postgres@localhost:5434/appfinanzas_personal"\n');
    const result = spawnSync(process.execPath, [scriptPath], { encoding: "utf8", env: { PATH: process.env.PATH, APPFINANZAS_ENV_PATH: envPath } });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /^Me niego a cargar datos de demo: el destino debe ser la base de dev local \(localhost:5433\/appfinanzas_dev, esquema public\)/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the command refuses when the active profile file is missing", () => {
  const missing = join(tmpdir(), "seed-demo-missing", envFileName);
  const result = spawnSync(process.execPath, [scriptPath], { encoding: "utf8", env: { PATH: process.env.PATH, APPFINANZAS_ENV_PATH: missing } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /^Me niego a cargar datos de demo: no encontré/);
});

test("reads DATABASE_URL like the Prisma profile runner", () => {
  assert.equal(readDatabaseUrl('﻿# comment\nDATABASE_URL="postgresql://a@localhost:5433/appfinanzas_dev"\n'), "postgresql://a@localhost:5433/appfinanzas_dev");
  assert.equal(readDatabaseUrl("PORT=3001\n"), undefined);
});

test("refuses with the reset hint when a Month already exists, without writing", async () => {
  await assert.rejects(
    () => seedDemoDatabase({ databaseUrl: DEV_URL, modules: forbiddenModules(1) }),
    (error) => error instanceof DemoSeedRefusal
      && error.message === "La base de dev ya tiene datos. Corré pnpm db:dev:reset y después pnpm db:dev:seed."
      && error.message === EXISTING_DATA_MESSAGE,
  );
});

test("refuses a dev database that has a template, pockets, debts or cards even without months", async () => {
  for (const others of [{ templateCategory: 1 }, { savingsPocket: 1 }, { debt: 1 }, { creditCard: 1 }]) {
    await assert.rejects(
      () => seedDemoDatabase({ databaseUrl: DEV_URL, modules: forbiddenModules(0, others) }),
      (error) => error instanceof DemoSeedRefusal && error.message === EXISTING_DATA_MESSAGE,
    );
  }
});

test("the demo plan is deterministic, in whole pesos and consistent for any day of the month", () => {
  for (const today of ["2026-03-01", "2026-03-02", "2026-03-15", "2026-03-31", "2026-02-28"]) {
    const plan = buildDemoPlan(today);
    assert.deepEqual(plan, buildDemoPlan(today));
    const monthPrefix = today.slice(0, 7);
    const amounts = [
      ...plan.incomes, plan.cashWithdrawal, ...plan.expenses, ...plan.deposits, ...plan.debts.flatMap((debt) => [{ amount: debt.totalAmount }, debt.payment]),
      ...plan.categories.flatMap((category) => category.subcategories.map((sub) => ({ amount: sub.plannedAmount }))),
    ].map((item) => item.amount);
    assert.ok(amounts.every((amount) => Number.isInteger(amount) && amount > 0), "whole positive pesos");
    for (const dated of [...plan.incomes.map((x) => x.receivedAt), plan.cashWithdrawal.occurredAt, ...plan.expenses.map((x) => x.occurredAt), ...plan.deposits.map((x) => x.occurredAt)]) {
      assert.ok(dated.startsWith(monthPrefix) && dated <= today, dated + " must be inside the month and not after " + today);
    }
    assert.ok(plan.expenses.filter((x) => x.onCard).every((x) => Number(x.occurredAt.slice(8)) <= plan.closingDay), "card expenses fall in the closed statement");
    assert.equal(plan.closingDay, Math.max(1, Number(today.slice(8)) - 1));
    const cashSpent = plan.expenses.filter((x) => x.paymentMethod === "CASH").reduce((sum, x) => sum + x.amount, 0);
    assert.ok(cashSpent <= plan.cashWithdrawal.amount, "cash expenses are covered by the withdrawal");
    assert.ok(plan.expenses.every((x) => !(x.onCard && x.paymentMethod === "CASH")));
  }
  assert.equal(todayInBogota(new Date("2026-03-01T03:00:00.000Z")), "2026-02-28");
});

// ---- PostgreSQL part: needs a disposable schema, see docs/development/demo-data.md
const databaseUrl = process.env.DATABASE_URL ?? "";
const schema = (() => { try { return new URL(databaseUrl).searchParams.get("schema") ?? ""; } catch { return ""; } })();
const disposable = /^demo_seed_t1_[a-z0-9_]+$/.test(schema);

test("seeds an empty disposable schema through the services and refuses a second run", { skip: disposable ? false : "set DATABASE_URL with ?schema=demo_seed_t1_<suffix> (migrated, empty) to run" }, async () => {
  assertDemoSeedTarget(databaseUrl);
  const now = new Date("2026-03-20T15:00:00.000Z"); // Bogotá business day 2026-03-20

  const result = await seedDemoDatabase({ databaseUrl, now });
  assert.deepEqual(result.counts, {
    categories: 5, subcategories: 7, incomes: 2, expenses: 14, cashWithdrawals: 1, pockets: 3,
    pocketDeposits: 4, debts: 2, debtPayments: 2, creditCards: 1,
  });
  assert.equal(result.availableMoney, result.expectedAvailableMoney);
  // incomes - non-cash expenses - cash withdrawal - pocket deposits
  assert.equal(result.availableMoney, 4_800_000 - (1_200_000 + 148_000 + 89_900 + 236_500 + 184_300 + 72_000 + 95_000 + 120_000 + 110_000 + 58_000 + 36_000) - 300_000 - (1_380_000 - 800_000)); // the 800.000 external deposit comes from outside the month
  assert.deepEqual(result.overspent, ["Comida / Restaurantes"]);
  assert.ok(result.statement.amount > 0 && result.statement.paid > 0 && result.statement.paid < result.statement.amount);

  const { prisma, services } = await loadServerModules(databaseUrl);
  try {
    assert.equal(await prisma.month.count(), 1);
    const month = await services.monthlyCycle.getActiveMonth();
    assert.equal(month.availableMoney, result.expectedAvailableMoney);
    assert.equal(month.monthlyIncomeTotal, 4_800_000);
    const { pockets } = await services.pockets.listPockets({ active: "all" });
    assert.deepEqual(pockets.map((pocket) => pocket.name).sort(), ["Fondo de emergencia", "Regalos y cumpleaños", "Viaje a Cartagena"]);
    assert.equal(pockets.find((pocket) => pocket.name === "Fondo de emergencia").balance, 1_100_000);
    const debts = await services.debts.listDebts();
    assert.deepEqual(debts.map((debt) => [debt.direction, debt.remainingBalance]).sort(), [["I_OWE", 1_250_000], ["OWED_TO_ME", 500_000]]);
  } finally {
    await prisma.$disconnect();
  }

  await assert.rejects(() => seedDemoDatabase({ databaseUrl, now }), { message: EXISTING_DATA_MESSAGE });
});
