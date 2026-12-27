import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { Prisma, PrismaClient } from "../../lib/prisma-client.js";
import { createCreditCardsModule } from "./credit-cards.module.js";

const prisma = new PrismaClient();
const OWNER = "single-user";

// Locally these tests need a disposable schema; CI uses an ephemeral database.
const assertIsolatedDev = () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.port, "5433");
  assert.equal(url.pathname, "/appfinanzas_dev");
  const schema = url.searchParams.get("schema") ?? "";
  if (process.env.CI === "true" && schema === "public") return;
  assert.match(schema, /^credit_card_installments_t1_[a-z0-9_]+$/);
};
test.after(() => prisma.$disconnect());

test("installment purchases persist, list with progress, and lock once an installment is paid in the app", async () => {
  assertIsolatedDev();
  const cards = createCreditCardsModule(prisma).service;
  const card = await cards.createCreditCard(OWNER, { issuer: "Visa", name: `Fixture ${randomUUID()}`, limit: null, closingDay: 6, dueDay: 20 });
  const today = new Date("2097-07-01T12:00:00.000Z");
  const movementsBefore = await prisma.movement.count();

  const created = await cards.registerInstallmentPurchase(
    OWNER,
    card.id,
    { description: "Televisor", totalAmount: 1_000_000, installmentCount: 3, purchaseDate: "2097-06-20", installmentsPaidBefore: 1 },
    today,
  );
  assert.deepEqual(created.installments.map((i) => [i.number, i.amount, i.cutoffDate, i.paidBeforeTracking]), [
    [1, 333_333, "2097-07-06", true],
    [2, 333_333, "2097-08-06", false],
    [3, 333_334, "2097-09-06", false],
  ]);
  assert.deepEqual({ paid: created.paidCount, remaining: created.remainingAmount }, { paid: 1, remaining: 666_667 });
  assert.equal(await prisma.movement.count(), movementsBefore);

  const updated = await cards.updateInstallmentPurchase(OWNER, created.id, { description: "Nevera", totalAmount: 600_000, installmentCount: 2, purchaseDate: "2097-06-20", installmentsPaidBefore: 0 }, today);
  assert.equal(updated.installments.length, 2);
  assert.equal((await cards.listInstallmentPurchases(OWNER, card.id)).purchases.length, 1);
  await assert.rejects(() => cards.deleteInstallmentPurchase("another-owner", created.id), { message: "No se encontró la compra a cuotas." });

  // An installment paid in the app (T3 will do this through a use case) locks the purchase.
  await prisma.creditCardInstallment.updateMany({ where: { purchaseId: created.id, number: 1 }, data: { paidAt: new Date("2097-07-10T00:00:00.000Z") } });
  const locked = "La compra ya tiene cuotas pagadas en la app; no se puede editar ni borrar.";
  await assert.rejects(() => cards.updateInstallmentPurchase(OWNER, created.id, { description: "X", totalAmount: 600_000, installmentCount: 2, purchaseDate: "2097-06-20", installmentsPaidBefore: 0 }, today), { message: locked });
  await assert.rejects(() => cards.deleteInstallmentPurchase(OWNER, created.id), { message: locked });
  assert.equal((await cards.listInstallmentPurchases(OWNER, card.id)).purchases[0]!.description, "Nevera");
});

test("statements read their installments live by cutoff; a v1.0 statement stays without them and the debt counts the rest", async () => {
  assertIsolatedDev();
  const cards = createCreditCardsModule(prisma).service;
  const card = await cards.createCreditCard(OWNER, { issuer: "Visa", name: `Fixture ${randomUUID()}`, limit: null, closingDay: 15, dueDay: 12 });
  const today = new Date("2097-07-01T12:00:00.000Z");
  // A statement stored before installments existed: the column default keeps it at false (S14).
  const old = await prisma.creditCardStatement.create({
    data: { creditCardId: card.id, periodStart: new Date("2097-04-16T00:00:00.000Z"), periodEnd: new Date("2097-05-15T00:00:00.000Z"), cutoffDate: new Date("2097-05-15T00:00:00.000Z"), dueDate: new Date("2097-06-12T00:00:00.000Z"), amount: new Prisma.Decimal("50000.00") },
  });
  assert.equal(old.includesInstallments, false);

  // Installments land on cutoffs 2097-06-15, 2097-07-15 and 2097-08-15.
  await cards.registerInstallmentPurchase(OWNER, card.id, { description: "Televisor", totalAmount: 1_000_000, installmentCount: 3, purchaseDate: "2097-05-20", installmentsPaidBefore: 0 }, today);
  // Its first installment carries the cutoff of the v1.0 statement, which never shows it.
  await cards.registerInstallmentPurchase(OWNER, card.id, { description: "Vieja", totalAmount: 200_000, installmentCount: 2, purchaseDate: "2097-05-10", installmentsPaidBefore: 0 }, today);

  const summary = (await cards.listCurrentStatementSummaries(OWNER, today)).cards.find((entry) => entry.creditCardId === card.id)!;
  const closed = summary.closedStatement;
  assert.equal(closed.cutoffDate, "2097-06-15");
  assert.equal(await prisma.creditCardStatement.count({ where: { creditCardId: card.id, includesInstallments: true } }), 1);
  assert.deepEqual(
    { amount: closed.amount, purchasesAmount: closed.purchasesAmount, installmentsAmount: closed.installmentsAmount, status: closed.status, items: closed.installments.map((i) => [i.description, i.number, i.installmentCount, i.amount, i.paid]) },
    { amount: 433_333, purchasesAmount: 0, installmentsAmount: 433_333, status: "PENDING", items: [["Vieja", 2, 2, 100_000, false], ["Televisor", 1, 3, 333_333, false]] },
  );
  assert.deepEqual(summary.inProgressCycle.installments.map((i) => [i.description, i.number, i.amount]), [["Televisor", 2, 333_333]]);

  // Debt: closed remaining 433.333 + unpaid outside it: Vieja 1 (v1.0 cutoff) 100.000 + Televisor 2 and 3 (333.333 + 333.334).
  assert.deepEqual(summary.debt, { totalDebt: 1_200_000, remainingInstallments: 5, paidInFull: false });

  const history = await cards.listCardStatements(OWNER, card.id, today);
  assert.deepEqual(history.statements.map((statement) => [statement.cutoffDate, statement.amount, statement.installments.length]), [
    ["2097-06-15", 433_333, 2],
    ["2097-05-15", 50_000, 0],
  ]);
});
