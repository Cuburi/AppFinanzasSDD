/** Business calendar day in YYYY-MM-DD format; never an ISO timestamp. */
export type BusinessDate = string;

export type TemplateSubcategory = {
  id: string;
  name: string;
  plannedAmount: number;
  defaultPocketId: string | null;
  active: boolean;
  sortOrder: number;
};

export type TemplateCategory = {
  id: string;
  name: string;
  sortOrder: number;
  subcategories: TemplateSubcategory[];
};

export type Template = {
  categories: TemplateCategory[];
};

export type EditableTemplateSubcategory = Pick<TemplateSubcategory, "name" | "plannedAmount" | "defaultPocketId"> & { id?: string };

export type EditableTemplateCategory = {
  id?: string;
  name: string;
  subcategories: EditableTemplateSubcategory[];
};

export type EditableTemplate = {
  categories: EditableTemplateCategory[];
};

export type SavingsPocketMovement = {
  id: string;
  type: string;
  amount: number;
  description: string | null;
  occurredAt: BusinessDate;
  direction: "in" | "out";
  sourceKind?: "EXTERNAL";
  sourceLabel?: string | null;
};

export type SavingsPocket = {
  id: string;
  name: string;
  goalAmount: number | null;
  active: boolean;
  balance: number;
  recentMovements?: SavingsPocketMovement[];
};

export type DebtDirection = "I_OWE" | "OWED_TO_ME";

export type DebtStatus = "OPEN" | "PAID";

export type DebtPaymentView = {
  id: string;
  amount: number;
  paidAt: BusinessDate;
  notes: string | null;
};

export type DebtView = {
  id: string;
  direction: DebtDirection;
  counterpartyName: string;
  description: string | null;
  totalAmount: number;
  currency: string;
  originDate: BusinessDate;
  remainingBalance: number;
  status: DebtStatus;
  payments: DebtPaymentView[];
};

export type CreateDebtInput = {
  direction: DebtDirection;
  counterpartyName: string;
  totalAmount: number;
  originDate: BusinessDate;
  description?: string | null;
  currency?: string;
};

export type RegisterDebtPaymentInput = {
  amount: number;
  paidAt: BusinessDate;
  notes?: string | null;
};

export type PocketListFilter = "active" | "inactive" | "all";

export type CreditCardListFilter = "active" | "inactive" | "all";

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

export type CreateCreditCardInput = {
  issuer: string;
  name: string;
  limit?: number | null;
  closingDay: number;
  dueDay: number;
};

export type UpdateCreditCardInput = Partial<CreateCreditCardInput> & {
  active?: boolean;
};

export type InstallmentPaymentSourceType = "CURRENT_MONTH" | "POCKET" | "EXTERNAL";

/** An installment charged on a statement or in-progress cycle (S7). */
export type CreditCardStatementInstallmentView = {
  id: string;
  description: string;
  number: number;
  installmentCount: number;
  amount: number;
  paid: boolean;
  paymentSource?: InstallmentPaymentSourceType | null;
};

/** A card purchase part that falls in the next month and is still unresolved: it blocks paying the statement unless covered at payment time. */
export type CreditCardStatementPendingSplitView = {
  splitId: string;
  movementId: string;
  description: string | null;
  /** The next-month part of the purchase. */
  amount: number;
};

/** A single-installment card expense of a statement period; `paid` once an item payment covered it (S9). */
export type CreditCardStatementPurchaseView = {
  id: string;
  description: string | null;
  amount: number;
  occurredAt: string;
  paid: boolean;
};

export type CreditCardStatementBucketView = {
  periodStart: string;
  periodEnd: string;
  cutoffDate: string;
  /** Total due: single purchases plus the installments of the cutoff. */
  amount: number;
  purchasesAmount?: number;
  installments?: CreditCardStatementInstallmentView[];
  installmentsAmount?: number;
  installmentsPaidAmount?: number;
};

