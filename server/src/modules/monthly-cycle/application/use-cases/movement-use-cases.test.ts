import assert from "node:assert/strict";
import test from "node:test";

import { MonthStatus, MovementType, PaymentMethod, Prisma } from "../../../../lib/prisma-client.js";
import { createMovementUseCases, createStrictDepositToPocketUseCase, MOVEMENT_USE_CASE_NAMES, type StrictDepositToPocketInput } from "./movement-use-cases.js";
import type { MonthlyCyclePorts } from "../ports/monthly-cycle-ports.js";
import { SemanticError } from "../../shared/service-errors.js";

const amount = (value: number) => new Prisma.Decimal(value.toFixed(2));

const strictDepositInputs = [
  { sourceKind: "SUBCATEGORY", monthId: "month-1", sourceSubcategoryId: "sub-market", targetPocketId: "pocket", amount: 1, occurredAt: "2026-05-10" },
  { sourceKind: "MONTH_AVAILABLE", monthId: "month-1", targetPocketId: "pocket", amount: 1, occurredAt: "2026-05-10" },
  { sourceKind: "EXTERNAL", externalSourceLabel: "Bonus", targetPocketId: "pocket", amount: 1, occurredAt: "2026-05-10" },
  { sourceKind: "EXTERNAL", targetPocketId: "pocket", amount: 1, occurredAt: "2026-05-10" },
  // @ts-expect-error MONTH_AVAILABLE cannot name a subcategory.
  { sourceKind: "MONTH_AVAILABLE", monthId: "month-1", sourceSubcategoryId: "sub-market", targetPocketId: "pocket", amount: 1, occurredAt: "2026-05-10" },
  // @ts-expect-error SUBCATEGORY cannot carry external provenance.
  { sourceKind: "SUBCATEGORY", monthId: "month-1", sourceSubcategoryId: "sub-market", externalSourceLabel: "Bonus", targetPocketId: "pocket", amount: 1, occurredAt: "2026-05-10" },
] satisfies StrictDepositToPocketInput[];

const month = {
  id: "month-1",
  year: 2026,
  month: 5,
  status: MonthStatus.ACTIVE,
  openedAt: new Date("2026-05-01T00:00:00.000Z"),
  closedAt: null,
  incomes: [{
    id: "income-1",
    monthId: "month-1",
    sourceName: "Salary",
    amount: amount(1000),
    receivedAt: new Date("2026-05-01T00:00:00.000Z"),
    notes: null,
    createdAt: new Date("2026-05-01T00:00:00.000Z"),
    updatedAt: new Date("2026-05-01T00:00:00.000Z"),
  }],
  categories: [
    {
      id: "cat-food",
      name: "Food",
      sortOrder: 0,
      templateCategoryId: null,
      subcategories: [
        { id: "sub-market", name: "Market", plannedAmount: amount(250), defaultPocketId: null, templateSubcategoryId: null, sortOrder: 0 },
      ],
    },
  ],
  movements: [],
};

const createMovementPorts = (period = { year: 2026, month: 5 }, templateSubcategoryIds: string[] = ["tpl-next"]) => {
  const calls: unknown[] = [], created: unknown[] = [], updated: { occurredAt: Date }[] = [];
  let storedExpense: { id: string; type: MovementType; monthId: string; occurredAt: Date; amount?: Prisma.Decimal; creditCardId?: string | null; cardPurchaseSplit?: { nextMonthAmount: Prisma.Decimal; nextTemplateSubcategoryId: string | null; status: "PENDING" | "APPLIED" | "POCKET" | "EXTERNAL" } | null } = { id: "expense-1", type: MovementType.EXPENSE, monthId: month.id, occurredAt: new Date("2026-05-10T00:00:00.000Z"), amount: amount(75), creditCardId: null };
  let links: { paidInCardStatement: boolean; fundedCardInstallments: boolean; resolvesCardPurchaseSplit?: boolean } = { paidInCardStatement: false, fundedCardInstallments: false };
  let statementHasPayments = false;
  let pocketBalance = 0;
  let pocketInactive = false;
  const statementChecks: unknown[] = [];
  let lockCalls = 0;
  const txPorts = {
    months: {
      async findById(monthId: string) {
        calls.push(["tx.months.findById", monthId]);
        return { ...month, ...period };
      },
      async lockForMutation(monthId: string) {
        lockCalls += 1;
        calls.push(["tx.months.findById", monthId]);
        return { ...month, ...period };
      },
    },
    movements: {
      async activeTemplateSubcategoryExists(id: string) {
        return templateSubcategoryIds.includes(id);
      },
      async findById(movementId: string) {
        calls.push(["tx.movements.findById", movementId]);
        return { ...storedExpense, id: movementId };
      },
      async findPaymentLinks() {
        return links;
      },
      async cardStatementHasPayments(input: unknown) {
        statementChecks.push(input);
        return statementHasPayments;
      },
      async create(args: { type: MovementType; amount: Prisma.Decimal; targetPocketId?: string | null; creditCardId?: string | null; id?: string }) {
        created.push(args); calls.push(["tx.movements.create", args.type, args.amount.toString(), args.targetPocketId ?? null, args.creditCardId ?? null]);
      },
      async updateExpense(input: { expenseId: string; amount: Prisma.Decimal; occurredAt: Date; creditCardId?: string | null; cardPurchaseSplit?: unknown }) {
        updated.push(input);
        storedExpense = { ...storedExpense, occurredAt: input.occurredAt };
        calls.push(["tx.movements.updateExpense", input.expenseId, input.amount.toString(), input.creditCardId ?? null]);
      },
      async delete(movementId: string) {
        calls.push(["tx.movements.delete", movementId]);
      },
    },
    pockets: {
      async ensurePocketIsActive(pocketId: string, label: string) {
        calls.push(["tx.pockets.ensurePocketIsActive", pocketId, label]);
        if (pocketInactive) throw Object.assign(new Error(`${label} no encontrado o inactivo.`), { statusCode: 404 });
      },
      async getBalance() {
        return pocketBalance;
      },
    },
    creditCards: {
      async ensureCreditCardIsActive(ownerId: string, creditCardId: string) {
        calls.push(["tx.creditCards.ensureCreditCardIsActive", ownerId, creditCardId]);
      },
    },
    depositWriterGate: {
      async isEnabled() {
        calls.push(["tx.depositWriterGate.isEnabled"]);
        return true;
      },
    },
  };
  const ports = {
    months: {},
    templates: {},
    movements: {},
    incomes: {},
    structure: {},
    pockets: {},
    transactionRunner: {
      async run<T>(work: (ports: Omit<MonthlyCyclePorts, "transactionRunner">) => Promise<T>) {
        calls.push(["transactionRunner.run"]);
        return work(txPorts as unknown as Omit<MonthlyCyclePorts, "transactionRunner">);
      },
      async runSerializable<T>(work: (ports: Omit<MonthlyCyclePorts, "transactionRunner">) => Promise<T>) {
        calls.push(["transactionRunner.runSerializable"]);
        return work(txPorts as unknown as Omit<MonthlyCyclePorts, "transactionRunner">);
      },
    },
  } as unknown as MonthlyCyclePorts;

  return { calls, created, updated, statementChecks, setStatementHasPayments: (value: boolean) => { statementHasPayments = value; }, setPocketBalance: (value: number) => { pocketBalance = value; }, setPocketInactive: () => { pocketInactive = true; }, ports, setLinks: (value: typeof links) => { links = value; }, setStoredExpense: (expense: typeof storedExpense) => { storedExpense = expense; }, getLockCalls: () => lockCalls };
};

