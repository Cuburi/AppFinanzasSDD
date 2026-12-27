import { CreditCardValidationError } from "./credit-card.js";
import { cutoffDatesFrom } from "./statement-cycle.js";

export const MIN_INSTALLMENTS = 2;
export const MAX_INSTALLMENTS = 120;

export type InstallmentPlanInput = {
  totalAmount: number;
  installmentCount: number;
  /** Installments of an in-progress purchase already paid before it was registered in the app. */
  installmentsPaidBefore: number;
  /** YYYY-MM-DD business dates. */
  purchaseDate: string;
  today: string;
  closingDay: number;
};

export type PlannedInstallment = {
  number: number;
  amount: number;
  /** Cutoff of the statement that charges this installment. */
  cutoffDate: string;
  paidBeforeTracking: boolean;
};

export type InstallmentState = PlannedInstallment & { paidAt: string | null };

export type InstallmentSummary = {
  paidCount: number;
  remainingCount: number;
  remainingAmount: number;
  nextInstallment: Pick<PlannedInstallment, "number" | "amount" | "cutoffDate"> | null;
};

const toCents = (amount: number) => Math.round(amount * 100);
const fromCents = (cents: number) => cents / 100;

const isWholeNumberBetween = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;

const assertValidPlan = (input: InstallmentPlanInput) => {
  if (!isWholeNumberBetween(input.installmentCount, MIN_INSTALLMENTS, MAX_INSTALLMENTS)) {
    throw new CreditCardValidationError(`Las cuotas deben ser un número entero entre ${MIN_INSTALLMENTS} y ${MAX_INSTALLMENTS}.`);
  }
  if (!(input.totalAmount > 0)) throw new CreditCardValidationError("El total de la compra debe ser mayor que cero.");
  if (Math.floor(input.totalAmount / input.installmentCount) < 1) {
    throw new CreditCardValidationError("El total de la compra debe alcanzar al menos un peso por cuota.");
  }
  if (!isWholeNumberBetween(input.installmentsPaidBefore, 0, input.installmentCount - 1)) {
    throw new CreditCardValidationError(`Las cuotas ya pagadas deben ser un número entero entre 0 y ${input.installmentCount - 1}.`);
  }
  if (input.purchaseDate > input.today) throw new CreditCardValidationError("La fecha de compra no puede ser futura.");
};

/**
 * Splits a purchase into installments without interest: equal amounts to the peso, the last one takes the
 * difference (including any cents). Installment k is charged on the k-th cutoff from the purchase period.
 */
export const planInstallments = (input: InstallmentPlanInput): PlannedInstallment[] => {
  assertValidPlan(input);
  const totalCents = toCents(input.totalAmount);
  const regularCents = Math.floor(totalCents / (100 * input.installmentCount)) * 100;
  const lastCents = totalCents - regularCents * (input.installmentCount - 1);
  const cutoffs = cutoffDatesFrom(input.purchaseDate, input.closingDay, input.installmentCount);

  return cutoffs.map((cutoffDate, index) => ({
    number: index + 1,
    amount: fromCents(index === input.installmentCount - 1 ? lastCents : regularCents),
    cutoffDate,
    paidBeforeTracking: index < input.installmentsPaidBefore,
  }));
};

const isPaid = (installment: InstallmentState) => installment.paidBeforeTracking || installment.paidAt !== null;

export const summarizeInstallments = (installments: InstallmentState[]): InstallmentSummary => {
  const remaining = installments.filter((installment) => !isPaid(installment)).sort((left, right) => left.number - right.number);
  const next = remaining[0];
  return {
    paidCount: installments.length - remaining.length,
    remainingCount: remaining.length,
    remainingAmount: fromCents(remaining.reduce((total, installment) => total + toCents(installment.amount), 0)),
    nextInstallment: next ? { number: next.number, amount: next.amount, cutoffDate: next.cutoffDate } : null,
  };
};

/** Installments paid before tracking were never paid through the app; only app payments lock a purchase. */
export const hasInAppInstallmentPayments = (installments: InstallmentState[]) =>
  installments.some((installment) => !installment.paidBeforeTracking && installment.paidAt !== null);
