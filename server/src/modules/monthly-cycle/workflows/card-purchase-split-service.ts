import type { MonthlyCyclePorts, LockedCardPurchaseSplit } from "../application/ports/monthly-cycle-ports.js";
import { decimalToNumber } from "../shared/money.js";
import { lockMutableMonthForMutation } from "../shared/month-queries.js";
import { CardPurchaseSplitRuleError } from "../shared/service-errors.js";
import type { MonthRecord } from "../shared/service-types.js";
import { createFundingOperations } from "./funding-service.js";

import { businessDateToPrisma, isBusinessDateInMonth } from "../../../shared/business-date.js";

type TransactionPorts = Omit<MonthlyCyclePorts, "transactionRunner">;

export const CARD_PURCHASE_SPLIT_NOT_FOUND_MESSAGE = "No se encontró la parte pendiente del mes siguiente.";
export const CARD_PURCHASE_SPLIT_NOT_IN_MONTH_MESSAGE = "Esa parte pendiente no pertenece a este mes.";
export const CARD_PURCHASE_SPLIT_NOT_PENDING_MESSAGE = "Esa parte del mes siguiente ya se resolvió.";
export const CARD_PURCHASE_SPLIT_SUBCATEGORY_REQUIRED_MESSAGE = "Elegí la subcategoría de este mes donde aplicar la parte.";

const resolutionDescription = (split: LockedCardPurchaseSplit) => `Parte del mes siguiente · ${split.movement.description ?? "compra con tarjeta"}`;

/** The month that carries a split is the calendar month after its purchase's month. */
const isMonthAfter = (purchaseMonth: { year: number; month: number } | null, month: { year: number; month: number }) =>
  purchaseMonth !== null && (purchaseMonth.month === 12 ? month.year === purchaseMonth.year + 1 && month.month === 1 : month.year === purchaseMonth.year && month.month === purchaseMonth.month + 1);

/** Applying (or paying from a pocket) dates the operation today when that day is inside the month, otherwise on the first day of the month. */
const applicationDay = (month: MonthRecord, today: string) =>
  isBusinessDateInMonth(today, month) ? today : `${String(month.year).padStart(4, "0")}-${String(month.month).padStart(2, "0")}-01`;

const lockPendingSplit = async (txPorts: TransactionPorts, splitId: string) => {
  const split = await txPorts.movements.lockCardPurchaseSplit(splitId);
  if (!split) throw new CardPurchaseSplitRuleError(404, CARD_PURCHASE_SPLIT_NOT_FOUND_MESSAGE);

  return split;
};

const assertPending = (split: LockedCardPurchaseSplit) => {
  if (split.status !== "PENDING") throw new CardPurchaseSplitRuleError(409, CARD_PURCHASE_SPLIT_NOT_PENDING_MESSAGE);
};

/**
 * Resolution of the pending part of a split card purchase, inside a transaction the caller already opened. Funding reuses
 * the funding service (an expense in the month, or a pocket withdrawal); the split row is locked and moves out of PENDING
 * together with the movement it created, so a part is never resolved twice.
 */
export const createCardPurchaseSplitOperations = (txPorts: TransactionPorts) => {
  const funding = createFundingOperations(txPorts);
  const amountOf = (split: LockedCardPurchaseSplit) => decimalToNumber(split.nextMonthAmount);

  const withdrawFromPocket = async (split: LockedCardPurchaseSplit, pocketId: string, paidAt: string) => {
    const { movementId } = await funding.fund({ source: { type: "POCKET", pocketId }, amount: amountOf(split), description: resolutionDescription(split), paidAt });
    await txPorts.movements.resolveCardPurchaseSplit({ splitId: split.id, status: "POCKET", resolutionMovementId: movementId, resolvedAt: businessDateToPrisma(paidAt) });
  };

  return {
    /** Records the part as an expense without card in the month (the month is locked first, then the split row). */
    async applyInMonth(input: { monthId: string; splitId: string; subcategoryId?: string; today: string }): Promise<void> {
      const month = await lockMutableMonthForMutation(txPorts.months, input.monthId);
      const split = await lockPendingSplit(txPorts, input.splitId);
      if (!isMonthAfter(split.movement.month, month)) throw new CardPurchaseSplitRuleError(404, CARD_PURCHASE_SPLIT_NOT_IN_MONTH_MESSAGE);
      assertPending(split);

      const mapped = split.nextTemplateSubcategoryId
        ? month.categories.flatMap((category) => category.subcategories).find((subcategory) => subcategory.templateSubcategoryId === split.nextTemplateSubcategoryId)
        : undefined;
      const subcategoryId = input.subcategoryId ?? mapped?.id;
      if (!subcategoryId) throw new CardPurchaseSplitRuleError(400, CARD_PURCHASE_SPLIT_SUBCATEGORY_REQUIRED_MESSAGE);

      const paidAt = applicationDay(month, input.today);
      const { movementId } = await funding.fund({ source: { type: "CURRENT_MONTH", subcategoryId }, amount: amountOf(split), description: resolutionDescription(split), paidAt });
      await txPorts.movements.resolveCardPurchaseSplit({ splitId: split.id, status: "APPLIED", resolutionMovementId: movementId, resolvedAt: businessDateToPrisma(paidAt) });
    },

    /** Withdraws the part from a pocket, from the month that carries it. */
    async payFromPocketInMonth(input: { monthId: string; splitId: string; pocketId: string; today: string }): Promise<void> {
      const month = await lockMutableMonthForMutation(txPorts.months, input.monthId);
      const split = await lockPendingSplit(txPorts, input.splitId);
      if (!isMonthAfter(split.movement.month, month)) throw new CardPurchaseSplitRuleError(404, CARD_PURCHASE_SPLIT_NOT_IN_MONTH_MESSAGE);
      assertPending(split);

      await withdrawFromPocket(split, input.pocketId, applicationDay(month, input.today));
    },

    /** Statement payment: the part comes from a pocket, whether or not the next month is open. */
    async resolveFromPocket(input: { splitId: string; pocketId: string; paidAt: string }): Promise<void> {
      const split = await lockPendingSplit(txPorts, input.splitId);
      assertPending(split);

      await withdrawFromPocket(split, input.pocketId, input.paidAt);
    },

    /** Statement payment: the part is paid with money outside the app, so no balance changes (S8). */
    async resolveExternal(input: { splitId: string; paidAt: string }): Promise<void> {
      const split = await lockPendingSplit(txPorts, input.splitId);
      assertPending(split);

      await txPorts.movements.resolveCardPurchaseSplit({ splitId: split.id, status: "EXTERNAL", resolutionMovementId: null, resolvedAt: businessDateToPrisma(input.paidAt) });
    },
  };
};

export type CardPurchaseSplitOperations = ReturnType<typeof createCardPurchaseSplitOperations>;
