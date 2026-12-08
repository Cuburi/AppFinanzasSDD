import test from "node:test";
import assert from "node:assert/strict";

import { CreditCardValidationError, rehydrateCreditCard, type CreditCard, type NewCreditCard } from "../../domain/credit-card.js";
import type { CreditCardMovementSummaryPort } from "../ports/credit-card-movement-summary.port.js";
import type { CreditCardRepository } from "../ports/credit-card-repository.port.js";
import type { CreditCardStatementRepository, StoredCreditCardStatement } from "../ports/credit-card-statement-repository.port.js";
import { CreditCardNotFoundError, CreditCardStatementNotFoundError, CreditCardStatementPaymentError, createCreditCardUseCases } from "./credit-card-use-cases.js";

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

const createStatementStore = () => {
  const rows: StoredCreditCardStatement[] = [];
  let sequence = 0;
  const copy = (row: StoredCreditCardStatement): StoredCreditCardStatement => structuredClone(row);
  const statements: CreditCardStatementRepository = {
    async findOrCreate(statement) {
      const existing = rows.find((row) => row.creditCardId === statement.creditCardId && row.cutoffDate === statement.cutoffDate);
      if (existing) return copy(existing);
      const row = { ...statement, id: `st-${++sequence}`, payments: [] };
      rows.push(row);
      return copy(row);
    },
    async findByIdForOwner(_ownerId, id) {
      const row = rows.find((candidate) => candidate.id === id);
      return row ? copy(row) : null;
    },
    async listByCard(creditCardId) {
      return rows.filter((row) => row.creditCardId === creditCardId).sort((a, b) => b.cutoffDate.localeCompare(a.cutoffDate)).map(copy);
    },
    async addPayment(_ownerId, statementId, payment, guard) {
      const row = rows.find((candidate) => candidate.id === statementId);
      if (!row) return null;
      guard(copy(row));
      row.payments.push({ id: `pay-${++sequence}`, ...payment });
      return copy(row);
    },
  };
  return { statements, rows };
};

test("credit card use cases create, list, and get owner-scoped cards", async () => {
  const { repository, calls } = createRepositoryStub([buildCard("card-1"), buildCard("card-2", "owner-2")]);
  const useCases = createCreditCardUseCases({ creditCards: repository, movementSummary: createMovementSummaryStub().movementSummary, statements: createStatementStore().statements });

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
  const useCases = createCreditCardUseCases({ creditCards: repository, movementSummary: createMovementSummaryStub().movementSummary, statements: createStatementStore().statements });

  await assert.rejects(
    () => useCases.createCreditCard("owner-1", { issuer: "Visa", name: " main ", closingDay: 10, dueDay: 25 }),
    CreditCardValidationError,
  );
  await assert.rejects(() => useCases.updateCreditCard("owner-1", "card-2", { name: "Renamed" }), CreditCardNotFoundError);
});

test("credit card use cases inactivate and reactivate owned cards", async () => {
  const { repository } = createRepositoryStub([buildCard("card-1", "owner-1", "Main", true)]);
  const useCases = createCreditCardUseCases({ creditCards: repository, movementSummary: createMovementSummaryStub().movementSummary, statements: createStatementStore().statements });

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
  const useCases = createCreditCardUseCases({ creditCards: repository, movementSummary, statements: createStatementStore().statements });

  const summary = await useCases.listCurrentStatementSummaries("owner-1", new Date("2026-07-10T12:00:00.000Z"));

  assert.equal(summary.estimation, "APP_ESTIMATED");
  assert.deepEqual(
    summary.cards.map((card) => ({ creditCardId: card.creditCardId, closedStatement: card.closedStatement, inProgressCycle: card.inProgressCycle })),
    [
      {
        creditCardId: "card-1",
        closedStatement: { id: "st-1", creditCardId: "card-1", periodStart: "2026-05-16", periodEnd: "2026-06-15", cutoffDate: "2026-06-15", dueDate: "2026-07-12", amount: 125.5, paidAmount: 0, remainingAmount: 125.5, status: "PENDING", payments: [] },
        inProgressCycle: { periodStart: "2026-06-16", periodEnd: "2026-07-15", cutoffDate: "2026-07-15", amount: 75 },
      },
      {
        creditCardId: "card-2",
        closedStatement: { id: "st-2", creditCardId: "card-2", periodStart: "2026-05-16", periodEnd: "2026-06-15", cutoffDate: "2026-06-15", dueDate: "2026-07-12", amount: 0, paidAmount: 0, remainingAmount: 0, status: "NO_CHARGES", payments: [] },
        inProgressCycle: { periodStart: "2026-06-16", periodEnd: "2026-07-15", cutoffDate: "2026-07-15", amount: 20 },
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
  const useCases = createCreditCardUseCases({ creditCards: repository, movementSummary, statements });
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
  const useCases = createCreditCardUseCases({ creditCards: repository, movementSummary, statements });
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
  const useCases = createCreditCardUseCases({ creditCards: repository, movementSummary, statements });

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
