import test from "node:test";
import assert from "node:assert/strict";

import { CreditCardValidationError, rehydrateCreditCard, type CreditCard, type NewCreditCard } from "../../domain/credit-card.js";
import type { CreditCardInstallmentRepository, StoredCreditCardInstallmentLine } from "../ports/credit-card-installment-repository.port.js";
import type { CreditCardMovementSummaryPort } from "../ports/credit-card-movement-summary.port.js";
import type { CreditCardRepository } from "../ports/credit-card-repository.port.js";
import type { CreditCardStatementRepository, StoredCreditCardStatement } from "../ports/credit-card-statement-repository.port.js";
import type { CreditCardPurchaseSplitPort } from "../ports/credit-card-purchase-split.port.js";
import { CreditCardNotFoundError, CreditCardStatementNotFoundError, CreditCardStatementPaymentError, createCreditCardUseCases } from "./credit-card-use-cases.js";

const noPendingSplits: CreditCardPurchaseSplitPort = { async listPendingInPeriod() { return []; } };

const buildCard = (id: string, ownerId = "owner-1", name = "Main", active = true): CreditCard =>
  rehydrateCreditCard({ id, ownerId, issuer: "Visa", name, limit: null, closingDay: 15, dueDay: 12, active });

const createRepositoryStub = (initial: CreditCard[] = [buildCard("card-1")]) => {
  const cards = [...initial];
  const calls: unknown[] = [];
  const repository: CreditCardRepository = {
    async findAllByOwner(ownerId, filter) {
      calls.push({ findAllByOwner: { ownerId, filter } });
      return cards.filter((card) => card.ownerId === ownerId && (filter.active === "all" || card.active === filter.active));
    },
    async findByIdForOwner(ownerId, id) {
      calls.push({ findByIdForOwner: { ownerId, id } });
      return cards.find((card) => card.ownerId === ownerId && card.id === id) ?? null;
    },
    async findByNameForOwner(ownerId, name) {
      calls.push({ findByNameForOwner: { ownerId, name } });
      return cards.find((card) => card.ownerId === ownerId && card.name.toLocaleLowerCase() === name.toLocaleLowerCase()) ?? null;
    },
    async create(input: NewCreditCard) {
      calls.push({ create: input });
      const card = buildCard("created", input.ownerId, input.name, input.active);
      cards.push(card);
      return card;
    },
    async update(ownerId, id, input) {
      calls.push({ update: { ownerId, id, input } });
      const existing = cards.find((card) => card.ownerId === ownerId && card.id === id);
      if (!existing) throw new Error("Missing card in stub.");
      const updated = rehydrateCreditCard({ ...existing, ...input });
      cards.splice(cards.indexOf(existing), 1, updated);
      return updated;
    },
  };

  return { repository, calls };
};

const createMovementSummaryStub = (totals: Record<string, number> = {}) => {
  const calls: unknown[] = [];
  const movementSummary: CreditCardMovementSummaryPort = {
    async sumExpensesByCardInWindow(input) {
      calls.push(input);
      return totals[`${input.creditCardId}:${input.from.toISOString().slice(0, 10)}`] ?? 0;
    },
  };

  return { movementSummary, calls };
};

const line = (id: string, cutoffDate: string, amount: number, paid = false, description = "Televisor", number = 1, installmentCount = 3): StoredCreditCardInstallmentLine => ({
  id,
  purchaseId: `p-${description}`,
  description,
  number,
  installmentCount,
  amount,
  cutoffDate,
  paid,
});

const createInstallmentStub = (lines: StoredCreditCardInstallmentLine[] = []) => {
  const installments = {
    async listInstallmentsByCutoffs(_creditCardId: string, cutoffDates: string[]) {
      return lines.filter((candidate) => cutoffDates.includes(candidate.cutoffDate));
    },
    async listUnpaidInstallments() {
      return lines.filter((candidate) => !candidate.paid);
    },
  } as unknown as CreditCardInstallmentRepository;
  return { installments };
};

