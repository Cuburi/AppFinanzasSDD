import test from "node:test";
import assert from "node:assert/strict";

import type { CreditCardInstallmentRepository, StoredCreditCardInstallmentLine } from "../ports/credit-card-installment-repository.port.js";
import type { InstallmentFundingRequest, InstallmentPaymentTransaction, InstallmentPaymentUnitOfWork, PayableInstallment } from "../ports/installment-payment.port.js";
import type { CreditCardStatementRepository, StoredCreditCardStatement } from "../ports/credit-card-statement-repository.port.js";
import { CreditCardStatementNotFoundError, CreditCardStatementPaymentError } from "./credit-card-use-cases.js";
import { InstallmentPurchaseNotFoundError } from "./credit-card-installment-use-cases.js";
import { createCreditCardInstallmentPaymentUseCases, InstallmentFundingError, InstallmentPaymentConflictError } from "./credit-card-installment-payment-use-cases.js";
import { CreditCardValidationError } from "../../domain/credit-card.js";
import type { InstallmentPaymentSourceInput, RegisterItemPaymentInput } from "../../shared/types.js";

const TODAY = new Date("2026-12-27T12:00:00.000Z");
const OWNER = "owner-1";
const CUTOFF = "2026-12-06";

type Installment = { id: string; number: number; amount: number; cutoffDate: string; paidBeforeTracking: boolean; paidAt: string | null; paymentSource: "CURRENT_MONTH" | "POCKET" | "EXTERNAL" | null; movementId: string | null };
type World = {
  statements: Array<StoredCreditCardStatement & { ownerId: string }>;
  expenses: Array<{ id: string; creditCardId: string; description: string | null; amount: number; occurredAt: string }>;
  links: string[];
  purchases: Array<{ id: string; ownerId: string; creditCardId: string; description: string; totalAmount: number; installmentCount: number; purchaseDate: string; installmentsPaidBefore: number; installments: Installment[] }>;
  movements: Array<InstallmentFundingRequest & { id: string }>;
  /** Parts of a split card purchase deferred to the next month; `expenseId` is a card expense of `expenses`. */
  splits: Array<{ id: string; expenseId: string; amount: number; status: "PENDING" | "APPLIED" | "POCKET" | "EXTERNAL"; resolutionMovementId: string | null; resolvedAt: string | null }>;
};

const installment = (id: string, number: number, amount: number, cutoffDate = CUTOFF, extra: Partial<Installment> = {}): Installment => ({
  id, number, amount, cutoffDate, paidBeforeTracking: false, paidAt: null, paymentSource: null, movementId: null, ...extra,
});

const buildWorld = (): World => ({
  statements: [
    { id: "st-1", ownerId: OWNER, creditCardId: "card-1", periodStart: "2026-11-07", periodEnd: "2026-12-06", cutoffDate: CUTOFF, dueDate: "2026-12-20", amount: 150_000, includesInstallments: true, payments: [] },
    { id: "st-old", ownerId: OWNER, creditCardId: "card-1", periodStart: "2026-10-07", periodEnd: "2026-11-06", cutoffDate: "2026-11-06", dueDate: "2026-11-20", amount: 10_000, includesInstallments: false, payments: [] },
    { id: "st-other", ownerId: "owner-2", creditCardId: "card-2", periodStart: "2026-11-07", periodEnd: "2026-12-06", cutoffDate: CUTOFF, dueDate: "2026-12-20", amount: 1, includesInstallments: true, payments: [] },
  ],
  expenses: [
    { id: "m-1", creditCardId: "card-1", description: "Mercado", amount: 100_000, occurredAt: "2026-11-20" },
    { id: "m-2", creditCardId: "card-1", description: null, amount: 50_000, occurredAt: "2026-12-01" },
    { id: "m-prev", creditCardId: "card-1", description: "Anterior", amount: 10_000, occurredAt: "2026-10-20" },
    { id: "m-next", creditCardId: "card-1", description: "Siguiente", amount: 7_000, occurredAt: "2026-12-10" },
    { id: "m-other-card", creditCardId: "card-2", description: "Otra tarjeta", amount: 5_000, occurredAt: "2026-11-25" },
  ],
  links: [],
  purchases: [
    { id: "ip-1", ownerId: OWNER, creditCardId: "card-1", description: "Celular", totalAmount: 900_000, installmentCount: 3, purchaseDate: "2026-11-20", installmentsPaidBefore: 0,
      installments: [installment("i-1", 1, 300_000), installment("i-2", 2, 300_000, "2027-01-06"), installment("i-3", 3, 300_000, "2027-02-06")] },
    { id: "ip-2", ownerId: OWNER, creditCardId: "card-1", description: "Nevera", totalAmount: 400_000, installmentCount: 2, purchaseDate: "2026-11-21", installmentsPaidBefore: 0,
      installments: [installment("n-1", 1, 200_000), installment("n-2", 2, 200_000, "2027-01-06")] },
    { id: "ip-old", ownerId: OWNER, creditCardId: "card-1", description: "Vieja", totalAmount: 200_000, installmentCount: 2, purchaseDate: "2026-10-01", installmentsPaidBefore: 1,
      installments: [installment("o-1", 1, 100_000, "2026-11-06", { paidBeforeTracking: true }), installment("o-2", 2, 100_000, CUTOFF)] },
    { id: "ip-done", ownerId: OWNER, creditCardId: "card-1", description: "Hecha", totalAmount: 100_000, installmentCount: 2, purchaseDate: "2026-09-01", installmentsPaidBefore: 0,
      installments: [installment("d-1", 1, 50_000, "2026-11-06", { paidAt: "2026-11-10", paymentSource: "EXTERNAL" }), installment("d-2", 2, 50_000, CUTOFF, { paidAt: "2026-12-07", paymentSource: "EXTERNAL" })] },
    { id: "ip-other", ownerId: "owner-2", creditCardId: "card-2", description: "Ajena", totalAmount: 100, installmentCount: 2, purchaseDate: "2026-11-20", installmentsPaidBefore: 0,
      installments: [installment("x-1", 1, 50), installment("x-2", 2, 50, "2027-01-06")] },
  ],
  movements: [],
  splits: [],
});

