import type { MovementType, PaymentMethod } from "../application/monthly-cycle-types.js";

/** Deferred part of a split card purchase: "$currentMonthAmount este mes · $nextMonthAmount en el mes siguiente". */
export type ExpenseSplitView = {
  /** Id of the split, to resolve it from a statement item payment before the next month is open (S8). */
  id: string;
  currentMonthAmount: number;
  nextMonthAmount: number;
  /** Template subcategory chosen for the next month; null if the template no longer has it. */
  nextSubcategory: { id: string; name: string } | null;
  status: "PENDING" | "APPLIED" | "POCKET" | "EXTERNAL";
  /**
   * Present when the purchase was funded at registration (S11): nothing reduced the month, the money came from a pocket
   * ("Pagada desde <bolsillo>") or from outside the app ("Pagada con plata externa").
   */
  funding?: { type: "POCKET"; pocketId: string | null; pocketName: string | null } | { type: "EXTERNAL" };
};

export type ExpenseHistoryItemView = {
  id: string;
  occurredAt: string;
  paymentMethod: PaymentMethod;
  amount: number;
  description: string | null;
  creditCardId: string | null;
  /** Name of the card (also if inactive) for card expenses; null otherwise (S14). */
  creditCardName: string | null;
  category: { id: string; name: string } | null;
  subcategory: { id: string; name: string } | null;
  /** Present only on card purchases split between this month and the next. */
  split?: ExpenseSplitView;
};

export type ExpenseHistoryView = {
  expenses: ExpenseHistoryItemView[];
};

export type CashSummaryView = {
  monthId: string;
  cashBalance: number;
  events: Array<{
    id: string;
    type: MovementType;
    amount: number;
    occurredAt: string;
    description: string | null;
  }>;
};