const createStatementStore = (pendingSplits: CreditCardPurchaseSplitPort = noPendingSplits) => {
  /** Whether the statement row lock is held, and the lock state each pending-split read saw. */
  let locked = false;
  const readsWhileLocked: boolean[] = [];
  const rows: StoredCreditCardStatement[] = [];
  let sequence = 0;
  const copy = (row: StoredCreditCardStatement): StoredCreditCardStatement => structuredClone(row);
  const statements: CreditCardStatementRepository = {
    async findOrCreate(statement) {
      const existing = rows.find((row) => row.creditCardId === statement.creditCardId && row.cutoffDate === statement.cutoffDate);
      if (existing) return copy(existing);
      const row = { ...statement, includesInstallments: true, id: `st-${++sequence}`, payments: [] };
      rows.push(row);
      return copy(row);
    },
    async findByIdForOwner(_ownerId, id) {
      const row = rows.find((candidate) => candidate.id === id);
      return row ? copy(row) : null;
    },
    async listPurchases() {
      return [];
    },
    async listByCard(creditCardId) {
      return rows.filter((row) => row.creditCardId === creditCardId).sort((a, b) => b.cutoffDate.localeCompare(a.cutoffDate)).map(copy);
    },
    async addPayment(_ownerId, statementId, payment, guard) {
      const row = rows.find((candidate) => candidate.id === statementId);
      if (!row) return null;
      locked = true;
      try {
        await guard(copy(row), { listPendingSplits: async (...args) => { readsWhileLocked.push(locked); return pendingSplits.listPendingInPeriod(...args); } });
      } finally {
        locked = false;
      }
      row.payments.push({ id: `pay-${++sequence}`, ...payment });
      return copy(row);
    },
  };
  return { statements, rows, readsWhileLocked };
};

test("credit card use cases create, list, and get owner-scoped cards", async () => {
  const { repository, calls } = createRepositoryStub([buildCard("card-1"), buildCard("card-2", "owner-2")]);
  const useCases = createCreditCardUseCases({ purchaseSplits: noPendingSplits, creditCards: repository, movementSummary: createMovementSummaryStub().movementSummary, statements: createStatementStore().statements, installments: createInstallmentStub().installments });

  const created = await useCases.createCreditCard("owner-1", { issuer: "Visa", name: "Travel", closingDay: 10, dueDay: 25 });
  const listed = await useCases.listCreditCards("owner-1", { active: true });
  const detail = await useCases.getCreditCard("owner-1", "card-1");

  assert.equal(created.name, "Travel");
  assert.deepEqual(listed.cards.map((card) => card.id), ["card-1", "created"]);
  assert.equal(detail.ownerId, "owner-1");
  assert.equal(calls.some((call) => JSON.stringify(call).includes("owner-2")), false);
});

test("credit card use cases reject duplicate names and another owner's card", async () => {
  const { repository } = createRepositoryStub([buildCard("card-1", "owner-1", "Main"), buildCard("card-2", "owner-2", "Other")]);
  const useCases = createCreditCardUseCases({ purchaseSplits: noPendingSplits, creditCards: repository, movementSummary: createMovementSummaryStub().movementSummary, statements: createStatementStore().statements, installments: createInstallmentStub().installments });

  await assert.rejects(
    () => useCases.createCreditCard("owner-1", { issuer: "Visa", name: " main ", closingDay: 10, dueDay: 25 }),
    CreditCardValidationError,
  );
  await assert.rejects(() => useCases.updateCreditCard("owner-1", "card-2", { name: "Renamed" }), CreditCardNotFoundError);
});

test("credit card use cases inactivate and reactivate owned cards", async () => {
  const { repository } = createRepositoryStub([buildCard("card-1", "owner-1", "Main", true)]);
  const useCases = createCreditCardUseCases({ purchaseSplits: noPendingSplits, creditCards: repository, movementSummary: createMovementSummaryStub().movementSummary, statements: createStatementStore().statements, installments: createInstallmentStub().installments });

  const inactive = await useCases.inactivateCreditCard("owner-1", "card-1");
  const active = await useCases.activateCreditCard("owner-1", "card-1");

  assert.equal(inactive.active, false);
  assert.equal(active.active, true);
});