const cardNames: Record<string, string> = { "card-1": "Visa", "card-2": "Master" };

const createHarness = (options: { failFundingAt?: number; fundingError?: Error } = {}) => {
  let world = buildWorld();
  let fundingCalls = 0;
  let sequence = 0;
  const lineOf = (purchase: World["purchases"][number], row: Installment): PayableInstallment => ({
    id: row.id, purchaseId: purchase.id, description: purchase.description, number: row.number, installmentCount: purchase.installmentCount,
    amount: row.amount, cutoffDate: row.cutoffDate, paid: row.paidBeforeTracking || row.paidAt !== null, creditCardId: purchase.creditCardId, cardName: cardNames[purchase.creditCardId]!,
  });
  const allLines = () => world.purchases.flatMap((purchase) => purchase.installments.map((row) => lineOf(purchase, row)));
  const copyStatement = (row: World["statements"][number]): StoredCreditCardStatement => {
    const { ownerId: _owner, ...rest } = structuredClone(row);
    return rest;
  };
  const purchasesOf = (creditCardId: string, from: string, to: string) =>
    world.expenses
      .filter((expense) => expense.creditCardId === creditCardId && expense.occurredAt >= from && expense.occurredAt <= to)
      .map((expense) => ({ id: expense.id, description: expense.description, amount: expense.amount, occurredAt: expense.occurredAt, paid: world.links.includes(expense.id) }));

  const transaction: InstallmentPaymentTransaction = {
    async lockStatement(ownerId, statementId) {
      const row = world.statements.find((statement) => statement.id === statementId && statement.ownerId === ownerId);
      return row ? copyStatement(row) : null;
    },
    async listStatementPurchases(creditCardId, periodStart, periodEnd) {
      return purchasesOf(creditCardId, periodStart, periodEnd);
    },
    async lockInstallments(ownerId, ids) {
      return allLines().filter((line) => ids.includes(line.id) && world.purchases.find((purchase) => purchase.id === line.purchaseId)!.ownerId === ownerId);
    },
    async lockStatementInstallments(ownerId, creditCardId, cutoffDate) {
      return allLines().filter((line) => line.creditCardId === creditCardId && line.cutoffDate === cutoffDate && world.purchases.find((purchase) => purchase.id === line.purchaseId)!.ownerId === ownerId);
    },
    async lockInstallmentPurchase(ownerId, purchaseId) {
      const purchase = world.purchases.find((candidate) => candidate.id === purchaseId && candidate.ownerId === ownerId);
      if (!purchase) return null;
      return { cardName: cardNames[purchase.creditCardId]!, purchase: structuredClone({ ...purchase, installments: purchase.installments }) };
    },
    async listPendingSplits(creditCardId, periodStart, periodEnd) {
      return world.splits
        .filter((split) => split.status === "PENDING")
        .flatMap((split) => {
          const expense = world.expenses.find((candidate) => candidate.id === split.expenseId)!;
          return expense.creditCardId === creditCardId && expense.occurredAt >= periodStart && expense.occurredAt <= periodEnd
            ? [{ splitId: split.id, movementId: expense.id, description: expense.description, amount: split.amount, occurredAt: expense.occurredAt }]
            : [];
        });
    },
    async resolveSplit({ splitId, source, paidAt }) {
      const split = world.splits.find((candidate) => candidate.id === splitId)!;
      fundingCalls += 1;
      if (source.type === "POCKET") {
        if (options.failFundingAt === fundingCalls) throw options.fundingError ?? new InstallmentFundingError(409, "Fondos insuficientes para este retiro del bolsillo.");
        const id = `mov-${++sequence}`;
        world.movements.push({ source, amount: split.amount, description: `Parte del mes siguiente · ${splitId}`, paidAt, id });
        split.resolutionMovementId = id;
      }
      split.status = source.type;
      split.resolvedAt = paidAt;
    },
    async fund(request) {
      fundingCalls += 1;
      if (options.failFundingAt === fundingCalls) throw options.fundingError ?? new InstallmentFundingError(409, "Fondos insuficientes para este retiro del bolsillo.");
      const id = `mov-${++sequence}`;
      world.movements.push({ ...request, id });
      return id;
    },
    async markInstallmentsPaid(marks) {
      for (const mark of marks) {
        const row = world.purchases.flatMap((purchase) => purchase.installments).find((candidate) => candidate.id === mark.installmentId)!;
        Object.assign(row, { paidAt: mark.paidAt, paymentSource: mark.source, movementId: mark.movementId });
      }
    },
    async addPurchasesPayment(statementId, payment) {
      const statement = world.statements.find((candidate) => candidate.id === statementId)!;
      statement.payments.push({ id: `pay-${++sequence}`, amount: payment.amount, paidAt: payment.paidAt, notes: null });
      world.links.push(...payment.movementIds);
    },
  };
  const unitOfWork: InstallmentPaymentUnitOfWork = {
    async run(work) {
      const snapshot = structuredClone(world);
      try {
        return await work(transaction);
      } catch (error) {
        world = snapshot;
        throw error;
      }
    },
  };
  const statements: CreditCardStatementRepository = {
    async findOrCreate() { throw new Error("unused"); },
    async findByIdForOwner(ownerId, id) {
      const row = world.statements.find((statement) => statement.id === id && statement.ownerId === ownerId);
      return row ? copyStatement(row) : null;
    },
    async listPurchases(creditCardId, from, to) { return purchasesOf(creditCardId, from, to); },
    async listByCard() { throw new Error("unused"); },
    async addPayment() { throw new Error("unused"); },
  };
  const installments: CreditCardInstallmentRepository = {
    async create() { throw new Error("unused"); },
    async listByCard() { throw new Error("unused"); },
    async replace() { throw new Error("unused"); },
    async delete() { throw new Error("unused"); },
    async findByIdForOwner(ownerId, id) {
      const purchase = world.purchases.find((candidate) => candidate.id === id && candidate.ownerId === ownerId);
      return purchase ? structuredClone({ ...purchase, installments: purchase.installments.map(({ paymentSource: _s, movementId: _m, ...row }) => row) }) : null;
    },
    async listInstallmentsByCutoffs(creditCardId, cutoffs): Promise<StoredCreditCardInstallmentLine[]> {
      return allLines().filter((line) => line.creditCardId === creditCardId && cutoffs.includes(line.cutoffDate)).map(({ creditCardId: _c, cardName: _n, ...line }) => line);
    },
    async listUnpaidInstallments() { throw new Error("unused"); },
  };
  const useCases = createCreditCardInstallmentPaymentUseCases({ statements, installments, unitOfWork });
  return { useCases, snapshot: () => structuredClone(world), world: () => world };
};

