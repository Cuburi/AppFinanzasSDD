import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { MonthStatus, MovementType, PaymentMethod, Prisma, PrismaClient } from "../../lib/prisma-client.js";
import { createMonthlyCycleModule } from "../monthly-cycle/monthly-cycle.module.js";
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
  assert.match(schema, /^credit_card_statements_t1_[a-z0-9_]+$/);
};
test.after(() => prisma.$disconnect());

test("credit card statements freeze once, serialize concurrent payments and never change monthly availability", async () => {
  assertIsolatedDev();
  const cards = createCreditCardsModule(prisma).service;
  const monthlyCycle = createMonthlyCycleModule({ db: prisma }).service;

  // A closed 2097 month keeps the fixture away from any active month other tests may use.
  const month = await prisma.month.create({ data: { year: 2097, month: 6, status: MonthStatus.CLOSED, closedAt: new Date("2097-07-01T00:00:00.000Z") } });
  await prisma.monthlyIncome.create({ data: { monthId: month.id, sourceName: "Salary", amount: new Prisma.Decimal("1000000.00"), receivedAt: new Date("2097-06-01T00:00:00.000Z") } });
  const card = await cards.createCreditCard(OWNER, { issuer: "Visa", name: `Fixture ${randomUUID()}`, limit: null, closingDay: 15, dueDay: 12 });
  const expense = (amount: string, day: string) =>
    prisma.movement.create({
      data: { type: MovementType.EXPENSE, paymentMethod: PaymentMethod.NON_CASH, amount: new Prisma.Decimal(amount), occurredAt: new Date(`${day}T00:00:00.000Z`), monthId: month.id, creditCardId: card.id },
    });
  await expense("300000.00", "2097-06-10");
  const today = new Date("2097-07-01T12:00:00.000Z");

  const [first, concurrent] = await Promise.all([cards.listCurrentStatementSummaries(OWNER, today), cards.listCurrentStatementSummaries(OWNER, today)]);
  const statement = first.cards.find((summary) => summary.creditCardId === card.id)!.closedStatement;
  assert.equal(concurrent.cards.find((summary) => summary.creditCardId === card.id)!.closedStatement.id, statement.id);
  assert.equal(await prisma.creditCardStatement.count({ where: { creditCardId: card.id } }), 1);
  assert.deepEqual(
    { periodStart: statement.periodStart, cutoffDate: statement.cutoffDate, dueDate: statement.dueDate, amount: statement.amount, status: statement.status },
    { periodStart: "2097-05-16", cutoffDate: "2097-06-15", dueDate: "2097-07-12", amount: 300_000, status: "PENDING" },
  );

  // An expense added later inside the closed period does not change the frozen statement.
  await expense("50000.00", "2097-06-12");
  const reread = (await cards.listCurrentStatementSummaries(OWNER, today)).cards.find((summary) => summary.creditCardId === card.id)!.closedStatement;
  assert.equal(reread.amount, 300_000);

  const monthBefore = await monthlyCycle.getMonth(month.id);
  const movementsBefore = await prisma.movement.count();

  const results = await Promise.allSettled([
    cards.registerStatementPayment(OWNER, statement.id, { amount: 200_000, paidAt: "2097-07-02", notes: null }, today),
    cards.registerStatementPayment(OWNER, statement.id, { amount: 200_000, paidAt: "2097-07-02", notes: null }, today),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  const rejected = results.find((result) => result.status === "rejected") as PromiseRejectedResult;
  assert.equal(rejected.reason.message, "El pago supera el saldo pendiente de compras del extracto.");

  const paid = await cards.registerStatementPayment(OWNER, statement.id, { amount: 100_000, paidAt: "2097-07-05", notes: "Saldo" }, today);
  assert.deepEqual({ paidAmount: paid.paidAmount, remainingAmount: paid.remainingAmount, status: paid.status }, { paidAmount: 300_000, remainingAmount: 0, status: "PAID" });
  assert.deepEqual(
    paid.payments.map((payment) => [payment.amount, payment.paidAt, payment.notes]),
    [
      [200_000, "2097-07-02", null],
      [100_000, "2097-07-05", "Saldo"],
    ],
  );

  // Paying the bank is not a movement: monthly availability and the movement ledger stay unchanged.
  assert.equal(await prisma.movement.count(), movementsBefore);
  assert.equal((await monthlyCycle.getMonth(month.id)).availableMoney, monthBefore.availableMoney);

  const history = await cards.listCardStatements(OWNER, card.id, today);
  assert.deepEqual(history.statements.map((stored) => [stored.id, stored.status]), [[statement.id, "PAID"]]);
  await assert.rejects(() => cards.registerStatementPayment("another-owner", statement.id, { amount: 1, paidAt: "2097-07-05", notes: null }, today), {
    message: "No se encontró el extracto de la tarjeta.",
  });
});
