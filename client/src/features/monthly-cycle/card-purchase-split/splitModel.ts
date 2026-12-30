import { formatCop } from "../../../lib/money";
import type { CardPurchaseSplitStatus, ExpenseHistorySplit, Template } from "../../../types";

/** S10: the default "this month" part is half of the purchase, rounded to the peso. */
export const defaultThisMonthAmount = (total: number) => Math.round(total / 2);

/** Lowercase Spanish name of the month after `year`/`month` (month is 1-12), e.g. 2026-12 -> "enero". */
export const nextMonthName = (year: number, month: number) =>
  new Intl.DateTimeFormat("es-CO", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(year, month, 1)));

export const splitStatusLabels: Record<CardPurchaseSplitStatus, string> = {
  PENDING: "Pendiente",
  APPLIED: "Aplicada",
  POCKET: "Desde bolsillo",
  EXTERNAL: "Externo",
};

export const splitStatusTones: Record<CardPurchaseSplitStatus, "warning" | "success" | "neutral"> = {
  PENDING: "warning",
  APPLIED: "success",
  POCKET: "success",
  EXTERNAL: "neutral",
};

/** "$60.000 COP este mes · $40.000 COP en enero" */
export const splitAmountsText = (currentMonthAmount: number, nextMonthAmount: number, nextMonth: string) =>
  `${formatCop(currentMonthAmount)} este mes · ${formatCop(nextMonthAmount)} en ${nextMonth}`;

/** "$60.000 COP este mes · $40.000 COP en enero (Ocio)" */
export const splitSummary = (split: Pick<ExpenseHistorySplit, "currentMonthAmount" | "nextMonthAmount" | "nextSubcategory">, nextMonth: string) =>
  `${splitAmountsText(split.currentMonthAmount, split.nextMonthAmount, nextMonth)} (${split.nextSubcategory?.name ?? "subcategoría por elegir"})`;

/** History label of a purchase funded at registration (S11): "Pagada desde Ahorro" / "Pagada con plata externa". */
export const fundingLabel = (funding: NonNullable<ExpenseHistorySplit["funding"]>) =>
  funding.type === "EXTERNAL" ? "Pagada con plata externa" : funding.pocketName ? `Pagada desde ${funding.pocketName}` : "Pagada desde un bolsillo";

/** The source the user can choose for a card purchase: the month itself, a split between two months, a pocket or outside money. */
export type FundingChoice = "MONTH" | "SPLIT" | "POCKET" | "EXTERNAL";

export type TemplateSubcategoryOption = { id: string; label: string };

/** Active Template subcategories: the next month's part references one of them until that month exists. */
export const templateSubcategoryOptions = (template: Template): TemplateSubcategoryOption[] =>
  template.categories.flatMap((category) =>
    category.subcategories.filter((subcategory) => subcategory.active).map((subcategory) => ({ id: subcategory.id, label: `${category.name} / ${subcategory.name}` })),
  );