test("credit card use cases return separate closed and open statement buckets for active owned cards", async () => {
  const { repository, calls: repositoryCalls } = createRepositoryStub([
    buildCard("card-1", "owner-1", "Main", true),
    buildCard("card-2", "owner-1", "Backup", true),
    buildCard("card-3", "owner-1", "Inactive", false),
    buildCard("card-4", "owner-2", "Other", true),
  ]);
  const { movementSummary, calls: movementCalls } = createMovementSummaryStub({
    "card-1:2026-05-16": 125.5,
    "card-1:2026-06-16": 75,
    "card-2:2026-05-16": 0,
    "card-2:2026-06-16": 20,
  });
  const useCases = createCreditCardUseCases({ purchaseSplits: noPendingSplits, creditCards: repository, movementSummary, statements: createStatementStore().statements, installments: createInstallmentStub().installments });

  const summary = await useCases.listCurrentStatementSummaries("owner-1", new Date("2026-07-10T12:00:00.000Z"));

  assert.equal(summary.estimation, "APP_ESTIMATED");
  assert.deepEqual(
    summary.cards.map((card) => ({ creditCardId: card.creditCardId, closedStatement: card.closedStatement, inProgressCycle: card.inProgressCycle, debt: card.debt })),
    [
      {
        creditCardId: "card-1",
        closedStatement: { id: "st-1", creditCardId: "card-1", periodStart: "2026-05-16", periodEnd: "2026-06-15", cutoffDate: "2026-06-15", dueDate: "2026-07-12", purchases: [], amount: 125.5, purchasesAmount: 125.5, installments: [], installmentsAmount: 0, installmentsPaidAmount: 0, purchasesPaidAmount: 0, paidAmount: 0, remainingAmount: 125.5, status: "PENDING", payments: [], pendingSplits: [] },
        inProgressCycle: { periodStart: "2026-06-16", periodEnd: "2026-07-15", cutoffDate: "2026-07-15", amount: 75, purchasesAmount: 75, installments: [], installmentsAmount: 0, installmentsPaidAmount: 0 },
        debt: { totalDebt: 200.5, remainingInstallments: 0, paidInFull: false },
      },
      {
        creditCardId: "card-2",
        closedStatement: { id: "st-2", creditCardId: "card-2", periodStart: "2026-05-16", periodEnd: "2026-06-15", cutoffDate: "2026-06-15", dueDate: "2026-07-12", purchases: [], amount: 0, purchasesAmount: 0, installments: [], installmentsAmount: 0, installmentsPaidAmount: 0, purchasesPaidAmount: 0, paidAmount: 0, remainingAmount: 0, status: "NO_CHARGES", payments: [], pendingSplits: [] },
        inProgressCycle: { periodStart: "2026-06-16", periodEnd: "2026-07-15", cutoffDate: "2026-07-15", amount: 20, purchasesAmount: 20, installments: [], installmentsAmount: 0, installmentsPaidAmount: 0 },
        debt: { totalDebt: 20, remainingInstallments: 0, paidInFull: true },
      },
    ],
  );
  assert.deepEqual(repositoryCalls.at(-1), { findAllByOwner: { ownerId: "owner-1", filter: { active: true } } });
  assert.deepEqual(
    movementCalls.map((call) => ({ creditCardId: (call as { creditCardId: string }).creditCardId, from: (call as { from: Date }).from.toISOString(), to: (call as { to: Date }).to.toISOString() })),
    [
      { creditCardId: "card-1", from: "2026-05-16T00:00:00.000Z", to: "2026-06-15T00:00:00.000Z" },
      { creditCardId: "card-1", from: "2026-06-16T00:00:00.000Z", to: "2026-07-15T00:00:00.000Z" },
      { creditCardId: "card-2", from: "2026-05-16T00:00:00.000Z", to: "2026-06-15T00:00:00.000Z" },
      { creditCardId: "card-2", from: "2026-06-16T00:00:00.000Z", to: "2026-07-15T00:00:00.000Z" },
    ],
  );
});

test("a closed statement is stored once and keeps its original amount when old expenses change", async () => {
  const { repository } = createRepositoryStub([buildCard("card-1")]);
  const totals: Record<string, number> = { "card-1:2026-05-16": 125_000, "card-1:2026-06-16": 40_000 };
  const { movementSummary } = createMovementSummaryStub(totals);
  const { statements, rows } = createStatementStore();
  const useCases = createCreditCardUseCases({ purchaseSplits: noPendingSplits, creditCards: repository, movementSummary, statements, installments: createInstallmentStub().installments });
  const today = new Date("2026-07-10T12:00:00.000Z");

  await useCases.listCurrentStatementSummaries("owner-1", today);
  totals["card-1:2026-05-16"] = 999_000;
  totals["card-1:2026-06-16"] = 55_000;
  const second = await useCases.listCurrentStatementSummaries("owner-1", today);

  assert.equal(rows.length, 1);
  assert.equal(second.cards[0].closedStatement.amount, 125_000);
  assert.equal(second.cards[0].inProgressCycle.amount, 55_000);
});