export type CreditCardStatementStatus = "PENDING" | "PARTIAL" | "PAID" | "OVERDUE" | "NO_CHARGES";

export type CreditCardStatementPaymentView = {
  id: string;
  amount: number;
  paidAt: string;
  notes: string | null;
};

/** A closed statement frozen by the server, with its payment situation. Payments never change monthly availability. */
export type CreditCardStoredStatementView = CreditCardStatementBucketView & {
  id: string;
  creditCardId: string;
  dueDate: string;
  paidAmount: number;
  remainingAmount: number;
  status: CreditCardStatementStatus;
  payments: CreditCardStatementPaymentView[];
  /** Absent on responses from servers that predate item payments (v1.0). */
  purchases?: CreditCardStatementPurchaseView[];
  purchasesPaidAmount?: number;
  /** Pending next-month parts of the statement's purchases; absent on servers that predate the month split. */
  pendingSplits?: CreditCardStatementPendingSplitView[];
};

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
  debt?: CreditCardDebtView;
};

export type CreditCardStatementHistoryView = {
  creditCardId: string;
  statements: CreditCardStoredStatementView[];
};

export type RegisterCreditCardStatementPaymentInput = {
  amount: number;
  paidAt: string;
  notes: string | null;
};

export type InstallmentPaymentSource =
  | { type: "CURRENT_MONTH"; subcategoryId: string }
  | { type: "POCKET"; pocketId: string }
  | { type: "EXTERNAL" };

/** Where the money of a pending next-month part comes from when paying a statement early; the month is not open yet. */
export type PendingSplitPaymentSource = { type: "POCKET"; pocketId: string } | { type: "EXTERNAL" };

export type RegisterCreditCardItemPaymentInput = {
  paidAt: string;
  purchaseMovementIds: string[];
  installments: Array<{ installmentId: string; source: InstallmentPaymentSource }>;
  /** Required for every pending split of the statement. */
  pendingSplits?: Array<{ splitId: string; source: PendingSplitPaymentSource }>;
};

export type InstallmentPurchaseInput = {
  description: string;
  totalAmount: number;
  installmentCount: number;
  purchaseDate: string;
  installmentsPaidBefore?: number;
};

