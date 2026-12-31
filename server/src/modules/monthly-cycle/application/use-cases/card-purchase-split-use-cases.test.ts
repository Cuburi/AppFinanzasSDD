import assert from "node:assert/strict";
import test from "node:test";

import { MonthStatus, MovementType, Prisma } from "../../../../lib/prisma-client.js";
import { createCardPurchaseSplitOperations } from "../../workflows/card-purchase-split-service.js";
import { createCardPurchaseSplitUseCases, CARD_PURCHASE_SPLIT_USE_CASE_NAMES } from "./card-purchase-split-use-cases.js";
import type { MonthlyCyclePorts } from "../ports/monthly-cycle-ports.js";

const amount = (value: number) => new Prisma.Decimal(value.toFixed(2));

const juneMonth = (overrides: Record<string, unknown> = {}) => ({
  id: "month-6", year: 2026, month: 6, status: MonthStatus.ACTIVE, openedAt: new Date("2026-06-01T00:00:00.000Z"), closedAt: null, incomes: [], movements: [],
  categories: [{ id: "cat", name: "Living", sortOrder: 0, templateCategoryId: null, subcategories: [
    { id: "sub-home", name: "Hogar", plannedAmount: amount(300), defaultPocketId: null, templateSubcategoryId: "tpl-home", sortOrder: 0 },
    { id: "sub-fun", name: "Ocio", plannedAmount: amount(100), defaultPocketId: null, templateSubcategoryId: "tpl-fun", sortOrder: 1 },
  ] }],
  ...overrides,
});

const lockedSplit = (overrides: Record<string, unknown> = {}) => ({
  id: "split-1", status: "PENDING" as const, nextMonthAmount: amount(40), nextTemplateSubcategoryId: "tpl-home",
  movement: { id: "expense-prev", description: "TV", amount: amount(100), occurredAt: new Date("2026-05-28T00:00:00.000Z"), monthId: "month-5", creditCardId: "card-1", month: { year: 2026, month: 5 } },
  ...overrides,
});

const createFixture = (options: { month?: ReturnType<typeof juneMonth>; split?: ReturnType<typeof lockedSplit> | null; now?: string; pocketBalance?: number } = {}) => {
  const calls: Array<[string, ...unknown[]]> = [];
  const month = options.month ?? juneMonth();
  const split = options.split === undefined ? lockedSplit() : options.split;
  const txPorts = {
    months: {
      async findActive() { calls.push(["months.findActive"]); return month; },
      async lockForMutation(monthId: string) { calls.push(["months.lockForMutation", monthId]); return month; },
      async findById(monthId: string) { calls.push(["months.findById", monthId]); return month; },
    },
    movements: {
      async lockCardPurchaseSplit(splitId: string) { calls.push(["movements.lockCardPurchaseSplit", splitId]); return split; },
      async resolveCardPurchaseSplit(input: unknown) { calls.push(["movements.resolveCardPurchaseSplit", input]); },
      async create(input: unknown) { calls.push(["movements.create", input]); },
    },
    pockets: {
      async ensureStrictPocketIsActive(pocketId: string) { calls.push(["pockets.ensureStrictPocketIsActive", pocketId]); },
      async getBalance() { return options.pocketBalance ?? 500; },
    },
    creditCards: { async ensureCreditCardIsActive() { throw new Error("a resolution expense carries no card"); } },
  };
  const ports = {
    transactionRunner: {
      async run<T>(work: (ports: unknown) => Promise<T>) { calls.push(["run"]); return work(txPorts); },
      async runSerializable<T>(work: (ports: unknown) => Promise<T>) { calls.push(["runSerializable"]); return work(txPorts); },
    },
  } as unknown as MonthlyCyclePorts;
  const useCases = createCardPurchaseSplitUseCases(ports, () => new Date(`${options.now ?? "2026-06-10"}T15:00:00.000Z`));
  const writes = () => calls.filter(([name]) => name === "movements.create" || name === "movements.resolveCardPurchaseSplit");
  return { calls, useCases, txPorts, writes, ports };
};

const created = (calls: Array<[string, ...unknown[]]>) => calls.find(([name]) => name === "movements.create")?.[1] as Record<string, any>;
const resolved = (calls: Array<[string, ...unknown[]]>) => calls.find(([name]) => name === "movements.resolveCardPurchaseSplit")?.[1] as Record<string, any>;
const rejects = (run: () => Promise<unknown>, statusCode: number, message?: string) =>
  assert.rejects(run, (error: Error & { statusCode?: number }) => error.statusCode === statusCode && (message === undefined || error.message === message));

test("the split use cases expose only apply and pay-from-pocket", () => {
  assert.deepEqual(CARD_PURCHASE_SPLIT_USE_CASE_NAMES, ["applyCardPurchaseSplit", "payCardPurchaseSplitFromPocket"]);
});