test("statement payments allow partial payments, reject overpayment and charge-free statements, and report the remaining balance", async () => {
  const { repository } = createRepositoryStub([buildCard("card-1"), buildCard("card-2", "owner-1", "Backup")]);
  const { movementSummary } = createMovementSummaryStub({ "card-1:2026-05-16": 100_000 });
  const { statements, rows } = createStatementStore();
  const useCases = createCreditCardUseCases({ purchaseSplits: noPendingSplits, creditCards: repository, movementSummary, statements, installments: createInstallmentStub().installments });
  const today = new Date("2026-07-10T12:00:00.000Z");
  const summary = await useCases.listCurrentStatementSummaries("owner-1", today);
  const charged = summary.cards.find((card) => card.creditCardId === "card-1")!.closedStatement;
  const empty = summary.cards.find((card) => card.creditCardId === "card-2")!.closedStatement;

  const partial = await useCases.registerStatementPayment("owner-1", charged.id, { amount: 40_000, paidAt: "2026-07-05", notes: "Primer abono" }, today);
  assert.deepEqual(
    { paidAmount: partial.paidAmount, remainingAmount: partial.remainingAmount, status: partial.status, payments: partial.payments },
    { paidAmount: 40_000, remainingAmount: 60_000, status: "PARTIAL", payments: [{ id: "pay-3", amount: 40_000, paidAt: "2026-07-05", notes: "Primer abono" }] },
  );

  await assert.rejects(() => useCases.registerStatementPayment("owner-1", charged.id, { amount: 60_000.01, paidAt: "2026-07-06", notes: null }, today), {
    name: "CreditCardStatementPaymentError",
    message: "El pago supera el saldo pendiente del extracto.",
  });
  assert.equal(rows.find((row) => row.id === charged.id)!.payments.length, 1);

  const paid = await useCases.registerStatementPayment("owner-1", charged.id, { amount: 60_000, paidAt: "2026-07-08", notes: null }, today);
  assert.deepEqual({ paidAmount: paid.paidAmount, remainingAmount: paid.remainingAmount, status: paid.status }, { paidAmount: 100_000, remainingAmount: 0, status: "PAID" });

  await assert.rejects(() => useCases.registerStatementPayment("owner-1", empty.id, { amount: 1, paidAt: "2026-07-08", notes: null }, today), {
    message: "Este extracto no tiene consumos para pagar.",
  });
  await assert.rejects(() => useCases.registerStatementPayment("owner-1", "missing", { amount: 1, paidAt: "2026-07-08", notes: null }, today), CreditCardStatementNotFoundError);
  assert.equal(new CreditCardStatementPaymentError("x").statusCode, 409);
  assert.equal(new CreditCardStatementNotFoundError().statusCode, 404);
});

test("statement history lists stored statements newest first and requires an owned card", async () => {
  const { repository } = createRepositoryStub([buildCard("card-1")]);
  const { movementSummary } = createMovementSummaryStub({ "card-1:2026-05-16": 10_000, "card-1:2026-06-16": 20_000 });
  const { statements } = createStatementStore();
  const useCases = createCreditCardUseCases({ purchaseSplits: noPendingSplits, creditCards: repository, movementSummary, statements, installments: createInstallmentStub().installments });

  await useCases.listCurrentStatementSummaries("owner-1", new Date("2026-07-10T12:00:00.000Z"));
  await useCases.listCurrentStatementSummaries("owner-1", new Date("2026-08-10T12:00:00.000Z"));
  const history = await useCases.listCardStatements("owner-1", "card-1", new Date("2026-08-10T12:00:00.000Z"));

  assert.equal(history.creditCardId, "card-1");
  assert.deepEqual(history.statements.map((statement) => [statement.cutoffDate, statement.amount, statement.status]), [
    ["2026-07-15", 20_000, "PENDING"],
    ["2026-06-15", 10_000, "OVERDUE"],
  ]);
  await assert.rejects(() => useCases.listCardStatements("owner-1", "missing"), CreditCardNotFoundError);
});

const cycleToday = new Date("2026-07-10T12:00:00.000Z");
// card-1 closes on the 15th: closed statement cutoff 2026-06-15, in-progress cutoff 2026-07-15.

