import type { CloseMonthInput, ExpenseHistoryQueryInput, TemplateInput } from "../../dto/index.js";
import type { MonthlyCycleMoney } from "../../shared/money.js";
import type { MonthRecord, MonthlyIncomeRecord, TemplateCategoryRecord } from "../../shared/service-types.js";
import type { MonthStatus as MonthlyCycleMonthStatus, MovementType as MonthlyCycleMovementType, PaymentMethod as MonthlyCyclePaymentMethod } from "../monthly-cycle-types.js";

export * from "../monthly-cycle-types.js";

export const MONTHLY_CYCLE_PORT_NAMES = [
  "months",
  "templates",
  "movements",
  "incomes",
  "ledger",
  "structure",
  "pockets",
  "creditCards",
  "depositWriterGate",
  "transactionRunner",
] as const;

export type MonthlyCyclePortName = (typeof MONTHLY_CYCLE_PORT_NAMES)[number];

export type ActiveMonthSummary = { id: string; year: number; month: number };

export interface MonthRepositoryPort {
  findActive(): Promise<MonthRecord | null>;
  findLatestClosed(): Promise<MonthRecord | null>;
  findOpeningRecipient(sourceMonthId: string): Promise<MonthRecord | null>;
  findActiveSummary(status: MonthlyCycleMonthStatus): Promise<ActiveMonthSummary | null>;
  findById(monthId: string): Promise<MonthRecord>;
  lockForMutation(monthId: string): Promise<MonthRecord>;
  findByYearMonth(year: number, month: number): Promise<{ id: string } | null>;
  findPriorClosedBefore(year: number, month: number): Promise<MonthRecord | null>;
  createFromTemplate(input: {
    year: number;
    month: number;
    status: MonthlyCycleMonthStatus;
    template: TemplateCategoryRecord[];
    openingBalance?: MonthlyCycleMoney;
    openingSourceMonthId?: string | null;
  }): Promise<MonthRecord>;
  close(monthId: string, allocation?: CloseMonthInput): Promise<MonthRecord>;
}

export interface TemplateRepositoryPort {
  readCategories(): Promise<TemplateCategoryRecord[]>;
  /** Reconcile the complete template: retain known ids, create id-less entries, delete omissions. */
  replaceCategories(input: TemplateInput): Promise<void>;
}

export type MovementRecord = MonthRecord["movements"][number];

/** What other modules already attached to a movement; edits and deletes must respect it. */
export type MovementPaymentLinks = {
  /** The card expense was marked paid by a credit-card statement payment. */
  paidInCardStatement: boolean;
  /** The movement funded the payment of credit-card installments. */
  fundedCardInstallments: boolean;
  /** The expense resolved the pending part of a split card purchase (applied in the month). */
  resolvesCardPurchaseSplit: boolean;
};

/** Deferred part of a split card purchase to store with its purchase movement (always created PENDING). */
export type CardPurchaseSplitData = {
  nextMonthAmount: MonthlyCycleMoney;
  /** Null for a purchase funded at registration: nothing is deferred to a next-month subcategory. */
  nextTemplateSubcategoryId: string | null;
  /** Funding at registration (S11): the record is created already resolved, with the pocket withdrawal as its resolution. */
  resolved?: { status: "POCKET" | "EXTERNAL"; resolutionMovementId: string | null; resolvedAt: Date };
};

export type CardPurchaseSplitStatus = "PENDING" | "APPLIED" | "POCKET" | "EXTERNAL";

/** A split row locked for resolution, with the purchase and the month it came from. */
export type LockedCardPurchaseSplit = {
  id: string;
  status: CardPurchaseSplitStatus;
  nextMonthAmount: MonthlyCycleMoney;
  nextTemplateSubcategoryId: string | null;
  movement: { id: string; description: string | null; amount: MonthlyCycleMoney; occurredAt: Date; monthId: string | null; creditCardId: string | null; month: { year: number; month: number } | null };
};

