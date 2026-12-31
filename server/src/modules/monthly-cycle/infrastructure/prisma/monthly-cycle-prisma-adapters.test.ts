import assert from "node:assert/strict";
import test from "node:test";
import { MonthStatus, Prisma } from "../../../../lib/prisma-client.js";

import { DomainError, SemanticError } from "../../shared/service-errors.js";
import { monthInclude } from "../../shared/service-types.js";
import { createMonthlyCyclePrismaAdapters, createMonthlyCyclePrismaTransactionRunner } from "./monthly-cycle-prisma-adapters.js";

const amount = (value: number) => new Prisma.Decimal(value.toFixed(2));

test("template propagation adapters update only editable fields by stored identity", async () => {
  const { db, writes } = templateReconciliationDb();
  const structure = createMonthlyCyclePrismaAdapters(db).structure;
  await structure.updateTemplateCategory({ categoryId: "cat-1", name: "Food" });
  await structure.updateTemplateSubcategory({ subcategoryId: "sub-1", name: "Market", plannedAmount: amount(125), defaultPocketId: null });
  assert.deepEqual(writes, [
    ["category.update", { where: { id: "cat-1" }, data: { name: "Food" } }],
    ["subcategory.update", { where: { id: "sub-1" }, data: { name: "Market", plannedAmount: amount(125), defaultPocketId: null } }],
  ]);
});

const templateReconciliationDb = () => {
  const writes: unknown[] = [];
  const db: any = {
    templateCategory: {
      async findMany() { return [
        { id: "cat-1", subcategories: [{ id: "sub-1" }, { id: "sub-removed" }] },
        { id: "cat-2", subcategories: [{ id: "sub-2" }] },
      ]; },
      async update(args: unknown) { writes.push(["category.update", args]); },
      async create(args: unknown) { writes.push(["category.create", args]); return { id: "cat-new" }; },
      async deleteMany(args: unknown) { writes.push(["category.deleteMany", args]); },
    },
    templateSubcategory: {
      async update(args: unknown) { writes.push(["subcategory.update", args]); },
      async create(args: unknown) { writes.push(["subcategory.create", args]); },
      async deleteMany(args: unknown) { writes.push(["subcategory.deleteMany", args]); },
    },
  };
  return { db, writes };
};

test("template reconciliation retains ids, creates id-less records, removes omissions and persists order", async () => {
  const { db, writes } = templateReconciliationDb();
  await createMonthlyCyclePrismaAdapters(db).templates.replaceCategories({ categories: [
    { name: "New", subcategories: [{ name: "Fresh", plannedAmount: 10 }] },
    { id: "cat-1", name: "Renamed", subcategories: [
      { name: "New child", plannedAmount: 20 },
      { id: "sub-1", name: "Renamed child", plannedAmount: 30, defaultPocketId: "pocket-1" },
    ] },
  ] } as any);
  assert.deepEqual(writes, [
    ["category.create", { data: { name: "New", sortOrder: 0, subcategories: { create: [] } } }],
    ["subcategory.create", { data: { categoryId: "cat-new", name: "Fresh", plannedAmount: amount(10), defaultPocketId: null, sortOrder: 0 } }],
    ["category.update", { where: { id: "cat-1" }, data: { name: "Renamed", sortOrder: 1 } }],
    ["subcategory.create", { data: { categoryId: "cat-1", name: "New child", plannedAmount: amount(20), defaultPocketId: null, sortOrder: 0 } }],
    ["subcategory.update", { where: { id: "sub-1" }, data: { name: "Renamed child", plannedAmount: amount(30), defaultPocketId: "pocket-1", sortOrder: 1 } }],
    ["subcategory.deleteMany", { where: { categoryId: "cat-1", id: { in: ["sub-removed"] } } }],
    ["category.deleteMany", { where: { id: { notIn: ["cat-1", "cat-new"] } } }],
  ]);
});

test("template reconciliation clears all records for an empty template", async () => {
  const { db, writes } = templateReconciliationDb();
  await createMonthlyCyclePrismaAdapters(db).templates.replaceCategories({ categories: [] });
  assert.deepEqual(writes, [["category.deleteMany", { where: { id: { notIn: [] } } }]]);
});

