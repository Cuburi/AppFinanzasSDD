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
