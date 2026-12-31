import { PaymentMethod } from "../application/monthly-cycle-types.js";

import { CARD_PURCHASE_FUNDING_EXCLUSIVE_MESSAGE } from "../shared/card-purchase-split.js";
import { readIsoDateString, readNonEmptyString, readOptionalString, readPositiveAmount } from "./shared-parsers.js";

/** Part of a single-installment card purchase deferred to the next month, with the template subcategory it will use. */
export type CardPurchaseSplitInput = {
  nextMonthAmount: number;
  /** Template subcategory of the next-month part; `null` = uncategorized (S3, L19). */
  nextSubcategoryId?: string | null;
};

/** Where a single-installment card purchase gets its money when it is not the month's (S11); exclusive with `split`. */
export type CardPurchaseFundingSourceInput = { type: "POCKET"; pocketId: string } | { type: "EXTERNAL" };

export type RecordExpenseInput = {
  monthId: string;
  sourceSubcategoryId: string | null;
  amount: number;
  description?: string | null;
  occurredAt: string;
  paymentMethod: PaymentMethod;
  creditCardId?: string | null;
  /** Omitted: no split on record; on update it keeps an existing pending split. null on update removes it. */
  split?: CardPurchaseSplitInput | null;
  /** Pocket or external funding chosen when registering the purchase; it cannot be sent on update. */
  fundingSource?: CardPurchaseFundingSourceInput;
};

export type UpdateExpenseInput = RecordExpenseInput & {
  expenseId: string;
};

export type DeleteExpenseInput = {
  monthId: string;
  expenseId: string;
};

export type ExpenseHistoryQueryInput = {
  monthId: string;
  from?: string;
  to?: string;
  paymentMethod?: PaymentMethod;
  subcategoryId?: string;
  creditCardId?: string;
  classification?: "UNCATEGORIZED";
};

const readPaymentMethod = (value: unknown): PaymentMethod => {
  if (value === PaymentMethod.CASH || value === PaymentMethod.NON_CASH) {
    return value;
  }

  throw new Error("El medio de pago debe ser CASH o NON_CASH.");
};

const readExpenseSubcategoryId = (value: unknown): string | null => {
  if (value === undefined || value === null) {
    return null;
  }

  return readNonEmptyString(value, "Subcategoría de origen");
};

const readSplit = (value: unknown): CardPurchaseSplitInput | null => {
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error("El reparto debe indicar la parte del mes siguiente y su subcategoría.");
  }

  const raw = value as { nextMonthAmount?: unknown; nextSubcategoryId?: unknown };

  return {
    nextMonthAmount: readPositiveAmount(raw.nextMonthAmount, "Parte del mes siguiente"),
    nextSubcategoryId: raw.nextSubcategoryId === undefined || raw.nextSubcategoryId === null ? null : readNonEmptyString(raw.nextSubcategoryId, "Subcategoría del mes siguiente"),
  };
};

const FUNDING_SOURCE_MESSAGE = "El origen del dinero debe ser un bolsillo (con su identificador) o externo.";

const readFundingSource = (value: unknown): CardPurchaseFundingSourceInput => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(FUNDING_SOURCE_MESSAGE);
  const raw = value as { type?: unknown; pocketId?: unknown };
  if (raw.type === "EXTERNAL") return { type: "EXTERNAL" };
  if (raw.type !== "POCKET" || typeof raw.pocketId !== "string" || raw.pocketId.trim() === "") throw new Error(FUNDING_SOURCE_MESSAGE);

  return { type: "POCKET", pocketId: raw.pocketId.trim() };
};

export const parseRecordExpenseInput = (monthId: string, payload: unknown): RecordExpenseInput => {
  if (!payload || typeof payload !== "object") {
    throw new Error("Se requieren los datos del gasto.");
  }

  const rawPayload = payload as { sourceSubcategoryId?: unknown; amount?: unknown; description?: unknown; occurredAt?: unknown; paymentMethod?: unknown; creditCardId?: unknown; split?: unknown; fundingSource?: unknown };

  if (rawPayload.fundingSource !== undefined && rawPayload.split !== undefined && rawPayload.split !== null) {
    throw new Error(CARD_PURCHASE_FUNDING_EXCLUSIVE_MESSAGE);
  }

  return {
    monthId: readNonEmptyString(monthId, "Identificador del mes"),
    sourceSubcategoryId: readExpenseSubcategoryId(rawPayload.sourceSubcategoryId),
    amount: readPositiveAmount(rawPayload.amount, "Monto del gasto"),
    description: readOptionalString(rawPayload.description),
    occurredAt: readIsoDateString(rawPayload.occurredAt, "Fecha del gasto"),
    paymentMethod: readPaymentMethod(rawPayload.paymentMethod),
    ...(rawPayload.creditCardId === undefined ? {} : { creditCardId: readOptionalString(rawPayload.creditCardId) }),
    ...(rawPayload.split === undefined ? {} : { split: readSplit(rawPayload.split) }),
    ...(rawPayload.fundingSource === undefined ? {} : { fundingSource: readFundingSource(rawPayload.fundingSource) }),
  };
};

export const parseUpdateExpenseInput = (monthId: string, expenseId: string, payload: unknown): UpdateExpenseInput => {
  const recordInput = parseRecordExpenseInput(monthId, payload);

  return {
    ...recordInput,
    expenseId: readNonEmptyString(expenseId, "Identificador del gasto"),
  };
};

export const parseDeleteExpenseInput = (monthId: string, expenseId: string): DeleteExpenseInput => ({
  monthId: readNonEmptyString(monthId, "Identificador del mes"),
  expenseId: readNonEmptyString(expenseId, "Identificador del gasto"),
});

export const parseExpenseHistoryQueryInput = (monthId: string, query: unknown): ExpenseHistoryQueryInput => {
  const rawQuery = query && typeof query === "object" ? (query as Record<string, unknown>) : {};
  const paymentMethod = rawQuery.paymentMethod === undefined ? undefined : readPaymentMethod(rawQuery.paymentMethod);

  return {
    monthId: readNonEmptyString(monthId, "Identificador del mes"),
    from: rawQuery.from === undefined ? undefined : readIsoDateString(rawQuery.from, "Fecha inicial"),
    to: rawQuery.to === undefined ? undefined : readIsoDateString(rawQuery.to, "Fecha final"),
    paymentMethod,
    subcategoryId: rawQuery.subcategoryId === undefined ? undefined : readNonEmptyString(rawQuery.subcategoryId, "Subcategoría"),
    classification: rawQuery.classification === undefined ? undefined : readUncategorizedClassification(rawQuery.classification),
    ...(rawQuery.creditCardId === undefined ? {} : { creditCardId: readNonEmptyString(rawQuery.creditCardId, "Tarjeta de crédito") }),
  };
};

const readUncategorizedClassification = (value: unknown): "UNCATEGORIZED" => {
  if (value === "UNCATEGORIZED") return value;
  throw new Error("La clasificación debe ser UNCATEGORIZED.");
};