test("movement mutations lock the owning month before evaluating mutable state", async () => {
  const { ports, getLockCalls } = createMovementPorts();
  const useCases = createMovementUseCases(ports);

  await useCases.recordExpense({ monthId: "month-1", sourceSubcategoryId: "sub-market", amount: 75, occurredAt: "2026-05-10", paymentMethod: PaymentMethod.NON_CASH });
  await useCases.updateExpense({ monthId: "month-1", expenseId: "expense-1", sourceSubcategoryId: "sub-market", amount: 75, occurredAt: "2026-05-10", paymentMethod: PaymentMethod.NON_CASH });
  await useCases.deleteExpense("month-1", "expense-1");
  await useCases.depositToPocket({ sourceKind: "MONTH_AVAILABLE", monthId: "month-1", targetPocketId: "pocket-safe", amount: 25, occurredAt: "2026-05-10" });

  assert.equal(getLockCalls(), 4);
});

test("movement use cases expose only the expense and pocket-deposit public surface", () => {
  assert.deepEqual(MOVEMENT_USE_CASE_NAMES, ["recordExpense", "updateExpense", "deleteExpense", "depositToPocket", "withdrawFromPocket"]);
  assert.deepEqual(Object.keys(createMovementUseCases(createMovementPorts().ports)), ["recordExpense", "updateExpense", "deleteExpense", "depositToPocket", "withdrawFromPocket"]);
});

test("withdrawFromPocket records an unlinked outgoing pocket movement after checking the active balance", async () => {
  const { calls, created, ports } = createMovementPorts();
  const txPorts = await new Promise<Omit<MonthlyCyclePorts, "transactionRunner">>((resolve) => {
    void ports.transactionRunner.run(async (resolvedPorts) => {
      resolve(resolvedPorts);
      return undefined;
    });
  });
  txPorts.pockets.ensureStrictPocketIsActive = async (pocketId: string, label: string) => {
    calls.push(["tx.pockets.ensureStrictPocketIsActive", pocketId, label]);
  };
  txPorts.pockets.getBalance = async (pocketId: string) => {
    calls.push(["tx.pockets.getBalance", pocketId]);
    return 100;
  };
  calls.splice(0, calls.length);

  const result = await createMovementUseCases(ports).withdrawFromPocket({
    sourcePocketId: "pocket-safe",
    amount: 25,
    occurredAt: "2026-05-10",
    description: "Groceries",
  });

  assert.equal(result, null);
  assert.equal((created[0] as { type: MovementType; sourcePocketId: string; monthId?: string | null }).type, MovementType.DEFICIT_COVER_FROM_POCKET);
  assert.equal((created[0] as { sourcePocketId: string }).sourcePocketId, "pocket-safe");
  assert.equal((created[0] as { monthId?: string | null }).monthId, undefined);
  assert.deepEqual(calls, [
    ["transactionRunner.runSerializable"],
    ["tx.pockets.ensureStrictPocketIsActive", "pocket-safe", "Bolsillo de origen"],
    ["tx.pockets.getBalance", "pocket-safe"],
    ["tx.movements.create", "DEFICIT_COVER_FROM_POCKET", "25", null, null],
  ]);
});

test("withdrawFromPocket rejects inactive, missing, insufficient, and invalid sources before persisting", async () => {
  const { calls, created, ports } = createMovementPorts();
  const txPorts = await new Promise<Omit<MonthlyCyclePorts, "transactionRunner">>((resolve) => {
    void ports.transactionRunner.run(async (resolvedPorts) => {
      resolve(resolvedPorts);
      return undefined;
    });
  });
  txPorts.pockets.ensureStrictPocketIsActive = async () => {
    throw new SemanticError("NOT_FOUND", 404, "No se encontró Bolsillo de origen.");
  };
  txPorts.pockets.getBalance = async () => 10;

  await assert.rejects(
    () => createMovementUseCases(ports).withdrawFromPocket({ sourcePocketId: "missing", amount: 25, occurredAt: "2026-05-10" }),
    { code: "NOT_FOUND" },
  );
  txPorts.pockets.ensureStrictPocketIsActive = async () => {};
  await assert.rejects(
    () => createMovementUseCases(ports).withdrawFromPocket({ sourcePocketId: "pocket-safe", amount: 25, occurredAt: "2026-05-10" }),
    { code: "INSUFFICIENT_FUNDS" },
  );
  await assert.rejects(
    () => (createMovementUseCases(ports).withdrawFromPocket as (input: unknown) => Promise<unknown>)({ sourcePocketId: "pocket-safe", amount: 0, occurredAt: "2026-05-10" }),
    { code: "INVALID_AMOUNT" },
  );
  assert.deepEqual(created, []);
});

test("expense month validation accepts calendar boundaries and rejects the former offset inputs without writes", async () => {
  for (const timestamp of [
    "2026-10-30T20:00:00.000-05:00",
    "2026-10-31T18:00:00.000-05:00",
    "2026-10-31T19:00:00.000-05:00",
    "2026-10-31T20:00:00.250-05:00",
    "2026-11-30T20:00:00.000-05:00",
    "2026-02-28T20:00:00.000-05:00",
    "2028-02-29T20:00:00.000-05:00",
    "2026-01-01T01:00:00.000+05:00",
  ]) {
    const occurredAt = timestamp.slice(0, 10);
    const { ports, created, updated } = createMovementPorts({ year: Number(occurredAt.slice(0, 4)), month: Number(occurredAt.slice(5, 7)) });
    const useCases = createMovementUseCases(ports);
    const input = { monthId: "month-1", sourceSubcategoryId: null, amount: 20, occurredAt, paymentMethod: PaymentMethod.NON_CASH };
    const before = JSON.stringify(month);
    for (const action of [
      () => useCases.recordExpense({ ...input, occurredAt: timestamp }),
      () => useCases.updateExpense({ ...input, expenseId: "expense-1", occurredAt: timestamp }),
    ]) {
      await assert.rejects(action, { message: "Fecha del gasto debe ser una fecha válida en formato YYYY-MM-DD." });
      assert.deepEqual(created, []);
      assert.deepEqual(updated, []);
      assert.equal(JSON.stringify(month), before);
    }
    const result = await useCases.recordExpense(input);
    assert.equal(result.id, "month-1");
    assert.equal(created.length, 1);
    assert.equal((created[0] as { occurredAt: Date }).occurredAt.toISOString(), `${occurredAt}T00:00:00.000Z`);
    await useCases.updateExpense({ ...input, expenseId: "expense-1" });
    assert.equal(updated[0]!.occurredAt.toISOString(), `${occurredAt}T00:00:00.000Z`);
    await useCases.updateExpense({ ...input, expenseId: "expense-1", description: "Metadata only" });
    assert.equal(updated[1]!.occurredAt.toISOString(), `${occurredAt}T00:00:00.000Z`);
  }
});

test("unchanged wrong-month expense days cannot bypass validation and corrections still require ownership", async () => {
  const { ports, updated, setStoredExpense } = createMovementPorts({ year: 2026, month: 10 });
  const occurredAt = "2026-11-01";
  const input = { monthId: "month-1", expenseId: "expense-1", sourceSubcategoryId: null, amount: 20, occurredAt, paymentMethod: PaymentMethod.NON_CASH };
  const useCases = createMovementUseCases(ports);
  setStoredExpense({ id: "expense-1", type: MovementType.EXPENSE, monthId: "other-month", occurredAt: new Date(`${occurredAt}T00:00:00.000Z`) });
  await assert.rejects(() => useCases.updateExpense(input), { statusCode: 404, message: "No se encontró el gasto en este mes." });
  setStoredExpense({ id: "expense-1", type: MovementType.EXPENSE, monthId: "month-1", occurredAt: new Date(`${occurredAt}T00:00:00.000Z`) });
  for (const day of ["2026-11-02", occurredAt]) {
    await assert.rejects(() => useCases.updateExpense({ ...input, occurredAt: day }), { statusCode: 400, message: "La fecha del gasto debe estar dentro del mes vinculado." });
    assert.equal(updated.length, 0);
  }
  await useCases.updateExpense({ ...input, occurredAt: "2026-10-31" });
  assert.equal(updated[0]!.occurredAt.toISOString(), "2026-10-31T00:00:00.000Z");
});

