import test from "node:test";
import assert from "node:assert/strict";

import { summarizeStatementPayments } from "./statement-status.js";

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