const MONTH: InstallmentPaymentSourceInput = { type: "CURRENT_MONTH", subcategoryId: "sub-market" };
const POCKET: InstallmentPaymentSourceInput = { type: "POCKET", pocketId: "pocket-1" };
const EXTERNAL: InstallmentPaymentSourceInput = { type: "EXTERNAL" };
const ALL_INSTALLMENTS: RegisterItemPaymentInput["installments"] = [{ installmentId: "i-1", source: EXTERNAL }, { installmentId: "n-1", source: EXTERNAL }, { installmentId: "o-2", source: EXTERNAL }];
const POCKET_SPLIT = { type: "POCKET", pocketId: "pocket-1" } as const;
const INCOMPLETE_MESSAGE = "Las cuotas de este extracto se cobran completas: incluí todas las cuotas pendientes del corte.";
const pay = (overrides: Partial<RegisterItemPaymentInput> = {}): RegisterItemPaymentInput => ({ paidAt: "2026-12-20", purchaseMovementIds: [], installments: [], ...overrides });

test("an item payment pays the selected purchases once and each installment from its own source", async () => {
  const { useCases, world } = createHarness();
  const view = await useCases.registerStatementItemPayment(
    OWNER,
    "st-1",
    pay({ purchaseMovementIds: ["m-1"], installments: [{ installmentId: "i-1", source: MONTH }, { installmentId: "n-1", source: POCKET }, { installmentId: "o-2", source: EXTERNAL }] }),
    TODAY,
  );

  assert.deepEqual(world().movements.map(({ id: _id, ...request }) => request), [
    { source: MONTH, amount: 300_000, description: "Cuota 1/3 · Celular · Visa", paidAt: "2026-12-20" },
    { source: POCKET, amount: 200_000, description: "Cuota 1/2 · Nevera · Visa", paidAt: "2026-12-20" },
  ]);
  const rows = world().purchases.flatMap((purchase) => purchase.installments);
  assert.deepEqual(
    ["i-1", "n-1", "o-2"].map((id) => { const row = rows.find((candidate) => candidate.id === id)!; return [row.paidAt, row.paymentSource, row.movementId]; }),
    [["2026-12-20", "CURRENT_MONTH", "mov-1"], ["2026-12-20", "POCKET", "mov-2"], ["2026-12-20", "EXTERNAL", null]],
  );
  assert.deepEqual(world().statements[0]!.payments.map((payment) => [payment.amount, payment.paidAt]), [[100_000, "2026-12-20"]]);
  assert.deepEqual(world().links, ["m-1"]);

  assert.deepEqual(view.purchases, [
    { id: "m-1", description: "Mercado", amount: 100_000, occurredAt: "2026-11-20", paid: true },
    { id: "m-2", description: null, amount: 50_000, occurredAt: "2026-12-01", paid: false },
  ]);
  assert.deepEqual(view.installments.map((line) => [line.id, line.paid]), [["i-1", true], ["n-1", true], ["o-2", true], ["d-2", true]]);
  assert.deepEqual({ amount: view.amount, paidAmount: view.paidAmount, remainingAmount: view.remainingAmount, status: view.status }, { amount: 800_000, paidAmount: 750_000, remainingAmount: 50_000, status: "OVERDUE" });
});

