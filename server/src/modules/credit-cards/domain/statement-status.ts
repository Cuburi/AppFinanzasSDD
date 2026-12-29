export type StatementStatus = "PENDING" | "PARTIAL" | "PAID" | "OVERDUE" | "NO_CHARGES";

export type StatementPaymentSummary = {
  paidAmount: number;
  remainingAmount: number;
  status: StatementStatus;
};

export const toCents = (amount: number) => Math.round(amount * 100);
const fromCents = (cents: number) => cents / 100;

/**
 * Derives what is left to pay on a stored statement. Integer cents avoid 0.1 + 0.2 drift.
 * Business dates are YYYY-MM-DD strings, so lexical comparison is calendar comparison.
 * Paying never touches monthly availability: card expenses already counted when they were registered.
 */
export const summarizeStatementPayments = (input: {
  amount: number;
  dueDate: string;
  today: string;
  payments: Array<{ amount: number }>;
}): StatementPaymentSummary => {
  const amountCents = toCents(input.amount);
  const paidCents = input.payments.reduce((total, payment) => total + toCents(payment.amount), 0);
  const remainingCents = Math.max(amountCents - paidCents, 0);
  const summary = { paidAmount: fromCents(paidCents), remainingAmount: fromCents(remainingCents) };

  if (amountCents === 0) return { ...summary, status: "NO_CHARGES" };
  if (remainingCents === 0) return { ...summary, status: "PAID" };
  if (input.today > input.dueDate) return { ...summary, status: "OVERDUE" };
  return { ...summary, status: paidCents > 0 ? "PARTIAL" : "PENDING" };
};

export type StatementTotalsSummary = StatementPaymentSummary & {
  amount: number;
  purchasesPaidAmount: number;
  purchasesRemainingAmount: number;
  installmentsAmount: number;
  installmentsPaidAmount: number;
};

/**
 * Statement totals when its installments are included (S7): `purchasesAmount` is the frozen single-purchase amount,
 * v1.0 amount payments only cover it, and installments are paid per item. With no installments the paid, remaining and
 * status values equal `summarizeStatementPayments` (S14).
 */
export const summarizeStatement = (input: {
  purchasesAmount: number;
  dueDate: string;
  today: string;
  payments: Array<{ amount: number }>;
  installments: Array<{ amount: number; paid: boolean }>;
}): StatementTotalsSummary => {
  const purchasesCents = toCents(input.purchasesAmount);
  const purchasesPaidCents = input.payments.reduce((total, payment) => total + toCents(payment.amount), 0);
  const installmentsCents = input.installments.reduce((total, installment) => total + toCents(installment.amount), 0);
  const installmentsPaidCents = input.installments.reduce((total, installment) => total + (installment.paid ? toCents(installment.amount) : 0), 0);
  const totalCents = purchasesCents + installmentsCents;
  const paidCents = purchasesPaidCents + installmentsPaidCents;
  const remainingCents = Math.max(totalCents - paidCents, 0);

  let status: StatementStatus;
  if (totalCents === 0) status = "NO_CHARGES";
  else if (remainingCents === 0) status = "PAID";
  else if (input.today > input.dueDate) status = "OVERDUE";
  else status = paidCents > 0 ? "PARTIAL" : "PENDING";

  return {
    amount: fromCents(totalCents),
    paidAmount: fromCents(paidCents),
    remainingAmount: fromCents(remainingCents),
    purchasesPaidAmount: fromCents(purchasesPaidCents),
    purchasesRemainingAmount: fromCents(Math.max(purchasesCents - purchasesPaidCents, 0)),
    installmentsAmount: fromCents(installmentsCents),
    installmentsPaidAmount: fromCents(installmentsPaidCents),
    status,
  };
};

export type CardDebtSummary = { totalDebt: number; remainingInstallments: number; paidInFull: boolean };

/**
 * Per-card debt (S8): the closed statement's remaining, the in-progress single purchases and every unpaid installment
 * not already inside the closed statement. A v1.0 closed statement never includes installments (S14).
 * Paid in full = the closed statement is PAID or has no charges; it is reported next to the total debt, not instead of it.
 */
export const summarizeCardDebt = (input: {
  closedRemainingAmount: number;
  closedStatus: StatementStatus;
  closedCutoffDate: string;
  closedIncludesInstallments: boolean;
  inProgressPurchasesAmount: number;
  unpaidInstallments: Array<{ amount: number; cutoffDate: string }>;
}): CardDebtSummary => {
  const outsideClosed = input.unpaidInstallments.filter((installment) => !(input.closedIncludesInstallments && installment.cutoffDate === input.closedCutoffDate));
  const totalCents =
    toCents(input.closedRemainingAmount) + toCents(input.inProgressPurchasesAmount) + outsideClosed.reduce((total, installment) => total + toCents(installment.amount), 0);
  return {
    totalDebt: fromCents(totalCents),
    remainingInstallments: input.unpaidInstallments.length,
    paidInFull: input.closedStatus === "PAID" || input.closedStatus === "NO_CHARGES",
  };
};