test("expense month validation still rejects dates outside the submitted month without writes", async () => {
  for (const occurredAt of ["2026-06-01", "2026-04-30"]) {
    const { ports, calls, created } = createMovementPorts();
    const useCases = createMovementUseCases(ports);
    const input = { monthId: "month-1", sourceSubcategoryId: null, amount: 20, occurredAt, paymentMethod: PaymentMethod.NON_CASH };
    for (const action of [() => useCases.recordExpense(input), () => useCases.updateExpense({ ...input, expenseId: "expense-1" })]) {
      await assert.rejects(action, { statusCode: 400, message: "La fecha del gasto debe estar dentro del mes vinculado." });
    }
    assert.deepEqual(created, []);
    assert.equal(calls.some((call) => Array.isArray(call) && ["tx.movements.create", "tx.movements.updateExpense"].includes(call[0])), false);
  }
});

test("recordExpense persists an expense inside the transaction runner and returns the mapped month", async () => {
  const { calls, ports } = createMovementPorts();
  const useCases = createMovementUseCases(ports);

  const updated = await useCases.recordExpense({
    monthId: "month-1",
    sourceSubcategoryId: "sub-market",
    amount: 75,
    description: "Market",
    occurredAt: "2026-05-10",
    paymentMethod: PaymentMethod.NON_CASH,
  });

  assert.equal(updated.id, "month-1");
  assert.deepEqual(calls, [
    ["transactionRunner.run"],
    ["tx.months.findById", "month-1"],
    ["tx.movements.create", "EXPENSE", "75", null, null],
    ["tx.months.findById", "month-1"],
  ]);
});

test("recordExpense and updateExpense allow an active expense to be uncategorized or categorized", async () => {
  const { created, ports } = createMovementPorts();
  const useCases = createMovementUseCases(ports);

  await useCases.recordExpense({
    monthId: "month-1",
    sourceSubcategoryId: null,
    amount: 75,
    occurredAt: "2026-05-10",
    paymentMethod: PaymentMethod.NON_CASH,
  });
  await useCases.updateExpense({
    monthId: "month-1",
    expenseId: "expense-1",
    sourceSubcategoryId: "sub-market",
    amount: 75,
    occurredAt: "2026-05-10",
    paymentMethod: PaymentMethod.NON_CASH,
  });

  assert.equal((created[0] as { sourceSubcategoryId?: string | null }).sourceSubcategoryId, null);
});

test("updateExpense rejects recategorization of an uncategorized expense after closure", async () => {
  const { ports } = createMovementPorts();
  month.status = MonthStatus.CLOSED as never;

  try {
    await assert.rejects(
      () => createMovementUseCases(ports).updateExpense({
        monthId: "month-1",
        expenseId: "expense-1",
        sourceSubcategoryId: "sub-market",
        amount: 75,
        occurredAt: "2026-05-10",
        paymentMethod: PaymentMethod.NON_CASH,
      }),
      { code: "MONTH_NOT_ACTIVE" },
    );
  } finally {
    month.status = MonthStatus.ACTIVE;
  }
});

test("recordExpense validates an active owned credit card before persisting the linked expense", async () => {
  const { calls, ports } = createMovementPorts();
  const useCases = createMovementUseCases(ports);

  const updated = await useCases.recordExpense({
    monthId: "month-1",
    sourceSubcategoryId: "sub-market",
    amount: 75,
    description: "Market",
    occurredAt: "2026-05-10",
    paymentMethod: PaymentMethod.NON_CASH,
    creditCardId: "card-1",
  });

  assert.equal(updated.id, "month-1");
  assert.deepEqual(calls, [
    ["transactionRunner.run"],
    ["tx.months.findById", "month-1"],
    ["tx.creditCards.ensureCreditCardIsActive", "single-user", "card-1"],
    ["tx.movements.create", "EXPENSE", "75", null, "card-1"],
    ["tx.months.findById", "month-1"],
  ]);
});

test("recordExpense rejects inactive or unowned credit-card links before creating an expense", async () => {
  const { calls, ports } = createMovementPorts();
  const txPorts = await new Promise<Omit<MonthlyCyclePorts, "transactionRunner">>((resolve) => {
    void ports.transactionRunner.run(async (resolvedPorts) => {
      resolve(resolvedPorts);
      return undefined;
    });
  });
  txPorts.creditCards.ensureCreditCardIsActive = async (ownerId: string, creditCardId: string) => {
    calls.push(["tx.creditCards.ensureCreditCardIsActive", ownerId, creditCardId]);
    throw new Error("La tarjeta de crédito debe existir, pertenecer al usuario actual y estar activa.");
  };
  calls.splice(0, calls.length);
  const useCases = createMovementUseCases(ports);

  await assert.rejects(
    () =>
      useCases.recordExpense({
        monthId: "month-1",
        sourceSubcategoryId: "sub-market",
        amount: 75,
        occurredAt: "2026-05-10",
        paymentMethod: PaymentMethod.NON_CASH,
        creditCardId: "inactive-card",
      }),
    /La tarjeta de crédito debe existir/i,
  );
  assert.deepEqual(calls, [
    ["transactionRunner.run"],
    ["tx.months.findById", "month-1"],
    ["tx.creditCards.ensureCreditCardIsActive", "single-user", "inactive-card"],
  ]);
});

test("updateExpense and deleteExpense operate on the transaction-scoped expense ledger", async () => {
  const { calls, ports } = createMovementPorts();
  const useCases = createMovementUseCases(ports);

  const updated = await useCases.updateExpense({
    monthId: "month-1",
    expenseId: "expense-1",
    sourceSubcategoryId: "sub-market",
    amount: 90,
    occurredAt: "2026-05-11",
      paymentMethod: PaymentMethod.NON_CASH,
      creditCardId: "card-1",
    });
  const deleted = await useCases.deleteExpense("month-1", "expense-1");

  assert.equal(updated.id, "month-1");
  assert.equal(deleted.id, "month-1");
  assert.deepEqual(calls, [
    ["transactionRunner.run"],
    ["tx.months.findById", "month-1"],
    ["tx.movements.findById", "expense-1"],
    ["tx.creditCards.ensureCreditCardIsActive", "single-user", "card-1"],
    ["tx.movements.updateExpense", "expense-1", "90", "card-1"],
    ["tx.months.findById", "month-1"],
    ["transactionRunner.run"],
    ["tx.months.findById", "month-1"],
    ["tx.movements.findById", "expense-1"],
    ["tx.movements.delete", "expense-1"],
    ["tx.months.findById", "month-1"],
  ]);
});

test("movement use cases expose the strict pocket-deposit command", async () => {
  const { calls, ports } = createMovementPorts();
  const useCases = createMovementUseCases(ports);

  const updated = await useCases.depositToPocket({ sourceKind: "MONTH_AVAILABLE", monthId: "month-1", targetPocketId: "pocket-safe", amount: 25, occurredAt: "2026-05-10" });

  assert.equal(updated?.id, "month-1");
  assert.deepEqual(calls, [
    ["transactionRunner.runSerializable"],
    ["tx.depositWriterGate.isEnabled"],
    ["tx.pockets.ensurePocketIsActive", "pocket-safe", "Bolsillo de destino"],
    ["tx.months.findById", "month-1"],
    ["tx.movements.create", "POCKET_DEPOSIT_FROM_AVAILABLE", "25", "pocket-safe", null],
    ["tx.months.findById", "month-1"],
  ]);
});

