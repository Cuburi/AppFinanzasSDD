import test from "node:test";
import assert from "node:assert/strict";
import { PaymentMethod } from "../../../lib/prisma-client.js";

import { parseExpenseHistoryQueryInput, parseRecordExpenseInput, parseUpdateExpenseInput } from "./expenses.dto.js";

test("expense DTO parsing rejects malformed record and history dates", () => {
  assert.throws(() => parseRecordExpenseInput("month-1", {
    sourceSubcategoryId: "subcategory-1", amount: 10, occurredAt: "not-a-date", paymentMethod: PaymentMethod.NON_CASH,
  }), { message: "Fecha del gasto debe ser una fecha válida en formato YYYY-MM-DD." });
  assert.throws(() => parseExpenseHistoryQueryInput("month-1", { from: "2026-05-01", to: "definitely-not-a-date" }), {
    message: "Fecha final debe ser una fecha válida en formato YYYY-MM-DD.",
  });
});

test("expense DTO parsing preserves calendar days and rejects timestamps and impossible dates", () => {
  for (const occurredAt of ["2026-10-31", "2026-01-01", "2028-02-29"]) {
    const payload = { amount: 20, occurredAt, paymentMethod: PaymentMethod.NON_CASH };
    assert.equal(parseRecordExpenseInput("month-1", payload).occurredAt, occurredAt);
    assert.equal(parseUpdateExpenseInput("month-1", "expense-1", payload).occurredAt, occurredAt);
  }
  for (const occurredAt of ["2026-02-29", "2026-04-31", "2026-10-31T20:00:00.000-05:00", "2026-10-31T00:00:00.000Z", "2026-01-01T01:00:00.000+05:30"]) {
    const payload = { amount: 20, occurredAt, paymentMethod: PaymentMethod.NON_CASH };
    assert.throws(() => parseRecordExpenseInput("month-1", payload), { message: "Fecha del gasto debe ser una fecha válida en formato YYYY-MM-DD." });
    assert.throws(() => parseUpdateExpenseInput("month-1", "expense-1", payload), { message: "Fecha del gasto debe ser una fecha válida en formato YYYY-MM-DD." });
  }
});

test("expense DTO parsing accepts optional credit-card references on record, update, and history filters", () => {
  const recordInput = parseRecordExpenseInput("month-1", {
    sourceSubcategoryId: "subcategory-1", amount: 42, occurredAt: "2026-05-10", paymentMethod: PaymentMethod.NON_CASH, creditCardId: "card-1",
  });
  const updateInput = parseUpdateExpenseInput("month-1", "expense-1", {
    sourceSubcategoryId: "subcategory-1", amount: 50, occurredAt: "2026-05-11", paymentMethod: PaymentMethod.NON_CASH, creditCardId: null,
  });
  const historyInput = parseExpenseHistoryQueryInput("month-1", { creditCardId: "card-1" });
  assert.equal(recordInput.creditCardId, "card-1");
  assert.equal(updateInput.creditCardId, null);
  assert.equal(historyInput.creditCardId, "card-1");
});

test("expense DTO parsing accepts an absent classification and preserves explicit null", () => {
  const omittedClassification = parseRecordExpenseInput("month-1", {
    amount: 42, occurredAt: "2026-05-10", paymentMethod: PaymentMethod.NON_CASH,
  });
  const explicitNullClassification = parseUpdateExpenseInput("month-1", "expense-1", {
    sourceSubcategoryId: null, amount: 50, occurredAt: "2026-05-11", paymentMethod: PaymentMethod.NON_CASH,
  });
  assert.equal(omittedClassification.sourceSubcategoryId, null);
  assert.equal(explicitNullClassification.sourceSubcategoryId, null);
});

test("expense DTO parsing accepts only the explicit uncategorized history filter", () => {
  assert.deepEqual(parseExpenseHistoryQueryInput("month-1", { classification: "UNCATEGORIZED" }), {
    monthId: "month-1", from: undefined, to: undefined, paymentMethod: undefined, subcategoryId: undefined, classification: "UNCATEGORIZED",
  });
  assert.throws(() => parseExpenseHistoryQueryInput("month-1", { classification: "uncategorized" }), /La clasificación debe ser UNCATEGORIZED/i);
});