test("template reconciliation rejects unknown, repeated and wrong-parent ids before any write", async () => {
  const child = { id: "sub-1", name: "Child", plannedAmount: 1 };
  for (const categories of [
    [{ id: "missing", name: "Name", subcategories: [] }],
    [{ id: "cat-1", name: "Name", subcategories: [{ ...child, id: "missing" }] }],
    [{ id: "cat-2", name: "Name", subcategories: [child] }],
    [{ name: "New", subcategories: [child] }],
    [{ id: "cat-1", name: "Name", subcategories: [child, child] }],
    [{ id: "cat-1", name: "Name", subcategories: [] }, { id: "cat-1", name: "Again", subcategories: [] }],
  ]) {
    const { db, writes } = templateReconciliationDb();
    await assert.rejects(() => createMonthlyCyclePrismaAdapters(db).templates.replaceCategories({ categories } as any), { name: "DomainError", statusCode: 400 });
    assert.deepEqual(writes, []);
  }
});

test("monthly-cycle Prisma adapters expose template reads and pocket validation through explicit ports", async () => {
  const templateCategories = [
    {
      id: "template-category-1",
      name: "Fixed",
      sortOrder: 0,
      subcategories: [
        {
          id: "template-subcategory-1",
          name: "Rent",
          plannedAmount: amount(250),
          defaultPocketId: "pocket-home",
          active: true,
          sortOrder: 0,
        },
      ],
    },
  ];
  const calls: unknown[] = [];
  const db: any = {
    templateCategory: {
      async findMany(args: unknown) {
        calls.push(args);
        return templateCategories;
      },
    },
    savingsPocket: {
      async findUnique(args: unknown) {
        calls.push(args);
        return { id: "pocket-home", active: true };
      },
    },
  };

  const ports = createMonthlyCyclePrismaAdapters(db);

  assert.deepEqual(await ports.templates.readCategories(), templateCategories);
  await ports.pockets.ensurePocketIsActive("pocket-home", "Bolsillo predeterminado");
  assert.deepEqual(calls, [
    { orderBy: { sortOrder: "asc" }, include: { subcategories: { orderBy: { sortOrder: "asc" } } } },
    { where: { id: "pocket-home" }, select: { id: true, active: true } },
  ]);
});

test("monthly-cycle Prisma adapters expose active owned credit-card validation through an explicit port", async () => {
  const calls: unknown[] = [];
  const db: any = {
    creditCard: {
      async findFirst(args: unknown) {
        calls.push(args);
        return { id: "card-1", ownerId: "single-user", active: true };
      },
    },
  };
  const ports = createMonthlyCyclePrismaAdapters(db);

  await ports.creditCards.ensureCreditCardIsActive("single-user", "card-1");

  assert.deepEqual(calls, [
    {
      where: {
        id: "card-1",
        ownerId: "single-user",
        active: true,
      },
      select: { id: true },
    },
  ]);
});

test("monthly-cycle Prisma ledger adapter isolates two month reads", async () => {
  const calls: unknown[] = [];
  const records = { "month-1": { id: "month-1", movements: [{ id: "movement-1" }] }, "month-2": { id: "month-2", movements: [{ id: "movement-2" }] } };
  const ports = createMonthlyCyclePrismaAdapters({ month: { async findUnique(args: { where: { id: keyof typeof records } }) { calls.push(args); return records[args.where.id]; } } } as any);

  const [first, second] = await Promise.all([ports.ledger.read("month-1"), ports.ledger.read("month-2")]);

  assert.deepEqual([first.id, first.movements.map(({ id }) => id), second.id, second.movements.map(({ id }) => id)], ["month-1", ["movement-1"], "month-2", ["movement-2"]]);
  assert.deepEqual(calls, [{ where: { id: "month-1" }, include: monthInclude }, { where: { id: "month-2" }, include: monthInclude }]);
});

