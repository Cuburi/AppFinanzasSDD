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

export type NewCreditCardStatement = Omit<StoredCreditCardStatement, "id" | "payments" | "includesInstallments">;

export type NewCreditCardStatementPayment = Omit<StoredCreditCardStatementPayment, "id">;

export type CreditCardStatementRepository = {
  /** Returns the stored statement for (card, cutoff), creating it (with includesInstallments=true) with `statement.amount` only when missing. */
  findOrCreate(statement: NewCreditCardStatement): Promise<StoredCreditCardStatement>;
  findByIdForOwner(ownerId: string, id: string): Promise<StoredCreditCardStatement | null>;
  /** Newest cutoff first. */
  listByCard(creditCardId: string): Promise<StoredCreditCardStatement[]>;
  /**
   * Runs `guard` against the statement as it is under a row lock, then stores the payment.
   * Returns null when the statement does not exist for the owner; a throwing guard stores nothing.
   */
  addPayment(
    ownerId: string,
    statementId: string,
    payment: NewCreditCardStatementPayment,
    guard: (statement: StoredCreditCardStatement) => void,
  ): Promise<StoredCreditCardStatement | null>;
};
