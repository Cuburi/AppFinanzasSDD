import { formatBusinessDate } from "../../lib/businessDate";
import type { CreditCardStatementStatus, CreditCardStoredStatementView, InstallmentPaymentSource, InstallmentPaymentSourceType } from "../../types";

/** Payment dates default to today's calendar day in Colombia, like every business date in the app. */
export const todayInBogota = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());

export const errorMessage = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

/** One key per intended operation: a retry after a lost response reuses it so the server stores the operation once. */
export const newIdempotencyKey = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;

export const sourceLabels: Record<InstallmentPaymentSourceType, string> = {
  CURRENT_MONTH: "Mes actual",
  POCKET: "Bolsillo",
  EXTERNAL: "Externo (fuera de la app)",
};

/** The funding source being chosen in a form; empty until the user picks one (S4: chosen on every payment). */
export type SourceDraft = { type: InstallmentPaymentSourceType | ""; subcategoryId: string; pocketId: string };

export const emptySourceDraft = (): SourceDraft => ({ type: "", subcategoryId: "", pocketId: "" });

/** Returns the API source or a Spanish message explaining what is missing. */
export const sourceFromDraft = (draft: SourceDraft, subject: string): { source: InstallmentPaymentSource } | { error: string } => {
  if (draft.type === "") return { error: `Elegí la fuente del pago de ${subject}.` };
  if (draft.type === "EXTERNAL") return { source: { type: "EXTERNAL" } };
  if (draft.type === "POCKET") {
    return draft.pocketId === "" ? { error: `Elegí el bolsillo para ${subject}.` } : { source: { type: "POCKET", pocketId: draft.pocketId } };
  }
  return draft.subcategoryId === "" ? { error: `Elegí la subcategoría del mes para ${subject}.` } : { source: { type: "CURRENT_MONTH", subcategoryId: draft.subcategoryId } };
};

export const installmentLabel = (item: { description: string; number: number; installmentCount: number }) =>
  `${item.description} · cuota ${item.number} de ${item.installmentCount}`;

/** Whole calendar days from one business date (YYYY-MM-DD) to another; negative when `to` is earlier. */
export const daysBetween = (from: string, to: string) => {
  const utc = (value: string) => Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10)));
  return Math.round((utc(to) - utc(from)) / 86_400_000);
};

export const pluralize = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** The unpaid items of a closed statement. Installments are always part of an item payment (S9, L19). */
export const unpaidPurchases = (statement: CreditCardStoredStatementView) => (statement.purchases ?? []).filter((purchase) => !purchase.paid);
export const unpaidInstallments = (statement: CreditCardStoredStatementView) => (statement.installments ?? []).filter((installment) => !installment.paid);

/** What the v1.0 amount payment can still cover: the purchases part only; installments are paid per item (S9). */
export const purchasesRemaining = (statement: CreditCardStoredStatementView) =>
  (statement.purchasesAmount ?? statement.amount) - (statement.purchasesPaidAmount ?? Math.max(0, statement.paidAmount - (statement.installmentsPaidAmount ?? 0)));

/** Pending amount of a statement split into single purchases and installments (the headline "Compras · Cuotas"). */
export const pendingSplit = (statement: CreditCardStoredStatementView) => {
  const installments = unpaidInstallments(statement).reduce((sum, installment) => sum + installment.amount, 0);
  return { installments, purchases: Math.max(0, statement.remainingAmount - installments) };
};

/** A statement can still be paid when it is not settled and has something left. */
export const canPayStatement = (statement: CreditCardStoredStatementView) => {
  if (statement.status === "PAID" || statement.status === "NO_CHARGES") return false;
  if (statement.purchases === undefined) return purchasesRemaining(statement) > 0;
  return unpaidPurchases(statement).length > 0 || unpaidInstallments(statement).length > 0;
};

export type IssuerArt = "bancolombia" | "davivienda" | "neutral";

/** Illustration only: the plastic of a known issuer gets its own gradient (`--art-*` variables); any other issuer stays neutral. */
export const issuerArt = (issuer: string): IssuerArt => {
  const normalized = issuer.trim().toLowerCase();
  if (normalized.includes("bancolombia")) return "bancolombia";
  if (normalized.includes("davivienda")) return "davivienda";
  return "neutral";
};

export const networkOf = (card: { issuer: string; name: string }): "visa" | "mastercard" | null => {
  const text = `${card.name} ${card.issuer}`.toLowerCase();
  if (text.includes("visa")) return "visa";
  if (text.includes("master")) return "mastercard";
  return null;
};

export const monthName = (businessDate: string) => formatBusinessDate(businessDate, { month: "long" });

export const statusLabels: Record<CreditCardStatementStatus, string> = {
  PENDING: "Pendiente",
  PARTIAL: "Pago parcial",
  PAID: "A paz y salvo",
  OVERDUE: "Vencido",
  NO_CHARGES: "Sin cargos",
};

export const statusTones: Record<CreditCardStatementStatus, "success" | "warning" | "danger" | "neutral"> = {
  PENDING: "warning",
  PARTIAL: "warning",
  PAID: "success",
  OVERDUE: "danger",
  NO_CHARGES: "neutral",
};