test("monthly-cycle Prisma month adapter locks then rereads the complete month aggregate", async () => {
  const calls: unknown[] = [];
  const lockedMonth = { id: "month-1" };
  const aggregate = { id: "month-1", categories: [], incomes: [], movements: [] };
  const db: any = {
    async $queryRaw(query: unknown) {
      calls.push(["$queryRaw", query]);
      return [lockedMonth];
    },
    month: {
      async findUnique(args: unknown) {
        calls.push(["month.findUnique", args]);
        return aggregate;
      },
    },
  };

  const result = await createMonthlyCyclePrismaAdapters(db).months.lockForMutation("month-1");

  assert.equal(result, aggregate);
  assert.deepEqual(calls, [
    ["$queryRaw", Prisma.sql`SELECT "id" FROM "Month" WHERE "id" = ${"month-1"} FOR UPDATE`],
    ["month.findUnique", { where: { id: "month-1" }, include: monthInclude }],
  ]);
});

test("monthly-cycle Prisma credit-card validation rejects missing inactive or unowned cards", async () => {
  const db: any = {
    creditCard: {
      async findFirst() {
        return null;
      },
    },
  };
  const ports = createMonthlyCyclePrismaAdapters(db);

  await assert.rejects(() => ports.creditCards.ensureCreditCardIsActive("single-user", "missing-card"), {
    name: "DomainError",
    statusCode: 400,
    message: "La tarjeta de crédito debe existir, pertenecer al usuario actual y estar activa.",
  } as DomainError);
});

test("monthly-cycle Prisma movements persist null classifications and filter uncategorized history", async () => {
  const calls: unknown[] = [];
  const db: any = {
    movement: {
      async create(args: unknown) {
        calls.push(["create", args]);
      },
      async update(args: unknown) {
        calls.push(["update", args]);
      },
      async findMany(args: unknown) {
        calls.push(["findMany", args]);
        return [];
      },
    },
  };
  const ports = createMonthlyCyclePrismaAdapters(db);

  await ports.movements.create({ type: "EXPENSE", amount: amount(75), monthId: "month-1", sourceSubcategoryId: null, creditCardId: "card-1" });
  await ports.movements.updateExpense({ expenseId: "expense-1", amount: amount(90), occurredAt: new Date("2026-05-11T00:00:00.000Z"), paymentMethod: "NON_CASH", sourceSubcategoryId: null, creditCardId: null });
  await ports.movements.findExpenseHistory({ monthId: "month-1", classification: "UNCATEGORIZED" });

  assert.deepEqual(calls, [
    ["create", { data: { type: "EXPENSE", amount: amount(75), monthId: "month-1", sourceSubcategoryId: null, creditCardId: "card-1" } }],
    ["update", { where: { id: "expense-1" }, data: { amount: amount(90), description: undefined, occurredAt: new Date("2026-05-11T00:00:00.000Z"), paymentMethod: "NON_CASH", sourceSubcategoryId: null, creditCardId: null } }],
    ["findMany", { where: { monthId: "month-1", type: "EXPENSE", sourceSubcategoryId: null }, orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }], include: { creditCard: { select: { name: true } }, cardPurchaseSplit: { include: { nextTemplateSubcategory: { select: { id: true, name: true } }, resolutionMovement: { select: { sourcePocket: { select: { id: true, name: true } } } } } } } }],
  ]);
});

test("monthly-cycle Prisma pocket validation preserves existing domain error semantics", async () => {
  const db: any = {
    savingsPocket: {
      async findUnique() {
        return { id: "pocket-home", active: false };
      },
    },
  };
  const ports = createMonthlyCyclePrismaAdapters(db);

  await assert.rejects(() => ports.pockets.ensurePocketIsActive("pocket-home", "Bolsillo de destino"), {
    name: "DomainError",
    statusCode: 400,
    message: "Bolsillo de destino: debe existir y tener estado activo.",
  } as DomainError);
});

test("monthly-cycle transaction runner preserves default Prisma transaction options and binds tx ports", async () => {
  const transactionCalls: unknown[] = [];
  const tx: any = {
    month: {
      async findFirst() {
        return { id: "month-1", year: 2026, month: 5 };
      },
    },
    savingsPocket: {
      async findUnique() {
        return { id: "pocket-home", active: true };
      },
    },
  };
  const db: any = {
    async $transaction<T>(work: (txClient: typeof tx) => Promise<T>, options?: unknown) {
      transactionCalls.push(options);
      return work(tx);
    },
  };

  const runner = createMonthlyCyclePrismaTransactionRunner(db);
  const result = await runner.run(async (ports) => {
    await ports.pockets.ensurePocketIsActive("pocket-home", "Bolsillo de destino");
    return ports.months.findActiveSummary(MonthStatus.ACTIVE);
  });

  assert.deepEqual(transactionCalls, [undefined]);
  assert.deepEqual(result, { id: "month-1", year: 2026, month: 5 });
});

