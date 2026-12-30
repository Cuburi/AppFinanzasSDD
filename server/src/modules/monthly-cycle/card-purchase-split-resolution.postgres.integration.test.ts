import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { MonthStatus, MovementType, Prisma, PrismaClient } from "../../lib/prisma-client.js";
import { createCreditCardsModule } from "../credit-cards/credit-cards.module.js";
import { createMonthlyCycleModule } from "./monthly-cycle.module.js";

const prisma = new PrismaClient();
const OWNER = "single-user";
const TODAY = new Date("2098-05-20T12:00:00.000Z");
const date = (day: string) => new Date(`${day}T00:00:00.000Z`);
const money = (value: number) => new Prisma.Decimal(value.toFixed(2));
const BLOCK = "Esta compra tiene una parte pendiente del mes siguiente: abrí el mes siguiente y resolvela, o cubrila desde un bolsillo o como plata externa al pagar el extracto.";
const CLOSURE_BLOCK = "Tenés partes de compras con tarjeta pendientes de este mes; aplicalas o pagalas desde un bolsillo antes de cerrar.";

const assertIsolatedDev = () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.port, "5433");
  assert.equal(url.pathname, "/appfinanzas_dev");
  // These tests reset the Template, so locally they need a disposable schema; CI uses an ephemeral database.
  const schema = url.searchParams.get("schema") ?? "";
  if (process.env.CI === "true" && schema === "public") return;
  assert.match(schema, /^card_purchase_split_resolution_t1_[a-z0-9_]+$/);
};

// CI runs every PostgreSQL file against one shared database with a single active month allowed.
test.after(async () => {
  await prisma.month.updateMany({ where: { year: 2098, status: MonthStatus.ACTIVE }, data: { status: MonthStatus.CLOSED, closedAt: date("2098-06-30") } });
  await prisma.$disconnect();
});

