import type { InstallmentPaymentSourceInput, PendingSplitResolutionSource } from "../../shared/types.js";
import type { PendingPurchaseSplit } from "./credit-card-purchase-split.port.js";
import type { StoredCreditCardInstallmentLine, StoredCreditCardInstallmentPurchase } from "./credit-card-installment-repository.port.js";
import type { StoredCreditCardStatement, StoredStatementPurchase } from "./credit-card-statement-repository.port.js";

/** An installment locked for payment, with the card data its funding description needs. */
export type PayableInstallment = StoredCreditCardInstallmentLine & { creditCardId: string; cardName: string };

export type LockedInstallmentPurchase = { purchase: StoredCreditCardInstallmentPurchase; cardName: string };

/** Funding that moves money in the app: the month (S4 current month) or a pocket. External payments need no funding. */
export type InstallmentFundingRequest = {
  source: Exclude<InstallmentPaymentSourceInput, { type: "EXTERNAL" }>;
  amount: number;
  description: string;
  paidAt: string;
};

export type InstallmentPaymentMark = {
  installmentId: string;
  paidAt: string;
  source: InstallmentPaymentSourceInput["type"];
  /** Funding movement; null for external payments. */
  movementId: string | null;
};

/**
 * Everything one payment changes, bound to a single database transaction: the funding movement (through the
 * monthly-cycle rules) and the credit-card marks commit or roll back together.
 */
export type InstallmentPaymentTransaction = {
  /** Locks the statement row; null when it does not exist for the owner. */
  lockStatement(ownerId: string, statementId: string): Promise<StoredCreditCardStatement | null>;
  /** Card expenses of the statement period with their paid flag. */
  listStatementPurchases(creditCardId: string, periodStart: string, periodEnd: string): Promise<StoredStatementPurchase[]>;
  /** Locks the purchases and installments (in a fixed order) and returns those that exist for the owner. */
  lockInstallments(ownerId: string, installmentIds: string[]): Promise<PayableInstallment[]>;
  /** Locks (purchases first, then installments, in id order) and returns every installment of the card whose cutoff is `cutoffDate`, paid or not, read after locking. */
  lockStatementInstallments(ownerId: string, creditCardId: string, cutoffDate: string): Promise<PayableInstallment[]>;
  /** Locks the purchase and all its installments; null when it does not exist for the owner. */
  lockInstallmentPurchase(ownerId: string, purchaseId: string): Promise<LockedInstallmentPurchase | null>;
  /** PENDING split parts of the card expenses dated inside the statement period (read inside the transaction). */
  listPendingSplits(creditCardId: string, periodStart: string, periodEnd: string): Promise<PendingPurchaseSplit[]>;
  /** Resolves a pending split part from a pocket (a withdrawal through the monthly-cycle rules) or as external (no movement). */
  resolveSplit(request: { splitId: string; source: PendingSplitResolutionSource; paidAt: string }): Promise<void>;
  /** Creates the monthly-cycle movement for the request and returns its id. */
  fund(request: InstallmentFundingRequest): Promise<string>;
  markInstallmentsPaid(marks: InstallmentPaymentMark[]): Promise<void>;
  /** Stores one payment (amount of the purchases) and links the paid card expenses. */
  addPurchasesPayment(statementId: string, payment: { amount: number; paidAt: string; movementIds: string[] }): Promise<void>;
};

export type InstallmentPaymentUnitOfWork = {
  /** Runs `work` in one transaction; anything thrown rolls back every change made through the transaction. */
  run<T>(work: (transaction: InstallmentPaymentTransaction) => Promise<T>): Promise<T>;
};
