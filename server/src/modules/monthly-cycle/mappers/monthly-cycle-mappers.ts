import { PaymentMethod } from "../application/monthly-cycle-types.js";

import type { CashSummaryView, ExpenseHistoryView, ExpenseSplitView, MonthView, PendingCardPurchaseSplitView, TemplateView } from "../dto/index.js";
import { calculateMonthBalances } from "../balance-calculator.js";
import { currentMonthExpenseAmount, isFundedAtRegistration } from "../shared/card-purchase-split.js";
import { calculateCashBalance } from "../shared/cash-ledger.js";
import { decimalToNumber } from "../shared/money.js";
import type { MonthRecord, TemplateCategoryRecord } from "../shared/service-types.js";

import { businessDateFromPrisma, todayInBogota } from "../../../shared/business-date.js";

export const mapTemplate = (categories: TemplateCategoryRecord[]): TemplateView => ({
  categories: categories.map((category) => ({
    id: category.id,
    name: category.name,
    sortOrder: category.sortOrder,
    subcategories: category.subcategories.map((subcategory) => ({
      id: subcategory.id,
      name: subcategory.name,
      plannedAmount: decimalToNumber(subcategory.plannedAmount),
      defaultPocketId: subcategory.defaultPocketId,
      active: subcategory.active,
      sortOrder: subcategory.sortOrder,
    })),
  })),
});

/** Pending parts with the month subcategory mapped through the template subcategory chosen at registration (S3). */
export const mapPendingSplits = (month: MonthRecord): PendingCardPurchaseSplitView[] =>
  (month.pendingCardPurchaseSplits ?? []).map((split) => {
    const subcategory = split.nextTemplateSubcategoryId
      ? month.categories.flatMap((category) => category.subcategories).find((candidate) => candidate.templateSubcategoryId === split.nextTemplateSubcategoryId)
      : undefined;

    return {
      id: split.id,
      movementId: split.movementId,
      description: split.movement.description,
      purchaseAmount: decimalToNumber(split.movement.amount),
      amount: decimalToNumber(split.nextMonthAmount),
      purchaseDate: businessDateFromPrisma(split.movement.occurredAt),
      creditCardId: split.movement.creditCardId,
      creditCardName: split.movement.creditCard?.name ?? null,
      subcategory: subcategory ? { id: subcategory.id, name: subcategory.name } : null,
    };
  });

export const mapMonth = (month: MonthRecord): MonthView => {
  const balances = calculateMonthBalances(month);
  const incomes = month.incomes ?? [];

  return {
    id: month.id,
    year: month.year,
    month: month.month,
    status: month.status,
    openedAt: month.openedAt.toISOString(),
    closedAt: month.closedAt ? month.closedAt.toISOString() : null,
    incomes: incomes.map((income) => ({
      id: income.id,
      monthId: income.monthId,
      sourceName: income.sourceName,
      amount: decimalToNumber(income.amount),
      receivedAt: businessDateFromPrisma(income.receivedAt),
      notes: income.notes,
      createdAt: income.createdAt.toISOString(),
      updatedAt: income.updatedAt.toISOString(),
    })),
    monthlyIncomeTotal: balances.monthlyIncomeTotal,
    availableMoney: balances.availableMoney,
    ...(balances.pendingSplitsAmount > 0 ? { pendingSplits: mapPendingSplits(month), pendingSplitsAmount: balances.pendingSplitsAmount } : {}),
    openingBalance: month.openingBalance ? decimalToNumber(month.openingBalance) : 0,
    openingSourceMonthId: month.openingSourceMonthId ?? null,
    closureAllocation: month.closureCarryAmount != null && month.closureExcludedAmount != null
      ? {
          availableMoney: Number((decimalToNumber(month.closureCarryAmount) + decimalToNumber(month.closureExcludedAmount) - decimalToNumber(month.closureShortfallAmount ?? 0)).toFixed(2)),
          carryAmount: decimalToNumber(month.closureCarryAmount),
          excludedAmount: decimalToNumber(month.closureExcludedAmount),
          shortfallAmount: decimalToNumber(month.closureShortfallAmount ?? 0),
        }
      : null,
    cashBalance: calculateCashBalance(month.movements),
    categories: month.categories.map((category) => ({
      id: category.id,
      name: category.name,
      sortOrder: category.sortOrder,
      templateCategoryId: category.templateCategoryId,
      subcategories: category.subcategories.map((subcategory) => ({
        id: subcategory.id,
        name: subcategory.name,
        plannedAmount: decimalToNumber(subcategory.plannedAmount),
        available: balances.subcategoryBalances.get(subcategory.id) ?? decimalToNumber(subcategory.plannedAmount),
        defaultPocketId: subcategory.defaultPocketId,
        templateSubcategoryId: subcategory.templateSubcategoryId,
        sortOrder: subcategory.sortOrder,
      })),
    })),
  };
};