test("monthly-cycle Prisma adapters expose missing and inactive strict resources as NOT_FOUND", async () => {
  const missingMonthPorts = createMonthlyCyclePrismaAdapters({
    month: { async findUnique() { return null; } },
  } as any);
  const inactivePocketPorts = createMonthlyCyclePrismaAdapters({
    savingsPocket: { async findUnique() { return { id: "pocket-home", active: false }; } },
  } as any);

  await assert.rejects(() => missingMonthPorts.months.findById("missing-month"), {
    name: "SemanticError",
    code: "NOT_FOUND",
    statusCode: 404,
  } as SemanticError);
  await assert.rejects(() => inactivePocketPorts.pockets.ensureStrictDepositTargetPocketIsActive!("pocket-home"), {
    name: "SemanticError",
    code: "NOT_FOUND",
    statusCode: 404,
  } as SemanticError);
});

test("monthly-cycle serializable runner retries only P2034 exactly three times and exposes deterministic exhaustion", async () => {
  let attempts = 0;
  const runner = createMonthlyCyclePrismaTransactionRunner({
    async $transaction() {
      attempts += 1;
      throw Object.assign(new Error("write conflict"), { code: "P2034" });
    },
  } as never);

  await assert.rejects(() => runner.runSerializable(async () => "unreachable"), { code: "CONCURRENT_MODIFICATION", statusCode: 409 });
  assert.equal(attempts, 3);
});

test("monthly-cycle serializable runner succeeds after a retry and does not retry non-conflict failures", async () => {
  let attempts = 0;
  const retryingRunner = createMonthlyCyclePrismaTransactionRunner({
    async $transaction(work: (tx: unknown) => Promise<unknown>) {
      attempts += 1;
      if (attempts === 1) throw Object.assign(new Error("write conflict"), { code: "P2034" });
      return work({});
    },
  } as never);
  const infrastructureFailure = new Error("database unavailable");
  const failingRunner = createMonthlyCyclePrismaTransactionRunner({
    async $transaction() {
      throw infrastructureFailure;
    },
  } as never);

  assert.equal(await retryingRunner.runSerializable(async () => "posted"), "posted");
  await assert.rejects(() => failingRunner.runSerializable(async () => "unreachable"), (error) => error === infrastructureFailure);
  assert.equal(attempts, 2);
});

test("monthly-cycle serializable runner retries only direct P2010 PostgreSQL 40001 conflicts", async () => {
  let attempts = 0;
  const runner = createMonthlyCyclePrismaTransactionRunner({
    async $transaction(work: (tx: unknown) => Promise<unknown>) {
      attempts += 1;
      if (attempts === 1) throw { code: "P2010", meta: { code: "40001" } };
      return work({ attempt: attempts });
    },
  } as never);

  assert.equal(await runner.runSerializable(async () => "recovered"), "recovered");
  assert.equal(attempts, 2);

  for (const error of [
    { code: "P2010" },
    { code: "P2010", meta: null },
    { code: "P2010", meta: { code: "other" } },
    { code: "P2010", meta: { cause: { code: "40001" } } },
    { code: "P2010", meta: "40001" },
    { code: "P2011", meta: { code: "40001" } },
  ]) {
    let rejectedAttempts = 0;
    const rejectingRunner = createMonthlyCyclePrismaTransactionRunner({
      async $transaction() {
        rejectedAttempts += 1;
        throw error;
      },
    } as never);

    await assert.rejects(() => rejectingRunner.runSerializable(async () => "unreachable"), (actual) => actual === error);
    assert.equal(rejectedAttempts, 1);
  }
});

