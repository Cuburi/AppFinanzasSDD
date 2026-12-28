import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { MonthStatus, MovementType, PaymentMethod, Prisma, PrismaClient } from "../../lib/prisma-client.js";
import { createMonthlyCycleModule } from "../monthly-cycle/monthly-cycle.module.js";
import { createCreditCardsModule } from "./credit-cards.module.js";

const prisma = new PrismaClient();
const OWNER = "single-user";
const TODAY = new Date("2097-07-20T12:00:00.000Z");
const PAID_AT = "2097-07-10";

// Locally these tests need a disposable schema; CI uses an ephemeral database.
const assertIsolatedDev = () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.port, "5433");
  assert.equal(url.pathname, "/appfinanzas_dev");
  const schema = url.searchParams.get("schema") ?? "";
  if (process.env.CI === "true" && schema === "public") return;
  assert.match(schema, /^credit_card_installment_payments_t1_[a-z0-9_]+$/);
};
const date = (day: string) => new Date(`${day}T00:00:00.000Z`);

// CI runs every PostgreSQL file against one shared database with a single active month allowed:
// close the 2097-07 fixture month so later files (e.g. guided closure) can open theirs.
test.after(async () => {
  await prisma.month.updateMany({ where: { year: 2097, month: 7, status: MonthStatus.ACTIVE }, data: { status: MonthStatus.CLOSED, closedAt: date("2097-07-31") } });
  await prisma.$disconnect();
});
const money = (value: number) => new Prisma.Decimal(value.toFixed(2));

const setup = async () => {
  assertIsolatedDev();
  const cards = createCreditCardsModule(prisma).service;
  const monthlyCycle = createMonthlyCycleModule({ db: prisma }).service;
  let month = await prisma.month.findFirst({ where: { year: 2097, month: 7 }, include: { categories: { include: { subcategories: true } } } });
  if (!month) {
    month = await prisma.month.create({
      data: {
        year: 2097,
        month: 7,
        status: MonthStatus.ACTIVE,
        incomes: { create: { sourceName: "Salary", amount: money(1_000_000), receivedAt: date("2097-07-01") } },
        categories: { create: { name: "Hogar", sortOrder: 0, subcategories: { create: [{ name: "Mercado", plannedAmount: money(400_000), sortOrder: 0 }] } } },
      },
      include: { categories: { include: { subcategories: true } } },
    });
  }
  const subcategoryId = month.categories[0]!.subcategories[0]!.id;
  const card = await cards.createCreditCard(OWNER, { issuer: "Visa", name: `Fixture ${randomUUID()}`, limit: null, closingDay: 15, dueDay: 12 });
  const pocket = await prisma.savingsPocket.create({ data: { name: `Pocket ${randomUUID()}` } });
  const fundPocket = (amount: number) => prisma.movement.create({ data: { type: MovementType.POCKET_DEPOSIT_EXTERNAL, amount: money(amount), occurredAt: date("2097-07-01"), targetPocketId: pocket.id, externalSourceLabel: "Test" } });
  const pocketBalance = async () => {
    const rows = await prisma.movement.findMany({ where: { OR: [{ targetPocketId: pocket.id }, { sourcePocketId: pocket.id }] } });
    return rows.reduce((total, row) => total + (row.targetPocketId === pocket.id ? 1 : -1) * Number(row.amount.toString()), 0);
  };
  const cardExpense = (amount: number, day = "2097-07-05") =>
    prisma.movement.create({ data: { type: MovementType.EXPENSE, paymentMethod: PaymentMethod.NON_CASH, amount: money(amount), occurredAt: date(day), monthId: month!.id, creditCardId: card.id, description: "Mercado tarjeta" } });
  const buy = (description: string, totalAmount: number, installmentCount: number, installmentsPaidBefore = 0) =>
    cards.registerInstallmentPurchase(OWNER, card.id, { description, totalAmount, installmentCount, purchaseDate: "2097-06-20", installmentsPaidBefore }, TODAY);
  const closedStatement = async () => (await cards.listCurrentStatementSummaries(OWNER, TODAY)).cards.find((summary) => summary.creditCardId === card.id)!;
  // Counts are scoped to this fixture's card and pocket (funding movements carry the card name), never global.
  const movementCount = () =>
    prisma.movement.count({ where: { OR: [{ creditCardId: card.id }, { targetPocketId: pocket.id }, { sourcePocketId: pocket.id }, { description: { contains: card.name } }] } });
  const snapshot = async () => ({
    movements: await movementCount(),
    available: (await monthlyCycle.getMonth(month!.id)).availableMoney,
    payments: await prisma.creditCardStatementPayment.count({ where: { statement: { creditCardId: card.id } } }),
    links: await prisma.creditCardStatementPaymentPurchase.count({ where: { payment: { statement: { creditCardId: card.id } } } }),
    paid: await prisma.creditCardInstallment.count({ where: { purchase: { creditCardId: card.id }, paidAt: { not: null } } }),
    pocket: await pocketBalance(),
  });
  return { cards, monthlyCycle, month, subcategoryId, card, pocket, fundPocket, pocketBalance, movementCount, cardExpense, buy, closedStatement, snapshot };
};

