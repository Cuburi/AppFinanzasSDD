import { parseBusinessDate } from "../../../shared/business-date.js";
import type {
  CreateCreditCardInput,
  CreditCardListFilter,
  InstallmentPaymentSourceInput,
  InstallmentPurchaseInput,
  PayOffInstallmentPurchaseInput,
  PendingSplitResolutionSource,
  RegisterItemPaymentInput,
  RegisterStatementPaymentInput,
  UpdateCreditCardInput,
} from "../shared/types.js";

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

const PAYMENT_SOURCE_MESSAGE = "La fuente de pago debe ser CURRENT_MONTH, POCKET o EXTERNAL.";

/** Shape of the funding source of an installment payment; whether the subcategory or pocket exists is the funding module's rule. */
const readPaymentSource = (value: unknown): InstallmentPaymentSourceInput => {
  if (!value || typeof value !== "object") throw new Error(PAYMENT_SOURCE_MESSAGE);
  const raw = value as { type?: unknown; subcategoryId?: unknown; pocketId?: unknown };
  if (raw.type === "CURRENT_MONTH") return { type: "CURRENT_MONTH", subcategoryId: readText(raw.subcategoryId, "Subcategoría del mes") };
  if (raw.type === "POCKET") return { type: "POCKET", pocketId: readText(raw.pocketId, "Bolsillo") };
  if (raw.type === "EXTERNAL") return { type: "EXTERNAL" };
  throw new Error(PAYMENT_SOURCE_MESSAGE);
};

const readPurchaseMovementIds = (value: unknown): string[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((id) => typeof id !== "string" || id.trim() === "")) throw new Error("Las compras a pagar deben ser una lista de identificadores.");
  return value.map((id: string) => id.trim());
};

const readInstallmentItems = (value: unknown): RegisterItemPaymentInput["installments"] => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("Las cuotas a pagar deben ser una lista.");
  return value.map((item) => {
    const raw = item && typeof item === "object" ? (item as { installmentId?: unknown; source?: unknown }) : {};
    return { installmentId: readText(raw.installmentId, "Cuota a pagar"), source: readPaymentSource(raw.source) };
  });
};

const SPLIT_SOURCE_MESSAGE = "La fuente de la parte pendiente debe ser POCKET o EXTERNAL.";

const readPendingSplitItems = (value: unknown): NonNullable<RegisterItemPaymentInput["pendingSplits"]> => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("Las partes pendientes a resolver deben ser una lista.");
  return value.map((item) => {
    const raw = item && typeof item === "object" ? (item as { splitId?: unknown; source?: unknown }) : {};
    const splitId = readText(raw.splitId, "Parte pendiente a resolver");
    const source = raw.source && typeof raw.source === "object" ? (raw.source as { type?: unknown; pocketId?: unknown }) : {};
    if (source.type === "EXTERNAL") return { splitId, source: { type: "EXTERNAL" } as PendingSplitResolutionSource };
    if (source.type === "POCKET") return { splitId, source: { type: "POCKET", pocketId: readText(source.pocketId, "Bolsillo") } as PendingSplitResolutionSource };
    throw new Error(SPLIT_SOURCE_MESSAGE);
  });
};

const hasDuplicates = (values: string[]) => new Set(values).size !== values.length;

export const parseRegisterItemPaymentInput = (payload: unknown): RegisterItemPaymentInput => {
  if (!payload || typeof payload !== "object") throw new Error("Se requieren los datos del pago por ítems.");
  const raw = payload as { paidAt?: unknown; purchaseMovementIds?: unknown; installments?: unknown; pendingSplits?: unknown };
  const paidAt = parseBusinessDate(raw.paidAt, "La fecha del pago");
  const purchaseMovementIds = readPurchaseMovementIds(raw.purchaseMovementIds);
  const installments = readInstallmentItems(raw.installments);
  const pendingSplits = readPendingSplitItems(raw.pendingSplits);
  if (purchaseMovementIds.length === 0 && installments.length === 0) throw new Error("Selecciona al menos una compra o una cuota para pagar.");
  if (hasDuplicates(purchaseMovementIds)) throw new Error("Hay compras repetidas en el pago.");
  if (hasDuplicates(installments.map((item) => item.installmentId))) throw new Error("Hay cuotas repetidas en el pago.");
  if (hasDuplicates(pendingSplits.map((item) => item.splitId))) throw new Error("Hay partes pendientes repetidas en el pago.");
  return { paidAt, purchaseMovementIds, installments, ...(pendingSplits.length > 0 ? { pendingSplits } : {}) };
};

export const parsePayOffInstallmentPurchaseInput = (payload: unknown): PayOffInstallmentPurchaseInput => {
  if (!payload || typeof payload !== "object") throw new Error("Se requieren los datos del pago de la compra.");
  const raw = payload as { paidAt?: unknown; source?: unknown };
  return { paidAt: parseBusinessDate(raw.paidAt, "La fecha del pago"), source: readPaymentSource(raw.source) };
};
