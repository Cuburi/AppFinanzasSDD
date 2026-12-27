import { parseBusinessDate } from "../../../shared/business-date.js";
import type { CreateCreditCardInput, CreditCardListFilter, InstallmentPurchaseInput, RegisterStatementPaymentInput, UpdateCreditCardInput } from "../shared/types.js";

const toNumber = (value: unknown): number => {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  throw new Error("Se esperaba un número válido.");
};

const readText = (value: unknown, label: string): string => {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${label}: valor obligatorio.`);
  return value.trim();
};

const readOptionalLimit = (value: unknown): number | null => {
  if (value === undefined || value === null || value === "") return null;
  const limit = toNumber(value);
  if (!Number.isFinite(limit) || limit <= 0) throw new Error("El cupo de la tarjeta de crédito debe ser mayor que cero.");
  return limit;
};

const readDay = (value: unknown, label: string) => {
  const day = toNumber(value);
  if (!Number.isInteger(day) || day < 1 || day > 31) throw new Error(`${label} debe estar entre 1 y 31.`);
  return day;
};

const readOptionalBoolean = (value: unknown): boolean | undefined => {
  if (value === undefined) return undefined;
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error("El indicador de tarjeta de crédito activa debe ser un booleano.");
};

export const parseCreditCardListFilter = (value: unknown): CreditCardListFilter => {
  if (value === "all") return { active: "all" };
  if (value === "false" || value === false) return { active: false };
  return { active: true };
};

export const parseCreateCreditCardInput = (payload: unknown): CreateCreditCardInput => {
  if (!payload || typeof payload !== "object") throw new Error("Se requieren los datos de la tarjeta de crédito.");
  const raw = payload as { issuer?: unknown; name?: unknown; limit?: unknown; closingDay?: unknown; dueDay?: unknown };
  return {
    issuer: readText(raw.issuer, "Emisor de la tarjeta de crédito"),
    name: readText(raw.name, "Nombre de la tarjeta de crédito"),
    limit: readOptionalLimit(raw.limit),
    closingDay: readDay(raw.closingDay, "Día de corte de la tarjeta de crédito"),
    dueDay: readDay(raw.dueDay, "Día de pago de la tarjeta de crédito"),
  };
};

export const parseUpdateCreditCardInput = (payload: unknown): UpdateCreditCardInput => {
  if (!payload || typeof payload !== "object") throw new Error("Se requieren los datos para actualizar la tarjeta de crédito.");
  const raw = payload as { issuer?: unknown; name?: unknown; limit?: unknown; closingDay?: unknown; dueDay?: unknown; active?: unknown };
  const input: UpdateCreditCardInput = {};
  if (raw.issuer !== undefined) input.issuer = readText(raw.issuer, "Emisor de la tarjeta de crédito");
  if (raw.name !== undefined) input.name = readText(raw.name, "Nombre de la tarjeta de crédito");
  if (raw.limit !== undefined) input.limit = readOptionalLimit(raw.limit);
  if (raw.closingDay !== undefined) input.closingDay = readDay(raw.closingDay, "Día de corte de la tarjeta de crédito");
  if (raw.dueDay !== undefined) input.dueDay = readDay(raw.dueDay, "Día de pago de la tarjeta de crédito");
  if (raw.active !== undefined) input.active = readOptionalBoolean(raw.active);
  return input;
};

const PAYMENT_AMOUNT_MESSAGE = "El monto del pago debe ser mayor que cero y tener máximo dos decimales.";
const MAX_PAYMENT_NOTE_LENGTH = 200;

/** Strict cents: no rounding or coercion of malformed amounts. */
const readStrictAmount = (value: unknown, message: string): number => {
  const amount = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  if (!Number.isFinite(amount) || amount <= 0 || amount > 9_999_999_999.99 || !/^\d+(?:\.\d{1,2})?$/.test(String(amount))) {
    throw new Error(message);
  }
  return amount;
};

const readPaymentAmount = (value: unknown): number => readStrictAmount(value, PAYMENT_AMOUNT_MESSAGE);

const readPaymentNotes = (value: unknown): string | null => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new Error("La nota del pago debe ser texto.");
  const notes = value.trim();
  if (notes.length > MAX_PAYMENT_NOTE_LENGTH) throw new Error(`La nota del pago no puede superar ${MAX_PAYMENT_NOTE_LENGTH} caracteres.`);
  return notes === "" ? null : notes;
};

export const parseRegisterStatementPaymentInput = (payload: unknown): RegisterStatementPaymentInput => {
  if (!payload || typeof payload !== "object") throw new Error("Se requieren los datos del pago del extracto.");
  const raw = payload as { amount?: unknown; paidAt?: unknown; notes?: unknown };
  return {
    amount: readPaymentAmount(raw.amount),
    paidAt: parseBusinessDate(raw.paidAt, "La fecha del pago"),
    notes: readPaymentNotes(raw.notes),
  };
};

const PURCHASE_TOTAL_MESSAGE = "El total de la compra debe ser mayor que cero y tener máximo dos decimales.";

const readWholeNumber = (value: unknown, message: string): number => {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  if (!Number.isInteger(number)) throw new Error(message);
  return number;
};

/** Full description of an installment purchase; the business rules (ranges, dates) live in the use case. */
export const parseInstallmentPurchaseInput = (payload: unknown): InstallmentPurchaseInput => {
  if (!payload || typeof payload !== "object") throw new Error("Se requieren los datos de la compra a cuotas.");
  const raw = payload as { description?: unknown; totalAmount?: unknown; installmentCount?: unknown; purchaseDate?: unknown; installmentsPaidBefore?: unknown };
  return {
    description: readText(raw.description, "Descripción de la compra"),
    totalAmount: readStrictAmount(raw.totalAmount, PURCHASE_TOTAL_MESSAGE),
    installmentCount: readWholeNumber(raw.installmentCount, "Las cuotas deben ser un número entero."),
    purchaseDate: parseBusinessDate(raw.purchaseDate, "La fecha de compra"),
    installmentsPaidBefore:
      raw.installmentsPaidBefore === undefined || raw.installmentsPaidBefore === null ? 0 : readWholeNumber(raw.installmentsPaidBefore, "Las cuotas ya pagadas deben ser un número entero."),
  };
};
