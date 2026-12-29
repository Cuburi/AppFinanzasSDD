export type StoredCreditCardInstallment = {
  id: string;
  number: number;
  amount: number;
  /** YYYY-MM-DD cutoff of the statement that charges it. */
  cutoffDate: string;
  paidBeforeTracking: boolean;
  paidAt: string | null;
  /** Set when paid in the app; absent or null otherwise. */
  paymentSource?: "CURRENT_MONTH" | "POCKET" | "EXTERNAL" | null;
};

export type StoredCreditCardInstallmentPurchase = {
  id: string;
  creditCardId: string;
  description: string;
  totalAmount: number;
  installmentCount: number;
  purchaseDate: string;
  installmentsPaidBefore: number;
  /** Ordered by installment number. */
  installments: StoredCreditCardInstallment[];
};

/** One installment with the purchase data a statement shows. */
export type StoredCreditCardInstallmentLine = {
  id: string;
  purchaseId: string;
  description: string;
  number: number;
  installmentCount: number;
  amount: number;
  cutoffDate: string;
  /** Paid before tracking or paid in the app. */
  paid: boolean;
  paymentSource?: "CURRENT_MONTH" | "POCKET" | "EXTERNAL" | null;
};

export type NewCreditCardInstallmentPurchase = Omit<StoredCreditCardInstallmentPurchase, "id" | "installments"> & {
  installments: Array<Omit<StoredCreditCardInstallment, "id" | "paidAt">>;
};

export type CreditCardInstallmentRepository = {
  create(purchase: NewCreditCardInstallmentPurchase): Promise<StoredCreditCardInstallmentPurchase>;
  /** Oldest purchase first. */
  listByCard(creditCardId: string): Promise<StoredCreditCardInstallmentPurchase[]>;
  /**
   * Runs `guard` against the purchase as it is under a row lock, then replaces its data and installments.
   * Returns null when the purchase does not exist for the owner; a throwing guard changes nothing.
   */
  replace(
    ownerId: string,
    id: string,
    purchase: NewCreditCardInstallmentPurchase,
    guard: (current: StoredCreditCardInstallmentPurchase) => void,
  ): Promise<StoredCreditCardInstallmentPurchase | null>;
  /** Same locking contract as `replace`; returns false when the purchase does not exist for the owner. */
  delete(ownerId: string, id: string, guard: (current: StoredCreditCardInstallmentPurchase) => void): Promise<boolean>;
  findByIdForOwner(ownerId: string, id: string): Promise<StoredCreditCardInstallmentPurchase | null>;
  /** Installments of the card whose cutoff is one of `cutoffDates`, ordered by cutoff, purchase date, number. */
  listInstallmentsByCutoffs(creditCardId: string, cutoffDates: string[]): Promise<StoredCreditCardInstallmentLine[]>;
  /** Every installment of the card not paid yet (neither before tracking nor in the app), ordered like the above. */
  listUnpaidInstallments(creditCardId: string): Promise<StoredCreditCardInstallmentLine[]>;
};