type MovementHistoryRecord = MonthRecord["movements"][number];

const mapExpenseSplit = (movement: MovementHistoryRecord): { split?: ExpenseSplitView } => {
  const split = movement.cardPurchaseSplit;
  if (!split) return {};

  return {
    split: {
      id: split.id,
      currentMonthAmount: currentMonthExpenseAmount(movement),
      nextMonthAmount: decimalToNumber(split.nextMonthAmount),
      nextSubcategory: split.nextTemplateSubcategory ? { id: split.nextTemplateSubcategory.id, name: split.nextTemplateSubcategory.name } : null,
      status: split.status,
      ...(isFundedAtRegistration(movement)
        ? { funding: split.status === "POCKET" ? { type: "POCKET" as const, pocketId: split.resolutionMovement?.sourcePocket?.id ?? null, pocketName: split.resolutionMovement?.sourcePocket?.name ?? null } : { type: "EXTERNAL" as const } }
        : {}),
    },
  };
};

const findSubcategoryContext = (month: MonthRecord, subcategoryId: string) => {
  for (const category of month.categories) {
    const subcategory = category.subcategories.find((candidate) => candidate.id === subcategoryId);
    if (subcategory) {
      return {
        category: { id: category.id, name: category.name },
        subcategory: { id: subcategory.id, name: subcategory.name },
      };
    }
  }

  return null;
};

export const mapExpenseHistory = (month: MonthRecord, movements: MovementHistoryRecord[]): ExpenseHistoryView => ({
  expenses: movements.map((movement) => {
    if (!movement.sourceSubcategoryId) {
      return {
        id: movement.id ?? "",
        occurredAt: movement.occurredAt ? businessDateFromPrisma(movement.occurredAt) : todayInBogota(month.openedAt),
        paymentMethod: movement.paymentMethod ?? PaymentMethod.NON_CASH,
        amount: decimalToNumber(movement.amount),
        description: movement.description ?? null,
        creditCardId: movement.creditCardId ?? null,
        creditCardName: movement.creditCard?.name ?? null,
        category: null,
        subcategory: null,
        ...mapExpenseSplit(movement),
      };
    }

    const sourceSubcategoryId = movement.sourceSubcategoryId;
    const context = findSubcategoryContext(month, sourceSubcategoryId);

    if (!context) {
      throw new Error("No se encontró la subcategoría de origen del gasto en la copia del mes.");
    }

    return {
      id: movement.id ?? "",
      occurredAt: movement.occurredAt ? businessDateFromPrisma(movement.occurredAt) : todayInBogota(month.openedAt),
      paymentMethod: movement.paymentMethod ?? PaymentMethod.NON_CASH,
      amount: decimalToNumber(movement.amount),
      description: movement.description ?? null,
      creditCardId: movement.creditCardId ?? null,
      creditCardName: movement.creditCard?.name ?? null,
      category: context.category,
      subcategory: context.subcategory,
      ...mapExpenseSplit(movement),
    };
  }),
});

export const mapCashSummary = (month: MonthRecord, movements: MovementHistoryRecord[]): CashSummaryView => ({
  monthId: month.id,
  cashBalance: calculateCashBalance(month.movements),
  events: movements.map((movement) => ({
    id: movement.id ?? "",
    type: movement.type,
    amount: decimalToNumber(movement.amount),
    occurredAt: movement.occurredAt ? businessDateFromPrisma(movement.occurredAt) : todayInBogota(month.openedAt),
    description: movement.description ?? null,
  })),
});
