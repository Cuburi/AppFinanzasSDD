import test from "node:test";
import assert from "node:assert/strict";

import { summarizeCardDebt, summarizeStatement, summarizeStatementPayments } from "./statement-status.js";

const base = { amount: 100_000, dueDate: "2026-07-28", today: "2026-07-20" };

test("a statement with no charges reports NO_CHARGES and nothing to pay", () => {
  assert.deepEqual(summarizeStatementPayments({ ...base, amount: 0, payments: [] }), { paidAmount: 0, remainingAmount: 0, status: "NO_CHARGES" });
});

test("an unpaid statement before its due date is PENDING", () => {
  assert.deepEqual(summarizeStatementPayments({ ...base, payments: [] }), { paidAmount: 0, remainingAmount: 100_000, status: "PENDING" });
});

test("partial payments before the due date are PARTIAL with the exact remaining balance", () => {
  assert.deepEqual(summarizeStatementPayments({ ...base, payments: [{ amount: 30_000.1 }, { amount: 19_999.9 }] }), {
    paidAmount: 50_000,
    remainingAmount: 50_000,
    status: "PARTIAL",
  });
});

test("payments that reach the statement amount are PAID even after the due date", () => {
  assert.deepEqual(summarizeStatementPayments({ ...base, today: "2026-08-15", payments: [{ amount: 60_000 }, { amount: 40_000 }] }), {
    paidAmount: 100_000,
    remainingAmount: 0,
    status: "PAID",
  });
});

test("an unpaid or partially paid statement after its due date is OVERDUE; the due date itself is not", () => {
  assert.equal(summarizeStatementPayments({ ...base, today: "2026-07-28", payments: [] }).status, "PENDING");
  assert.equal(summarizeStatementPayments({ ...base, today: "2026-07-29", payments: [] }).status, "OVERDUE");
  assert.deepEqual(summarizeStatementPayments({ ...base, today: "2026-07-29", payments: [{ amount: 10_000 }] }), {
    paidAmount: 10_000,
    remainingAmount: 90_000,
    status: "OVERDUE",
  });
});

const withInstallments = { dueDate: "2026-07-28", today: "2026-07-20" };

test("a statement total is its purchases plus its installments, and installments paid count toward what is paid", () => {
  assert.deepEqual(
    summarizeStatement({ ...withInstallments, purchasesAmount: 100_000, payments: [{ amount: 40_000 }], installments: [{ amount: 300_000, paid: true }, { amount: 200_000.5, paid: false }] }),
    {
      amount: 600_000.5,
      paidAmount: 340_000,
      remainingAmount: 260_000.5,
      purchasesPaidAmount: 40_000,
      purchasesRemainingAmount: 60_000,
      installmentsAmount: 500_000.5,
      installmentsPaidAmount: 300_000,
      status: "PARTIAL",
    },
  );
});

test("a statement with only installments is not NO_CHARGES and is PAID once they are all paid", () => {
  const pending = summarizeStatement({ ...withInstallments, purchasesAmount: 0, payments: [], installments: [{ amount: 50_000, paid: false }] });
  assert.equal(pending.status, "PENDING");
  assert.equal(pending.purchasesRemainingAmount, 0);
  assert.equal(summarizeStatement({ ...withInstallments, today: "2026-08-01", purchasesAmount: 0, payments: [], installments: [{ amount: 50_000, paid: false }] }).status, "OVERDUE");
  assert.equal(summarizeStatement({ ...withInstallments, purchasesAmount: 0, payments: [], installments: [{ amount: 50_000, paid: true }] }).status, "PAID");
  assert.equal(summarizeStatement({ ...withInstallments, purchasesAmount: 0, payments: [], installments: [] }).status, "NO_CHARGES");
});

test("a statement without installments yields exactly the v1.0 amounts and status (S14)", () => {
  for (const payments of [[], [{ amount: 30_000.1 }, { amount: 19_999.9 }], [{ amount: 100_000 }]]) {
    for (const today of ["2026-07-20", "2026-08-15"]) {
      const legacy = summarizeStatementPayments({ amount: 100_000, dueDate: "2026-07-28", today, payments });
      const extended = summarizeStatement({ purchasesAmount: 100_000, dueDate: "2026-07-28", today, payments, installments: [] });
      assert.deepEqual({ paidAmount: extended.paidAmount, remainingAmount: extended.remainingAmount, status: extended.status }, legacy);
      assert.equal(extended.amount, 100_000);
    }
  }
});

test("card debt adds the closed remaining, in-progress purchases and unpaid installments outside the closed statement", () => {
  const debt = summarizeCardDebt({
    closedRemainingAmount: 100_000,
    closedStatus: "PENDING",
    closedCutoffDate: "2026-06-15",
    closedIncludesInstallments: true,
    inProgressPurchasesAmount: 20_000,
    unpaidInstallments: [
      { amount: 300_000, cutoffDate: "2026-06-15" },
      { amount: 300_000, cutoffDate: "2026-07-15" },
      { amount: 300_000.5, cutoffDate: "2026-08-15" },
    ],
  });
  assert.deepEqual(debt, { totalDebt: 720_000.5, remainingInstallments: 3, paidInFull: false });
});

test("card debt counts a v1.0 closed statement's installments (never shown there) and reports paid in full for PAID or NO_CHARGES", () => {
  const base = { closedCutoffDate: "2026-06-15", inProgressPurchasesAmount: 0, unpaidInstallments: [{ amount: 300_000, cutoffDate: "2026-06-15" }] };
  assert.deepEqual(summarizeCardDebt({ ...base, closedRemainingAmount: 0, closedStatus: "PAID", closedIncludesInstallments: false }), { totalDebt: 300_000, remainingInstallments: 1, paidInFull: true });
  assert.equal(summarizeCardDebt({ ...base, closedRemainingAmount: 0, closedStatus: "NO_CHARGES", closedIncludesInstallments: true, unpaidInstallments: [] }).paidInFull, true);
  assert.equal(summarizeCardDebt({ ...base, closedRemainingAmount: 5, closedStatus: "OVERDUE", closedIncludesInstallments: true, unpaidInstallments: [] }).paidInFull, false);
});