test("an item payment pays purchases and installments from each source and keeps the month honest", async () => {
  const { cards, monthlyCycle, month, subcategoryId, card, pocket, fundPocket, pocketBalance, movementCount, cardExpense, buy, closedStatement } = await setup();
  await fundPocket(500_000);
  const expense = await cardExpense(100_000);
  const phone = await buy("Celular", 900_000, 3);
  const fridge = await buy("Nevera", 400_000, 2);
  const washer = await buy("Lavadora", 200_000, 2);
  const summary = await closedStatement();
  const statement = summary.closedStatement;
  assert.deepEqual({ cutoff: statement.cutoffDate, amount: statement.amount, purchases: statement.purchases.map((p) => [p.id, p.paid]) }, { cutoff: "2097-07-15", amount: 700_000, purchases: [[expense.id, false]] });

  const availableBefore = (await monthlyCycle.getMonth(month.id)).availableMoney;
  const marketBefore = (await monthlyCycle.getMonth(month.id)).categories[0]!.subcategories[0]!.available;
  const movementsBefore = await movementCount();
  const pocketBefore = await pocketBalance();
  const idOf = (purchase: Awaited<ReturnType<typeof buy>>, number: number) => purchase.installments.find((installment) => installment.number === number)!.id;

  const paid = await cards.registerStatementItemPayment(
    OWNER,
    statement.id,
    {
      paidAt: PAID_AT,
      purchaseMovementIds: [expense.id],
      installments: [
        { installmentId: idOf(phone, 1), source: { type: "CURRENT_MONTH", subcategoryId } },
        { installmentId: idOf(fridge, 1), source: { type: "POCKET", pocketId: pocket.id } },
        { installmentId: idOf(washer, 1), source: { type: "EXTERNAL" } },
      ],
    },
    TODAY,
  );

  // Statement: everything paid, purchases flagged, payment of the single purchase stored once.
  assert.deepEqual({ amount: paid.amount, paidAmount: paid.paidAmount, remainingAmount: paid.remainingAmount, status: paid.status }, { amount: 700_000, paidAmount: 700_000, remainingAmount: 0, status: "PAID" });
  assert.deepEqual(paid.purchases.map((p) => [p.id, p.paid]), [[expense.id, true]]);
  assert.deepEqual(paid.installments.map((i) => i.paid), [true, true, true]);
  assert.deepEqual(paid.payments.map((payment) => [payment.amount, payment.paidAt]), [[100_000, PAID_AT]]);

  // Month source: one EXPENSE in the chosen subcategory, no credit card, availability down by exactly the installment.
  const funding = await prisma.movement.findMany({ where: { description: { startsWith: "Cuota" }, id: { not: expense.id }, OR: [{ description: { contains: card.name } }] }, orderBy: { description: "asc" } });
  assert.deepEqual(funding.map((movement) => [movement.type, movement.description, movement.amount.toString()]), [
    [MovementType.DEFICIT_COVER_FROM_POCKET, `Cuota 1/2 · Nevera · ${card.name}`, "200000"],
    [MovementType.EXPENSE, `Cuota 1/3 · Celular · ${card.name}`, "300000"],
  ]);
  const monthExpense = funding.find((movement) => movement.type === MovementType.EXPENSE)!;
  assert.deepEqual(
    { creditCardId: monthExpense.creditCardId, monthId: monthExpense.monthId, sourceSubcategoryId: monthExpense.sourceSubcategoryId, paymentMethod: monthExpense.paymentMethod, occurredAt: monthExpense.occurredAt.toISOString().slice(0, 10) },
    { creditCardId: null, monthId: month.id, sourceSubcategoryId: subcategoryId, paymentMethod: PaymentMethod.NON_CASH, occurredAt: PAID_AT },
  );
  const monthAfter = await monthlyCycle.getMonth(month.id);
  assert.equal(monthAfter.availableMoney, availableBefore - 300_000);
  assert.equal(monthAfter.categories[0]!.subcategories[0]!.available, marketBefore - 300_000);

  // Pocket source lowers the pocket; external adds no movement at all; two new movements in total.
  assert.equal(await pocketBalance(), pocketBefore - 200_000);
  assert.equal(await movementCount(), movementsBefore + 2);
  const rows = await prisma.creditCardInstallment.findMany({ where: { id: { in: [idOf(phone, 1), idOf(fridge, 1), idOf(washer, 1)] } }, orderBy: { amount: "desc" } });
  assert.deepEqual(rows.map((row) => [row.paymentSource, row.movementId !== null, row.paidAt?.toISOString().slice(0, 10)]), [
    ["CURRENT_MONTH", true, PAID_AT],
    ["POCKET", true, PAID_AT],
    ["EXTERNAL", false, PAID_AT],
  ]);

  // Card debt: only the later installments remain (Celular 2-3, Nevera 2, Lavadora 2).
  assert.deepEqual((await closedStatement()).debt, { totalDebt: 900_000, remainingInstallments: 4, paidInFull: true });
  assert.deepEqual((await cards.listInstallmentPurchases(OWNER, card.id)).purchases.map((p) => [p.description, p.paidCount, p.remainingAmount]), [["Celular", 1, 600_000], ["Nevera", 1, 200_000], ["Lavadora", 1, 100_000]]);

  // S13: a purchase with a payment made in the app is locked.
  await assert.rejects(() => cards.deleteInstallmentPurchase(OWNER, phone.id), { message: "La compra ya tiene cuotas pagadas en la app; no se puede editar ni borrar." });

  // Paying the same items again is refused and changes nothing.
  const before = { movements: await movementCount(), available: monthAfter.availableMoney };
  await assert.rejects(() => cards.registerStatementItemPayment(OWNER, statement.id, { paidAt: PAID_AT, purchaseMovementIds: [expense.id], installments: [] }, TODAY), { message: "La compra seleccionada ya está pagada." });
  await assert.rejects(
    () => cards.registerStatementItemPayment(OWNER, statement.id, { paidAt: PAID_AT, purchaseMovementIds: [], installments: [{ installmentId: idOf(phone, 1), source: { type: "CURRENT_MONTH", subcategoryId } }] }, TODAY),
    { message: "La cuota seleccionada ya está pagada." },
  );
  assert.deepEqual({ movements: await movementCount(), available: (await monthlyCycle.getMonth(month.id)).availableMoney }, before);
});