test("S7: a statement's total is its purchases plus the installments of its own cutoff; other cutoffs are excluded", async () => {
  const { repository } = createRepositoryStub([buildCard("card-1")]);
  const { movementSummary } = createMovementSummaryStub({ "card-1:2026-05-16": 100_000, "card-1:2026-06-16": 40_000 });
  const lines = [
    line("i-closed", "2026-06-15", 300_000, true, "Televisor", 1),
    line("i-closed-2", "2026-06-15", 50_000, false, "Nevera", 2, 4),
    line("i-open", "2026-07-15", 200_000, false, "Televisor", 2),
    line("i-later", "2026-08-15", 999_000, false, "Televisor", 3),
  ];
  const useCases = createCreditCardUseCases({ purchaseSplits: noPendingSplits, creditCards: repository, movementSummary, statements: createStatementStore().statements, installments: createInstallmentStub(lines).installments });

  const [card] = (await useCases.listCurrentStatementSummaries("owner-1", cycleToday)).cards;
  const closed = card.closedStatement;
  assert.deepEqual(
    { amount: closed.amount, purchasesAmount: closed.purchasesAmount, installmentsAmount: closed.installmentsAmount, installmentsPaidAmount: closed.installmentsPaidAmount, paidAmount: closed.paidAmount, remainingAmount: closed.remainingAmount, status: closed.status },
    { amount: 450_000, purchasesAmount: 100_000, installmentsAmount: 350_000, installmentsPaidAmount: 300_000, paidAmount: 300_000, remainingAmount: 150_000, status: "PARTIAL" },
  );
  assert.deepEqual(closed.installments, [
    { id: "i-closed", description: "Televisor", number: 1, installmentCount: 3, amount: 300_000, paid: true, paymentSource: null },
    { id: "i-closed-2", description: "Nevera", number: 2, installmentCount: 4, amount: 50_000, paid: false, paymentSource: null },
  ]);
  assert.deepEqual(
    { amount: card.inProgressCycle.amount, purchasesAmount: card.inProgressCycle.purchasesAmount, installmentsAmount: card.inProgressCycle.installmentsAmount, ids: card.inProgressCycle.installments.map((i) => i.id) },
    { amount: 240_000, purchasesAmount: 40_000, installmentsAmount: 200_000, ids: ["i-open"] },
  );
});

test("a paid installment of a statement says how it was paid; unpaid and paid-before ones have no source", async () => {
  const { repository } = createRepositoryStub([buildCard("card-1")]);
  const { movementSummary } = createMovementSummaryStub({ "card-1:2026-05-16": 0, "card-1:2026-06-16": 0 });
  const lines = [{ ...line("i-pocket", "2026-06-15", 100_000, true), paymentSource: "POCKET" as const }, line("i-open", "2026-06-15", 50_000, false, "Nevera", 2, 4)];
  const useCases = createCreditCardUseCases({ purchaseSplits: noPendingSplits, creditCards: repository, movementSummary, statements: createStatementStore().statements, installments: createInstallmentStub(lines).installments });

  const [card] = (await useCases.listCurrentStatementSummaries("owner-1", cycleToday)).cards;
  assert.deepEqual(card.closedStatement.installments.map((item) => [item.id, item.paymentSource]), [["i-pocket", "POCKET"], ["i-open", null]]);
});