test("apply records an expense without card in the mapped month subcategory, dated today, and marks the split APPLIED", async () => {
  const { calls, useCases } = createFixture();

  const view = await useCases.applyCardPurchaseSplit({ monthId: "month-6", splitId: "split-1" });

  const expense = created(calls);
  assert.equal(expense.type, MovementType.EXPENSE);
  assert.equal(expense.amount.toString(), "40");
  assert.equal(expense.sourceSubcategoryId, "sub-home");
  assert.equal(expense.monthId, "month-6");
  assert.equal(expense.paymentMethod, "NON_CASH");
  assert.equal(expense.creditCardId, null);
  assert.equal(expense.description, "Parte del mes siguiente · TV");
  assert.equal(expense.occurredAt.toISOString(), "2026-06-10T00:00:00.000Z");
  assert.deepEqual(resolved(calls), { splitId: "split-1", status: "APPLIED", resolutionMovementId: expense.id, resolvedAt: new Date("2026-06-10T00:00:00.000Z") });
  assert.equal(view.id, "month-6");
});

test("apply takes the chosen subcategory over the mapped one (S3, S6)", async () => {
  const { calls, useCases } = createFixture();

  await useCases.applyCardPurchaseSplit({ monthId: "month-6", splitId: "split-1", subcategoryId: "sub-fun" });

  assert.equal(created(calls).sourceSubcategoryId, "sub-fun");
});

test("apply is uncategorized when no subcategory maps (template removed, not in the month or none chosen) (S3, L19)", async () => {
  for (const nextTemplateSubcategoryId of [null, "tpl-unknown"]) {
    const { calls, useCases } = createFixture({ split: lockedSplit({ nextTemplateSubcategoryId }) });
    await useCases.applyCardPurchaseSplit({ monthId: "month-6", splitId: "split-1" });
    assert.equal(created(calls).sourceSubcategoryId, null);
    assert.equal(resolved(calls).status, "APPLIED");
  }
});

test("apply with an explicit null subcategory is uncategorized even when one maps (S3, L19)", async () => {
  const { calls, useCases } = createFixture();
  await useCases.applyCardPurchaseSplit({ monthId: "month-6", splitId: "split-1", subcategoryId: null });
  assert.equal(created(calls).sourceSubcategoryId, null);
  assert.equal(created(calls).amount.toString(), "40");
  assert.equal(resolved(calls).status, "APPLIED");
});

test("apply rejects an explicit subcategory that is not in the month and writes nothing", async () => {
  const { useCases, writes } = createFixture();
  await rejects(() => useCases.applyCardPurchaseSplit({ monthId: "month-6", splitId: "split-1", subcategoryId: "sub-elsewhere" }), 404, "No se encontró la subcategoría en este mes.");
  assert.deepEqual(writes(), []);
});

test("apply dates the expense today when inside the month, otherwise on the first day of the month", async () => {
  for (const [now, expected] of [["2026-06-30", "2026-06-30"], ["2026-06-01", "2026-06-01"], ["2026-05-20", "2026-06-01"], ["2026-07-02", "2026-06-01"]] as const) {
    const { calls, useCases } = createFixture({ now });
    await useCases.applyCardPurchaseSplit({ monthId: "month-6", splitId: "split-1" });
    assert.equal(created(calls).occurredAt.toISOString(), `${expected}T00:00:00.000Z`, now);
    assert.equal(resolved(calls).resolvedAt.toISOString(), `${expected}T00:00:00.000Z`, now);
  }
});

test("resolving refuses a split that is unknown (404), of another month (404), not pending (409) or in a closed month (409), writing nothing", async () => {
  const cases: Array<[string, Parameters<typeof createFixture>[0], number, string?]> = [
    ["unknown", { split: null }, 404, "No se encontró la parte pendiente del mes siguiente."],
    ["other month", { split: lockedSplit({ movement: { ...lockedSplit().movement, month: { year: 2026, month: 4 } } }) }, 404, "Esa parte pendiente no pertenece a este mes."],
    ["january vs december", { month: juneMonth({ year: 2027, month: 1 }), split: lockedSplit({ movement: { ...lockedSplit().movement, month: { year: 2026, month: 11 } } }) }, 404],
    ["applied", { split: lockedSplit({ status: "APPLIED" }) }, 409, "Esa parte del mes siguiente ya se resolvió."],
    ["pocket", { split: lockedSplit({ status: "POCKET" }) }, 409],
    ["external", { split: lockedSplit({ status: "EXTERNAL" }) }, 409],
  ];
  for (const [name, options, status, message] of cases) {
    const { useCases, writes } = createFixture(options);
    await rejects(() => useCases.applyCardPurchaseSplit({ monthId: "month-6", splitId: "split-1" }), status, message);
    await rejects(() => useCases.payCardPurchaseSplitFromPocket({ monthId: "month-6", splitId: "split-1", pocketId: "pocket-1" }), status, message);
    assert.deepEqual(writes(), [], name);
  }

  const closed = createFixture({ month: juneMonth({ status: MonthStatus.CLOSED }) });
  await rejects(() => closed.useCases.applyCardPurchaseSplit({ monthId: "month-6", splitId: "split-1" }), 409, "Los meses cerrados no se pueden modificar.");
  assert.deepEqual(closed.writes(), []);
});