test("an item payment can cover only installments or some purchases, always with every unpaid installment", async () => {
  const installmentsOnly = createHarness();
  await installmentsOnly.useCases.registerStatementItemPayment(OWNER, "st-1", pay({ installments: ALL_INSTALLMENTS }), TODAY);
  assert.deepEqual(installmentsOnly.world().statements[0]!.payments, []);
  assert.deepEqual(installmentsOnly.world().links, []);
  assert.equal(installmentsOnly.world().movements.length, 0);

  const somePurchases = createHarness();
  await somePurchases.useCases.registerStatementItemPayment(OWNER, "st-1", pay({ purchaseMovementIds: ["m-2"], installments: ALL_INSTALLMENTS }), TODAY);
  assert.deepEqual(somePurchases.world().statements[0]!.payments.map((payment) => payment.amount), [50_000]);
  assert.deepEqual(somePurchases.world().links, ["m-2"]);
});

test("a statement without unpaid installments accepts a payment with only purchases", async () => {
  const { useCases, world } = createHarness();
  await useCases.registerStatementItemPayment(OWNER, "st-1", pay({ installments: ALL_INSTALLMENTS }), TODAY);
  const view = await useCases.registerStatementItemPayment(OWNER, "st-1", pay({ purchaseMovementIds: ["m-1", "m-2"] }), TODAY);
  assert.deepEqual(world().statements[0]!.payments.map((payment) => payment.amount), [150_000]);
  assert.equal(view.status, "PAID");

  // A v1.0 statement (no installments) also takes purchases alone.
  const old = createHarness();
  await old.useCases.registerStatementItemPayment(OWNER, "st-old", pay({ purchaseMovementIds: ["m-prev"] }), TODAY);
  assert.deepEqual(old.world().links, ["m-prev"]);
});

test("a payment missing any unpaid installment of the statement is refused with 409 and changes nothing", async () => {
  const cases: Array<[string, RegisterItemPaymentInput]> = [
    ["purchases only", pay({ purchaseMovementIds: ["m-1", "m-2"] })],
    ["one installment missing", pay({ installments: ALL_INSTALLMENTS.slice(0, 2) })],
    ["one installment missing with purchases", pay({ purchaseMovementIds: ["m-1"], installments: [ALL_INSTALLMENTS[0]!, ALL_INSTALLMENTS[2]!] })],
  ];
  for (const [name, input] of cases) {
    const { useCases, snapshot, world } = createHarness();
    const before = snapshot();
    await assert.rejects(
      () => useCases.registerStatementItemPayment(OWNER, "st-1", { ...input, installments: input.installments.map((item) => ({ ...item, source: MONTH })) }, TODAY),
      (error: unknown) => error instanceof InstallmentPaymentConflictError && error.statusCode === 409 && error.message === INCOMPLETE_MESSAGE,
      name,
    );
    assert.deepEqual(world(), before, name);
    assert.equal(world().movements.length, 0, name);
  }
});