test("S14: a v1.0 statement (includesInstallments=false) keeps its numbers and never shows installments", async () => {
  const { repository } = createRepositoryStub([buildCard("card-1")]);
  const { statements, rows } = createStatementStore();
  rows.push({
    id: "old",
    creditCardId: "card-1",
    periodStart: "2026-05-16",
    periodEnd: "2026-06-15",
    cutoffDate: "2026-06-15",
    dueDate: "2026-07-12",
    amount: 100_000,
    includesInstallments: false,
    payments: [{ id: "pay-old", amount: 30_000, paidAt: "2026-07-01", notes: null }],
  });
  const lines = [line("i-closed", "2026-06-15", 300_000)];
  const useCases = createCreditCardUseCases({ purchaseSplits: noPendingSplits, creditCards: repository, movementSummary: createMovementSummaryStub().movementSummary, statements, installments: createInstallmentStub(lines).installments });

  const history = await useCases.listCardStatements("owner-1", "card-1", cycleToday);
  assert.deepEqual(history.statements[0], {
    id: "old",
    creditCardId: "card-1",
    periodStart: "2026-05-16",
    periodEnd: "2026-06-15",
    cutoffDate: "2026-06-15",
    dueDate: "2026-07-12",
    purchases: [],
    amount: 100_000,
    purchasesAmount: 100_000,
    installments: [],
    installmentsAmount: 0,
    installmentsPaidAmount: 0,
    purchasesPaidAmount: 30_000,
    paidAmount: 30_000,
    remainingAmount: 70_000,
    status: "PARTIAL",
    payments: [{ id: "pay-old", amount: 30_000, paidAt: "2026-07-01", notes: null }],
    pendingSplits: [],
  });

  const [card] = (await useCases.listCurrentStatementSummaries("owner-1", cycleToday)).cards;
  assert.equal(card.closedStatement.amount, 100_000);
  assert.deepEqual(card.closedStatement.installments, []);
  // Its installment is outside the v1.0 statement, so it is still owed.
  assert.deepEqual(card.debt, { totalDebt: 70_000 + 300_000, remainingInstallments: 1, paidInFull: false });
});

test("S8: card debt adds closed remaining, in-progress purchases and unpaid installments; paid in full is separate", async () => {
  const { repository } = createRepositoryStub([buildCard("card-1")]);
  const { movementSummary } = createMovementSummaryStub({ "card-1:2026-05-16": 100_000, "card-1:2026-06-16": 40_000 });
  const lines = [
    line("i-closed", "2026-06-15", 300_000, true),
    line("i-open", "2026-07-15", 200_000, false, "Televisor", 2),
    line("i-later", "2026-08-15", 150_000, false, "Televisor", 3),
  ];
  const { statements } = createStatementStore();
  const useCases = createCreditCardUseCases({ purchaseSplits: noPendingSplits, creditCards: repository, movementSummary, statements, installments: createInstallmentStub(lines).installments });

  const before = (await useCases.listCurrentStatementSummaries("owner-1", cycleToday)).cards[0];
  // closed remaining 100.000 (purchases) + in-progress purchases 40.000 + unpaid installments 200.000 + 150.000
  assert.deepEqual(before.debt, { totalDebt: 490_000, remainingInstallments: 2, paidInFull: false });

  await useCases.registerStatementPayment("owner-1", before.closedStatement.id, { amount: 100_000, paidAt: "2026-07-05", notes: null }, cycleToday);
  const after = (await useCases.listCurrentStatementSummaries("owner-1", cycleToday)).cards[0];
  assert.equal(after.closedStatement.status, "PAID");
  assert.deepEqual(after.debt, { totalDebt: 390_000, remainingInstallments: 2, paidInFull: true });
});

test("payments cap at the purchases remaining: installments of the statement do not raise the cap", async () => {
  const { repository } = createRepositoryStub([buildCard("card-1")]);
  const { movementSummary } = createMovementSummaryStub({ "card-1:2026-05-16": 100_000 });
  const lines = [line("i-closed", "2026-06-15", 300_000)];
  const useCases = createCreditCardUseCases({ purchaseSplits: noPendingSplits, creditCards: repository, movementSummary, statements: createStatementStore().statements, installments: createInstallmentStub(lines).installments });
  const closed = (await useCases.listCurrentStatementSummaries("owner-1", cycleToday)).cards[0].closedStatement;

  await assert.rejects(() => useCases.registerStatementPayment("owner-1", closed.id, { amount: 100_000.01, paidAt: "2026-07-05", notes: null }, cycleToday), {
    message: "El pago supera el saldo pendiente de compras del extracto.",
  });
  const paid = await useCases.registerStatementPayment("owner-1", closed.id, { amount: 100_000, paidAt: "2026-07-05", notes: null }, cycleToday);
  assert.deepEqual(
    { amount: paid.amount, purchasesPaidAmount: paid.purchasesPaidAmount, paidAmount: paid.paidAmount, remainingAmount: paid.remainingAmount, status: paid.status, installments: paid.installments.length },
    { amount: 400_000, purchasesPaidAmount: 100_000, paidAmount: 100_000, remainingAmount: 300_000, status: "PARTIAL", installments: 1 },
  );
  await assert.rejects(() => useCases.registerStatementPayment("owner-1", closed.id, { amount: 1, paidAt: "2026-07-06", notes: null }, cycleToday), {
    message: "El pago supera el saldo pendiente de compras del extracto.",
  });
});

