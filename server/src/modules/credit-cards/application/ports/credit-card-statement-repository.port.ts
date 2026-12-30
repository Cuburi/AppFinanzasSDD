import type { PendingPurchaseSplit } from "./credit-card-purchase-split.port.js";

export type StoredCreditCardStatementPayment = {
  id: string;
  amount: number;
  paidAt: string;
  notes: string | null;
};

/** A closed statement frozen when it was first seen; dates are YYYY-MM-DD business dates. */
export type StoredCreditCardStatement = {
  id: string;
  creditCardId: string;
  periodStart: string;
  periodEnd: string;
  cutoffDate: string;
  dueDate: string;
  amount: number;
  /** false for v1.0 statements: they never show installments. */
  includesInstallments: boolean;
  payments: StoredCreditCardStatementPayment[];
};

/** A card expense inside a statement period. `paid` once an item payment linked it. */
export type StoredStatementPurchase = {
  id: string;
  description: string | null;
  amount: number;
  occurredAt: string;
  paid: boolean;
};

export type NewCreditCardStatement = Omit<StoredCreditCardStatement, "id" | "payments" | "includesInstallments">;

export type NewCreditCardStatementPayment = Omit<StoredCreditCardStatementPayment, "id">;

/** Reads available to a payment guard, executed with the payment's transaction client after the statement is locked. */
export type StatementPaymentGuardContext = {
  listPendingSplits(creditCardId: string, periodStart: string, periodEnd: string): Promise<PendingPurchaseSplit[]>;
};

export type CreditCardStatementRepository = {
  /** Returns the stored statement for (card, cutoff), creating it (with includesInstallments=true) with `statement.amount` only when missing. */
  findOrCreate(statement: NewCreditCardStatement): Promise<StoredCreditCardStatement>;
  findByIdForOwner(ownerId: string, id: string): Promise<StoredCreditCardStatement | null>;
  /** Card expenses of the period (oldest first) with their paid flag. */
  listPurchases(creditCardId: string, periodStart: string, periodEnd: string): Promise<StoredStatementPurchase[]>;
  /** Newest cutoff first. */
  listByCard(creditCardId: string): Promise<StoredCreditCardStatement[]>;
  /**
   * Runs `guard` against the statement as it is under a row lock, then stores the payment, all in one transaction.
   * The guard gets the statement and a context that reads inside that same transaction. It may be async.
   * Returns null when the statement does not exist for the owner; a throwing guard stores nothing.
   */
  addPayment(
    ownerId: string,
    statementId: string,
    payment: NewCreditCardStatementPayment,
    guard: (statement: StoredCreditCardStatement, context: StatementPaymentGuardContext) => void | Promise<void>,
  ): Promise<StoredCreditCardStatement | null>;
};