test("movement use cases reject legacy pocket-deposit payloads", async () => {
  const { calls, ports } = createMovementPorts();
  const legacyDeposit = createMovementUseCases(ports).depositToPocket as (input: unknown) => Promise<unknown>;

  await assert.rejects(
    () => legacyDeposit({ monthId: "month-1", sourceSubcategoryId: "sub-market", targetPocketId: "pocket-safe", amount: 25, occurredAt: "2026-05-10" }),
    { code: "INVALID_DEPOSIT_SOURCE" },
  );
  assert.deepEqual(calls, []);
});

test("depositToPocket fails closed when the durable legacy-writer gate is disabled", async () => {
  const { calls, ports } = createMovementPorts();
  const txPorts = await new Promise<Omit<MonthlyCyclePorts, "transactionRunner">>((resolve) => {
    void ports.transactionRunner.run(async (resolvedPorts) => {
      resolve(resolvedPorts);
      return undefined;
    });
  });
  txPorts.depositWriterGate.isEnabled = async () => {
    calls.push(["tx.depositWriterGate.isEnabled"]);
    return false;
  };
  calls.splice(0, calls.length);

  await assert.rejects(
    () => createMovementUseCases(ports).depositToPocket({ sourceKind: "EXTERNAL", targetPocketId: "pocket-safe", amount: 25, occurredAt: "2026-05-10", externalSourceLabel: "Bonus" }),
    { message: "Los depósitos a bolsillos están deshabilitados temporalmente." },
  );
  assert.deepEqual(calls, [
    ["transactionRunner.runSerializable"],
    ["tx.depositWriterGate.isEnabled"],
  ]);
});

test("strict pocket deposits persist each declared funding source only after validating current month funds", async () => {
  const cases = [
    [{ sourceKind: "SUBCATEGORY", monthId: "month-1", sourceSubcategoryId: "sub-market" }, "POCKET_DEPOSIT_FROM_SUBCATEGORY"],
    [{ sourceKind: "MONTH_AVAILABLE", monthId: "month-1" }, "POCKET_DEPOSIT_FROM_AVAILABLE"],
    [{ sourceKind: "EXTERNAL" }, "POCKET_DEPOSIT_EXTERNAL"],
  ] as const;

  for (const [source, movementType] of cases) {
    const { calls, created, ports } = createMovementPorts();
    const result = await createStrictDepositToPocketUseCase(ports)({
      ...source,
      targetPocketId: "pocket-safe",
      amount: 25,
      occurredAt: "2026-05-10",
    });

    assert.equal(result?.id ?? null, source.sourceKind === "EXTERNAL" ? null : "month-1");
    assert.deepEqual(calls.filter((call) => Array.isArray(call) && call[0] === "tx.movements.create"), [
      ["tx.movements.create", movementType, "25", "pocket-safe", null],
    ]);
    assert.equal(source.sourceKind === "EXTERNAL" ? (created[0] as { externalSourceLabel?: string | null })?.externalSourceLabel : null, null);
  }
});

test("strict pocket deposits reject invalid source shapes and insufficient funding before persisting a movement", async () => {
  const { calls, ports } = createMovementPorts();
  const deposit = createStrictDepositToPocketUseCase(ports);
  const uncheckedDeposit = deposit as (input: unknown) => ReturnType<typeof deposit>;

  await assert.rejects(
    () => uncheckedDeposit({ sourceKind: "MONTH_AVAILABLE", monthId: "month-1", sourceSubcategoryId: "sub-market", targetPocketId: "pocket-safe", amount: 25, occurredAt: "2026-05-10" }),
    { code: "INVALID_DEPOSIT_SOURCE" },
  );
  await assert.rejects(
    () => deposit({ sourceKind: "SUBCATEGORY", monthId: "month-1", sourceSubcategoryId: "sub-market", targetPocketId: "pocket-safe", amount: 300, occurredAt: "2026-05-10" }),
    { code: "INSUFFICIENT_FUNDS" },
  );
  await assert.rejects(
    () => uncheckedDeposit({ sourceKind: "EXTERNAL", targetPocketId: "pocket-safe", amount: 25, occurredAt: "not-a-date" }),
    { code: "INVALID_DATE" },
  );
  month.status = MonthStatus.CLOSED as never;
  await assert.rejects(
    () => deposit({ sourceKind: "MONTH_AVAILABLE", monthId: "month-1", targetPocketId: "pocket-safe", amount: 25, occurredAt: "2026-05-10" }),
    { code: "MONTH_NOT_ACTIVE" },
  );
  month.status = MonthStatus.ACTIVE;
  assert.deepEqual(calls.filter((call) => Array.isArray(call) && call[0] === "tx.movements.create"), []);
});

test("strict pocket deposits validate and compare the normalized currency amount", async () => {
  const { calls, ports } = createMovementPorts();
  const deposit = createStrictDepositToPocketUseCase(ports);
  month.categories[0]!.subcategories[0]!.plannedAmount = amount(0.3);
  month.movements.push({
    type: MovementType.EXPENSE,
    amount: amount(0.1),
    sourceSubcategoryId: "sub-market",
    targetSubcategoryId: null,
    sourcePocketId: null,
    targetPocketId: null,
    paymentMethod: PaymentMethod.NON_CASH,
  } as never);

  try {
    await assert.rejects(
      () => (deposit as (input: unknown) => ReturnType<typeof deposit>)({ sourceKind: "EXTERNAL", targetPocketId: "pocket-safe", amount: 0.004, occurredAt: "2026-05-10" }),
      { code: "INVALID_AMOUNT", statusCode: 400 },
    );
    await deposit({ sourceKind: "SUBCATEGORY", monthId: "month-1", sourceSubcategoryId: "sub-market", targetPocketId: "pocket-safe", amount: 0.2, occurredAt: "2026-05-10" });
    assert.deepEqual(calls.filter((call) => Array.isArray(call) && call[0] === "tx.movements.create"), [
      ["tx.movements.create", "POCKET_DEPOSIT_FROM_SUBCATEGORY", "0.2", "pocket-safe", null],
    ]);
  } finally {
    month.categories[0]!.subcategories[0]!.plannedAmount = amount(250);
    month.movements.splice(0, month.movements.length);
  }
});

const PAID_PURCHASE_DELETE = "Esta compra ya se pagó en un extracto de la tarjeta; no se puede borrar.";
const PAID_PURCHASE_EDIT = "Esta compra ya se pagó en un extracto de la tarjeta; no se puede cambiar el monto, la fecha ni la tarjeta.";
const FUNDING_BLOCKED = "Este movimiento pagó cuotas de una tarjeta de crédito; no se puede borrar ni cambiar el monto o la fecha.";

const sameAsStored = { monthId: "month-1", expenseId: "expense-1", sourceSubcategoryId: "sub-market", amount: 75, occurredAt: "2026-05-10", paymentMethod: PaymentMethod.NON_CASH };

test("deleteExpense answers 409 for an expense covered by a card statement payment and deletes nothing", async () => {
  const { calls, ports, setLinks } = createMovementPorts();
  setLinks({ paidInCardStatement: true, fundedCardInstallments: false });

  await assert.rejects(() => createMovementUseCases(ports).deleteExpense("month-1", "expense-1"), { statusCode: 409, message: PAID_PURCHASE_DELETE });
  assert.equal(calls.some((call) => Array.isArray(call) && call[0] === "tx.movements.delete"), false);
});

