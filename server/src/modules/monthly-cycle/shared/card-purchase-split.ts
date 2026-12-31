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
  split: { nextMonthAmount: number; nextSubcategoryId?: string | null },
): { nextMonthAmount: MonthlyCycleMoney; nextTemplateSubcategoryId: string | null } => {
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

  return { nextMonthAmount: decimal(nextMonthAmount), nextTemplateSubcategoryId: split.nextSubcategoryId ?? null };
};

/** Closing the month that carries pending parts of last month's split purchases is refused (S6). */
export const CARD_PURCHASE_SPLIT_PENDING_CLOSURE_MESSAGE = "Tenés partes de compras con tarjeta pendientes de este mes; aplicalas o pagalas desde un bolsillo antes de cerrar.";
/** Once resolved, the purchase keeps its resolution: description and subcategory stay editable (S7). */
export const CARD_PURCHASE_SPLIT_LOCKED_EDIT_MESSAGE = "La parte del mes siguiente ya se resolvió; no se puede cambiar el monto, la fecha ni la tarjeta.";
export const CARD_PURCHASE_SPLIT_LOCKED_DELETE_MESSAGE = "La parte del mes siguiente ya se resolvió; no se puede borrar la compra.";
/** The statement that contains the purchase already has a payment, so the split can no longer be created, changed or removed. */
export const CARD_PURCHASE_SPLIT_STATEMENT_PAID_MESSAGE = "El extracto de esta compra ya tiene pagos; no se puede cambiar el reparto entre meses.";
/** The expense or pocket withdrawal that resolved a split cannot be deleted or have its amount, date or card changed. */
export const CARD_PURCHASE_SPLIT_RESOLUTION_LOCKED_MESSAGE = "Este movimiento resolvió la parte del mes siguiente de una compra con tarjeta; no se puede borrar ni cambiar el monto, la fecha o la tarjeta.";

/** Where the money of a single-installment card purchase comes from when it is not the month (S11): a pocket or money outside the app. */
export type CardPurchaseFundingSource = { type: "POCKET"; pocketId: string } | { type: "EXTERNAL" };

export const CARD_PURCHASE_FUNDING_EXCLUSIVE_MESSAGE = "Elegí un solo origen: repartir entre meses o bolsillo/externo, no ambos.";
export const CARD_PURCHASE_FUNDING_NOT_CARD_MESSAGE = "El origen del dinero (bolsillo o externo) solo se puede elegir en compras con tarjeta de crédito.";
/** A funded purchase fixes its money at registration: only description and subcategory change afterwards. */
export const CARD_PURCHASE_FUNDING_LOCKED_MESSAGE = "El origen del dinero se elige al registrar la compra: no se puede cambiar el monto, la fecha, la tarjeta ni el origen. Borrala y volvé a registrarla.";
export const CARD_PURCHASE_FUNDING_STATEMENT_PAID_MESSAGE = "El extracto de esta compra ya tiene pagos; no se puede borrar la compra.";

/** Validates that a purchase can carry a funding source: only non-cash purchases on a credit card (S9). */
export const assertCardPurchaseCanBeFunded = (expense: { paymentMethod: string; creditCardId?: string | null }): void => {
  if (expense.paymentMethod !== "NON_CASH" || !expense.creditCardId) throw new DomainError(400, CARD_PURCHASE_FUNDING_NOT_CARD_MESSAGE);
};

/**
 * A purchase funded at registration is a split record that was born resolved with the whole amount deferred: POCKET (with the
 * withdrawal as resolution) or EXTERNAL. A real split always keeps a part for this month (S10), so its deferred amount is
 * strictly smaller than the purchase; that is what tells the two apart without extra stored data.
 */
export const isFundedAtRegistration = (movement: { amount: MonthlyCycleMoney; cardPurchaseSplit?: { nextMonthAmount: MonthlyCycleMoney; status?: CardPurchaseSplitStatusValue } | null }): boolean => {
  const split = movement.cardPurchaseSplit;
  if (!split || (split.status !== "POCKET" && split.status !== "EXTERNAL")) return false;

  return roundMoney(decimalToNumber(movement.amount) - decimalToNumber(split.nextMonthAmount)) === 0;
};