test("a failure in the middle of an item payment leaves nothing half-done and funding rules reach the caller", async () => {
  const { cards, monthlyCycle, month, subcategoryId, pocket, fundPocket, cardExpense, buy, closedStatement, snapshot } = await setup();
  await fundPocket(50_000);
  const expense = await cardExpense(80_000);
  const first = await buy("Primera", 600_000, 3);
  const second = await buy("Segunda", 400_000, 2);
  const statement = (await closedStatement()).closedStatement;
  const month1 = { installmentId: first.installments[0]!.id, source: { type: "CURRENT_MONTH" as const, subcategoryId } };
  const pocket2 = { installmentId: second.installments[0]!.id, source: { type: "POCKET" as const, pocketId: pocket.id } };
  const external2 = { installmentId: second.installments[0]!.id, source: { type: "EXTERNAL" as const } };
  const month1AndSecond = [month1, external2];
  const before = await snapshot();

  // The month expense is created first; the pocket then lacks funds (200.000 > 50.000): everything rolls back.
  await assert.rejects(
    () => cards.registerStatementItemPayment(OWNER, statement.id, { paidAt: PAID_AT, purchaseMovementIds: [expense.id], installments: [month1, pocket2] }, TODAY),
    { statusCode: 409, message: "Fondos insuficientes para este retiro del bolsillo." },
  );
  assert.deepEqual(await snapshot(), before);

  const rejected: Array<[string, Parameters<typeof cards.registerStatementItemPayment>[2], number, string]> = [
    ["date outside the month", { paidAt: "2097-06-28", purchaseMovementIds: [], installments: month1AndSecond }, 400, "La fecha del gasto debe estar dentro del mes vinculado."],
    ["unknown subcategory", { paidAt: PAID_AT, purchaseMovementIds: [], installments: [{ ...month1, source: { type: "CURRENT_MONTH", subcategoryId: "missing" } }, external2] }, 404, "No se encontró la subcategoría en este mes."],
    ["unknown pocket", { paidAt: PAID_AT, purchaseMovementIds: [], installments: [month1, { ...pocket2, source: { type: "POCKET", pocketId: "missing" } }] }, 404, "No se encontró Bolsillo de origen."],
  ];
  for (const [name, input, statusCode, message] of rejected) {
    await assert.rejects(() => cards.registerStatementItemPayment(OWNER, statement.id, input, TODAY), { statusCode, message }, name);
    assert.deepEqual(await snapshot(), before, name);
  }

  // Without a mutable active month the month source is refused; the closed month keeps its data.
  await prisma.month.update({ where: { id: month.id }, data: { status: MonthStatus.CLOSED, closedAt: date("2097-07-31") } });
  try {
    await assert.rejects(() => cards.registerStatementItemPayment(OWNER, statement.id, { paidAt: PAID_AT, purchaseMovementIds: [], installments: month1AndSecond }, TODAY), {
      statusCode: 409,
      message: "No hay un mes activo para registrar el pago de la cuota.",
    });
  } finally {
    await prisma.month.update({ where: { id: month.id }, data: { status: MonthStatus.ACTIVE, closedAt: null } });
  }
  assert.deepEqual(await snapshot(), before);
  assert.equal((await monthlyCycle.getMonth(month.id)).availableMoney, before.available);

  // A payment that fits afterwards still works: the failures did not leave locks or state behind.
  await cards.registerStatementItemPayment(OWNER, statement.id, { paidAt: PAID_AT, purchaseMovementIds: [expense.id], installments: month1AndSecond }, TODAY);
  assert.equal((await snapshot()).movements, before.movements + 1);
});