test("monthly-cycle serializable runner shares three fresh Serializable attempts across P2010 and P2034", async () => {
  const transactionClients = [
    { month: { async findFirst() { return { id: "month-1", year: 2026, month: 1 }; } } },
    { month: { async findFirst() { return { id: "month-2", year: 2026, month: 2 }; } } },
    { month: { async findFirst() { return { id: "month-3", year: 2026, month: 3 }; } } },
  ];
  const options: unknown[] = [];
  const seenMonthIds: string[] = [];
  let attempts = 0;
  const runner = createMonthlyCyclePrismaTransactionRunner({
    async $transaction(work: (tx: (typeof transactionClients)[number]) => Promise<unknown>, transactionOptions?: unknown) {
      const transactionClient = transactionClients[attempts];
      attempts += 1;
      options.push(transactionOptions);
      await work(transactionClient);
      if (attempts === 1) throw { code: "P2010", meta: { code: "40001" } };
      if (attempts === 2) throw { code: "P2034" };
      return "committed";
    },
  } as never);

  const result = await runner.runSerializable(async (ports) => {
    const month = await ports.months.findActiveSummary(MonthStatus.ACTIVE);
    seenMonthIds.push(month!.id);
    return "callback-result";
  });

  assert.equal(result, "committed");
  assert.deepEqual(seenMonthIds, ["month-1", "month-2", "month-3"]);
  assert.deepEqual(options, [
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  ]);
});

test("monthly-cycle serializable runner exhausts P2010 PostgreSQL 40001 conflicts after three total attempts", async () => {
  let attempts = 0;
  const runner = createMonthlyCyclePrismaTransactionRunner({
    async $transaction() {
      attempts += 1;
      throw { code: "P2010", meta: { code: "40001" } };
    },
  } as never);

  await assert.rejects(() => runner.runSerializable(async () => "unreachable"), {
    code: "CONCURRENT_MODIFICATION",
    statusCode: 409,
  });
  assert.equal(attempts, 3);
});

test("monthly-cycle serializable runner emits immutable sanitized retry and recovery events", async () => {
  const events: unknown[] = [];
  let attempts = 0;
  const rawQueryFailure = { code: "P2010", meta: { code: "40001", query: "UPDATE pocket SET balance = 200" }, message: "account-123" };
  const runner = createMonthlyCyclePrismaTransactionRunner(
    {
      async $transaction(work: (tx: unknown) => Promise<unknown>) {
        attempts += 1;
        if (attempts === 1) throw rawQueryFailure;
        return work({});
      },
    } as never,
    (event) => events.push(event),
  );

  assert.equal(await runner.runSerializable(async () => "committed"), "committed");
  assert.deepEqual(events, [
    { attempt: 1, maxAttempts: 3, classification: "P2010_40001", outcome: "retrying" },
    { attempt: 2, maxAttempts: 3, classification: "P2010_40001", outcome: "recovered" },
  ]);
  for (const event of events) {
    assert.deepEqual(Object.keys(event as object), ["attempt", "maxAttempts", "classification", "outcome"]);
    assert.equal(Object.isFrozen(event), true);
  }
});

test("monthly-cycle serializable runner emits only immutable safe fields for exhausted telemetry", async () => {
  const events: unknown[] = [];
  let attempts = 0;
  const runner = createMonthlyCyclePrismaTransactionRunner(
    {
      async $transaction() {
        attempts += 1;
        throw {
          code: "P2010",
          meta: {
            code: "40001",
            sql: "UPDATE savings_pocket SET balance = 200.00",
            accountId: "account-123",
            availableMoney: "200.00",
          },
          message: "Failed for account-123 with balance 200.00",
        };
      },
    } as never,
    (event) => {
      events.push(event);
      throw new Error("observer failed");
    },
  );

  await assert.rejects(() => runner.runSerializable(async () => "unreachable"), {
    code: "CONCURRENT_MODIFICATION",
    statusCode: 409,
  });
  assert.equal(attempts, 3);
  assert.deepEqual(events, [
    { attempt: 1, maxAttempts: 3, classification: "P2010_40001", outcome: "retrying" },
    { attempt: 2, maxAttempts: 3, classification: "P2010_40001", outcome: "retrying" },
    { attempt: 3, maxAttempts: 3, classification: "P2010_40001", outcome: "exhausted" },
  ]);
  for (const event of events) {
    assert.deepEqual(Object.keys(event as object), ["attempt", "maxAttempts", "classification", "outcome"]);
    assert.equal(Object.isFrozen(event), true);
    assert.equal(JSON.stringify(event).includes("UPDATE savings_pocket"), false);
    assert.equal(JSON.stringify(event).includes("account-123"), false);
    assert.equal(JSON.stringify(event).includes("200.00"), false);
    assert.equal(JSON.stringify(event).includes("meta"), false);
    assert.equal(JSON.stringify(event).includes("error"), false);
  }
});