test("updateExpense blocks amount, date and card changes of a paid card purchase but allows description and subcategory", async () => {
  const { updated, ports, setLinks } = createMovementPorts();
  setLinks({ paidInCardStatement: true, fundedCardInstallments: false });
  const useCases = createMovementUseCases(ports);

  for (const change of [{ amount: 80 }, { occurredAt: "2026-05-11" }, { creditCardId: "card-1" }]) {
    await assert.rejects(() => useCases.updateExpense({ ...sameAsStored, ...change }), { statusCode: 409, message: PAID_PURCHASE_EDIT });
  }
  assert.deepEqual(updated, []);

  await useCases.updateExpense({ ...sameAsStored, description: "Renamed", sourceSubcategoryId: null });
  assert.equal(updated.length, 1);
});

test("deleteExpense answers 409 for the funding expense of an installment payment and deletes nothing", async () => {
  const { calls, ports, setLinks } = createMovementPorts();
  setLinks({ paidInCardStatement: false, fundedCardInstallments: true });

  await assert.rejects(() => createMovementUseCases(ports).deleteExpense("month-1", "expense-1"), { statusCode: 409, message: FUNDING_BLOCKED });
  assert.equal(calls.some((call) => Array.isArray(call) && call[0] === "tx.movements.delete"), false);
});

test("updateExpense blocks amount and date changes of an installment funding expense but allows description and subcategory", async () => {
  const { updated, ports, setLinks } = createMovementPorts();
  setLinks({ paidInCardStatement: false, fundedCardInstallments: true });
  const useCases = createMovementUseCases(ports);

  for (const change of [{ amount: 80 }, { occurredAt: "2026-05-11" }]) {
    await assert.rejects(() => useCases.updateExpense({ ...sameAsStored, ...change }), { statusCode: 409, message: FUNDING_BLOCKED });
  }
  assert.deepEqual(updated, []);

  await useCases.updateExpense({ ...sameAsStored, description: "Renamed", sourceSubcategoryId: null });
  assert.equal(updated.length, 1);
});

test("updateExpense refuses to attach a card to an installment funding expense, so it never counts again in a statement", async () => {
  const { updated, ports, setLinks } = createMovementPorts();
  setLinks({ paidInCardStatement: false, fundedCardInstallments: true });

  await assert.rejects(() => createMovementUseCases(ports).updateExpense({ ...sameAsStored, creditCardId: "card-1" }), {
    statusCode: 409,
    message: "Este movimiento pagó cuotas de una tarjeta de crédito; no se le puede asignar una tarjeta.",
  });
  assert.deepEqual(updated, []);
});

const splitCardExpense = { monthId: "month-1", sourceSubcategoryId: "sub-market", amount: 100, occurredAt: "2026-05-10", paymentMethod: PaymentMethod.NON_CASH, creditCardId: "card-1" };
const validSplit = { nextMonthAmount: 40, nextSubcategoryId: "tpl-next" };
const rejectsSplit = async (run: () => Promise<unknown>, status: number, message: string) =>
  assert.rejects(run, (error: Error & { statusCode?: number }) => error.message === message && error.statusCode === status);

test("recordExpense stores a card purchase split keeping the full amount and the card", async () => {
  const { ports, created, calls } = createMovementPorts();

  await createMovementUseCases(ports).recordExpense({ ...splitCardExpense, split: validSplit });

  assert.equal(created.length, 1);
  const args = created[0] as { amount: Prisma.Decimal; creditCardId: string | null; cardPurchaseSplit?: { nextMonthAmount: { toString(): string }; nextTemplateSubcategoryId: string } };
  assert.equal(args.amount.toString(), "100");
  assert.equal(args.creditCardId, "card-1");
  assert.equal(args.cardPurchaseSplit?.nextMonthAmount.toString(), "40");
  assert.equal(args.cardPurchaseSplit?.nextTemplateSubcategoryId, "tpl-next");
  assert.ok(calls.some((call) => (call as string[])[0] === "tx.creditCards.ensureCreditCardIsActive"));
});

test("recordExpense stores a split without next-month subcategory as uncategorized and never checks the template (S3, L19)", async () => {
  for (const nextSubcategoryId of [null, undefined]) {
    const { ports, created, calls } = createMovementPorts();

    await createMovementUseCases(ports).recordExpense({ ...splitCardExpense, split: { nextMonthAmount: 40, nextSubcategoryId } as never });

    const stored = (created[0] as { cardPurchaseSplit?: { nextMonthAmount: { toString(): string }; nextTemplateSubcategoryId: string | null } }).cardPurchaseSplit;
    assert.equal(stored?.nextMonthAmount.toString(), "40");
    assert.equal(stored?.nextTemplateSubcategoryId, null);
    assert.equal(calls.some((call) => String((call as string[])[0]).includes("activeTemplateSubcategoryExists")), false);
  }
});

test("recordExpense without split passes no split to the port", async () => {
  const { ports, created } = createMovementPorts();

  await createMovementUseCases(ports).recordExpense(splitCardExpense);

  assert.equal("cardPurchaseSplit" in (created[0] as object), false);
});

test("recordExpense rejects splits that are not card purchases (S9)", async () => {
  const { ports, created } = createMovementPorts();
  const useCases = createMovementUseCases(ports);
  const message = "Solo las compras con tarjeta de crédito se pueden repartir entre este mes y el siguiente.";

  await rejectsSplit(() => useCases.recordExpense({ ...splitCardExpense, paymentMethod: PaymentMethod.CASH, split: validSplit }), 400, message);
  await rejectsSplit(() => useCases.recordExpense({ ...splitCardExpense, creditCardId: null, split: validSplit }), 400, message);
  assert.equal(created.length, 0);
});

test("recordExpense requires both parts of a split to be greater than zero (S10)", async () => {
  const { ports, created } = createMovementPorts();
  const useCases = createMovementUseCases(ports);

  await rejectsSplit(() => useCases.recordExpense({ ...splitCardExpense, split: { ...validSplit, nextMonthAmount: 0 } }), 400, "La parte del mes siguiente debe ser mayor que cero.");
  await rejectsSplit(() => useCases.recordExpense({ ...splitCardExpense, split: { ...validSplit, nextMonthAmount: 100 } }), 400, "La parte de este mes debe ser mayor que cero: el monto del mes siguiente debe ser menor que el total de la compra.");
  await rejectsSplit(() => useCases.recordExpense({ ...splitCardExpense, split: { ...validSplit, nextMonthAmount: 130 } }), 400, "La parte de este mes debe ser mayor que cero: el monto del mes siguiente debe ser menor que el total de la compra.");
  assert.equal(created.length, 0);
});

test("recordExpense rejects a next-month subcategory missing from the template and dates outside the month", async () => {
  const { ports, created } = createMovementPorts();
  const useCases = createMovementUseCases(ports);

  await rejectsSplit(() => useCases.recordExpense({ ...splitCardExpense, split: { ...validSplit, nextSubcategoryId: "tpl-gone" } }), 404, "No se encontró la subcategoría del mes siguiente en la plantilla.");
  await rejectsSplit(() => useCases.recordExpense({ ...splitCardExpense, occurredAt: "2026-06-02", split: validSplit }), 400, "La fecha del gasto debe estar dentro del mes vinculado.");
  assert.equal(created.length, 0);
});