export type InstallmentView = {
  id: string;
  number: number;
  amount: number;
  cutoffDate: string;
  paidBeforeTracking: boolean;
  paidAt: string | null;
  paymentSource?: InstallmentPaymentSourceType | null;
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

export type PayOffInstallmentPurchaseInput = {
  paidAt: string;
  source: InstallmentPaymentSource;
};

export type CreditCardStatementSummaryListView = {
  estimation: "APP_ESTIMATED";
  cards: CreditCardStatementSummaryView[];
};

export type CreatePocketInput = {
  name: string;
  goalAmount?: number | null;
};

export type UpdatePocketInput = {
  name?: string;
  goalAmount?: number | null;
  active?: boolean;
};

export type WithdrawFromPocketInput = {
  sourcePocketId: string;
  amount: number;
  occurredAt: BusinessDate;
  description?: string;
};

export type MonthSubcategory = {
  id: string;
  name: string;
  plannedAmount: number;
  available: number;
  defaultPocketId: string | null;
  templateSubcategoryId: string | null;
  sortOrder: number;
};

export type MonthCategory = {
  id: string;
  name: string;
  sortOrder: number;
  templateCategoryId: string | null;
  subcategories: MonthSubcategory[];
};

export type MonthlyIncome = {
  id: string;
  monthId: string;
  sourceName: string;
  amount: number;
  receivedAt: BusinessDate;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PaymentMethod = "NON_CASH" | "CASH";

/** Part of a single-installment card purchase that belongs to the next month; the subcategory is a Template subcategory id. */
export type CardPurchaseSplitInput = {
  nextMonthAmount: number;
  /** Omitted or null = the next part is uncategorized (S3). */
  nextSubcategoryId?: string | null;
};

/** Where a single-installment card purchase gets its money when it is not the month's (S11); exclusive with `split`. */
export type CardPurchaseFundingSource = { type: "POCKET"; pocketId: string } | { type: "EXTERNAL" };

export type RecordExpenseInput = {
  monthId: string;
  sourceSubcategoryId: string | null;
  amount: number;
  occurredAt: BusinessDate;
  paymentMethod: PaymentMethod;
  creditCardId?: string | null;
  description?: string;
  split?: CardPurchaseSplitInput;
  /** Only when registering: the source is fixed afterwards (delete and register again to change it). */
  fundingSource?: CardPurchaseFundingSource;
};

export type UpdateExpenseInput = Omit<RecordExpenseInput, "split" | "fundingSource"> & {
  expenseId: string;
  /** Omitted keeps the current split, an object changes it and `null` removes it. */
  split?: CardPurchaseSplitInput | null;
};

export type UpdateMonthCategoryInput = {
  monthId: string;
  categoryId: string;
  name: string;
  updateTemplate?: boolean;
};

export type CreateMonthCategoryInput = {
  monthId: string;
  name: string;
  addToTemplate: boolean;
};

export type CreateMonthSubcategoryInput = {
  monthId: string;
  categoryId: string;
  name: string;
  plannedAmount: number;
  defaultPocketId?: string | null;
  addToTemplate: boolean;
};

export type UpdateMonthSubcategoryInput = {
  monthId: string;
  subcategoryId: string;
  name: string;
  plannedAmount: number;
  defaultPocketId?: string | null;
  updateTemplate?: boolean;
};

export type ExpenseHistoryFilters = {
  from?: BusinessDate;
  to?: BusinessDate;
  paymentMethod?: PaymentMethod;
  subcategoryId?: string;
  creditCardId?: string;
  classification?: "UNCATEGORIZED";
};

export type CardPurchaseSplitStatus = "PENDING" | "APPLIED" | "POCKET" | "EXTERNAL";

export type ExpenseHistorySplit = {
  id: string;
  currentMonthAmount: number;
  nextMonthAmount: number;
  /** Template subcategory chosen for the next month, or null when it was removed from the Template. */
  nextSubcategory: { id: string; name: string } | null;
  status: CardPurchaseSplitStatus;
  /** Present when the purchase was funded at registration: nothing reduced the month. */
  funding?: { type: "POCKET"; pocketId: string | null; pocketName: string | null } | { type: "EXTERNAL" };
};

export type ExpenseHistoryItem = {
  id: string;
  occurredAt: BusinessDate;
  paymentMethod: PaymentMethod;
  amount: number;
  description: string | null;
  creditCardId: string | null;
  /** Name of the card (also if inactive) for card expenses; null otherwise. */
  creditCardName?: string | null;
  category: {
    id: string;
    name: string;
  } | null;
  subcategory: {
    id: string;
    name: string;
  } | null;
  /** Only on card purchases split between this month and the next. */
  split?: ExpenseHistorySplit;
};

export type WithdrawCashInput = {
  monthId: string;
  amount: number;
  occurredAt: BusinessDate;
  description?: string;
};

export type CashSummaryEvent = {
  id: string;
  type: "CASH_WITHDRAWAL" | "CASH_CARRYOVER_IN" | "EXPENSE";
  amount: number;
  occurredAt: BusinessDate;
  description: string | null;
};

export type CashSummary = {
  monthId: string;
  cashBalance: number;
  events: CashSummaryEvent[];
};

export type BasicReportSummary = {
  monthId: string;
  year: number;
  month: number;
  status: "ACTIVE" | "CLOSED";
  monthlyIncomeTotal: number;
  availableMoney: number;
  cashBalance: number;
  totalPlanned: number;
  totalSpentCash: number;
  totalSpentNonCash: number;
};

export type BasicReportSubcategory = {
  subcategoryId: string;
  subcategoryName: string;
  categoryId: string;
  categoryName: string;
  amount: number;
};

export type BasicReportUncategorized = {
  label: "Uncategorized";
  amount: number;
  cashAmount: number;
  nonCashAmount: number;
};

export type BasicMonthlyReport = {
  summary: BasicReportSummary;
  topSpendingSubcategories: BasicReportSubcategory[];
  uncategorizedSpending: BasicReportUncategorized;
  surplusSubcategories: BasicReportSubcategory[];
  deficitSubcategories: BasicReportSubcategory[];
};

export type CreateMonthlyIncomeInput = {
  monthId: string;
  sourceName: string;
  amount: number;
  receivedAt: BusinessDate;
  notes?: string | null;
};

export type UpdateMonthlyIncomeInput = {
  monthId: string;
  incomeId: string;
  sourceName?: string;
  amount?: number;
  receivedAt?: BusinessDate;
  notes?: string | null;
};

export type ClosureAllocation = { availableMoney: number; carryAmount: number; excludedAmount: number; shortfallAmount?: number };
export type CloseMonthInput = Pick<ClosureAllocation, "carryAmount" | "excludedAmount"> & { shortfallAmount?: number; acknowledgedWarningsKey?: string };

/** The next-month part of a card purchase of the previous month, waiting to be applied or paid from a pocket. */
export type PendingCardPurchaseSplit = {
  id: string;
  movementId: string;
  description: string | null;
  purchaseAmount: number;
  /** The part that belongs to this month. */
  amount: number;
  purchaseDate: BusinessDate;
  creditCardId: string | null;
  creditCardName: string | null;
  /** Subcategory of this month matching the one chosen when registering, or null when none matches. */
  subcategory: { id: string; name: string } | null;
};

export type ApplyCardPurchaseSplitInput = { subcategoryId?: string | null };
export type PayCardPurchaseSplitFromPocketInput = { pocketId: string };

export type Month = {
  openingBalance?: number;
  openingSourceMonthId?: string | null;
  closureAllocation?: ClosureAllocation | null;
  id: string;
  year: number;
  month: number;
  status: "ACTIVE" | "CLOSED";
  openedAt: string;
  closedAt: string | null;
  incomes: MonthlyIncome[];
  monthlyIncomeTotal: number;
  availableMoney: number;
  cashBalance: number;
  categories: MonthCategory[];
  /** Only while there are pending parts; `availableMoney` already has `pendingSplitsAmount` deducted. */
  pendingSplits?: PendingCardPurchaseSplit[];
  pendingSplitsAmount?: number;
};

export type ClosurePendingSurplus = {
  subcategoryId: string;
  subcategoryName: string;
  amount: number;
  defaultPocketId: string | null;
  requiresPocketSelection: boolean;
};

export type ClosurePendingDeficit = {
  subcategoryId: string;
  subcategoryName: string;
  amount: number;
};

export type ClosureBudgetVariance = {
  subcategoryId: string;
  subcategoryName: string;
  amount: number;
  kind: "SURPLUS" | "DEFICIT";
  informational: true;
};

export type ClosureReview = {
  requiresAcknowledgement: boolean;
  warningsKey: string | null;
  shortfallAmount: number;
  requiresDisposition?: boolean;
  closureAllocation?: ClosureAllocation | null;
  monthId: string;
  status: "ACTIVE" | "CLOSED";
  pendingSurpluses: ClosurePendingSurplus[];
  pendingDeficits: ClosurePendingDeficit[];
  budgetVariances: ClosureBudgetVariance[];
  availableMoney: number;
  availableMoneyBlocker: "SURPLUS" | "DEFICIT" | null;
  canClose: boolean;
  /** Only while there are pending card purchase parts: the Spanish message that blocks closing. */
  pendingSplitsBlocker?: string | null;
  pendingSplits?: PendingCardPurchaseSplit[];
  pendingSplitsAmount?: number;
};