test("expense DTO parsing reads the optional split of a card purchase on record and update", () => {
  const base = { amount: 100, occurredAt: "2026-05-10", paymentMethod: PaymentMethod.NON_CASH, creditCardId: "card-1" };
  const split = { nextMonthAmount: 50, nextSubcategoryId: " tpl-sub-1 " };

  assert.deepEqual(parseRecordExpenseInput("month-1", { ...base, split }).split, { nextMonthAmount: 50, nextSubcategoryId: "tpl-sub-1" });
  assert.deepEqual(parseUpdateExpenseInput("month-1", "expense-1", { ...base, split }).split, { nextMonthAmount: 50, nextSubcategoryId: "tpl-sub-1" });
  assert.equal("split" in parseRecordExpenseInput("month-1", base), false);
  assert.equal(parseRecordExpenseInput("month-1", { ...base, split: null }).split, null);
});

test("expense DTO parsing rejects a malformed split with Spanish messages", () => {
  const base = { amount: 100, occurredAt: "2026-05-10", paymentMethod: PaymentMethod.NON_CASH, creditCardId: "card-1" };

  assert.throws(() => parseRecordExpenseInput("month-1", { ...base, split: "50" }), { message: "El reparto debe indicar la parte del mes siguiente y su subcategoría." });
  assert.throws(() => parseRecordExpenseInput("month-1", { ...base, split: { nextMonthAmount: 0, nextSubcategoryId: "t" } }), { message: "Parte del mes siguiente debe ser mayor que cero." });
  assert.throws(() => parseRecordExpenseInput("month-1", { ...base, split: { nextMonthAmount: 50, nextSubcategoryId: "  " } }), { message: "Subcategoría del mes siguiente: valor obligatorio." });
});

test("expense DTO parsing treats an omitted or null next-month subcategory as uncategorized (S3, L19)", () => {
  const base = { amount: 100, occurredAt: "2026-05-10", paymentMethod: PaymentMethod.NON_CASH, creditCardId: "card-1" };

  assert.deepEqual(parseRecordExpenseInput("month-1", { ...base, split: { nextMonthAmount: 50 } }).split, { nextMonthAmount: 50, nextSubcategoryId: null });
  assert.deepEqual(parseRecordExpenseInput("month-1", { ...base, split: { nextMonthAmount: 50, nextSubcategoryId: null } }).split, { nextMonthAmount: 50, nextSubcategoryId: null });
  assert.deepEqual(parseUpdateExpenseInput("month-1", "expense-1", { ...base, split: { nextMonthAmount: 50 } }).split, { nextMonthAmount: 50, nextSubcategoryId: null });
});

test("expense DTO parsing accepts a pocket or external funding source, exclusive with the split", () => {
  const base = { sourceSubcategoryId: "subcategory-1", amount: 42, occurredAt: "2026-05-10", paymentMethod: PaymentMethod.NON_CASH, creditCardId: "card-1" };
  assert.deepEqual(parseRecordExpenseInput("month-1", { ...base, fundingSource: { type: "POCKET", pocketId: "pocket-1" } }).fundingSource, { type: "POCKET", pocketId: "pocket-1" });
  assert.deepEqual(parseRecordExpenseInput("month-1", { ...base, fundingSource: { type: "EXTERNAL" } }).fundingSource, { type: "EXTERNAL" });
  assert.deepEqual(parseUpdateExpenseInput("month-1", "expense-1", { ...base, fundingSource: { type: "EXTERNAL" } }).fundingSource, { type: "EXTERNAL" });
  assert.equal("fundingSource" in parseRecordExpenseInput("month-1", base), false);
  assert.throws(() => parseRecordExpenseInput("month-1", { ...base, fundingSource: { type: "EXTERNAL" }, split: { nextMonthAmount: 10, nextSubcategoryId: "tpl" } }), { message: "Elegí un solo origen: repartir entre meses o bolsillo/externo, no ambos." });
  for (const fundingSource of [null, "POCKET", { type: "CASH" }, { type: "POCKET" }, { type: "POCKET", pocketId: "  " }]) {
    assert.throws(() => parseRecordExpenseInput("month-1", { ...base, fundingSource }), { message: "El origen del dinero debe ser un bolsillo (con su identificador) o externo." });
  }
});