test("updateExpense changes, removes or leaves the pending split of a card purchase (S7)", async () => {
  const stored = { id: "expense-1", type: MovementType.EXPENSE, monthId: "month-1", occurredAt: new Date("2026-05-10T00:00:00.000Z"), amount: amount(100), creditCardId: "card-1",
    cardPurchaseSplit: { nextMonthAmount: amount(40), nextTemplateSubcategoryId: "tpl-next", status: "PENDING" as const } };
  const run = async (input: Record<string, unknown>, storedExpense: typeof stored | Omit<typeof stored, "cardPurchaseSplit"> = stored) => {
    const fixture = createMovementPorts();
    fixture.setStoredExpense(storedExpense as never);
    await createMovementUseCases(fixture.ports).updateExpense({ ...splitCardExpense, expenseId: "expense-1", ...input } as never);
    return fixture.updated[0] as unknown as { cardPurchaseSplit?: { nextMonthAmount: { toString(): string } } | null };
  };

  assert.equal((await run({ split: { nextMonthAmount: 30, nextSubcategoryId: "tpl-next" } })).cardPurchaseSplit?.nextMonthAmount.toString(), "30");
  // An edit that does not mention the split (e.g. the description) keeps it; only an explicit null removes it.
  assert.equal("cardPurchaseSplit" in (await run({ description: "Renamed" })), false);
  assert.equal((await run({ split: null })).cardPurchaseSplit, null);
  const { cardPurchaseSplit: _omit, ...withoutSplit } = stored;
  assert.equal("cardPurchaseSplit" in (await run({}, withoutSplit)), false);
  assert.equal((await run({ split: validSplit }, withoutSplit)).cardPurchaseSplit?.nextMonthAmount.toString(), "40");
});

test("updateExpense keeps a pending split whose next subcategory is empty, and can clear the subcategory (S3, L19)", async () => {
  const stored = { id: "expense-1", type: MovementType.EXPENSE, monthId: "month-1", occurredAt: new Date("2026-05-10T00:00:00.000Z"), amount: amount(100), creditCardId: "card-1",
    cardPurchaseSplit: { nextMonthAmount: amount(40), nextTemplateSubcategoryId: null, status: "PENDING" as const } };
  const fixture = createMovementPorts();
  fixture.setStoredExpense(stored as never);
  await createMovementUseCases(fixture.ports).updateExpense({ ...splitCardExpense, expenseId: "expense-1", description: "Renamed" } as never);
  assert.equal(fixture.updated.length, 1);
  assert.equal("cardPurchaseSplit" in (fixture.updated[0] as object), false);

  const clearing = createMovementPorts();
  clearing.setStoredExpense({ ...stored, cardPurchaseSplit: { ...stored.cardPurchaseSplit, nextTemplateSubcategoryId: "tpl-next" } } as never);
  await createMovementUseCases(clearing.ports).updateExpense({ ...splitCardExpense, expenseId: "expense-1", split: { nextMonthAmount: 40, nextSubcategoryId: null } } as never);
  const updated = clearing.updated[0] as unknown as { cardPurchaseSplit?: { nextTemplateSubcategoryId: string | null } | null };
  assert.equal(updated.cardPurchaseSplit?.nextTemplateSubcategoryId, null);
});

test("updateExpense validates the split rules and refuses a split that is no longer pending", async () => {
  const stored = { id: "expense-1", type: MovementType.EXPENSE, monthId: "month-1", occurredAt: new Date("2026-05-10T00:00:00.000Z"), amount: amount(100), creditCardId: "card-1",
    cardPurchaseSplit: { nextMonthAmount: amount(40), nextTemplateSubcategoryId: "tpl-next", status: "PENDING" as const } };
  const fixture = createMovementPorts();
  fixture.setStoredExpense(stored);
  const useCases = createMovementUseCases(fixture.ports);

  await rejectsSplit(() => useCases.updateExpense({ ...splitCardExpense, expenseId: "expense-1", paymentMethod: PaymentMethod.CASH, split: validSplit }), 400, "Solo las compras con tarjeta de crédito se pueden repartir entre este mes y el siguiente.");
  await rejectsSplit(() => useCases.updateExpense({ ...splitCardExpense, expenseId: "expense-1", amount: 40, split: validSplit }), 400, "La parte de este mes debe ser mayor que cero: el monto del mes siguiente debe ser menor que el total de la compra.");
  assert.equal(fixture.updated.length, 0);

  fixture.setStoredExpense({ ...stored, cardPurchaseSplit: { ...stored.cardPurchaseSplit, status: "APPLIED" } });
  await rejectsSplit(() => useCases.updateExpense({ ...splitCardExpense, expenseId: "expense-1", split: validSplit }), 409, "La parte del mes siguiente ya se resolvió; no se puede cambiar el reparto.");
  assert.equal(fixture.updated.length, 0);
});

test("updateExpense keeps a pending split only while the edited purchase can still carry it", async () => {
  const stored = { id: "expense-1", type: MovementType.EXPENSE, monthId: "month-1", occurredAt: new Date("2026-05-10T00:00:00.000Z"), amount: amount(100), creditCardId: "card-1",
    cardPurchaseSplit: { nextMonthAmount: amount(40), nextTemplateSubcategoryId: "tpl-next", status: "PENDING" as const } };
  for (const change of [{ paymentMethod: PaymentMethod.CASH, creditCardId: null }, { amount: 40 }]) {
    const fixture = createMovementPorts();
    fixture.setStoredExpense(stored as never);
    await assert.rejects(() => createMovementUseCases(fixture.ports).updateExpense({ ...splitCardExpense, expenseId: "expense-1", ...change } as never), { statusCode: 400 });
    assert.deepEqual(fixture.updated, []);
  }
});


const resolvedStored = (status: "APPLIED" | "POCKET" | "EXTERNAL") => ({
  id: "expense-1", type: MovementType.EXPENSE, monthId: "month-1", occurredAt: new Date("2026-05-10T00:00:00.000Z"), amount: amount(100), creditCardId: "card-1", sourceSubcategoryId: "sub-market",
  cardPurchaseSplit: { nextMonthAmount: amount(40), nextTemplateSubcategoryId: "tpl-next", status },
});
const LOCKED_EDIT = "La parte del mes siguiente ya se resolvió; no se puede cambiar el monto, la fecha ni la tarjeta.";
const LOCKED_DELETE = "La parte del mes siguiente ya se resolvió; no se puede borrar la compra.";

test("updateExpense refuses amount, date and card changes once the split is resolved, whatever the resolution (S7)", async () => {
  for (const status of ["APPLIED", "POCKET", "EXTERNAL"] as const) {
    for (const change of [{ amount: 120 }, { occurredAt: "2026-05-11" }, { creditCardId: "card-2" }, { creditCardId: null, paymentMethod: PaymentMethod.NON_CASH }]) {
      const fixture = createMovementPorts();
      fixture.setStoredExpense(resolvedStored(status) as never);
      await rejectsSplit(() => createMovementUseCases(fixture.ports).updateExpense({ ...splitCardExpense, expenseId: "expense-1", ...change } as never), 409, LOCKED_EDIT);
      assert.deepEqual(fixture.updated, []);
    }
  }
});

test("updateExpense still edits description and subcategory of a resolved split purchase and leaves the split untouched (S7)", async () => {
  const fixture = createMovementPorts();
  fixture.setStoredExpense(resolvedStored("APPLIED") as never);

  await createMovementUseCases(fixture.ports).updateExpense({ ...splitCardExpense, expenseId: "expense-1", description: "TV nueva", sourceSubcategoryId: "sub-market" } as never);

  assert.equal(fixture.updated.length, 1);
  assert.equal("cardPurchaseSplit" in (fixture.updated[0] as object), false);
});