const rejections: Array<[string, string, RegisterItemPaymentInput, new (...args: never[]) => Error, number, string]> = [
  ["nothing selected", "st-1", pay(), CreditCardValidationError, 400, "Selecciona al menos una compra o una cuota para pagar."],
  ["unknown statement", "nope", pay({ purchaseMovementIds: ["m-1"] }), CreditCardStatementNotFoundError, 404, "No se encontró el extracto de la tarjeta."],
  ["another owner's statement", "st-other", pay({ purchaseMovementIds: ["m-1"] }), CreditCardStatementNotFoundError, 404, "No se encontró el extracto de la tarjeta."],
  ["purchase of another period", "st-1", pay({ purchaseMovementIds: ["m-prev"] }), CreditCardValidationError, 400, "La compra seleccionada no pertenece a este extracto."],
  ["purchase of another card", "st-1", pay({ purchaseMovementIds: ["m-other-card"] }), CreditCardValidationError, 400, "La compra seleccionada no pertenece a este extracto."],
  ["installment of another statement", "st-1", pay({ installments: [{ installmentId: "i-2", source: EXTERNAL }] }), CreditCardValidationError, 400, "La cuota seleccionada no pertenece a este extracto."],
  ["installment of another owner", "st-1", pay({ installments: [{ installmentId: "x-1", source: EXTERNAL }] }), CreditCardValidationError, 400, "La cuota seleccionada no pertenece a este extracto."],
  ["installment of a v1.0 statement", "st-old", pay({ installments: [{ installmentId: "o-1", source: EXTERNAL }] }), CreditCardValidationError, 400, "La cuota seleccionada no pertenece a este extracto."],
  ["installment already paid in the app", "st-1", pay({ installments: [{ installmentId: "d-2", source: EXTERNAL }] }), InstallmentPaymentConflictError, 409, "La cuota seleccionada ya está pagada."],
];

test("rejected item payments leave installments, payments, links and movements unchanged", async () => {
  for (const [name, statementId, input, errorType, status, message] of rejections) {
    const { useCases, snapshot, world } = createHarness();
    const before = snapshot();
    await assert.rejects(
      () => useCases.registerStatementItemPayment(OWNER, statementId, input, TODAY),
      (error: unknown) => error instanceof errorType && (error as unknown as { statusCode: number }).statusCode === status && (error as Error).message === message,
      name,
    );
    assert.deepEqual(world(), before, name);
  }
});

test("a purchase paid before cannot be paid again and a payment cannot exceed what the purchases still owe", async () => {
  const harness = createHarness();
  await harness.useCases.registerStatementItemPayment(OWNER, "st-1", pay({ purchaseMovementIds: ["m-1"], installments: ALL_INSTALLMENTS }), TODAY);
  const before = harness.snapshot();
  await assert.rejects(
    () => harness.useCases.registerStatementItemPayment(OWNER, "st-1", pay({ purchaseMovementIds: ["m-1", "m-2"] }), TODAY),
    (error: unknown) => error instanceof InstallmentPaymentConflictError && error.statusCode === 409 && error.message === "La compra seleccionada ya está pagada.",
  );
  assert.deepEqual(harness.world(), before);

  // A v1.0 amount payment already covered part of the frozen amount: the selected purchases no longer fit.
  const capped = createHarness();
  capped.world().statements[0]!.payments.push({ id: "pay-old", amount: 60_000, paidAt: "2026-12-10", notes: null });
  const beforeCap = capped.snapshot();
  await assert.rejects(
    () => capped.useCases.registerStatementItemPayment(OWNER, "st-1", pay({ purchaseMovementIds: ["m-1", "m-2"] }), TODAY),
    (error: unknown) => error instanceof CreditCardStatementPaymentError && error.statusCode === 409 && error.message === "El pago supera el saldo pendiente de compras del extracto.",
  );
  assert.deepEqual(capped.world(), beforeCap);
});

