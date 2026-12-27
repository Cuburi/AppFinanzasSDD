import type { InstallmentPaymentSource, InstallmentPaymentSourceType } from "../../types";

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
