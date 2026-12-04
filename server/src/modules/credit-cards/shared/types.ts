export type CreditCardView = {
  id: string;
  ownerId: string;
  issuer: string;
  name: string;
  limit: number | null;
  closingDay: number;
  dueDay: number;
  active: boolean;
};

export type CreditCardListFilter = { active: boolean | "all" };

export type CreditCardListView = { cards: CreditCardView[] };

export type CreditCardStatementBucketView = {
  periodStart: string;
  periodEnd: string;
  cutoffDate: string;
  amount: number;
};

export type CreditCardStatementStatus = "PENDING" | "PARTIAL" | "PAID" | "OVERDUE" | "NO_CHARGES";

export type CreditCardStatementPaymentView = {
  id: string;
  amount: number;
  paidAt: string;
  notes: string | null;
};

/** A stored (frozen) closed statement with its payment situation. */
export type CreditCardStoredStatementView = CreditCardStatementBucketView & {
  id: string;
  creditCardId: string;
  dueDate: string;
  paidAmount: number;
  remainingAmount: number;
  status: CreditCardStatementStatus;
  payments: CreditCardStatementPaymentView[];
};

export type CreditCardStatementSummaryView = {
  creditCardId: string;
  name: string;
  issuer: string;
  limit: number | null;
  closedStatement: CreditCardStoredStatementView;
  inProgressCycle: CreditCardStatementBucketView;
};

export type CreditCardStatementHistoryView = {
  creditCardId: string;
  statements: CreditCardStoredStatementView[];
};

export type RegisterStatementPaymentInput = {
  amount: number;
  paidAt: string;
  notes: string | null;
};

export type CreditCardStatementSummaryListView = {
  estimation: "APP_ESTIMATED";
  cards: CreditCardStatementSummaryView[];
};

export type CreateCreditCardInput = {
  issuer: string;
  name: string;
  limit?: number | null;
  closingDay: number;
  dueDay: number;
};

export type UpdateCreditCardInput = Partial<CreateCreditCardInput & { active: boolean }>;