test("a funding failure in the middle undoes the installments already marked and their movements", async () => {
  const { useCases, snapshot, world } = createHarness({ failFundingAt: 2 });
  const before = snapshot();
  await assert.rejects(
    () => useCases.registerStatementItemPayment(OWNER, "st-1", pay({ purchaseMovementIds: ["m-1"], installments: [{ installmentId: "i-1", source: MONTH }, { installmentId: "n-1", source: POCKET }, ALL_INSTALLMENTS[2]!] }), TODAY),
    (error: unknown) => error instanceof InstallmentFundingError && error.statusCode === 409 && error.message === "Fondos insuficientes para este retiro del bolsillo.",
  );
  assert.deepEqual(world(), before);
});

test("monthly-cycle errors reach the caller with their status and message", async () => {
  for (const [status, message] of [[409, "No hay un mes activo para registrar el pago de la cuota."], [400, "La fecha del gasto debe estar dentro del mes vinculado."], [404, "No se encontró la subcategoría en este mes."]] as const) {
    const { useCases, snapshot, world } = createHarness({ failFundingAt: 1, fundingError: new InstallmentFundingError(status, message) });
    const before = snapshot();
    await assert.rejects(
      () => useCases.registerStatementItemPayment(OWNER, "st-1", pay({ installments: [{ installmentId: "i-1", source: MONTH }, ALL_INSTALLMENTS[1]!, ALL_INSTALLMENTS[2]!] }), TODAY),
      (error: unknown) => error instanceof InstallmentFundingError && error.statusCode === status && error.message === message,
    );
    assert.deepEqual(world(), before);
  }
});

test("paying off a purchase marks every unpaid installment with one movement for the total", async () => {
  const { useCases, world } = createHarness();
  const view = await useCases.payOffInstallmentPurchase(OWNER, "ip-1", { paidAt: "2026-12-20", source: MONTH });

  assert.deepEqual(world().movements.map(({ id: _id, ...request }) => request), [
    { source: MONTH, amount: 900_000, description: "Saldo de compra · Celular · Visa (cuotas 1 a 3)", paidAt: "2026-12-20" },
  ]);
  const rows = world().purchases.find((purchase) => purchase.id === "ip-1")!.installments;
  assert.deepEqual(rows.map((row) => [row.paidAt, row.paymentSource, row.movementId]), [["2026-12-20", "CURRENT_MONTH", "mov-1"], ["2026-12-20", "CURRENT_MONTH", "mov-1"], ["2026-12-20", "CURRENT_MONTH", "mov-1"]]);
  assert.deepEqual({ paidCount: view.paidCount, remainingCount: view.remainingCount, remainingAmount: view.remainingAmount, nextInstallment: view.nextInstallment }, { paidCount: 3, remainingCount: 0, remainingAmount: 0, nextInstallment: null });
});

test("paying off skips installments already paid and supports pocket and external sources", async () => {
  const pocket = createHarness();
  await pocket.useCases.payOffInstallmentPurchase(OWNER, "ip-old", { paidAt: "2026-12-20", source: POCKET });
  assert.deepEqual(pocket.world().movements.map(({ id: _id, ...request }) => [request.source, request.amount, request.description]), [[POCKET, 100_000, "Saldo de compra · Vieja · Visa (cuota 2)"]]);
  const old = pocket.world().purchases.find((purchase) => purchase.id === "ip-old")!.installments;
  assert.deepEqual(old.map((row) => [row.paidBeforeTracking, row.paidAt, row.paymentSource]), [[true, null, null], [false, "2026-12-20", "POCKET"]]);

  const external = createHarness();
  await external.useCases.payOffInstallmentPurchase(OWNER, "ip-2", { paidAt: "2026-12-20", source: EXTERNAL });
  assert.equal(external.world().movements.length, 0);
  assert.deepEqual(external.world().purchases.find((purchase) => purchase.id === "ip-2")!.installments.map((row) => [row.paidAt, row.paymentSource, row.movementId]), [["2026-12-20", "EXTERNAL", null], ["2026-12-20", "EXTERNAL", null]]);
});

test("paying off rejects unknown purchases, nothing left and funding failures without changes", async () => {
  const cases: Array<[string, string, Parameters<typeof createHarness>[0], new (...args: never[]) => Error, number, string]> = [
    ["unknown", "nope", {}, InstallmentPurchaseNotFoundError, 404, "No se encontró la compra a cuotas."],
    ["another owner", "ip-other", {}, InstallmentPurchaseNotFoundError, 404, "No se encontró la compra a cuotas."],
    ["nothing left", "ip-done", {}, InstallmentPaymentConflictError, 409, "La compra no tiene cuotas pendientes por pagar."],
    ["funding fails", "ip-1", { failFundingAt: 1 }, InstallmentFundingError, 409, "Fondos insuficientes para este retiro del bolsillo."],
  ];
  for (const [name, purchaseId, options, errorType, status, message] of cases) {
    const { useCases, snapshot, world } = createHarness(options);
    const before = snapshot();
    await assert.rejects(
      () => useCases.payOffInstallmentPurchase(OWNER, purchaseId, { paidAt: "2026-12-20", source: POCKET }),
      (error: unknown) => error instanceof errorType && (error as unknown as { statusCode: number }).statusCode === status && (error as Error).message === message,
      name,
    );
    assert.deepEqual(world(), before, name);
  }
});