test("pending parts of a split purchase: early statement payment, month resolution, closure block, locks and a concurrent apply", async () => {
  assertIsolatedDev();
  const monthly = createMonthlyCycleModule({ db: prisma }).service;
  const cards = createCreditCardsModule(prisma).service;
  const cardA = await cards.createCreditCard(OWNER, { issuer: "Visa", name: `Fixture A ${randomUUID()}`, limit: null, closingDay: 15, dueDay: 12 });
  const cardB = await cards.createCreditCard(OWNER, { issuer: "Visa", name: `Fixture B ${randomUUID()}`, limit: null, closingDay: 15, dueDay: 12 });
  const pocket = await prisma.savingsPocket.create({ data: { name: `Pocket ${randomUUID()}` } });
  const deposit = (amount: number) => prisma.movement.create({ data: { type: MovementType.POCKET_DEPOSIT_EXTERNAL, amount: money(amount), occurredAt: date("2098-05-01"), targetPocketId: pocket.id, externalSourceLabel: "Test" } });
  const pocketBalance = async () => (await prisma.movement.findMany({ where: { OR: [{ targetPocketId: pocket.id }, { sourcePocketId: pocket.id }] } }))
    .reduce((total, row) => total + (row.targetPocketId === pocket.id ? 1 : -1) * Number(row.amount.toString()), 0);
  const monthIds: string[] = [];
  try {
    await monthly.updateTemplate({ categories: [{ name: "Resolution fixture", subcategories: [{ name: "Compras", plannedAmount: 300_000 }, { name: "Hogar", plannedAmount: 100_000 }] }] });
    const [compras, hogar] = (await monthly.getTemplate()).categories[0]!.subcategories;
    const may = await monthly.openMonth({ year: 2098, month: 5 });
    monthIds.push(may.id);
    await monthly.createMonthlyIncome({ monthId: may.id, sourceName: "Salary", amount: 1_000_000, receivedAt: "2098-05-01" });
    const mayCompras = may.categories[0]!.subcategories.find((s) => s.templateSubcategoryId === compras!.id)!.id;
    const buy = async (creditCardId: string, description: string, amount: number, split?: { nextMonthAmount: number; nextSubcategoryId: string }) => {
      const before = await prisma.movement.findMany({ where: { monthId: may.id }, select: { id: true } });
      await monthly.recordExpense({ monthId: may.id, sourceSubcategoryId: mayCompras, amount, description, occurredAt: "2098-05-10", paymentMethod: "NON_CASH", creditCardId, ...(split ? { split } : {}) });
      return (await prisma.movement.findFirstOrThrow({ where: { monthId: may.id, id: { notIn: before.map((m) => m.id) } }, include: { cardPurchaseSplit: true } }));
    };
    const pa1 = await buy(cardA.id, "PA1", 30_000, { nextMonthAmount: 10_000, nextSubcategoryId: hogar!.id });
    const pa2 = await buy(cardA.id, "PA2", 20_000, { nextMonthAmount: 5_000, nextSubcategoryId: hogar!.id });
    const pa3 = await buy(cardA.id, "PA3", 12_000);
    const pb1 = await buy(cardB.id, "PB1", 100_000, { nextMonthAmount: 40_000, nextSubcategoryId: hogar!.id });
    const pb2 = await buy(cardB.id, "PB2", 50_000, { nextMonthAmount: 20_000, nextSubcategoryId: hogar!.id });
    const pb3 = await buy(cardB.id, "PB3", 30_000, { nextMonthAmount: 10_000, nextSubcategoryId: compras!.id });
    const pb4 = await buy(cardB.id, "PB4", 20_000, { nextMonthAmount: 8_000, nextSubcategoryId: hogar!.id });
    const statementOf = async (cardId: string) => (await cards.listCurrentStatementSummaries(OWNER, TODAY)).cards.find((summary) => summary.creditCardId === cardId)!.closedStatement;
    const statementA = await statementOf(cardA.id);
    const statementB = await statementOf(cardB.id);
    assert.equal(statementA.purchasesAmount, 62_000);
    assert.equal(statementB.purchasesAmount, 200_000);
    const splitStatus = async (movementId: string) => (await prisma.cardPurchaseSplit.findUniqueOrThrow({ where: { movementId } }));
    const paymentCount = (cardId: string) => prisma.creditCardStatementPayment.count({ where: { statement: { creditCardId: cardId } } });

    // S6: neither an amount payment nor an item payment can pay a statement with a pending part (nothing is stored).
    await assert.rejects(() => cards.registerStatementPayment(OWNER, statementA.id, { amount: 10, paidAt: "2098-05-20", notes: null }, TODAY), { statusCode: 409, message: BLOCK });
    await assert.rejects(() => cards.registerStatementItemPayment(OWNER, statementA.id, { paidAt: "2098-05-20", purchaseMovementIds: [pa3.id], installments: [] }, TODAY), { statusCode: 409, message: BLOCK });
    await assert.rejects(() => cards.registerStatementItemPayment(OWNER, statementA.id, { paidAt: "2098-05-20", purchaseMovementIds: [pa3.id], installments: [], pendingSplits: [{ splitId: pa1.cardPurchaseSplit!.id, source: { type: "EXTERNAL" } }] }, TODAY), { statusCode: 409, message: BLOCK });
    assert.equal(await paymentCount(cardA.id), 0);

    // S8: the early payment resolves the parts from a pocket or as external, atomically: without funds nothing changes.
    await deposit(5_000);
    const pa = { paidAt: "2098-05-20", purchaseMovementIds: [pa3.id], installments: [], pendingSplits: [{ splitId: pa1.cardPurchaseSplit!.id, source: { type: "POCKET" as const, pocketId: pocket.id } }, { splitId: pa2.cardPurchaseSplit!.id, source: { type: "EXTERNAL" as const } }] };
    await assert.rejects(() => cards.registerStatementItemPayment(OWNER, statementA.id, pa, TODAY), { statusCode: 409, message: "Fondos insuficientes para este retiro del bolsillo." });
    assert.deepEqual([(await splitStatus(pa1.id)).status, (await splitStatus(pa2.id)).status, await paymentCount(cardA.id), await pocketBalance()], ["PENDING", "PENDING", 0, 5_000]);
    await deposit(95_000);
    await cards.registerStatementItemPayment(OWNER, statementA.id, pa, TODAY);
    const resolvedA1 = await splitStatus(pa1.id);
    const resolvedA2 = await splitStatus(pa2.id);
    assert.deepEqual([resolvedA1.status, resolvedA2.status, resolvedA2.resolutionMovementId, await paymentCount(cardA.id), await pocketBalance()], ["POCKET", "EXTERNAL", null, 1, 90_000]);
    assert.equal(resolvedA1.resolvedAt?.toISOString(), "2098-05-20T00:00:00.000Z");
    const withdrawal = await prisma.movement.findUniqueOrThrow({ where: { id: resolvedA1.resolutionMovementId! } });
    assert.deepEqual([withdrawal.type, Number(withdrawal.amount), withdrawal.sourcePocketId, withdrawal.monthId], [MovementType.DEFICIT_COVER_FROM_POCKET, 10_000, pocket.id, null]);
    assert.equal((await monthly.getMonth(may.id)).availableMoney, 1_000_000 - 169_000);

    // S7: a resolved split locks amount, date and card of the purchase; description and subcategory stay editable.
    const editA1 = { monthId: may.id, expenseId: pa1.id, sourceSubcategoryId: mayCompras, amount: 30_000, description: "PA1", occurredAt: "2098-05-10", paymentMethod: "NON_CASH" as const, creditCardId: cardA.id };
    await assert.rejects(() => monthly.updateExpense({ ...editA1, amount: 31_000 }), { statusCode: 409, message: "La parte del mes siguiente ya se resolvió; no se puede cambiar el monto, la fecha ni la tarjeta." });
    await assert.rejects(() => monthly.updateExpense({ ...editA1, occurredAt: "2098-05-11" }), { statusCode: 409 });
    await assert.rejects(() => monthly.deleteExpense(may.id, pa1.id), { statusCode: 409, message: "La parte del mes siguiente ya se resolvió; no se puede borrar la compra." });
    await monthly.updateExpense({ ...editA1, description: "PA1 renombrada" });
    assert.equal((await prisma.movement.findUniqueOrThrow({ where: { id: pa1.id } })).description, "PA1 renombrada");
    assert.equal((await splitStatus(pa1.id)).status, "POCKET");
    // A resolved split whose template subcategory is gone (deleted template, or EXTERNAL/POCKET) keeps description and subcategory editable (S7).
    await prisma.cardPurchaseSplit.update({ where: { movementId: pa2.id }, data: { nextTemplateSubcategoryId: null } });
    const editA2 = { ...editA1, expenseId: pa2.id, amount: 20_000, description: "PA2" };
    await assert.rejects(() => monthly.updateExpense({ ...editA2, amount: 21_000 }), { statusCode: 409, message: "La parte del mes siguiente ya se resolvió; no se puede cambiar el monto, la fecha ni la tarjeta." });
    await monthly.updateExpense({ ...editA2, description: "PA2 renombrada" });
    assert.deepEqual([(await prisma.movement.findUniqueOrThrow({ where: { id: pa2.id } })).description, (await splitStatus(pa2.id)).status, (await splitStatus(pa2.id)).nextTemplateSubcategoryId], ["PA2 renombrada", "EXTERNAL", null]);

    // T1 gap: the statement has a payment now, so a split can no longer be added to its purchases.
    const editA3 = { ...editA1, expenseId: pa3.id, amount: 12_000, description: "PA3" };
    await assert.rejects(() => monthly.updateExpense({ ...editA3, split: { nextMonthAmount: 2_000, nextSubcategoryId: hogar!.id } }), { statusCode: 409, message: "El extracto de esta compra ya tiene pagos; no se puede cambiar el reparto entre meses." });
    await assert.rejects(() => monthly.recordExpense({ ...editA3, split: { nextMonthAmount: 2_000, nextSubcategoryId: hogar!.id } } as never), { statusCode: 409 });
    assert.equal(await prisma.cardPurchaseSplit.count({ where: { movementId: pa3.id } }), 0);

    // Month 5 closes with its own purchases' parts pending (they belong to the next month).
    const review5 = await monthly.getClosureReview(may.id);
    assert.equal("pendingSplitsBlocker" in review5, false);
    assert.equal(review5.availableMoney, 831_000);
    await monthly.closeMonth(may.id, { carryAmount: 831_000, excludedAmount: 0 });

    // S6: June shows the pending parts, Disponible has them deducted, the ledger and the closure review agree.
    const june = await monthly.openMonth({ year: 2098, month: 6 });
    monthIds.push(june.id);
    const juneSub = (templateId: string) => june.categories[0]!.subcategories.find((s) => s.templateSubcategoryId === templateId)!;
    assert.equal(june.pendingSplitsAmount, 78_000);
    assert.equal(june.availableMoney, 831_000 - 78_000);
    assert.deepEqual(june.pendingSplits!.map((s) => [s.description, s.amount, s.purchaseAmount, s.purchaseDate, s.creditCardId, s.subcategory?.id]), [
      ["PB1", 40_000, 100_000, "2098-05-10", cardB.id, juneSub(hogar!.id).id],
      ["PB2", 20_000, 50_000, "2098-05-10", cardB.id, juneSub(hogar!.id).id],
      ["PB3", 10_000, 30_000, "2098-05-10", cardB.id, juneSub(compras!.id).id],
      ["PB4", 8_000, 20_000, "2098-05-10", cardB.id, juneSub(hogar!.id).id],
    ]);
    assert.deepEqual(await monthly.getMonth(june.id), june);
    const ledger = await monthly.getMonthlyLedger({ monthId: june.id, includeSystemEvents: true });
    assert.equal(ledger.pendingSplitsAmount, 78_000);
    assert.equal(ledger.entries.reduce((sum, entry) => sum + entry.balanceEffects.availableMoney, 0) - 78_000, june.availableMoney);
    const review6 = await monthly.getClosureReview(june.id);
    assert.equal(review6.canClose, false);
    assert.equal(review6.pendingSplitsBlocker, CLOSURE_BLOCK);
    assert.equal(review6.availableMoney, june.availableMoney);
    await assert.rejects(() => monthly.closeMonth(june.id), { statusCode: 409, message: CLOSURE_BLOCK });
    await assert.rejects(() => monthly.closeMonth(june.id, { carryAmount: june.availableMoney, excludedAmount: 0 }), { statusCode: 409, message: CLOSURE_BLOCK });
    assert.equal((await prisma.month.findUniqueOrThrow({ where: { id: june.id } })).status, "ACTIVE");
    // The card statement stays blocked while the part is pending, month open or not.
    await assert.rejects(() => cards.registerStatementPayment(OWNER, statementB.id, { amount: 10, paidAt: "2098-05-20", notes: null }, TODAY), { statusCode: 409, message: BLOCK });

    // Refusals: unknown split (404), split of another month (404 with a closed month → 409), nothing written.
    const movementsBefore = await prisma.movement.count();
    await assert.rejects(() => monthly.applyCardPurchaseSplit({ monthId: june.id, splitId: "missing" }), { statusCode: 404 });
    await assert.rejects(() => monthly.applyCardPurchaseSplit({ monthId: may.id, splitId: pb1.cardPurchaseSplit!.id }), { statusCode: 409 });
    await assert.rejects(() => monthly.applyCardPurchaseSplit({ monthId: june.id, splitId: pa1.cardPurchaseSplit!.id }), { statusCode: 409 });
    assert.equal(await prisma.movement.count(), movementsBefore);

    // Apply with the mapped subcategory: an expense without card, dated the first day of June (the real clock is outside the month).
    const afterApply = await monthly.applyCardPurchaseSplit({ monthId: june.id, splitId: pb1.cardPurchaseSplit!.id });
    assert.equal(afterApply.availableMoney, 753_000);
    assert.equal(afterApply.pendingSplitsAmount, 38_000);
    assert.equal(afterApply.categories[0]!.subcategories.find((s) => s.id === juneSub(hogar!.id).id)!.available, 100_000 - 40_000);
    const applied = await splitStatus(pb1.id);
    assert.equal(applied.status, "APPLIED");
    assert.equal(applied.resolvedAt?.toISOString(), "2098-06-01T00:00:00.000Z");
    const expense = await prisma.movement.findUniqueOrThrow({ where: { id: applied.resolutionMovementId! } });
    assert.deepEqual([expense.type, expense.paymentMethod, Number(expense.amount), expense.creditCardId, expense.monthId, expense.sourceSubcategoryId, expense.occurredAt.toISOString()], [MovementType.EXPENSE, "NON_CASH", 40_000, null, june.id, juneSub(hogar!.id).id, "2098-06-01T00:00:00.000Z"]);
    await assert.rejects(() => monthly.applyCardPurchaseSplit({ monthId: june.id, splitId: pb1.cardPurchaseSplit!.id }), { statusCode: 409 });
    await assert.rejects(() => monthly.payCardPurchaseSplitFromPocket({ monthId: june.id, splitId: pb1.cardPurchaseSplit!.id, pocketId: pocket.id }), { statusCode: 409 });

    // The expense that resolved the part cannot be deleted or moved; its description can change.
    const editResolution = { monthId: june.id, expenseId: expense.id, sourceSubcategoryId: juneSub(hogar!.id).id, amount: 40_000, description: "Parte", occurredAt: "2098-06-01", paymentMethod: "NON_CASH" as const };
    await assert.rejects(() => monthly.updateExpense({ ...editResolution, amount: 41_000 }), { statusCode: 409 });
    await assert.rejects(() => monthly.updateExpense({ ...editResolution, occurredAt: "2098-06-02" }), { statusCode: 409 });
    await assert.rejects(() => monthly.deleteExpense(june.id, expense.id), { statusCode: 409 });
    await monthly.updateExpense({ ...editResolution, description: "Parte renombrada" });

    // Apply with another subcategory than the mapped one (PB3 maps to Compras, goes to Hogar).
    const afterOverride = await monthly.applyCardPurchaseSplit({ monthId: june.id, splitId: pb3.cardPurchaseSplit!.id, subcategoryId: juneSub(hogar!.id).id });
    assert.equal(afterOverride.availableMoney, 753_000);
    assert.equal(afterOverride.categories[0]!.subcategories.find((s) => s.id === juneSub(compras!.id).id)!.available, 300_000);

    // From a pocket: the money leaves the pocket, not the month; Disponible rises by the part that is no longer pending.
    const afterPocket = await monthly.payCardPurchaseSplitFromPocket({ monthId: june.id, splitId: pb2.cardPurchaseSplit!.id, pocketId: pocket.id });
    assert.equal(afterPocket.availableMoney, 773_000);
    assert.equal(afterPocket.pendingSplitsAmount, 8_000);
    assert.equal(await pocketBalance(), 70_000);
    assert.equal((await splitStatus(pb2.id)).status, "POCKET");
    // The real clock is outside June 2098: the withdrawal and the resolution carry the month's first day, as applying does.
    const pocketResolution = await splitStatus(pb2.id);
    assert.equal(pocketResolution.resolvedAt?.toISOString(), "2098-06-01T00:00:00.000Z");
    assert.equal((await prisma.movement.findUniqueOrThrow({ where: { id: pocketResolution.resolutionMovementId! } })).occurredAt.toISOString(), "2098-06-01T00:00:00.000Z");
    await assert.rejects(() => monthly.payCardPurchaseSplitFromPocket({ monthId: june.id, splitId: pb4.cardPurchaseSplit!.id, pocketId: "missing-pocket" }), { statusCode: 404 });
    assert.equal((await splitStatus(pb4.id)).status, "PENDING");

    // Two concurrent applies of the same part: exactly one expense, one 409.
    const results = await Promise.allSettled([monthly.applyCardPurchaseSplit({ monthId: june.id, splitId: pb4.cardPurchaseSplit!.id }), monthly.applyCardPurchaseSplit({ monthId: june.id, splitId: pb4.cardPurchaseSplit!.id })]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    const rejected = results.find((result): result is PromiseRejectedResult => result.status === "rejected")!;
    assert.equal((rejected.reason as { statusCode: number }).statusCode, 409);
    assert.equal(await prisma.movement.count({ where: { monthId: june.id, description: { contains: "PB4" } } }), 1);
    const settled = await monthly.getMonth(june.id);
    assert.equal(settled.availableMoney, 773_000);
    assert.equal("pendingSplits" in settled, false);

    // Everything resolved: the closure block and the statement block are gone.
    assert.equal("pendingSplitsBlocker" in await monthly.getClosureReview(june.id), false);
    const paid = await cards.registerStatementPayment(OWNER, statementB.id, { amount: 10, paidAt: "2098-05-20", notes: null }, TODAY);
    assert.equal(paid.paidAmount, 10);
  } finally {
    // Only fixture rows: the splits, statements and movements of these cards, their pocket and the two months.
    await prisma.cardPurchaseSplit.deleteMany({ where: { movement: { creditCardId: { in: [cardA.id, cardB.id] } } } });
    await prisma.creditCardStatementPayment.deleteMany({ where: { statement: { creditCardId: { in: [cardA.id, cardB.id] } } } });
    await prisma.creditCardStatement.deleteMany({ where: { creditCardId: { in: [cardA.id, cardB.id] } } });
    await prisma.movement.deleteMany({ where: { OR: [{ monthId: { in: monthIds } }, { creditCardId: { in: [cardA.id, cardB.id] } }, { sourcePocketId: pocket.id }, { targetPocketId: pocket.id }] } });
    for (const id of [...monthIds].reverse()) await prisma.month.delete({ where: { id } });
    await prisma.creditCard.deleteMany({ where: { id: { in: [cardA.id, cardB.id] } } });
    await prisma.savingsPocket.deleteMany({ where: { id: pocket.id } });
    await monthly.updateTemplate({ categories: [] });
  }
});

test("a split without next-month subcategory is applied as an uncategorized expense and Disponible stays consistent (S3, L19)", async () => {
  assertIsolatedDev();
  const monthly = createMonthlyCycleModule({ db: prisma }).service;
  const cards = createCreditCardsModule(prisma).service;
  const card = await cards.createCreditCard(OWNER, { issuer: "Visa", name: `Fixture U ${randomUUID()}`, limit: null, closingDay: 15, dueDay: 12 });
  const monthIds: string[] = [];
  try {
    await monthly.updateTemplate({ categories: [{ name: "Optional fixture", subcategories: [{ name: "Compras", plannedAmount: 300_000 }, { name: "Hogar", plannedAmount: 100_000 }] }] });
    const [compras, hogar] = (await monthly.getTemplate()).categories[0]!.subcategories;
    const may = await monthly.openMonth({ year: 2098, month: 5 });
    monthIds.push(may.id);
    await monthly.createMonthlyIncome({ monthId: may.id, sourceName: "Salary", amount: 1_000_000, receivedAt: "2098-05-01" });
    const mayCompras = may.categories[0]!.subcategories.find((s) => s.templateSubcategoryId === compras!.id)!.id;
    const buy = async (description: string, amount: number, split: { nextMonthAmount: number; nextSubcategoryId?: string | null }) => {
      const before = await prisma.movement.findMany({ where: { monthId: may.id }, select: { id: true } });
      await monthly.recordExpense({ monthId: may.id, sourceSubcategoryId: mayCompras, amount, description, occurredAt: "2098-05-10", paymentMethod: "NON_CASH", creditCardId: card.id, split });
      return prisma.movement.findFirstOrThrow({ where: { monthId: may.id, id: { notIn: before.map((m) => m.id) } }, include: { cardPurchaseSplit: true } });
    };
    const u1 = await buy("U1", 100_000, { nextMonthAmount: 40_000 });
    const u2 = await buy("U2", 50_000, { nextMonthAmount: 20_000, nextSubcategoryId: null });
    const u3 = await buy("U3", 30_000, { nextMonthAmount: 10_000, nextSubcategoryId: hogar!.id });
    assert.deepEqual([u1, u2, u3].map((m) => m.cardPurchaseSplit!.nextTemplateSubcategoryId), [null, null, hogar!.id]);
    await assert.rejects(() => monthly.recordExpense({ monthId: may.id, sourceSubcategoryId: mayCompras, amount: 10_000, occurredAt: "2098-05-10", paymentMethod: "NON_CASH", creditCardId: card.id, split: { nextMonthAmount: 1_000, nextSubcategoryId: "missing-template" } }), { statusCode: 404, message: "No se encontró la subcategoría del mes siguiente en la plantilla." });
    // Description edits keep a split without subcategory.
    await monthly.updateExpense({ monthId: may.id, expenseId: u1.id, sourceSubcategoryId: mayCompras, amount: 100_000, description: "U1 renombrada", occurredAt: "2098-05-10", paymentMethod: "NON_CASH", creditCardId: card.id });
    assert.equal((await prisma.cardPurchaseSplit.findUniqueOrThrow({ where: { movementId: u1.id } })).nextTemplateSubcategoryId, null);
    const mayView = await monthly.getMonth(may.id);
    assert.equal(mayView.availableMoney, 1_000_000 - 60_000 - 30_000 - 20_000);
    await monthly.closeMonth(may.id, { carryAmount: mayView.availableMoney, excludedAmount: 0 });

    const june = await monthly.openMonth({ year: 2098, month: 6 });
    monthIds.push(june.id);
    const juneSub = (templateId: string) => june.categories[0]!.subcategories.find((s) => s.templateSubcategoryId === templateId)!;
    assert.equal(june.pendingSplitsAmount, 70_000);
    assert.equal(june.availableMoney, mayView.availableMoney - 70_000);
    assert.deepEqual(june.pendingSplits!.map((s) => [s.description, s.amount, s.subcategory?.id ?? null]), [["U1 renombrada", 40_000, null], ["U2", 20_000, null], ["U3", 10_000, juneSub(hogar!.id).id]]);
    const disponible = june.availableMoney;
    const hogarAvailable = june.categories[0]!.subcategories.find((s) => s.id === juneSub(hogar!.id).id)!.available;

    // No subcategory maps: applied uncategorized (no 400), Disponible unchanged, no subcategory balance moves.
    const afterU1 = await monthly.applyCardPurchaseSplit({ monthId: june.id, splitId: u1.cardPurchaseSplit!.id });
    assert.equal(afterU1.availableMoney, disponible);
    assert.equal(afterU1.pendingSplitsAmount, 30_000);
    const resolutionOf = async (movementId: string) => prisma.movement.findUniqueOrThrow({ where: { id: (await prisma.cardPurchaseSplit.findUniqueOrThrow({ where: { movementId } })).resolutionMovementId! } });
    const e1 = await resolutionOf(u1.id);
    assert.deepEqual([e1.type, Number(e1.amount), e1.sourceSubcategoryId, e1.creditCardId, e1.monthId], [MovementType.EXPENSE, 40_000, null, null, june.id]);
    assert.equal((await prisma.cardPurchaseSplit.findUniqueOrThrow({ where: { movementId: u1.id } })).status, "APPLIED");

    // An explicit null wins over the mapped subcategory (U3 maps to Hogar).
    const afterU3 = await monthly.applyCardPurchaseSplit({ monthId: june.id, splitId: u3.cardPurchaseSplit!.id, subcategoryId: null });
    assert.equal(afterU3.availableMoney, disponible);
    assert.equal(afterU3.categories[0]!.subcategories.find((s) => s.id === juneSub(hogar!.id).id)!.available, hogarAvailable);
    assert.equal((await resolutionOf(u3.id)).sourceSubcategoryId, null);

    // An explicit subcategory outside the month is still refused and writes nothing.
    await assert.rejects(() => monthly.applyCardPurchaseSplit({ monthId: june.id, splitId: u2.cardPurchaseSplit!.id, subcategoryId: "missing" }), { statusCode: 404, message: "No se encontró la subcategoría en este mes." });
    assert.equal((await prisma.cardPurchaseSplit.findUniqueOrThrow({ where: { movementId: u2.id } })).status, "PENDING");
    const afterU2 = await monthly.applyCardPurchaseSplit({ monthId: june.id, splitId: u2.cardPurchaseSplit!.id });
    assert.equal(afterU2.availableMoney, disponible);
    assert.equal("pendingSplits" in afterU2, false);
    const ledger = await monthly.getMonthlyLedger({ monthId: june.id, includeSystemEvents: true });
    assert.equal(ledger.entries.reduce((sum, entry) => sum + entry.balanceEffects.availableMoney, 0), afterU2.availableMoney);
    assert.equal("pendingSplitsBlocker" in await monthly.getClosureReview(june.id), false);
  } finally {
    await prisma.cardPurchaseSplit.deleteMany({ where: { movement: { creditCardId: card.id } } });
    await prisma.movement.deleteMany({ where: { OR: [{ monthId: { in: monthIds } }, { creditCardId: card.id }] } });
    for (const id of [...monthIds].reverse()) await prisma.month.delete({ where: { id } });
    await prisma.creditCardStatement.deleteMany({ where: { creditCardId: card.id } });
    await prisma.creditCard.deleteMany({ where: { id: card.id } });
    await monthly.updateTemplate({ categories: [] });
  }
});