test("deleteExpense refuses a purchase whose split was resolved but deletes one that is still pending (S7)", async () => {
  for (const status of ["APPLIED", "POCKET", "EXTERNAL"] as const) {
    const fixture = createMovementPorts();
    fixture.setStoredExpense(resolvedStored(status) as never);
    await rejectsSplit(() => createMovementUseCases(fixture.ports).deleteExpense("month-1", "expense-1"), 409, LOCKED_DELETE);
    assert.equal(fixture.calls.some((call) => (call as string[])[0] === "tx.movements.delete"), false);
  }

  const pending = createMovementPorts();
  pending.setStoredExpense({ ...resolvedStored("APPLIED"), cardPurchaseSplit: { ...resolvedStored("APPLIED").cardPurchaseSplit, status: "PENDING" } } as never);
  await createMovementUseCases(pending.ports).deleteExpense("month-1", "expense-1");
  assert.equal(pending.calls.some((call) => (call as string[])[0] === "tx.movements.delete"), true);
});

test("the expense that resolved a split cannot be deleted or have amount, date or card changed (S7)", async () => {
  const resolution = { id: "expense-1", type: MovementType.EXPENSE, monthId: "month-1", occurredAt: new Date("2026-05-10T00:00:00.000Z"), amount: amount(40), creditCardId: null, sourceSubcategoryId: "sub-market" };
  const message = "Este movimiento resolvió la parte del mes siguiente de una compra con tarjeta; no se puede borrar ni cambiar el monto, la fecha o la tarjeta.";
  const base = { monthId: "month-1", expenseId: "expense-1", sourceSubcategoryId: "sub-market", amount: 40, occurredAt: "2026-05-10", paymentMethod: PaymentMethod.NON_CASH };

  for (const change of [{ amount: 41 }, { occurredAt: "2026-05-11" }, { creditCardId: "card-1" }]) {
    const fixture = createMovementPorts();
    fixture.setStoredExpense(resolution as never);
    fixture.setLinks({ paidInCardStatement: false, fundedCardInstallments: false, resolvesCardPurchaseSplit: true });
    await rejectsSplit(() => createMovementUseCases(fixture.ports).updateExpense({ ...base, ...change } as never), 409, message);
    assert.deepEqual(fixture.updated, []);
  }
  const fixture = createMovementPorts();
  fixture.setStoredExpense(resolution as never);
  fixture.setLinks({ paidInCardStatement: false, fundedCardInstallments: false, resolvesCardPurchaseSplit: true });
  await rejectsSplit(() => createMovementUseCases(fixture.ports).deleteExpense("month-1", "expense-1"), 409, message);

  await createMovementUseCases(fixture.ports).updateExpense({ ...base, description: "Renamed", sourceSubcategoryId: "sub-market" } as never);
  assert.equal(fixture.updated.length, 1);
});

test("a split can no longer be created, changed or removed once the statement of the purchase has payments (T1 gap)", async () => {
  const pending = { ...resolvedStored("APPLIED"), cardPurchaseSplit: { ...resolvedStored("APPLIED").cardPurchaseSplit, status: "PENDING" as const } };
  const message = "El extracto de esta compra ya tiene pagos; no se puede cambiar el reparto entre meses.";

  const record = createMovementPorts();
  record.setStatementHasPayments(true);
  await rejectsSplit(() => createMovementUseCases(record.ports).recordExpense({ ...splitCardExpense, split: validSplit }), 409, message);
  assert.equal(record.created.length, 0);
  assert.deepEqual(record.statementChecks, [{ creditCardId: "card-1", occurredAt: new Date("2026-05-10T00:00:00.000Z") }]);

  for (const change of [{ split: { nextMonthAmount: 30, nextSubcategoryId: "tpl-next" } }, { split: null }]) {
    const fixture = createMovementPorts();
    fixture.setStoredExpense(pending as never);
    fixture.setStatementHasPayments(true);
    await rejectsSplit(() => createMovementUseCases(fixture.ports).updateExpense({ ...splitCardExpense, expenseId: "expense-1", ...change } as never), 409, message);
    assert.deepEqual(fixture.updated, []);
  }

  const unrelated = createMovementPorts();
  unrelated.setStoredExpense(pending as never);
  unrelated.setStatementHasPayments(true);
  await createMovementUseCases(unrelated.ports).updateExpense({ ...splitCardExpense, expenseId: "expense-1", description: "Renamed" } as never);
  assert.equal(unrelated.updated.length, 1);
  assert.deepEqual(unrelated.statementChecks, []);

  const noSplit = createMovementPorts();
  noSplit.setStatementHasPayments(true);
  await createMovementUseCases(noSplit.ports).recordExpense(splitCardExpense);
  assert.deepEqual(noSplit.statementChecks, []);
});

test("editing a purchase that carries a split to another date or card checks the statement payments of the NEW statement too (S6/S7)", async () => {
  const pending = { ...resolvedStored("APPLIED"), cardPurchaseSplit: { ...resolvedStored("APPLIED").cardPurchaseSplit, status: "PENDING" as const } };
  const message = "El extracto de esta compra ya tiene pagos; no se puede cambiar el reparto entre meses.";

  for (const change of [{ occurredAt: "2026-05-02" }, { creditCardId: "card-2" }]) {
    const fixture = createMovementPorts();
    fixture.setStoredExpense(pending as never);
    fixture.setStatementHasPayments(true);
    await rejectsSplit(() => createMovementUseCases(fixture.ports).updateExpense({ ...splitCardExpense, expenseId: "expense-1", ...change } as never), 409, message);
    assert.deepEqual(fixture.updated, []);
  }

  // A new split moved to another statement is checked as well; a purchase without a split is not.
  const plain = createMovementPorts();
  plain.setStatementHasPayments(true);
  await createMovementUseCases(plain.ports).updateExpense({ ...splitCardExpense, expenseId: "expense-1", creditCardId: "card-2" } as never);
  assert.equal(plain.updated.length, 1);
});

// S11/S12: funding source of a single-installment card purchase (T4).
type FundingCreate = { id?: string; type: MovementType; amount: Prisma.Decimal; occurredAt: Date; sourcePocketId?: string | null; creditCardId?: string | null; description?: string | null; cardPurchaseSplit?: { nextMonthAmount: Prisma.Decimal; nextTemplateSubcategoryId: string | null; resolved?: { status: string; resolutionMovementId: string | null; resolvedAt: Date } } };
const pocketFunding = { type: "POCKET" as const, pocketId: "pocket-1" };

test("recordExpense funded from a pocket withdraws the full amount on the purchase date and stores the record already resolved (S11, S12)", async () => {
  const { ports, created, calls, setPocketBalance } = createMovementPorts();
  setPocketBalance(500);

  await createMovementUseCases(ports).recordExpense({ ...splitCardExpense, description: "Celular", fundingSource: pocketFunding });

  const [withdrawal, purchase] = created as FundingCreate[];
  assert.equal(created.length, 2);
  assert.equal(withdrawal!.type, MovementType.DEFICIT_COVER_FROM_POCKET);
  assert.equal(withdrawal!.amount.toString(), "100");
  assert.equal(withdrawal!.sourcePocketId, "pocket-1");
  assert.equal(withdrawal!.occurredAt.toISOString(), "2026-05-10T00:00:00.000Z");
  assert.match(withdrawal!.id ?? "", /.+/);
  assert.equal(purchase!.type, MovementType.EXPENSE);
  assert.equal(purchase!.amount.toString(), "100");
  assert.equal(purchase!.creditCardId, "card-1");
  assert.equal(purchase!.cardPurchaseSplit?.nextMonthAmount.toString(), "100");
  assert.equal(purchase!.cardPurchaseSplit?.nextTemplateSubcategoryId, null);
  assert.deepEqual(purchase!.cardPurchaseSplit?.resolved, { status: "POCKET", resolutionMovementId: withdrawal!.id, resolvedAt: new Date("2026-05-10T00:00:00.000Z") });
  assert.deepEqual(calls.find((call) => (call as string[])[0] === "tx.pockets.ensurePocketIsActive"), ["tx.pockets.ensurePocketIsActive", "pocket-1", "Bolsillo de origen"]);
});