test("a payment missing an unpaid installment of the statement is refused with 409 and changes nothing; purchases alone are fine once installments are paid", async () => {
  const { cards, subcategoryId, cardExpense, buy, closedStatement, snapshot } = await setup();
  const first = await cardExpense(40_000);
  const second = await cardExpense(60_000, "2097-07-06");
  const phone = await buy("Celular", 600_000, 3);
  const fridge = await buy("Nevera", 400_000, 2);
  const statement = (await closedStatement()).closedStatement;
  const before = await snapshot();
  const message = "Las cuotas de este extracto se cobran completas: incluí todas las cuotas pendientes del corte.";
  const phone1 = { installmentId: phone.installments[0]!.id, source: { type: "CURRENT_MONTH" as const, subcategoryId } };
  const fridge1 = { installmentId: fridge.installments[0]!.id, source: { type: "EXTERNAL" as const } };

  for (const input of [
    { paidAt: PAID_AT, purchaseMovementIds: [first.id], installments: [] },
    { paidAt: PAID_AT, purchaseMovementIds: [first.id], installments: [phone1] },
    { paidAt: PAID_AT, purchaseMovementIds: [], installments: [fridge1] },
  ]) {
    await assert.rejects(() => cards.registerStatementItemPayment(OWNER, statement.id, input, TODAY), { statusCode: 409, message });
    assert.deepEqual(await snapshot(), before);
  }

  // Every installment plus only some purchases is accepted; afterwards the rest of the purchases can go alone.
  await cards.registerStatementItemPayment(OWNER, statement.id, { paidAt: PAID_AT, purchaseMovementIds: [first.id], installments: [phone1, fridge1] }, TODAY);
  const paid = await cards.registerStatementItemPayment(OWNER, statement.id, { paidAt: PAID_AT, purchaseMovementIds: [second.id], installments: [] }, TODAY);
  assert.deepEqual({ status: paid.status, remainingAmount: paid.remainingAmount }, { status: "PAID", remainingAmount: 0 });
});

