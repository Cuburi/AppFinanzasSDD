import { DomainError } from "./service-errors.js";
import { decimal, decimalToNumber, roundMoney, type MonthlyCycleMoney } from "./money.js";

/** Status of the deferred part of a split card purchase. T1 only creates PENDING. */
export type CardPurchaseSplitStatusValue = "PENDING" | "APPLIED" | "POCKET" | "EXTERNAL";

/** What the purchase month needs from a split to count only its own part. */
export type CardPurchaseSplitAmount = {
  nextMonthAmount: MonthlyCycleMoney;
  status?: CardPurchaseSplitStatusValue;
};

/** Amount of an expense that belongs to its own month: the full amount minus the part deferred to the next month. */
export const currentMonthExpenseAmount = (movement: { amount: MonthlyCycleMoney; cardPurchaseSplit?: CardPurchaseSplitAmount | null }): number => {
  const amount = decimalToNumber(movement.amount);
  const split = movement.cardPurchaseSplit;

  return split ? roundMoney(amount - decimalToNumber(split.nextMonthAmount)) : amount;
};

export const CARD_PURCHASE_SPLIT_NOT_CARD_MESSAGE = "Solo las compras con tarjeta de crédito se pueden repartir entre este mes y el siguiente.";
export const CARD_PURCHASE_SPLIT_RESOLVED_MESSAGE = "La parte del mes siguiente ya se resolvió; no se puede cambiar el reparto.";

/**
 * Validates the split of a card purchase and returns what to store. Only non-cash purchases on a credit card can be split (S9),
 * and both the part for this month and the part for the next month must be greater than zero (S10).
 */
export const prepareCardPurchaseSplit = (
  expense: { amount: number; paymentMethod: string; creditCardId?: string | null },
  split: { nextMonthAmount: number; nextSubcategoryId: string },
): { nextMonthAmount: MonthlyCycleMoney; nextTemplateSubcategoryId: string } => {
  if (expense.paymentMethod !== "NON_CASH" || !expense.creditCardId) {
    throw new DomainError(400, CARD_PURCHASE_SPLIT_NOT_CARD_MESSAGE);
  }

  const nextMonthAmount = roundMoney(split.nextMonthAmount);
  if (!Number.isFinite(nextMonthAmount) || nextMonthAmount <= 0) {
    throw new DomainError(400, "La parte del mes siguiente debe ser mayor que cero.");
  }
  if (roundMoney(expense.amount - nextMonthAmount) <= 0) {
    throw new DomainError(400, "La parte de este mes debe ser mayor que cero: el monto del mes siguiente debe ser menor que el total de la compra.");
  }

  return { nextMonthAmount: decimal(nextMonthAmount), nextTemplateSubcategoryId: split.nextSubcategoryId };
};
