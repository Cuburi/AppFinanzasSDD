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

/** An installment charged on a statement or in-progress cycle. */
export type CreditCardStatementInstallmentView = {
  id: string;
  description: string;
  number: number;
  installmentCount: number;
  amount: number;
  paid: boolean;
  /** How it was paid in the app; null when unpaid or paid before tracking. */
  paymentSource: InstallmentPaymentSourceInput["type"] | null;
};

/** `amount` is the total (single purchases + installments of the cutoff); v1.0 statements have no installments. */
export type CreditCardStatementBucketView = {
  periodStart: string;
  periodEnd: string;
  cutoffDate: string;
  amount: number;
  purchasesAmount: number;
  installments: CreditCardStatementInstallmentView[];
  installmentsAmount: number;
  installmentsPaidAmount: number;
};

export type CreditCardStatementStatus = "PENDING" | "PARTIAL" | "PAID" | "OVERDUE" | "NO_CHARGES";

export type CreditCardStatementPaymentView = {
  id: string;
  amount: number;
  paidAt: string;
  notes: string | null;
};

/** A single-installment card expense of a statement period; `paid` once an item payment covered it (S9). */
export type CreditCardStatementPurchaseView = {
  id: string;
  description: string | null;
  amount: number;
  occurredAt: string;
  paid: boolean;
};

/** The pending next-month part of a split card purchase of a statement; `splitId` is what an item payment resolves (S8). */
export type CreditCardStatementPendingSplitView = {
  splitId: string;
  /** The card expense that was split. */
  movementId: string;
  description: string | null;
  /** Amount of the part still owed for the next month. */
  amount: number;
};

/** A stored (frozen) closed statement with its payment situation. */
export type CreditCardStoredStatementView = CreditCardStatementBucketView & {
  id: string;
  /** Card expenses of the statement period, so the payment form can list them with checkboxes (S9). */
  purchases: CreditCardStatementPurchaseView[];
  creditCardId: string;
  dueDate: string;
  /** Sum of v1.0 amount payments; they only cover `purchasesAmount`. */
  purchasesPaidAmount: number;
  paidAmount: number;
  remainingAmount: number;
  status: CreditCardStatementStatus;
  payments: CreditCardStatementPaymentView[];
  /** Pending next-month parts of split purchases of this statement; the payment must resolve them (S6/S8). */
  pendingSplits: CreditCardStatementPendingSplitView[];
};

/** Total card debt (S8) shown next to the closed statement's paid-in-full status. */
export type CreditCardDebtView = {
  totalDebt: number;
  remainingInstallments: number;
  paidInFull: boolean;
};

export type CreditCardStatementSummaryView = {
  creditCardId: string;
  name: string;
  issuer: string;
  limit: number | null;
  closedStatement: CreditCardStoredStatementView;
  inProgressCycle: CreditCardStatementBucketView;
  debt: CreditCardDebtView;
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

/** Funding of one installment payment (S4); `EXTERNAL` changes no balance in the app. */
export type InstallmentPaymentSourceInput =
  | { type: "CURRENT_MONTH"; subcategoryId: string }
  | { type: "POCKET"; pocketId: string }
  | { type: "EXTERNAL" };

/** How the pending next-month part of a split purchase is covered by a statement payment (S8): from a pocket or with money outside the app. */
export type PendingSplitResolutionSource = Exclude<InstallmentPaymentSourceInput, { type: "CURRENT_MONTH" }>;

export type RegisterItemPaymentInput = {
  paidAt: string;
  purchaseMovementIds: string[];
  installments: Array<{ installmentId: string; source: InstallmentPaymentSourceInput }>;
  /** Pending parts of split card purchases of the statement that this payment resolves; every pending part of the statement must be listed. */
  pendingSplits?: Array<{ splitId: string; source: PendingSplitResolutionSource }>;
};

export type PayOffInstallmentPurchaseInput = {
  paidAt: string;
  source: InstallmentPaymentSourceInput;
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

export type InstallmentView = {
  id: string;
  number: number;
  amount: number;
  cutoffDate: string;
  paidBeforeTracking: boolean;
  paidAt: string | null;
  /** How it was paid in the app; null when unpaid or paid before tracking. */
  paymentSource: InstallmentPaymentSourceInput["type"] | null;
};

export type InstallmentPurchaseView = {
  id: string;
  creditCardId: string;
  description: string;
  totalAmount: number;
  installmentCount: number;
  purchaseDate: string;
  installmentsPaidBefore: number;
  paidCount: number;
  remainingCount: number;
  remainingAmount: number;
  nextInstallment: { number: number; amount: number; cutoffDate: string } | null;
  installments: InstallmentView[];
};

export type InstallmentPurchaseListView = {
  creditCardId: string;
  purchases: InstallmentPurchaseView[];
};

export type InstallmentPurchaseInput = {
  description: string;
  totalAmount: number;
  installmentCount: number;
  purchaseDate: string;
  installmentsPaidBefore: number;
};