test("paying off a purchase creates one movement for the whole remainder and cannot be repeated", async () => {
  const { cards, monthlyCycle, month, subcategoryId, card, pocket, fundPocket, pocketBalance, movementCount, buy } = await setup();
  await fundPocket(500_000);
  const purchase = await buy("Televisor", 1_000_000, 4, 1);
  const available = (await monthlyCycle.getMonth(month.id)).availableMoney;
  const movements = await movementCount();

  // Insufficient pocket funds: nothing changes.
  await assert.rejects(() => cards.payOffInstallmentPurchase(OWNER, purchase.id, { paidAt: PAID_AT, source: { type: "POCKET", pocketId: pocket.id } }, TODAY), { statusCode: 409, message: "Fondos insuficientes para este retiro del bolsillo." });
  assert.equal(await movementCount(), movements);
  assert.equal((await cards.listInstallmentPurchases(OWNER, card.id)).purchases[0]!.paidCount, 1);

  // Remainder 750.000 (3 installments of 250.000) from the month: one expense, shared by the three installments.
  const [first, second] = await Promise.allSettled([
    cards.payOffInstallmentPurchase(OWNER, purchase.id, { paidAt: PAID_AT, source: { type: "CURRENT_MONTH", subcategoryId } }, TODAY),
    cards.payOffInstallmentPurchase(OWNER, purchase.id, { paidAt: PAID_AT, source: { type: "CURRENT_MONTH", subcategoryId } }, TODAY),
  ]);
  const results = [first, second];
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(((results.find((result) => result.status === "rejected") as PromiseRejectedResult).reason as Error).message, "La compra no tiene cuotas pendientes por pagar.");
  const view = (results.find((result) => result.status === "fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<typeof cards.payOffInstallmentPurchase>>>).value;
  assert.deepEqual({ paidCount: view.paidCount, remainingCount: view.remainingCount, remainingAmount: view.remainingAmount }, { paidCount: 4, remainingCount: 0, remainingAmount: 0 });

  assert.equal(await movementCount(), movements + 1);
  const expense = await prisma.movement.findFirstOrThrow({ where: { description: `Saldo de compra · Televisor · ${card.name} (cuotas 2 a 4)` } });
  assert.deepEqual({ type: expense.type, amount: expense.amount.toString(), creditCardId: expense.creditCardId, sourceSubcategoryId: expense.sourceSubcategoryId }, { type: MovementType.EXPENSE, amount: "750000", creditCardId: null, sourceSubcategoryId: subcategoryId });
  assert.equal((await monthlyCycle.getMonth(month.id)).availableMoney, available - 750_000);
  const rows = await prisma.creditCardInstallment.findMany({ where: { purchaseId: purchase.id }, orderBy: { number: "asc" } });
  assert.deepEqual(rows.map((row) => [row.paymentSource, row.movementId === expense.id]), [[null, false], ["CURRENT_MONTH", true], ["CURRENT_MONTH", true], ["CURRENT_MONTH", true]]);

  // Pocket and external sources on other purchases.
  const pocketPurchase = await buy("Mesa", 300_000, 3);
  const pocketBefore = await pocketBalance();
  await cards.payOffInstallmentPurchase(OWNER, pocketPurchase.id, { paidAt: PAID_AT, source: { type: "POCKET", pocketId: pocket.id } }, TODAY);
  assert.equal(await pocketBalance(), pocketBefore - 300_000);
  const externalPurchase = await buy("Silla", 100_000, 2);
  const countBefore = await movementCount();
  await cards.payOffInstallmentPurchase(OWNER, externalPurchase.id, { paidAt: PAID_AT, source: { type: "EXTERNAL" } }, TODAY);
  assert.equal(await movementCount(), countBefore);
  await assert.rejects(() => cards.payOffInstallmentPurchase("another-owner", externalPurchase.id, { paidAt: PAID_AT, source: { type: "EXTERNAL" } }, TODAY), { message: "No se encontró la compra a cuotas." });
});

test("two concurrent payments of the same installment pay it once: one succeeds, the other gets the already-paid 409", async () => {
  const { cards, subcategoryId, card, movementCount, buy, closedStatement } = await setup();
  const purchase = await buy("Concurrente", 600_000, 3);
  const statement = (await closedStatement()).closedStatement;
  const installmentId = purchase.installments.find((installment) => installment.number === 1)!.id;
  const pay = () => cards.registerStatementItemPayment(OWNER, statement.id, { paidAt: PAID_AT, purchaseMovementIds: [], installments: [{ installmentId, source: { type: "CURRENT_MONTH", subcategoryId } }] }, TODAY);
  const movementsBefore = await movementCount();

  const results = await Promise.allSettled([pay(), pay()]);

  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  const rejection = results.find((result) => result.status === "rejected") as PromiseRejectedResult;
  assert.deepEqual({ statusCode: (rejection.reason as { statusCode?: number }).statusCode, message: (rejection.reason as Error).message }, { statusCode: 409, message: "La cuota seleccionada ya está pagada." });
  assert.equal(await movementCount(), movementsBefore + 1);
  const funding = await prisma.movement.findMany({ where: { description: `Cuota 1/3 · Concurrente · ${card.name}` } });
  assert.equal(funding.length, 1);
  const row = await prisma.creditCardInstallment.findUniqueOrThrow({ where: { id: installmentId } });
  assert.equal(row.movementId, funding[0]!.id);
});

test("the expense a statement payment covered and the expense that funded an installment cannot be deleted or have amount/date changed", async () => {
  const { cards, monthlyCycle, month, subcategoryId, card, cardExpense, movementCount, buy, closedStatement } = await setup();
  const expense = await cardExpense(60_000);
  const purchase = await buy("Protegida", 600_000, 3);
  const statement = (await closedStatement()).closedStatement;
  await cards.registerStatementItemPayment(
    OWNER,
    statement.id,
    { paidAt: PAID_AT, purchaseMovementIds: [expense.id], installments: [{ installmentId: purchase.installments[0]!.id, source: { type: "CURRENT_MONTH", subcategoryId } }] },
    TODAY,
  );
  const funding = await prisma.movement.findFirstOrThrow({ where: { description: `Cuota 1/3 · Protegida · ${card.name}` } });
  const before = await movementCount();
  const edit = (id: string, change: Record<string, unknown>) => monthlyCycle.updateExpense({ monthId: month.id, expenseId: id, sourceSubcategoryId: subcategoryId, amount: 60_000, occurredAt: "2097-07-05", paymentMethod: PaymentMethod.NON_CASH, ...change });

  await assert.rejects(() => monthlyCycle.deleteExpense(month.id, expense.id), { statusCode: 409, message: "Esta compra ya se pagó en un extracto de la tarjeta; no se puede borrar." });
  await assert.rejects(() => edit(expense.id, { amount: 70_000, creditCardId: card.id }), { statusCode: 409, message: "Esta compra ya se pagó en un extracto de la tarjeta; no se puede cambiar el monto, la fecha ni la tarjeta." });
  await assert.rejects(() => edit(expense.id, { occurredAt: "2097-07-06", creditCardId: card.id }), { statusCode: 409 });
  await monthlyCycle.updateExpense({ monthId: month.id, expenseId: expense.id, sourceSubcategoryId: null, description: "Renombrada", amount: 60_000, occurredAt: "2097-07-05", paymentMethod: PaymentMethod.NON_CASH, creditCardId: card.id });

  const fundingMessage = "Este movimiento pagó cuotas de una tarjeta de crédito; no se puede borrar ni cambiar el monto o la fecha.";
  await assert.rejects(() => monthlyCycle.deleteExpense(month.id, funding.id), { statusCode: 409, message: fundingMessage });
  await assert.rejects(() => edit(funding.id, { amount: 1 }), { statusCode: 409, message: fundingMessage });
  await assert.rejects(() => edit(funding.id, { amount: 300_000, occurredAt: "2097-07-11" }), { statusCode: 409, message: fundingMessage });
  await monthlyCycle.updateExpense({ monthId: month.id, expenseId: funding.id, sourceSubcategoryId: null, description: `Cuota 1/3 · Protegida · ${card.name} (editada)`, amount: 200_000, occurredAt: PAID_AT, paymentMethod: PaymentMethod.NON_CASH });

  assert.equal(await movementCount(), before);
  assert.equal((await prisma.creditCardInstallment.findUniqueOrThrow({ where: { id: purchase.installments[0]!.id } })).movementId, funding.id);
});
