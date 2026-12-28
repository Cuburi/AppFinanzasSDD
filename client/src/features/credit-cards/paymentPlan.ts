import { formatCop } from "../../lib/money";
import type { InstallmentPaymentSource, SavingsPocket } from "../../types";
import { sourceFromDraft, type SourceDraft } from "./model";
import type { SourceOptions, SubcategoryOption } from "./useSourceOptions";

/** What needs a funding source: one installment of a statement, or everything left of a purchase (pay-off). */
export type PlanItem = {
  id: string;
  /** Names the item in messages and accessible names, e.g. "Celular · cuota 3 de 12". */
  subject: string;
  description: string;
  /** Second line under the description, e.g. "Cuota 3 de 12". */
  detail: string;
  amount: number;
  /** How the item is referred to inside "no alcanza" messages. */
  need: string;
  /** Short tag for the movements list, e.g. "Cuota 3/12 Celular". */
  tag: string;
  /** More than one installment: only changes the wording of the external line. */
  plural: boolean;
};

export type ItemEffect =
  | { type: "CURRENT_MONTH"; subcategory: SubcategoryOption; before: number; after: number }
  | { type: "POCKET"; pocket: SavingsPocket; before: number; after: number }
  | { type: "EXTERNAL" };

export type PocketProblem = { pocket: SavingsPocket; have: number; need: number; missing: number };

export type PlanEffects = {
  /** Per item: the effect of its chosen source, when it is complete and its balance is known. */
  effects: Record<string, ItemEffect>;
  /** Per item: what is missing to have a valid source, in Spanish. */
  missing: Record<string, string>;
  /** Per item: a pocket that cannot cover the item (blocks the payment). */
  problems: Record<string, PocketProblem>;
  /** Per item: a subcategory that would end negative (warns, does not block). */
  warnings: Record<string, string>;
  /** Per subcategory / pocket: balance before the first and after the last item that uses it. */
  bySubcategory: Record<string, { name: string; before: number; after: number }>;
  byPocket: Record<string, { name: string; before: number; after: number }>;
  externalTotal: number;
  /** Items whose valid source is ready to send. */
  sources: Record<string, InstallmentPaymentSource>;
};

/** Validates every item's source and applies them in order against the known balances (cumulative per subcategory and pocket). */
export const computeEffects = (items: PlanItem[], drafts: Record<string, SourceDraft>, options: Pick<SourceOptions, "subcategories" | "pockets" | "status">): PlanEffects => {
  const result: PlanEffects = { effects: {}, missing: {}, problems: {}, warnings: {}, bySubcategory: {}, byPocket: {}, externalTotal: 0, sources: {} };
  const subcategoryBalance = new Map(options.subcategories.map((subcategory) => [subcategory.id, subcategory.available]));
  const pocketBalance = new Map(options.pockets.map((pocket) => [pocket.id, pocket.balance]));

  for (const item of items) {
    const resolved = sourceFromDraft(drafts[item.id] ?? { type: "", subcategoryId: "", pocketId: "" }, item.subject);
    if ("error" in resolved) {
      result.missing[item.id] = resolved.error;
      continue;
    }
    const { source } = resolved;
    if (source.type === "EXTERNAL") {
      result.effects[item.id] = { type: "EXTERNAL" };
      result.sources[item.id] = source;
      result.externalTotal += item.amount;
      continue;
    }
    if (source.type === "CURRENT_MONTH") {
      const subcategory = options.subcategories.find((candidate) => candidate.id === source.subcategoryId);
      result.sources[item.id] = source;
      if (!subcategory) continue;
      const before = subcategoryBalance.get(subcategory.id)!;
      const after = before - item.amount;
      subcategoryBalance.set(subcategory.id, after);
      result.effects[item.id] = { type: "CURRENT_MONTH", subcategory, before, after };
      const summary = result.bySubcategory[subcategory.id];
      result.bySubcategory[subcategory.id] = { name: subcategory.name, before: summary?.before ?? before, after };
      if (after < 0) result.warnings[item.id] = `${subcategory.name} quedaría en ${formatCop(after)}: te pasás por ${formatCop(-after)}. Podés seguir, pero revisá la subcategoría.`;
      continue;
    }
    const pocket = options.pockets.find((candidate) => candidate.id === source.pocketId);
    result.sources[item.id] = source;
    if (!pocket) continue;
    const before = pocketBalance.get(pocket.id)!;
    const after = before - item.amount;
    result.effects[item.id] = { type: "POCKET", pocket, before, after };
    if (after < 0) {
      result.problems[item.id] = { pocket, have: before, need: item.amount, missing: -after };
      continue;
    }
    pocketBalance.set(pocket.id, after);
    const summary = result.byPocket[pocket.id];
    result.byPocket[pocket.id] = { name: pocket.name, before: summary?.before ?? before, after };
  }
  return result;
};

/** Another pocket that could cover the item entirely, to offer as a fix. */
export const alternativePocket = (item: PlanItem, problem: PocketProblem, pockets: SavingsPocket[]) =>
  pockets.find((candidate) => candidate.id !== problem.pocket.id && candidate.balance >= item.amount) ?? null;

export const isBlocked = (items: PlanItem[], plan: PlanEffects) => items.some((item) => item.id in plan.missing || item.id in plan.problems);