export interface MovementRepositoryPort {
  /** Locks the split row (FOR UPDATE) and reads it; null when it does not exist. */
  lockCardPurchaseSplit(splitId: string): Promise<LockedCardPurchaseSplit | null>;
  /** Marks a PENDING split resolved; a split that is no longer PENDING is a 409 and nothing changes. */
  resolveCardPurchaseSplit(input: { splitId: string; status: Exclude<CardPurchaseSplitStatus, "PENDING">; resolutionMovementId: string | null; resolvedAt: Date }): Promise<void>;
  /** True when the template subcategory exists and is active; the next month's subcategory is chosen from the template. */
  activeTemplateSubcategoryExists(templateSubcategoryId: string): Promise<boolean>;
  findById(movementId: string): Promise<MovementRecord | null>;
  findPaymentLinks(movementId: string): Promise<MovementPaymentLinks>;
  /** True when the credit-card statement whose period contains `occurredAt` has any payment stored. */
  cardStatementHasPayments(input: { creditCardId: string; occurredAt: Date }): Promise<boolean>;
  create(args: {
    /** Lets a caller that needs to reference the movement in the same transaction choose its id. */
    id?: string;
    type: MonthlyCycleMovementType;
    amount: MonthlyCycleMoney;
    description?: string | null;
    occurredAt?: Date;
    paymentMethod?: MonthlyCyclePaymentMethod | null;
    monthId?: string | null;
    sourceSubcategoryId?: string | null;
    targetSubcategoryId?: string | null;
    sourcePocketId?: string | null;
    targetPocketId?: string | null;
    externalSourceLabel?: string | null;
    creditCardId?: string | null;
    /** Stores the split of a card purchase together with it. */
    cardPurchaseSplit?: CardPurchaseSplitData;
  }): Promise<void>;
  updateExpense(input: {
    expenseId: string;
    amount: MonthlyCycleMoney;
    description?: string | null;
    occurredAt: Date;
    paymentMethod: MonthlyCyclePaymentMethod;
    sourceSubcategoryId: string | null;
    creditCardId?: string | null;
    /** undefined leaves the split as is; null removes it; a value creates or replaces it. */
    cardPurchaseSplit?: CardPurchaseSplitData | null;
  }): Promise<void>;
  delete(movementId: string): Promise<void>;
  findExpenseHistory(input: ExpenseHistoryQueryInput): Promise<MovementRecord[]>;
  findCashLedgerEvents(monthId: string): Promise<MovementRecord[]>;
}

export interface IncomeRepositoryPort {
  findById(incomeId: string): Promise<MonthlyIncomeRecord | null>;
  create(input: { monthId: string; sourceName: string; amount: MonthlyCycleMoney; receivedAt: Date; notes: string | null }): Promise<void>;
  update(input: { incomeId: string; sourceName?: string; amount?: MonthlyCycleMoney; receivedAt?: Date; notes?: string | null }): Promise<void>;
  delete(incomeId: string): Promise<void>;
}

export interface MonthlyLedgerReadPort {
  read(monthId: string): Promise<MonthRecord>;
}

export interface MonthStructureRepositoryPort {
  createMonthCategory(input: { monthId: string; name: string; sortOrder: number; templateCategoryId: string | null }): Promise<{ id: string }>;
  updateMonthCategory(input: { categoryId: string; name: string }): Promise<void>;
  linkMonthCategory(categoryId: string, templateCategoryId: string): Promise<void>;
  deleteMonthCategory(categoryId: string): Promise<void>;
  createMonthSubcategory(input: {
    categoryId: string;
    name: string;
    plannedAmount: MonthlyCycleMoney;
    defaultPocketId: string | null;
    templateSubcategoryId: string | null;
    sortOrder: number;
  }): Promise<{ id: string }>;
  updateMonthSubcategory(input: { subcategoryId: string; name: string; plannedAmount: MonthlyCycleMoney; defaultPocketId?: string | null }): Promise<void>;
  linkMonthSubcategory(subcategoryId: string, templateSubcategoryId: string): Promise<void>;
  deleteMonthSubcategory(subcategoryId: string): Promise<void>;
  updateTemplateCategory(input: { categoryId: string; name: string }): Promise<void>;
  updateTemplateSubcategory(input: { subcategoryId: string; name: string; plannedAmount: MonthlyCycleMoney; defaultPocketId: string | null }): Promise<void>;
  createTemplateCategory(input: { name: string; sortOrder: number }): Promise<{ id: string }>;
  createTemplateSubcategory(input: { categoryId: string; name: string; plannedAmount: MonthlyCycleMoney; defaultPocketId: string | null; sortOrder: number }): Promise<{ id: string }>;
}

export interface PocketValidationPort {
  ensurePocketIsActive(pocketId: string, label: string): Promise<void>;
  ensureStrictDepositTargetPocketIsActive?(pocketId: string): Promise<void>;
  ensureStrictPocketIsActive?(pocketId: string, label: string): Promise<void>;
  getBalance?(pocketId: string): Promise<number>;
  ensureTemplateDefaultPocketsAreActive(input: TemplateInput): Promise<void>;
}

export interface CreditCardValidationPort {
  ensureCreditCardIsActive(ownerId: string, creditCardId: string): Promise<void>;
}

export interface DepositWriterGatePort {
  isEnabled(): Promise<boolean>;
}

export type MonthlyCyclePorts = {
  months: MonthRepositoryPort;
  templates: TemplateRepositoryPort;
  movements: MovementRepositoryPort;
  incomes: IncomeRepositoryPort;
  ledger: MonthlyLedgerReadPort;
  structure: MonthStructureRepositoryPort;
  pockets: PocketValidationPort;
  creditCards: CreditCardValidationPort;
  depositWriterGate: DepositWriterGatePort;
  transactionRunner: MonthlyCycleTransactionRunner;
};

export interface MonthlyCycleTransactionRunner {
  run<T>(work: (ports: Omit<MonthlyCyclePorts, "transactionRunner">) => Promise<T>): Promise<T>;
  runSerializable<T>(work: (ports: Omit<MonthlyCyclePorts, "transactionRunner">) => Promise<T>): Promise<T>;
}