test("recordExpense funded as external stores the record resolved with no movement (S11)", async () => {
  const { ports, created } = createMovementPorts();

  await createMovementUseCases(ports).recordExpense({ ...splitCardExpense, fundingSource: { type: "EXTERNAL" } });

  const [purchase] = created as FundingCreate[];
  assert.equal(created.length, 1);
  assert.equal(purchase!.type, MovementType.EXPENSE);
  assert.equal(purchase!.amount.toString(), "100");
  assert.deepEqual(purchase!.cardPurchaseSplit?.resolved, { status: "EXTERNAL", resolutionMovementId: null, resolvedAt: new Date("2026-05-10T00:00:00.000Z") });
  assert.equal(purchase!.cardPurchaseSplit?.nextMonthAmount.toString(), "100");
});

test("recordExpense with a funding source follows the S9 rules and stores nothing when refused", async () => {
  const NOT_CARD = "El origen del dinero (bolsillo o externo) solo se puede elegir en compras con tarjeta de crédito.";
  for (const fundingSource of [pocketFunding, { type: "EXTERNAL" as const }]) {
    const fixture = createMovementPorts();
    fixture.setPocketBalance(500);
    const useCases = createMovementUseCases(fixture.ports);
    await rejectsSplit(() => useCases.recordExpense({ ...splitCardExpense, paymentMethod: PaymentMethod.CASH, fundingSource }), 400, NOT_CARD);
    await rejectsSplit(() => useCases.recordExpense({ ...splitCardExpense, creditCardId: null, fundingSource }), 400, NOT_CARD);
    await rejectsSplit(() => useCases.recordExpense({ ...splitCardExpense, occurredAt: "2026-06-02", fundingSource }), 400, "La fecha del gasto debe estar dentro del mes vinculado.");
    await rejectsSplit(() => useCases.recordExpense({ ...splitCardExpense, split: validSplit, fundingSource }), 400, "Elegí un solo origen: repartir entre meses o bolsillo/externo, no ambos.");
    assert.deepEqual(fixture.created, []);
  }
});

test("recordExpense funded from a pocket without enough funds is refused before anything is stored", async () => {
  const fixture = createMovementPorts();
  fixture.setPocketBalance(99);

  await rejectsSplit(() => createMovementUseCases(fixture.ports).recordExpense({ ...splitCardExpense, fundingSource: pocketFunding }), 409, "Fondos insuficientes para este retiro del bolsillo.");

  assert.deepEqual(fixture.created, []);
});

test("recordExpense refuses a pocket-funded purchase when the pocket is not active", async () => {
  const fixture = createMovementPorts();
  fixture.setPocketBalance(500);
  fixture.setPocketInactive();

  await rejectsSplit(() => createMovementUseCases(fixture.ports).recordExpense({ ...splitCardExpense, fundingSource: pocketFunding }), 404, "Bolsillo de origen no encontrado o inactivo.");

  assert.deepEqual(fixture.created, []);
});

const fundedStored = (status: "POCKET" | "EXTERNAL") => ({
  id: "expense-1", type: MovementType.EXPENSE, monthId: "month-1", occurredAt: new Date("2026-05-10T00:00:00.000Z"), amount: amount(100), creditCardId: "card-1", sourceSubcategoryId: "sub-market", paymentMethod: PaymentMethod.NON_CASH,
  cardPurchaseSplit: { nextMonthAmount: amount(100), nextTemplateSubcategoryId: null, status, resolutionMovementId: status === "POCKET" ? "withdrawal-1" : null },
});
const FUNDING_LOCKED = "El origen del dinero se elige al registrar la compra: no se puede cambiar el monto, la fecha, la tarjeta ni el origen. Borrala y volvé a registrarla.";

test("updateExpense refuses amount, date, card, payment method and source changes on a funded purchase", async () => {
  for (const status of ["POCKET", "EXTERNAL"] as const) {
    for (const change of [{ amount: 120 }, { occurredAt: "2026-05-11" }, { creditCardId: "card-2" }, { creditCardId: null }, { paymentMethod: PaymentMethod.CASH }, { split: validSplit }, { split: null }, { fundingSource: { type: "EXTERNAL" } }, { fundingSource: pocketFunding }]) {
      const fixture = createMovementPorts();
      fixture.setStoredExpense(fundedStored(status) as never);
      await rejectsSplit(() => createMovementUseCases(fixture.ports).updateExpense({ ...splitCardExpense, expenseId: "expense-1", ...change } as never), 409, FUNDING_LOCKED);
      assert.deepEqual(fixture.updated, []);
    }
  }
});

test("updateExpense still edits description and subcategory of a funded purchase and leaves the record untouched", async () => {
  for (const status of ["POCKET", "EXTERNAL"] as const) {
    const fixture = createMovementPorts();
    fixture.setStoredExpense(fundedStored(status) as never);

    await createMovementUseCases(fixture.ports).updateExpense({ ...splitCardExpense, expenseId: "expense-1", description: "Celular nuevo" } as never);

    assert.equal(fixture.updated.length, 1);
    assert.equal("cardPurchaseSplit" in (fixture.updated[0] as object), false);
  }
});

test("deleteExpense removes a funded purchase and its pocket withdrawal; an external one only the purchase", async () => {
  for (const status of ["POCKET", "EXTERNAL"] as const) {
    const fixture = createMovementPorts();
    fixture.setStoredExpense(fundedStored(status) as never);

    await createMovementUseCases(fixture.ports).deleteExpense("month-1", "expense-1");

    const deletes = fixture.calls.filter((call) => (call as string[])[0] === "tx.movements.delete");
    assert.deepEqual(deletes, status === "POCKET" ? [["tx.movements.delete", "expense-1"], ["tx.movements.delete", "withdrawal-1"]] : [["tx.movements.delete", "expense-1"]]);
    assert.deepEqual(fixture.statementChecks, [{ creditCardId: "card-1", occurredAt: new Date("2026-05-10T00:00:00.000Z") }]);
  }
});

test("deleteExpense refuses a funded purchase once its statement has a payment and deletes nothing", async () => {
  const fixture = createMovementPorts();
  fixture.setStoredExpense(fundedStored("POCKET") as never);
  fixture.setStatementHasPayments(true);

  await rejectsSplit(() => createMovementUseCases(fixture.ports).deleteExpense("month-1", "expense-1"), 409, "El extracto de esta compra ya tiene pagos; no se puede borrar la compra.");

  assert.equal(fixture.calls.some((call) => (call as string[])[0] === "tx.movements.delete"), false);
});

test("a split resolved from the next month is still locked: only a record funded at registration can be deleted", async () => {
  // Same status POCKET and a withdrawal, but the deferred part is smaller than the purchase (a real split).
  const fixture = createMovementPorts();
  fixture.setStoredExpense({ ...fundedStored("POCKET"), cardPurchaseSplit: { ...fundedStored("POCKET").cardPurchaseSplit, nextMonthAmount: amount(40) } } as never);

  await rejectsSplit(() => createMovementUseCases(fixture.ports).deleteExpense("month-1", "expense-1"), 409, LOCKED_DELETE);
  await rejectsSplit(() => createMovementUseCases(fixture.ports).updateExpense({ ...splitCardExpense, expenseId: "expense-1", amount: 120 } as never), 409, LOCKED_EDIT);
  assert.equal(fixture.calls.some((call) => (call as string[])[0] === "tx.movements.delete"), false);
});
