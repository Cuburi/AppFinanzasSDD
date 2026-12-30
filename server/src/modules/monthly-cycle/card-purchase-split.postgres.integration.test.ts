import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { MovementType, Prisma, PrismaClient } from "../../lib/prisma-client.js";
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

test("a card purchase funded from a pocket or externally keeps the month untouched, counts in full in the statement and deletes cleanly (S11, S12)", async () => {
  assertIsolatedDev();
  const monthly = createMonthlyCycleModule({ db: prisma }).service;
  const cards = createCreditCardsModule(prisma).service;
  const card = await cards.createCreditCard(OWNER, { issuer: "Visa", name: `Funding ${randomUUID()}`, limit: null, closingDay: 15, dueDay: 12 });
  const pocket = await prisma.savingsPocket.create({ data: { name: `Viajes ${randomUUID()}` } });
  const TODAY = new Date("2095-05-20T12:00:00.000Z");
  const summary = createCreditCardMovementSummaryPrismaAdapter(prisma);
  const window = { ownerId: OWNER, creditCardId: card.id, from: new Date("2095-05-01T00:00:00.000Z"), to: new Date("2095-05-31T00:00:00.000Z") };
  const pocketBalance = async () => (await prisma.movement.findMany({ where: { OR: [{ targetPocketId: pocket.id }, { sourcePocketId: pocket.id }] } }))
    .reduce((total, row) => total + (row.targetPocketId === pocket.id ? 1 : -1) * Number(row.amount.toString()), 0);
  let monthId: string | null = null;
  try {
    await prisma.movement.create({ data: { type: MovementType.POCKET_DEPOSIT_EXTERNAL, amount: new Prisma.Decimal("300000.00"), occurredAt: new Date("2095-05-01T00:00:00.000Z"), targetPocketId: pocket.id, externalSourceLabel: "Test" } });
    await monthly.updateTemplate({ categories: [{ name: "Funding fixture", subcategories: [{ name: "Compras", plannedAmount: 300_000 }] }] });
    const [compras] = (await monthly.getTemplate()).categories[0]!.subcategories;
    const opened = await monthly.openMonth({ year: 2095, month: 5 });
    monthId = opened.id;
    await monthly.createMonthlyIncome({ monthId, sourceName: "Salary", amount: 1_000_000, receivedAt: "2095-05-01" });
    const comprasId = opened.categories[0]!.subcategories.find((s) => s.templateSubcategoryId === compras!.id)!.id;
    const base = { monthId, sourceSubcategoryId: comprasId, occurredAt: "2095-05-10", paymentMethod: "NON_CASH" as const, creditCardId: card.id };
    const month = () => monthly.getMonth(monthId!);
    const subcategoryAvailable = async () => (await month()).categories[0]!.subcategories[0]!.available;
    const movementCount = () => prisma.movement.count({ where: { OR: [{ monthId }, { sourcePocketId: pocket.id }] } });
    assert.deepEqual([(await month()).availableMoney, await pocketBalance()], [1_000_000, 300_000]);

    // S12: the pocket goes down when the purchase is registered; the month and the subcategory count nothing (S11).
    const funded = await monthly.recordExpense({ ...base, amount: 120_000, description: "Celular", fundingSource: { type: "POCKET", pocketId: pocket.id } });
    assert.deepEqual([funded.availableMoney, await subcategoryAvailable(), await pocketBalance()], [1_000_000, 300_000, 180_000]);
    const purchase = await prisma.movement.findFirstOrThrow({ where: { monthId, description: "Celular" }, include: { cardPurchaseSplit: true } });
    const split = purchase.cardPurchaseSplit!;
    const withdrawal = await prisma.movement.findUniqueOrThrow({ where: { id: split.resolutionMovementId! } });
    assert.deepEqual([withdrawal.type, Number(withdrawal.amount), withdrawal.sourcePocketId, withdrawal.monthId, withdrawal.occurredAt.toISOString()], [MovementType.DEFICIT_COVER_FROM_POCKET, 120_000, pocket.id, null, "2095-05-10T00:00:00.000Z"]);
    assert.deepEqual([split.status, Number(split.nextMonthAmount), split.nextTemplateSubcategoryId, split.resolvedAt?.toISOString()], ["POCKET", 120_000, null, "2095-05-10T00:00:00.000Z"]);
    assert.deepEqual([Number(purchase.amount), purchase.creditCardId], [120_000, card.id]);

    // EXTERNAL: no movement and no balance change either.
    const before = await movementCount();
    const external = await monthly.recordExpense({ ...base, amount: 50_000, description: "Audífonos", fundingSource: { type: "EXTERNAL" } });
    assert.deepEqual([external.availableMoney, await subcategoryAvailable(), await pocketBalance(), await movementCount()], [1_000_000, 300_000, 180_000, before + 1]);
    const audifonos = await prisma.movement.findFirstOrThrow({ where: { monthId, description: "Audífonos" }, include: { cardPurchaseSplit: true } });
    assert.deepEqual([audifonos.cardPurchaseSplit!.status, audifonos.cardPurchaseSplit!.resolutionMovementId], ["EXTERNAL", null]);
    assert.equal(await summary.sumExpensesByCardInWindow(window), 170_000);

    // The history says where the money came from.
    const history = (await monthly.listExpenseHistory({ monthId })).expenses;
    assert.deepEqual(history.find((e) => e.id === purchase.id)!.split!.funding, { type: "POCKET", pocketId: pocket.id, pocketName: pocket.name });
    assert.deepEqual(history.find((e) => e.id === audifonos.id)!.split!.funding, { type: "EXTERNAL" });

    // Refused requests leave data and counters unchanged.
    const count = await movementCount();
    await assert.rejects(() => monthly.recordExpense({ ...base, amount: 500_000, fundingSource: { type: "POCKET", pocketId: pocket.id } }), { statusCode: 409, message: "Fondos insuficientes para este retiro del bolsillo." });
    await assert.rejects(() => monthly.recordExpense({ ...base, amount: 10_000, paymentMethod: "CASH", fundingSource: { type: "EXTERNAL" } }), { statusCode: 400 });
    await assert.rejects(() => monthly.recordExpense({ ...base, occurredAt: "2095-06-02", amount: 10_000, fundingSource: { type: "EXTERNAL" } }), { statusCode: 400 });
    assert.deepEqual([await movementCount(), await pocketBalance(), await prisma.cardPurchaseSplit.count({ where: { movement: { monthId } } })], [count, 180_000, 2]);

    // Corrections: description and subcategory move, amount/date/card/source do not.
    const edit = { ...base, expenseId: purchase.id, amount: 120_000, description: "Celular" };
    await monthly.updateExpense({ ...edit, description: "Celular nuevo" });
    assert.equal((await prisma.movement.findUniqueOrThrow({ where: { id: purchase.id } })).description, "Celular nuevo");
    for (const change of [{ amount: 130_000 }, { occurredAt: "2095-05-11" }, { creditCardId: null }, { fundingSource: { type: "EXTERNAL" as const } }, { split: null }]) {
      await assert.rejects(() => monthly.updateExpense({ ...edit, ...change }), { statusCode: 409 });
    }
    assert.deepEqual([Number((await prisma.movement.findUniqueOrThrow({ where: { id: purchase.id } })).amount), await pocketBalance()], [120_000, 180_000]);
    // The funding withdrawal cannot be deleted or edited on its own.
    await assert.rejects(() => monthly.deleteExpense(monthId!, withdrawal.id), { statusCode: 404 });
    await assert.rejects(() => monthly.updateExpense({ ...edit, expenseId: withdrawal.id, amount: 1_000 }), { statusCode: 404 });
    assert.equal(await prisma.movement.count({ where: { id: withdrawal.id } }), 1);

    // Delete while the statement has no payment: purchase, record and withdrawal go; the pocket gets its money back.
    const afterDelete = await monthly.deleteExpense(monthId, purchase.id);
    assert.deepEqual([afterDelete.availableMoney, await pocketBalance(), await prisma.movement.count({ where: { id: withdrawal.id } }), await prisma.cardPurchaseSplit.count({ where: { id: split.id } })], [1_000_000, 300_000, 0, 0]);
    assert.equal(await summary.sumExpensesByCardInWindow(window), 50_000);

    // Statement keeps the full amount; once it has a payment neither purchase can be deleted.
    await monthly.recordExpense({ ...base, amount: 20_000, description: "Cargador", fundingSource: { type: "POCKET", pocketId: pocket.id } });
    const statement = (await cards.listCurrentStatementSummaries(OWNER, TODAY)).cards.find((item) => item.creditCardId === card.id)!.closedStatement;
    assert.equal(statement.purchasesAmount, 70_000);
    await cards.registerStatementPayment(OWNER, statement.id, { amount: 70_000, paidAt: "2095-05-20", notes: null }, TODAY);
    const cargador = await prisma.movement.findFirstOrThrow({ where: { monthId, description: "Cargador" }, include: { cardPurchaseSplit: true } });
    for (const id of [cargador.id, audifonos.id]) {
      await assert.rejects(() => monthly.deleteExpense(monthId!, id), { statusCode: 409 });
    }
    assert.deepEqual([await pocketBalance(), await prisma.movement.count({ where: { id: { in: [cargador.id, audifonos.id, cargador.cardPurchaseSplit!.resolutionMovementId!] } } })], [280_000, 3]);
    assert.equal((await month()).availableMoney, 1_000_000);
  } finally {
    // Only fixture rows: this card, its statements, its pocket and the month.
    await prisma.cardPurchaseSplit.deleteMany({ where: { movement: { creditCardId: card.id } } });
    await prisma.creditCardStatementPayment.deleteMany({ where: { statement: { creditCardId: card.id } } });
    await prisma.creditCardStatement.deleteMany({ where: { creditCardId: card.id } });
    await prisma.movement.deleteMany({ where: { OR: [{ monthId }, { creditCardId: card.id }, { sourcePocketId: pocket.id }, { targetPocketId: pocket.id }] } });
    if (monthId) await prisma.month.delete({ where: { id: monthId } });
    await prisma.creditCard.deleteMany({ where: { id: card.id } });
    await prisma.savingsPocket.deleteMany({ where: { id: pocket.id } });
    await monthly.updateTemplate({ categories: [] });
  }
});
