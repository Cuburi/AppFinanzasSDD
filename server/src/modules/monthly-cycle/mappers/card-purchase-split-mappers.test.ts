import assert from "node:assert/strict";
import test from "node:test";

import { MonthStatus, MovementType, PaymentMethod, Prisma } from "../../../lib/prisma-client.js";
import type { MonthRecord } from "../shared/service-types.js";
import { mapExpenseHistory, mapMonth } from "./monthly-cycle-mappers.js";
import { mapBasicReport } from "./report-mappers.js";
import { mapMonthlyLedger } from "./ledger-mappers.js";

const amount = (value: number) => new Prisma.Decimal(value.toFixed(2));

const purchase = {
  id: "expense-1", type: MovementType.EXPENSE, amount: amount(100), occurredAt: new Date("2026-05-10T00:00:00.000Z"), description: "TV",
  paymentMethod: PaymentMethod.NON_CASH, sourceSubcategoryId: "sub-food", targetSubcategoryId: null, sourcePocketId: null, targetPocketId: null, creditCardId: "card-1",
  cardPurchaseSplit: { id: "split-hist-1", nextMonthAmount: amount(40), nextTemplateSubcategoryId: "tpl-next", nextTemplateSubcategory: { id: "tpl-next", name: "Hogar" }, status: "PENDING" as const },
};

const month: MonthRecord = {
  id: "month-1", year: 2026, month: 5, status: MonthStatus.ACTIVE, openedAt: new Date("2026-05-01T00:00:00.000Z"), closedAt: null,
  incomes: [{ id: "i", monthId: "month-1", sourceName: "Salary", amount: amount(1000), receivedAt: new Date("2026-05-01T00:00:00.000Z"), notes: null, createdAt: new Date(0), updatedAt: new Date(0) }],
  categories: [{ id: "cat", name: "Living", sortOrder: 0, templateCategoryId: null, subcategories: [{ id: "sub-food", name: "Food", plannedAmount: amount(300), defaultPocketId: null, templateSubcategoryId: null, sortOrder: 0 }] }],
  movements: [purchase],
};

test("the month view counts only the current part of a split purchase", () => {
  const view = mapMonth(month);

  assert.equal(view.availableMoney, 940);
  assert.equal(view.categories[0].subcategories[0].available, 240);
});

test("the expense history exposes the split: id, current part, next part, next subcategory and status", () => {
  const [item] = mapExpenseHistory(month, [purchase]).expenses;

  assert.equal(item.amount, 100);
  assert.deepEqual(item.split, { id: "split-hist-1", currentMonthAmount: 60, nextMonthAmount: 40, nextSubcategory: { id: "tpl-next", name: "Hogar" }, status: "PENDING" });
});

test("the expense history leaves purchases without a split unchanged", () => {
  const { cardPurchaseSplit: _split, ...plain } = purchase;
  const [item] = mapExpenseHistory(month, [plain]).expenses;

  assert.equal("split" in item, false);
  assert.equal(item.amount, 100);
});

test("the basic report spends only the current part of a split purchase", () => {
  const report = mapBasicReport(month);

  assert.equal(report.summary.totalSpentNonCash, 60);
  assert.equal(report.topSpendingSubcategories[0].amount, 60);
});

test("the ledger effects of a split purchase reconcile with the month Disponible", () => {
  const view = mapMonth(month);
  const entries = mapMonthlyLedger(month, true).entries;
  const entry = entries.find((e) => e.entryKey === "expense-1")!;

  assert.equal(entry.amount, 100);
  assert.equal(entry.balanceEffects.availableMoney, -60);
  assert.equal(entry.balanceEffects.subcategoryAvailable, -60);
  assert.equal(entries.reduce((sum, e) => sum + e.balanceEffects.availableMoney, 0), view.availableMoney);
});


const pendingSplit = {
  id: "split-1", movementId: "expense-prev", nextMonthAmount: amount(40), nextTemplateSubcategoryId: "tpl-food",
  movement: { description: "TV", amount: amount(100), occurredAt: new Date("2026-04-28T00:00:00.000Z"), creditCardId: "card-1", creditCard: { name: "Visa" } },
};
const nextMonth: MonthRecord = {
  ...month, id: "month-2", month: 6, movements: [],
  categories: [{ id: "cat", name: "Living", sortOrder: 0, templateCategoryId: null, subcategories: [{ id: "sub-food", name: "Food", plannedAmount: amount(300), defaultPocketId: null, templateSubcategoryId: "tpl-food", sortOrder: 0 }] }],
};

test("the month view lists pending parts of last month's purchases with the mapped subcategory and deducts them from Disponible", () => {
  const view = mapMonth({ ...nextMonth, pendingCardPurchaseSplits: [pendingSplit] });

  assert.equal(view.availableMoney, 960);
  assert.equal(view.pendingSplitsAmount, 40);
  assert.deepEqual(view.pendingSplits, [{
    id: "split-1", movementId: "expense-prev", description: "TV", purchaseAmount: 100, amount: 40, purchaseDate: "2026-04-28",
    creditCardId: "card-1", creditCardName: "Visa", subcategory: { id: "sub-food", name: "Food" },
  }]);
  assert.equal(view.categories[0].subcategories[0].available, 300);
});

