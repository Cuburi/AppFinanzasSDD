import test from "node:test";
import assert from "node:assert/strict";

import { CreditCardValidationError } from "./credit-card.js";
import { hasInAppInstallmentPayments, planInstallments, summarizeInstallments, type InstallmentPlanInput } from "./installment-plan.js";
import { cutoffDatesFrom } from "./statement-cycle.js";

const baseInput: InstallmentPlanInput = {
  totalAmount: 1_200_000,
  installmentCount: 12,
  installmentsPaidBefore: 0,
  purchaseDate: "2027-01-10",
  closingDay: 6,
  today: "2027-01-10",
};

test("splits the total in equal installments to the peso and puts the difference in the last one", () => {
  const plan = planInstallments({ ...baseInput, totalAmount: 1_000_000, installmentCount: 3 });

  assert.deepEqual(
    plan.map((installment) => installment.amount),
    [333_333, 333_333, 333_334],
  );
  assert.deepEqual(
    plan.map((installment) => installment.number),
    [1, 2, 3],
  );
});

test("keeps the cents of the total in the last installment", () => {
  const plan = planInstallments({ ...baseInput, totalAmount: 1_000.5, installmentCount: 3 });

  assert.deepEqual(
    plan.map((installment) => installment.amount),
    [333, 333, 334.5],
  );
});

test("installment 1 falls on the cutoff of the period that contains the purchase, then one per following cutoff", () => {
  const plan = planInstallments({ ...baseInput, installmentCount: 3 });

  assert.deepEqual(
    plan.map((installment) => installment.cutoffDate),
    ["2027-02-06", "2027-03-06", "2027-04-06"],
  );
});

test("a purchase on the cutoff day belongs to that cutoff", () => {
  const plan = planInstallments({ ...baseInput, purchaseDate: "2027-01-06", today: "2027-01-06", installmentCount: 2 });

  assert.deepEqual(
    plan.map((installment) => installment.cutoffDate),
    ["2027-01-06", "2027-02-06"],
  );
});

test("clamps the closing day to short months like statements do", () => {
  const plan = planInstallments({ ...baseInput, closingDay: 31, purchaseDate: "2027-01-31", today: "2027-01-31", installmentCount: 3 });

  assert.deepEqual(
    plan.map((installment) => installment.cutoffDate),
    ["2027-01-31", "2027-02-28", "2027-03-31"],
  );
});

test("marks the installments already paid before tracking an in-progress purchase", () => {
  const plan = planInstallments({ ...baseInput, purchaseDate: "2026-09-10", installmentsPaidBefore: 4 });

  assert.deepEqual(
    plan.map((installment) => installment.paidBeforeTracking),
    [true, true, true, true, false, false, false, false, false, false, false, false],
  );
});

const rejects = (input: Partial<InstallmentPlanInput>, message: string) => {
  assert.throws(
    () => planInstallments({ ...baseInput, ...input }),
    (error: unknown) => error instanceof CreditCardValidationError && error.message === message,
  );
};

test("rejects invalid installment plans with a Spanish message", () => {
  rejects({ installmentCount: 1 }, "Las cuotas deben ser un número entero entre 2 y 120.");
  rejects({ installmentCount: 121 }, "Las cuotas deben ser un número entero entre 2 y 120.");
  rejects({ installmentCount: 2.5 }, "Las cuotas deben ser un número entero entre 2 y 120.");
  rejects({ totalAmount: 0 }, "El total de la compra debe ser mayor que cero.");
  rejects({ totalAmount: 1, installmentCount: 2 }, "El total de la compra debe alcanzar al menos un peso por cuota.");
  rejects({ installmentsPaidBefore: -1 }, "Las cuotas ya pagadas deben ser un número entero entre 0 y 11.");
  rejects({ installmentsPaidBefore: 12 }, "Las cuotas ya pagadas deben ser un número entero entre 0 y 11.");
  rejects({ purchaseDate: "2027-01-11" }, "La fecha de compra no puede ser futura.");
});

test("summarizes installments paid, remaining, amount still owed and the next one", () => {
  const installments = [
    { number: 1, amount: 100, cutoffDate: "2027-02-06", paidAt: null, paidBeforeTracking: true },
    { number: 2, amount: 100, cutoffDate: "2027-03-06", paidAt: "2027-03-10", paidBeforeTracking: false },
    { number: 3, amount: 100, cutoffDate: "2027-04-06", paidAt: null, paidBeforeTracking: false },
    { number: 4, amount: 100.5, cutoffDate: "2027-05-06", paidAt: null, paidBeforeTracking: false },
  ];

  assert.deepEqual(summarizeInstallments(installments), {
    paidCount: 2,
    remainingCount: 2,
    remainingAmount: 200.5,
    nextInstallment: { number: 3, amount: 100, cutoffDate: "2027-04-06" },
  });
  assert.equal(hasInAppInstallmentPayments(installments), true);
  assert.equal(hasInAppInstallmentPayments([installments[0], installments[2]]), false);
});

test("a fully paid purchase has no next installment and owes nothing", () => {
  const summary = summarizeInstallments([{ number: 1, amount: 50, cutoffDate: "2027-02-06", paidAt: null, paidBeforeTracking: true }]);

  assert.deepEqual(summary, { paidCount: 1, remainingCount: 0, remainingAmount: 0, nextInstallment: null });
});

test("S11: a purchase on the cutoff day is charged on that cutoff, the next day on the following one", () => {
  assert.deepEqual(cutoffDatesFrom("2027-02-06", 6, 2), ["2027-02-06", "2027-03-06"]);
  assert.deepEqual(cutoffDatesFrom("2027-02-07", 6, 2), ["2027-03-06", "2027-04-06"]);
  assert.deepEqual(cutoffDatesFrom("2027-02-28", 31, 3), ["2027-02-28", "2027-03-31", "2027-04-30"]);
});

test("S10: cents go to the last installment and the sum always equals the total", () => {
  const base = { installmentsPaidBefore: 0, today: "2027-03-01", closingDay: 6, purchaseDate: "2027-01-10" };
  assert.deepEqual(
    planInstallments({ ...base, totalAmount: 100.99, installmentCount: 3 }).map((installment) => installment.amount),
    [33, 33, 34.99],
  );
  for (let count = 2; count <= 120; count++) {
    const plan = planInstallments({ ...base, totalAmount: 1_234_567.89, installmentCount: count });
    assert.equal(
      plan.reduce((sum, installment) => sum + Math.round(installment.amount * 100), 0),
      123_456_789,
    );
  }
});