test("monthly-cycle serializable runner keeps a first-attempt success silent for observers", async () => {
  let attempts = 0;
  let observerCalls = 0;
  const runner = createMonthlyCyclePrismaTransactionRunner(
    {
      async $transaction(work: (tx: unknown) => Promise<unknown>) {
        attempts += 1;
        return work({});
      },
    } as never,
    () => {
      observerCalls += 1;
    },
  );

  assert.equal(await runner.runSerializable(async () => "committed"), "committed");
  assert.equal(attempts, 1);
  assert.equal(observerCalls, 0);
});

test("monthly-cycle serializable runner isolates observers that throw during retry, recovery, and exhaustion", async () => {
  let retryAttempts = 0;
  const retryingRunner = createMonthlyCyclePrismaTransactionRunner(
    {
      async $transaction(work: (tx: unknown) => Promise<unknown>) {
        retryAttempts += 1;
        if (retryAttempts === 1) throw { code: "P2010", meta: { code: "40001" } };
        return work({});
      },
    } as never,
    () => {
      throw new Error("observer failed");
    },
  );
  assert.equal(await retryingRunner.runSerializable(async () => "recovered"), "recovered");
  assert.equal(retryAttempts, 2);

  let recoveryAttempts = 0;
  let durableEffects = 0;
  const recoveryRunner = createMonthlyCyclePrismaTransactionRunner(
    {
      async $transaction(work: (tx: unknown) => Promise<unknown>) {
        recoveryAttempts += 1;
        const result = await work({});
        if (recoveryAttempts === 1) throw { code: "P2034" };
        durableEffects += 1;
        return result;
      },
    } as never,
    () => {
      throw new Error("observer failed");
    },
  );
  assert.equal(await recoveryRunner.runSerializable(async () => "committed"), "committed");
  assert.equal(recoveryAttempts, 2);
  assert.equal(durableEffects, 1);

  let exhaustionAttempts = 0;
  const exhaustionRunner = createMonthlyCyclePrismaTransactionRunner(
    {
      async $transaction() {
        exhaustionAttempts += 1;
        throw { code: "P2034" };
      },
    } as never,
    () => {
      throw new Error("observer failed");
    },
  );
  await assert.rejects(() => exhaustionRunner.runSerializable(async () => "unreachable"), {
    code: "CONCURRENT_MODIFICATION",
    statusCode: 409,
  });
  assert.equal(exhaustionAttempts, 3);
});

test("monthly-cycle Prisma movements store, replace and remove the card purchase split with the purchase", async () => {
  const calls: unknown[] = [];
  const db: any = {
    movement: {
      async create(args: unknown) { calls.push(["create", args]); },
      async update(args: unknown) { calls.push(["update", args]); },
    },
    templateSubcategory: {
      async findFirst(args: unknown) { calls.push(["findFirst", args]); return { id: "tpl-1" }; },
    },
  };
  const ports = createMonthlyCyclePrismaAdapters(db);
  const split = { nextMonthAmount: amount(40), nextTemplateSubcategoryId: "tpl-1" };
  const edit = { expenseId: "expense-1", amount: amount(100), occurredAt: new Date("2026-05-11T00:00:00.000Z"), paymentMethod: "NON_CASH" as const, sourceSubcategoryId: null, creditCardId: "card-1" };

  assert.equal(await ports.movements.activeTemplateSubcategoryExists("tpl-1"), true);
  await ports.movements.create({ type: "EXPENSE", amount: amount(100), monthId: "month-1", sourceSubcategoryId: null, creditCardId: "card-1", cardPurchaseSplit: split });
  await ports.movements.updateExpense({ ...edit, cardPurchaseSplit: split });
  await ports.movements.updateExpense({ ...edit, cardPurchaseSplit: null });

  const [, create, replace, remove] = calls as Array<[string, { data: Record<string, unknown> }]>;
  assert.deepEqual(calls[0], ["findFirst", { where: { id: "tpl-1", active: true }, select: { id: true } }]);
  assert.equal(create![1].data.creditCardId, "card-1");
  assert.deepEqual(create![1].data.cardPurchaseSplit, { create: { nextMonthAmount: amount(40), nextTemplateSubcategoryId: "tpl-1" } });
  assert.deepEqual(replace![1].data.cardPurchaseSplit, { upsert: { create: { nextMonthAmount: amount(40), nextTemplateSubcategoryId: "tpl-1" }, update: { nextMonthAmount: amount(40), nextTemplateSubcategoryId: "tpl-1" } } });
  assert.deepEqual(remove![1].data.cardPurchaseSplit, { delete: true });
});