test("resolving december's purchase in january works across the year boundary", async () => {
  const { calls, useCases } = createFixture({ month: juneMonth({ year: 2027, month: 1 }), now: "2027-01-05", split: lockedSplit({ movement: { ...lockedSplit().movement, month: { year: 2026, month: 12 } } }) });

  await useCases.applyCardPurchaseSplit({ monthId: "month-6", splitId: "split-1" });

  assert.equal(created(calls).occurredAt.toISOString(), "2027-01-05T00:00:00.000Z");
});

test("the month is locked before the split row, inside one serializable transaction", async () => {
  const { calls, useCases } = createFixture();

  await useCases.applyCardPurchaseSplit({ monthId: "month-6", splitId: "split-1" });

  const names = calls.map(([name]) => name);
  assert.equal(names[0], "runSerializable");
  assert.ok(names.indexOf("months.lockForMutation") < names.indexOf("movements.lockCardPurchaseSplit"));
  assert.ok(names.indexOf("movements.lockCardPurchaseSplit") < names.indexOf("movements.create"));
  assert.ok(names.indexOf("movements.create") < names.indexOf("movements.resolveCardPurchaseSplit"));
});

test("pay from pocket withdraws the amount from the pocket and marks the split POCKET", async () => {
  const { calls, useCases } = createFixture();

  await useCases.payCardPurchaseSplitFromPocket({ monthId: "month-6", splitId: "split-1", pocketId: "pocket-1" });

  const withdrawal = created(calls);
  assert.equal(withdrawal.type, MovementType.DEFICIT_COVER_FROM_POCKET);
  assert.equal(withdrawal.amount.toString(), "40");
  assert.equal(withdrawal.sourcePocketId, "pocket-1");
  assert.equal(withdrawal.description, "Parte del mes siguiente · TV");
  assert.deepEqual(resolved(calls), { splitId: "split-1", status: "POCKET", resolutionMovementId: withdrawal.id, resolvedAt: new Date("2026-06-10T00:00:00.000Z") });
});

test("pay from pocket keeps the funding errors (insufficient funds) and leaves the split pending", async () => {
  const { calls, useCases, writes } = createFixture({ pocketBalance: 10 });

  await rejects(() => useCases.payCardPurchaseSplitFromPocket({ monthId: "month-6", splitId: "split-1", pocketId: "pocket-1" }), 409, "Fondos insuficientes para este retiro del bolsillo.");

  assert.deepEqual(writes(), []);
  assert.equal(calls.some(([name]) => name === "movements.resolveCardPurchaseSplit"), false);
});

test("the operations used by statement payments resolve from a pocket or as external without a month", async () => {
  const pocket = createFixture();
  await createCardPurchaseSplitOperations(pocket.txPorts as never).resolveFromPocket({ splitId: "split-1", pocketId: "pocket-1", paidAt: "2026-06-03" });
  assert.equal(created(pocket.calls).sourcePocketId, "pocket-1");
  assert.deepEqual(resolved(pocket.calls), { splitId: "split-1", status: "POCKET", resolutionMovementId: created(pocket.calls).id, resolvedAt: new Date("2026-06-03T00:00:00.000Z") });
  assert.equal(pocket.calls.some(([name]) => name === "months.lockForMutation"), false);

  const external = createFixture();
  await createCardPurchaseSplitOperations(external.txPorts as never).resolveExternal({ splitId: "split-1", paidAt: "2026-06-03" });
  assert.equal(external.calls.some(([name]) => name === "movements.create"), false);
  assert.deepEqual(resolved(external.calls), { splitId: "split-1", status: "EXTERNAL", resolutionMovementId: null, resolvedAt: new Date("2026-06-03T00:00:00.000Z") });

  const gone = createFixture({ split: lockedSplit({ status: "EXTERNAL" }) });
  await rejects(() => createCardPurchaseSplitOperations(gone.txPorts as never).resolveExternal({ splitId: "split-1", paidAt: "2026-06-03" }), 409, "Esa parte del mes siguiente ya se resolvió.");
  assert.deepEqual(gone.writes(), []);
});