test("a payment date after today in Bogotá is rejected before anything is locked, funded or stored", async () => {
  // 22:00 in Bogotá on 2026-12-27: the UTC date is already 2026-12-28, the business day is still the 27th.
  const lateNight = new Date("2026-12-28T03:00:00.000Z");
  for (const [paidAt, accepted] of [["2026-12-28", false], ["2027-01-05", false], ["2026-12-27", true]] as const) {
    const item = createHarness();
    const itemBefore = item.snapshot();
    const run = () => item.useCases.registerStatementItemPayment(OWNER, "st-1", pay({ paidAt, installments: ALL_INSTALLMENTS }), lateNight);
    if (accepted) {
      await run();
    } else {
      await assert.rejects(run, (error: unknown) => error instanceof CreditCardValidationError && error.statusCode === 400 && error.message === "La fecha del pago no puede ser futura.");
      assert.deepEqual(item.world(), itemBefore);
    }

    const payoff = createHarness();
    const payoffBefore = payoff.snapshot();
    const runPayoff = () => payoff.useCases.payOffInstallmentPurchase(OWNER, "ip-1", { paidAt, source: POCKET }, lateNight);
    if (accepted) {
      await runPayoff();
    } else {
      await assert.rejects(runPayoff, (error: unknown) => error instanceof CreditCardValidationError && error.statusCode === 400 && error.message === "La fecha del pago no puede ser futura.");
      assert.deepEqual(payoff.world(), payoffBefore);
    }
  }
});

test("paying off lists the installments when the unpaid ones are not contiguous", async () => {
  const { useCases, world } = createHarness();
  const purchase = world().purchases.find((candidate) => candidate.id === "ip-1")!;
  purchase.installments[1]!.paidAt = "2026-12-10";
  purchase.installments[1]!.paymentSource = "EXTERNAL";

  await useCases.payOffInstallmentPurchase(OWNER, "ip-1", { paidAt: "2026-12-20", source: MONTH }, TODAY);

  assert.deepEqual(world().movements.map((movement) => [movement.amount, movement.description]), [[600_000, "Saldo de compra · Celular · Visa (cuotas 1, 3)"]]);
});

const SPLIT_BLOCK_MESSAGE = "Esta compra tiene una parte pendiente del mes siguiente: abrí el mes siguiente y resolvela, o cubrila desde un bolsillo o como plata externa al pagar el extracto.";
const withSplits = (harness: ReturnType<typeof createHarness>, ...splits: Array<{ id: string; expenseId: string; amount?: number; status?: "PENDING" | "APPLIED" }>) => {
  for (const split of splits) harness.world().splits.push({ id: split.id, expenseId: split.expenseId, amount: split.amount ?? 20_000, status: split.status ?? "PENDING", resolutionMovementId: null, resolvedAt: null });
  return harness;
};

test("an item payment of a statement with a pending split part is refused with 409 and changes nothing (S6)", async () => {
  for (const input of [pay({ purchaseMovementIds: ["m-1"], installments: ALL_INSTALLMENTS }), pay({ installments: ALL_INSTALLMENTS })]) {
    const harness = withSplits(createHarness(), { id: "sp-1", expenseId: "m-1" });
    const before = harness.snapshot();
    await assert.rejects(
      () => harness.useCases.registerStatementItemPayment(OWNER, "st-1", input, TODAY),
      (error: unknown) => error instanceof CreditCardStatementPaymentError && error.statusCode === 409 && error.message === SPLIT_BLOCK_MESSAGE,
    );
    assert.deepEqual(harness.world(), before);
  }
});

test("pending splits of other statements or already resolved ones do not block the payment", async () => {
  const harness = withSplits(createHarness(), { id: "sp-prev", expenseId: "m-prev" }, { id: "sp-done", expenseId: "m-1", status: "APPLIED" }, { id: "sp-other", expenseId: "m-other-card" });

  await harness.useCases.registerStatementItemPayment(OWNER, "st-1", pay({ purchaseMovementIds: ["m-1"], installments: ALL_INSTALLMENTS }), TODAY);

  assert.deepEqual(harness.world().links, ["m-1"]);
});