const pendingSplitRow = { id: "split-1", movementId: "expense-prev", nextMonthAmount: amount(40), nextTemplateSubcategoryId: "tpl-1", movement: { description: "TV", amount: amount(100), occurredAt: new Date("2026-04-28T00:00:00.000Z"), creditCardId: "card-1", creditCard: { name: "Visa" } } };

const monthWithPendingDb = (month: Record<string, unknown>, splits: unknown[]) => {
  const calls: unknown[] = [];
  const db: any = {
    async $queryRaw() { return [{ id: "month-1" }]; },
    month: { async findUnique() { return month; }, async findFirst() { return month; } },
    cardPurchaseSplit: { async findMany(args: unknown) { calls.push(args); return splits; } },
  };
  return { db, calls };
};

test("an active month loads the pending split parts of the previous calendar month through every read", async () => {
  for (const [year, monthNumber, previous] of [[2026, 5, { year: 2026, month: 4 }], [2027, 1, { year: 2026, month: 12 }]] as const) {
    const { db, calls } = monthWithPendingDb({ id: "month-1", year, month: monthNumber, status: MonthStatus.ACTIVE, categories: [], movements: [] }, [pendingSplitRow]);
    const ports = createMonthlyCyclePrismaAdapters(db);

    const reads = [await ports.months.findById("month-1"), await ports.months.lockForMutation("month-1"), await ports.ledger.read("month-1"), await ports.months.findActive()];

    for (const read of reads) assert.deepEqual(read?.pendingCardPurchaseSplits, [pendingSplitRow]);
    assert.equal(calls.length, 4);
    assert.deepEqual(calls[0], {
      where: { status: "PENDING", movement: { month: previous } },
      include: { movement: { select: { description: true, amount: true, occurredAt: true, creditCardId: true, creditCard: { select: { name: true } } } } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
  }
});

test("a month without pending parts, or a closed month, is returned exactly as stored", async () => {
  const active = { id: "month-1", year: 2026, month: 5, status: MonthStatus.ACTIVE, categories: [], movements: [] };
  const noPending = monthWithPendingDb(active, []);
  assert.deepEqual(await createMonthlyCyclePrismaAdapters(noPending.db).months.findById("month-1"), active);

  const closed = { ...active, status: MonthStatus.CLOSED };
  const closedDb = monthWithPendingDb(closed, [pendingSplitRow]);
  assert.deepEqual(await createMonthlyCyclePrismaAdapters(closedDb.db).months.findById("month-1"), closed);
  assert.equal(closedDb.calls.length, 0);
});

test("payment links tell whether an expense resolved a split, and the statement check looks at stored payments of the period", async () => {
  const queries: unknown[] = [];
  const db: any = {
    creditCardStatementPaymentPurchase: { async count() { return 0; } },
    creditCardInstallment: { async count() { return 0; } },
    cardPurchaseSplit: { async count(args: unknown) { queries.push(args); return 1; } },
    async $queryRaw(query: { sql?: string; values?: unknown[] }) { queries.push(query); return [{ id: "statement-1" }]; },
  };
  const movements = createMonthlyCyclePrismaAdapters(db).movements;

  assert.deepEqual(await movements.findPaymentLinks("expense-1"), { paidInCardStatement: false, fundedCardInstallments: false, resolvesCardPurchaseSplit: true });
  assert.deepEqual(queries[0], { where: { resolutionMovementId: "expense-1" } });
  assert.equal(await movements.cardStatementHasPayments({ creditCardId: "card-1", occurredAt: new Date("2026-05-10T00:00:00.000Z") }), true);
  assert.match((queries[1] as { sql: string }).sql, /"CreditCardStatementPayment"/);
  db.$queryRaw = async () => [];
  assert.equal(await movements.cardStatementHasPayments({ creditCardId: "card-1", occurredAt: new Date("2026-05-10T00:00:00.000Z") }), false);
});

test("locking a split row returns its purchase and month, and null when it does not exist", async () => {
  const raw: unknown[] = [];
  let rows: unknown[] = [{ id: "split-1" }];
  const db: any = {
    async $queryRaw(query: unknown) { raw.push(query); return rows; },
    cardPurchaseSplit: {
      async findUnique(args: unknown) {
        raw.push(args);
        return { id: "split-1", status: "PENDING", nextMonthAmount: amount(40), nextTemplateSubcategoryId: "tpl-1", movement: { id: "expense-prev", description: "TV", amount: amount(100), occurredAt: new Date("2026-04-28T00:00:00.000Z"), monthId: "month-prev", creditCardId: "card-1", month: { year: 2026, month: 4 } } };
      },
    },
  };
  const movements = createMonthlyCyclePrismaAdapters(db).movements;

  const locked = await movements.lockCardPurchaseSplit("split-1");

  assert.match((raw[0] as { sql: string }).sql, /FROM "CardPurchaseSplit"[\s\S]*FOR UPDATE/);
  assert.equal(locked?.status, "PENDING");
  assert.deepEqual(locked?.movement.month, { year: 2026, month: 4 });
  rows = [];
  assert.equal(await movements.lockCardPurchaseSplit("missing"), null);
});

test("resolving a split is a guarded write: only a PENDING split changes, otherwise 409", async () => {
  const writes: unknown[] = [];
  let count = 1;
  const db: any = { cardPurchaseSplit: { async updateMany(args: unknown) { writes.push(args); return { count }; } } };
  const movements = createMonthlyCyclePrismaAdapters(db).movements;
  const resolvedAt = new Date("2026-06-03T00:00:00.000Z");

  await movements.resolveCardPurchaseSplit({ splitId: "split-1", status: "APPLIED", resolutionMovementId: "expense-9", resolvedAt });
  assert.deepEqual(writes[0], { where: { id: "split-1", status: "PENDING" }, data: { status: "APPLIED", resolutionMovementId: "expense-9", resolvedAt } });

  count = 0;
  await assert.rejects(() => movements.resolveCardPurchaseSplit({ splitId: "split-1", status: "EXTERNAL", resolutionMovementId: null, resolvedAt }), { statusCode: 409 });
});

test("a purchase funded at registration is stored with a split born resolved (S11)", async () => {
  const calls: Array<{ data: Record<string, unknown> }> = [];
  const db: any = { movement: { async create(args: { data: Record<string, unknown> }) { calls.push(args); } } };
  const ports = createMonthlyCyclePrismaAdapters(db);
  const resolvedAt = new Date("2026-05-10T00:00:00.000Z");

  await ports.movements.create({ type: "EXPENSE", amount: amount(100), monthId: "month-1", sourceSubcategoryId: null, creditCardId: "card-1", cardPurchaseSplit: { nextMonthAmount: amount(100), nextTemplateSubcategoryId: null, resolved: { status: "POCKET", resolutionMovementId: "withdrawal-1", resolvedAt } } });
  await ports.movements.create({ type: "EXPENSE", amount: amount(100), monthId: "month-1", sourceSubcategoryId: null, creditCardId: "card-1", cardPurchaseSplit: { nextMonthAmount: amount(100), nextTemplateSubcategoryId: null, resolved: { status: "EXTERNAL", resolutionMovementId: null, resolvedAt } } });

  assert.deepEqual(calls[0]!.data.cardPurchaseSplit, { create: { nextMonthAmount: amount(100), nextTemplateSubcategoryId: null, status: "POCKET", resolutionMovementId: "withdrawal-1", resolvedAt } });
  assert.deepEqual(calls[1]!.data.cardPurchaseSplit, { create: { nextMonthAmount: amount(100), nextTemplateSubcategoryId: null, status: "EXTERNAL", resolutionMovementId: null, resolvedAt } });
});
