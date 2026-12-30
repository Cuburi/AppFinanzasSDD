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
  cardPurchaseSplit: { nextMonthAmount: amount(40), nextTemplateSubcategoryId: "tpl-next", nextTemplateSubcategory: { id: "tpl-next", name: "Hogar" }, status: "PENDING" as const },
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

test("the expense history exposes the split: current part, next part, next subcategory and status", () => {
  const [item] = mapExpenseHistory(month, [purchase]).expenses;

  assert.equal(item.amount, 100);
  assert.deepEqual(item.split, { currentMonthAmount: 60, nextMonthAmount: 40, nextSubcategory: { id: "tpl-next", name: "Hogar" }, status: "PENDING" });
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