test("a pending part without a matching month subcategory (template deleted or not mapped) shows a null subcategory", () => {
  for (const nextTemplateSubcategoryId of [null, "tpl-other"]) {
    const view = mapMonth({ ...nextMonth, pendingCardPurchaseSplits: [{ ...pendingSplit, nextTemplateSubcategoryId }] });
    assert.equal(view.pendingSplits?.[0].subcategory, null);
    assert.equal(view.pendingSplitsAmount, 40);
  }
});

test("a month without pending parts has the same view as before: no new fields and the same Disponible", () => {
  for (const pendingCardPurchaseSplits of [undefined, []]) {
    const view = mapMonth({ ...nextMonth, pendingCardPurchaseSplits });
    assert.equal("pendingSplits" in view, false);
    assert.equal("pendingSplitsAmount" in view, false);
    assert.equal(view.availableMoney, 1000);
  }
});

test("the ledger reports the pending amount so its effects reconcile with the Disponible shown", () => {
  const withPending = { ...nextMonth, pendingCardPurchaseSplits: [pendingSplit] };
  const ledger = mapMonthlyLedger(withPending, true);

  assert.equal(ledger.pendingSplitsAmount, 40);
  assert.equal(ledger.entries.reduce((sum, entry) => sum + entry.balanceEffects.availableMoney, 0) - (ledger.pendingSplitsAmount ?? 0), mapMonth(withPending).availableMoney);
  assert.equal("pendingSplitsAmount" in mapMonthlyLedger(nextMonth, true), false);
});

test("the expense history says where a purchase funded at registration got its money, and the month counts nothing of it (S11)", () => {
  const funded = (status: "POCKET" | "EXTERNAL") => ({
    ...purchase,
    cardPurchaseSplit: { id: "split-f", nextMonthAmount: amount(100), nextTemplateSubcategoryId: null, nextTemplateSubcategory: null, status, resolutionMovementId: status === "POCKET" ? "w-1" : null, resolutionMovement: status === "POCKET" ? { sourcePocket: { id: "pocket-1", name: "Viajes" } } : null },
  });
  const [pocket] = mapExpenseHistory({ ...month, movements: [funded("POCKET")] }, [funded("POCKET")]).expenses;
  const [external] = mapExpenseHistory({ ...month, movements: [funded("EXTERNAL")] }, [funded("EXTERNAL")]).expenses;

  assert.deepEqual(pocket.split, { id: "split-f", currentMonthAmount: 0, nextMonthAmount: 100, nextSubcategory: null, status: "POCKET", funding: { type: "POCKET", pocketId: "pocket-1", pocketName: "Viajes" } });
  assert.deepEqual(external.split, { id: "split-f", currentMonthAmount: 0, nextMonthAmount: 100, nextSubcategory: null, status: "EXTERNAL", funding: { type: "EXTERNAL" } });
  assert.equal(mapMonth({ ...month, movements: [funded("POCKET")] }).availableMoney, 1000);
  assert.equal(mapMonth({ ...month, movements: [funded("EXTERNAL")] }).categories[0].subcategories[0].available, 300);
});

test("a real split resolved from the next month shows no funding in the history", () => {
  const resolved = { ...purchase, cardPurchaseSplit: { ...purchase.cardPurchaseSplit, status: "POCKET" as const, resolutionMovement: { sourcePocket: { id: "pocket-1", name: "Viajes" } } } };
  const [item] = mapExpenseHistory({ ...month, movements: [resolved] }, [resolved]).expenses;

  assert.equal("funding" in item.split!, false);
});

test("the expense history and the ledger expose the card name of card expenses, also for inactive cards", () => {
  const card = { ...purchase, creditCard: { name: "Visa Bancolombia" } };
  const [item] = mapExpenseHistory(month, [card]).expenses;
  const entry = mapMonthlyLedger({ ...month, movements: [card] }, true).entries.find((e) => e.entryKey === "expense-1")!;

  assert.equal(item.creditCardName, "Visa Bancolombia");
  assert.equal(entry.metadata.creditCardName, "Visa Bancolombia");
});

test("expenses without a card get a null card name and keep every other field", () => {
  const { cardPurchaseSplit: _split, creditCardId: _card, ...plain } = purchase;
  const [item] = mapExpenseHistory(month, [{ ...plain, paymentMethod: PaymentMethod.CASH }]).expenses;
  const entry = mapMonthlyLedger({ ...month, movements: [{ ...plain, paymentMethod: PaymentMethod.CASH }] }, true).entries.find((e) => e.entryKey === "expense-1")!;

  assert.deepEqual(item, { id: "expense-1", occurredAt: "2026-05-10", paymentMethod: "CASH", amount: 100, description: "TV", creditCardId: null, creditCardName: null, category: { id: "cat", name: "Living" }, subcategory: { id: "sub-food", name: "Food" } });
  assert.deepEqual(entry.metadata, { description: "TV", paymentMethod: "CASH", isSystemEvent: false, creditCardName: null });
});
