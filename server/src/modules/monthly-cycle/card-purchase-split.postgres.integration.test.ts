import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "../../lib/prisma-client.js";
import { createCreditCardMovementSummaryPrismaAdapter } from "../credit-cards/infrastructure/prisma/credit-card-movement-summary-prisma-adapter.js";
import { createCreditCardsModule } from "../credit-cards/credit-cards.module.js";
import { createMonthlyCycleModule } from "./monthly-cycle.module.js";

const prisma = new PrismaClient();
const OWNER = "single-user";
const assertIsolatedDev = () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.port, "5433");
  assert.equal(url.pathname, "/appfinanzas_dev");
  // These tests reset the Template, so locally they need a disposable schema; CI uses an ephemeral database.
  const schema = url.searchParams.get("schema") ?? "";
  if (process.env.CI === "true" && schema === "public") return;
  assert.match(schema, /^card_purchase_split_t1_[a-z0-9_]+$/);
};
test.after(() => prisma.$disconnect());

test("a split card purchase counts only its current part in the month while the card keeps the full amount", async () => {
  assertIsolatedDev();
  const service = createMonthlyCycleModule({ db: prisma }).service;
  const card = await createCreditCardsModule(prisma).service.createCreditCard(OWNER, { issuer: "Visa", name: `Fixture ${randomUUID()}`, limit: null, closingDay: 15, dueDay: 4 });
  const summary = createCreditCardMovementSummaryPrismaAdapter(prisma);
  const window = { ownerId: OWNER, creditCardId: card.id, from: new Date("2096-05-01T00:00:00.000Z"), to: new Date("2096-05-31T00:00:00.000Z") };
  let monthId: string | null = null;
  try {
    await service.updateTemplate({ categories: [{ name: "Split fixture", subcategories: [{ name: "Compras", plannedAmount: 300_000 }, { name: "Hogar", plannedAmount: 100_000 }] }] });
    const template = await service.getTemplate();
    const [compras, hogar] = template.categories[0]!.subcategories;
    const opened = await service.openMonth({ year: 2096, month: 5 });
    monthId = opened.id;
    await service.createMonthlyIncome({ monthId, sourceName: "Salary", amount: 1_000_000, receivedAt: "2096-05-01" });
    const comprasMonthId = opened.categories[0]!.subcategories.find((s) => s.templateSubcategoryId === compras!.id)!.id;
    const base = { monthId, sourceSubcategoryId: comprasMonthId, occurredAt: "2096-05-10", paymentMethod: "NON_CASH" as const, creditCardId: card.id, description: "TV" };

    const noSplit = await service.recordExpense({ ...base, amount: 100_000 });
    assert.equal(noSplit.availableMoney, 900_000);
    assert.equal(await summary.sumExpensesByCardInWindow(window), 100_000);
    const plainExpense = await prisma.movement.findFirstOrThrow({ where: { monthId } });

    // S1, S3, S4: registered once for the full amount; the month counts only 60.000; the card still sums 100.000.
    const split = await service.recordExpense({ ...base, amount: 100_000, split: { nextMonthAmount: 40_000, nextSubcategoryId: hogar!.id } });
    assert.equal(split.availableMoney, 900_000 - 60_000);
    assert.equal(split.categories[0]!.subcategories.find((s) => s.id === comprasMonthId)!.available, 300_000 - 100_000 - 60_000);
    assert.equal(await summary.sumExpensesByCardInWindow(window), 200_000);
    const movements = await prisma.movement.findMany({ where: { monthId }, include: { cardPurchaseSplit: true }, orderBy: { createdAt: "asc" } });
    assert.equal(movements.length, 2);
    assert.equal(Number(movements[1]!.amount), 100_000);
    assert.equal(movements[1]!.creditCardId, card.id);
    assert.equal(movements[0]!.cardPurchaseSplit, null);
    assert.equal(movements[1]!.cardPurchaseSplit!.status, "PENDING");
    assert.equal(Number(movements[1]!.cardPurchaseSplit!.nextMonthAmount), 40_000);
    assert.equal(movements[1]!.cardPurchaseSplit!.nextTemplateSubcategoryId, hogar!.id);
    assert.equal(movements[1]!.cardPurchaseSplit!.resolutionMovementId, null);
    assert.equal(movements[1]!.cardPurchaseSplit!.resolvedAt, null);

    const history = await service.listExpenseHistory({ monthId });
    const item = history.expenses.find((expense) => expense.id === movements[1]!.id)!;
    assert.equal(item.amount, 100_000);
    assert.match(item.split!.id, /.+/);
    assert.deepEqual({ ...item.split, id: undefined }, { id: undefined, currentMonthAmount: 60_000, nextMonthAmount: 40_000, nextSubcategory: { id: hogar!.id, name: "Hogar" }, status: "PENDING" });
    assert.equal("split" in history.expenses.find((expense) => expense.id === plainExpense.id)!, false);
    assert.equal((await service.getBasicReport(monthId)).summary.totalSpentNonCash, 160_000);

    // S9, S10 and the template reference: refused without touching stored data.
    const refused = [
      { ...base, amount: 100_000, paymentMethod: "CASH" as const, split: { nextMonthAmount: 10_000, nextSubcategoryId: hogar!.id } },
      { ...base, amount: 100_000, creditCardId: null, split: { nextMonthAmount: 10_000, nextSubcategoryId: hogar!.id } },
      { ...base, amount: 100_000, split: { nextMonthAmount: 100_000, nextSubcategoryId: hogar!.id } },
      { ...base, amount: 100_000, split: { nextMonthAmount: 10_000, nextSubcategoryId: "missing-template-subcategory" } },
    ];
    for (const input of refused) await assert.rejects(() => service.recordExpense(input), { statusCode: input.split.nextSubcategoryId === "missing-template-subcategory" ? 404 : 400 });
    assert.equal(await prisma.movement.count({ where: { monthId } }), 2);
    assert.equal(await prisma.cardPurchaseSplit.count(), 1);
    await assert.rejects(() => prisma.cardPurchaseSplit.create({ data: { movementId: plainExpense.id, nextMonthAmount: 0, nextTemplateSubcategoryId: hogar!.id } }));

    // S7: while pending, change the split, remove it, put it back, then delete the purchase together with it.
    const splitId = movements[1]!.id;
    const edit = { ...base, monthId, expenseId: splitId, amount: 100_000 };
    const changed = await service.updateExpense({ ...edit, split: { nextMonthAmount: 70_000, nextSubcategoryId: hogar!.id } });
    assert.equal(changed.availableMoney, 900_000 - 30_000);
    assert.equal(Number((await prisma.cardPurchaseSplit.findUniqueOrThrow({ where: { movementId: splitId } })).nextMonthAmount), 70_000);
    // An edit that does not mention the split keeps it; only an explicit null removes it.
    const kept = await service.updateExpense({ ...edit, description: "Solo cambia la descripción" });
    assert.equal(kept.availableMoney, 900_000 - 30_000);
    assert.equal(await prisma.cardPurchaseSplit.count({ where: { movementId: splitId } }), 1);
    const removed = await service.updateExpense({ ...edit, split: null });
    assert.equal(removed.availableMoney, 800_000);
    assert.equal(await prisma.cardPurchaseSplit.count({ where: { movementId: splitId } }), 0);
    assert.equal(await summary.sumExpensesByCardInWindow(window), 200_000);
    const restored = await service.updateExpense({ ...edit, amount: 120_000, split: { nextMonthAmount: 20_000, nextSubcategoryId: compras!.id } });
    assert.equal(restored.availableMoney, 800_000);
    await assert.rejects(() => service.updateExpense({ ...edit, split: { nextMonthAmount: 100_000, nextSubcategoryId: hogar!.id } }), { statusCode: 400 });
    const afterDelete = await service.deleteExpense(monthId, splitId);
    assert.equal(afterDelete.availableMoney, 900_000);
    assert.equal(await prisma.cardPurchaseSplit.count(), 0);
    assert.equal(await summary.sumExpensesByCardInWindow(window), 100_000);
  } finally {
    // Only fixture IDs in the caller's new isolated schema.
    if (monthId) {
      await prisma.movement.deleteMany({ where: { monthId } });
      await prisma.month.delete({ where: { id: monthId } });
    }
    await prisma.creditCard.deleteMany({ where: { id: card.id } });
    await service.updateTemplate({ categories: [] });
  }
});