test("an item payment resolves the pending parts from a pocket or as external in the same transaction (S8)", async () => {
  const harness = withSplits(createHarness(), { id: "sp-1", expenseId: "m-1", amount: 40_000 }, { id: "sp-2", expenseId: "m-2", amount: 15_000 });

  await harness.useCases.registerStatementItemPayment(
    OWNER,
    "st-1",
    pay({ purchaseMovementIds: ["m-1", "m-2"], installments: ALL_INSTALLMENTS, pendingSplits: [{ splitId: "sp-1", source: POCKET_SPLIT }, { splitId: "sp-2", source: { type: "EXTERNAL" } }] }),
    TODAY,
  );

  const world = harness.world();
  assert.deepEqual(world.splits.map((split) => [split.id, split.status, split.resolutionMovementId !== null, split.resolvedAt]), [["sp-1", "POCKET", true, "2026-12-20"], ["sp-2", "EXTERNAL", false, "2026-12-20"]]);
  assert.deepEqual(world.movements.map((movement) => [movement.source, movement.amount, movement.paidAt]), [[POCKET_SPLIT, 40_000, "2026-12-20"]]);
  assert.deepEqual(world.links, ["m-1", "m-2"]);
});

test("an item payment that leaves a pending part unresolved, repeats one or names one that is not pending in the statement changes nothing", async () => {
  const cases: Array<[string, RegisterItemPaymentInput, new (...args: never[]) => Error, number, string]> = [
    ["partial resolution", pay({ purchaseMovementIds: ["m-1"], installments: ALL_INSTALLMENTS, pendingSplits: [{ splitId: "sp-1", source: EXTERNAL }] }), CreditCardStatementPaymentError, 409, SPLIT_BLOCK_MESSAGE],
    ["unknown split", pay({ purchaseMovementIds: ["m-1"], installments: ALL_INSTALLMENTS, pendingSplits: [{ splitId: "sp-1", source: EXTERNAL }, { splitId: "sp-2", source: EXTERNAL }, { splitId: "nope", source: EXTERNAL }] }), CreditCardValidationError, 400, "La parte pendiente seleccionada no pertenece a este extracto o ya se resolvió."],
    ["split of another statement", pay({ purchaseMovementIds: ["m-1"], installments: ALL_INSTALLMENTS, pendingSplits: [{ splitId: "sp-1", source: EXTERNAL }, { splitId: "sp-2", source: EXTERNAL }, { splitId: "sp-prev", source: EXTERNAL }] }), CreditCardValidationError, 400, "La parte pendiente seleccionada no pertenece a este extracto o ya se resolvió."],
    ["repeated split", pay({ purchaseMovementIds: ["m-1"], installments: ALL_INSTALLMENTS, pendingSplits: [{ splitId: "sp-1", source: EXTERNAL }, { splitId: "sp-1", source: EXTERNAL }, { splitId: "sp-2", source: EXTERNAL }] }), CreditCardValidationError, 400, "Hay partes pendientes repetidas en el pago."],
  ];
  for (const [name, input, errorType, status, message] of cases) {
    const harness = withSplits(createHarness(), { id: "sp-1", expenseId: "m-1" }, { id: "sp-2", expenseId: "m-2" }, { id: "sp-prev", expenseId: "m-prev" });
    const before = harness.snapshot();
    await assert.rejects(
      () => harness.useCases.registerStatementItemPayment(OWNER, "st-1", input, TODAY),
      (error: unknown) => error instanceof errorType && (error as unknown as { statusCode: number }).statusCode === status && (error as Error).message === message,
      name,
    );
    assert.deepEqual(harness.world(), before, name);
  }
});

test("a pocket failure while resolving a pending part undoes the payment, the installments and the other resolutions", async () => {
  const harness = withSplits(createHarness({ failFundingAt: 2, fundingError: new InstallmentFundingError(409, "Fondos insuficientes para este retiro del bolsillo.") }), { id: "sp-1", expenseId: "m-1" }, { id: "sp-2", expenseId: "m-2" });
  const before = harness.snapshot();

  await assert.rejects(
    () => harness.useCases.registerStatementItemPayment(OWNER, "st-1", pay({ purchaseMovementIds: ["m-1", "m-2"], installments: ALL_INSTALLMENTS, pendingSplits: [{ splitId: "sp-1", source: EXTERNAL }, { splitId: "sp-2", source: POCKET_SPLIT }] }), TODAY),
    (error: unknown) => error instanceof InstallmentFundingError && error.statusCode === 409,
  );
  assert.deepEqual(harness.world(), before);
});