test("a statement with installments but no purchases has no consumos to pay", async () => {
  const { repository } = createRepositoryStub([buildCard("card-1")]);
  const lines = [line("i-closed", "2026-06-15", 300_000)];
  const useCases = createCreditCardUseCases({ purchaseSplits: noPendingSplits, creditCards: repository, movementSummary: createMovementSummaryStub().movementSummary, statements: createStatementStore().statements, installments: createInstallmentStub(lines).installments });
  const closed = (await useCases.listCurrentStatementSummaries("owner-1", cycleToday)).cards[0].closedStatement;

  assert.equal(closed.status, "PENDING");
  await assert.rejects(() => useCases.registerStatementPayment("owner-1", closed.id, { amount: 1, paidAt: "2026-07-06", notes: null }, cycleToday), {
    message: "Este extracto no tiene consumos para pagar.",
  });
});

test("a statement amount payment is refused while a purchase of the statement has a pending split part, and stores nothing (S6)", async () => {
  const { repository } = createRepositoryStub([buildCard("card-1")]);
  const { movementSummary } = createMovementSummaryStub({ "card-1:2026-05-16": 100_000 });
  const queries: unknown[] = [];
  let pending = [{ splitId: "sp-1", movementId: "m-1", description: "TV", amount: 40_000, occurredAt: "2026-06-01" }];
  const purchaseSplits: CreditCardPurchaseSplitPort = { async listPendingInPeriod(...args) { queries.push(args); return pending; } };
  const { statements, rows, readsWhileLocked } = createStatementStore(purchaseSplits);
  const useCases = createCreditCardUseCases({ purchaseSplits, creditCards: repository, movementSummary, statements, installments: createInstallmentStub().installments });
  const today = new Date("2026-07-10T12:00:00.000Z");
  const charged = (await useCases.listCurrentStatementSummaries("owner-1", today)).cards[0]!.closedStatement;

  await assert.rejects(() => useCases.registerStatementPayment("owner-1", charged.id, { amount: 10_000, paidAt: "2026-07-05", notes: null }, today), (error: unknown) =>
    error instanceof CreditCardStatementPaymentError && error.statusCode === 409 && error.message === "Esta compra tiene una parte pendiente del mes siguiente: abrí el mes siguiente y resolvela, o cubrila desde un bolsillo o como plata externa al pagar el extracto.");
  assert.equal(rows[0]!.payments.length, 0);
  assert.deepEqual(queries, [["card-1", charged.periodStart, charged.periodEnd], ["card-1", charged.periodStart, charged.periodEnd]]); // the view read, then the payment guard
  assert.deepEqual(readsWhileLocked, [true]); // the guard reads the pending parts inside the locked unit of work, not before it

  pending = [];
  const paid = await useCases.registerStatementPayment("owner-1", charged.id, { amount: 10_000, paidAt: "2026-07-05", notes: null }, today);
  assert.equal(paid.paidAmount, 10_000);
});

test("the statement views list the pending split parts of the statement, read through the purchase split port (S8)", async () => {
  const { repository } = createRepositoryStub([buildCard("card-1")]);
  const { movementSummary } = createMovementSummaryStub({ "card-1:2026-05-16": 100_000 });
  const { statements } = createStatementStore();
  const queries: unknown[] = [];
  const pending = [{ splitId: "sp-1", movementId: "m-1", description: "TV", amount: 40_000, occurredAt: "2026-06-01" }];
  const purchaseSplits: CreditCardPurchaseSplitPort = { async listPendingInPeriod(...args) { queries.push(args); return pending; } };
  const useCases = createCreditCardUseCases({ purchaseSplits, creditCards: repository, movementSummary, statements, installments: createInstallmentStub().installments });
  const today = new Date("2026-07-10T12:00:00.000Z");

  const current = (await useCases.listCurrentStatementSummaries("owner-1", today)).cards[0]!.closedStatement;
  const history = (await useCases.listCardStatements("owner-1", "card-1", today)).statements;

  const expected = [{ splitId: "sp-1", movementId: "m-1", description: "TV", amount: 40_000 }];
  assert.deepEqual(current.pendingSplits, expected);
  assert.deepEqual(history.map((statement) => statement.pendingSplits), [expected]);
  assert.deepEqual(queries[0], ["card-1", current.periodStart, current.periodEnd]);
});
