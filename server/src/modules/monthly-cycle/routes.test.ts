import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { ErrorRequestHandler } from "express";
import { PaymentMethod } from "../../lib/prisma-client.js";

import { createMemoryIdempotencyStore } from "../../lib/idempotency.js";
import { createMonthlyCycleRouter, monthlyCycleRouter } from "./routes.js";
import { CardPurchaseSplitRuleError, DomainError, SemanticError } from "./shared/service-errors.js";
import { createMovementUseCases, createStrictDepositToPocketUseCase } from "./application/use-cases/movement-use-cases.js";
import type { MonthlyCyclePorts } from "./application/ports/monthly-cycle-ports.js";
import type { BasicMonthlyReportView, MonthView, MonthlyLedgerView } from "./dto/index.js";

const report: BasicMonthlyReportView = {
  summary: {
    monthId: "month-1",
    year: 2026,
    month: 5,
    status: "ACTIVE",
    monthlyIncomeTotal: 1000,
    availableMoney: 650,
    cashBalance: 50,
    totalPlanned: 700,
    totalSpentCash: 50,
    totalSpentNonCash: 300,
  },
  topSpendingSubcategories: [
    { subcategoryId: "sub-food", subcategoryName: "Food", categoryId: "cat-living", categoryName: "Living", amount: 300 },
  ],
  uncategorizedSpending: { label: "Uncategorized", amount: 0, cashAmount: 0, nonCashAmount: 0 },
  surplusSubcategories: [
    { subcategoryId: "sub-rent", subcategoryName: "Rent", categoryId: "cat-living", categoryName: "Living", amount: 100 },
  ],
  deficitSubcategories: [
    { subcategoryId: "sub-food", subcategoryName: "Food", categoryId: "cat-living", categoryName: "Living", amount: -50 },
  ],
};

const month: MonthView = {
  id: "month-1",
  year: 2026,
  month: 5,
  status: "ACTIVE",
  openedAt: "2026-05-01T00:00:00.000Z",
  closedAt: null,
  monthlyIncomeTotal: 0,
  availableMoney: -125,
  cashBalance: 0,
  categories: [
    {
      id: "cat-food",
      name: "Food",
      sortOrder: 0,
      templateCategoryId: null,
      subcategories: [
        {
          id: "sub-market",
          name: "Market",
          plannedAmount: 250,
          available: 125,
          defaultPocketId: null,
          sortOrder: 0,
          templateSubcategoryId: null,
        },
      ],
    },
  ],
  incomes: [],
};

const createTestServer = (service: Parameters<typeof monthlyCycleRouter>[0], idempotencyStore?: ReturnType<typeof createMemoryIdempotencyStore>) => {
  const app = express();
  app.use(express.json());
  app.use("/api", createMonthlyCycleRouter(service, { idempotencyStore }));
  const jsonErrorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
    response.status(400).json({ message: error instanceof Error ? error.message : "Invalid request body." });
  };
  app.use(jsonErrorHandler);

  return app.listen(0);
};

const request = async (server: ReturnType<typeof createTestServer>, path: string) => {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");

  return fetch(`http://127.0.0.1:${address.port}${path}`);
};

test("monthlyCycleRouter exposes GET /api/months/:id/reports/basic", async () => {
  const calls: string[] = [];
  const server = createTestServer({
    async getBasicReport(monthId: string) {
      calls.push(monthId);
      return report;
    },
  });

  try {
    const response = await request(server, "/api/months/month-1/reports/basic");

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), report);
    assert.deepEqual(calls, ["month-1"]);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter maps blank report month ids to 400 and missing segment to route 404", async () => {
  let calls = 0;
  const server = createTestServer({
    async getBasicReport() {
      calls += 1;
      throw new Error("Invalid route input should not reach service.");
    },
  });

  try {
    const encodedBlankResponse = await request(server, "/api/months/%20%20%20/reports/basic");
    const missingSegmentResponse = await request(server, "/api/months//reports/basic");

    assert.equal(encodedBlankResponse.status, 400);
    assert.deepEqual(await encodedBlankResponse.json(), { message: "Identificador del mes: valor obligatorio." });
    assert.equal(missingSegmentResponse.status, 404);
    assert.equal(calls, 0);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter maps missing report months to 404", async () => {
  const server = createTestServer({
    async getBasicReport() {
      throw new DomainError(404, "No se encontró el mes.");
    },
  });

  try {
    const response = await request(server, "/api/months/missing-month/reports/basic");

    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { message: "No se encontró el mes." });
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter exposes the unpaginated ledger and rejects invalid system-event flags before delegation", async () => {
  const calls: unknown[] = [];
  const ledger: MonthlyLedgerView = { monthId: "month-1", status: "CLOSED", entries: [] };
  const server = createTestServer({ async getMonthlyLedger(input: unknown) { calls.push(input); return ledger; } });

  try {
    const omitted = await request(server, "/api/months/month-1/ledger");
    const response = await request(server, "/api/months/month-1/ledger?includeSystemEvents=true");
    const invalid = await request(server, "/api/months/month-1/ledger?includeSystemEvents=yes");

    assert.equal(omitted.status, 200);
    assert.deepEqual(await omitted.json(), ledger);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), ledger);
    assert.equal(invalid.status, 400);
    assert.deepEqual(await invalid.json(), { code: "INVALID_QUERY", message: "includeSystemEvents debe ser true o false." });
    assert.deepEqual(calls, [{ monthId: "month-1", includeSystemEvents: false }, { monthId: "month-1", includeSystemEvents: true }]);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter returns a safe 500 response for unexpected ledger failures", async () => {
  const server = createTestServer({
    async getMonthlyLedger() {
      throw new Error("Prisma connection string contains postgres://internal-secret");
    },
  });

  try {
    const response = await request(server, "/api/months/month-1/ledger");

    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { message: "Error interno del servidor." });
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter maps blank ledger month ids to semantic 400 before service delegation", async () => {
  let calls = 0;
  const server = createTestServer({ async getMonthlyLedger() { calls += 1; throw new Error("Invalid route input should not reach service."); } });

  try {
    const response = await request(server, "/api/months/%20%20%20/ledger");

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { code: "INVALID_QUERY", message: "Identificador del mes: valor obligatorio." });
    assert.equal(calls, 0);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter delegates template, month lifecycle, and pocket deposit routes through injected service", async () => {
  const calls: unknown[] = [];
  const server = createTestServer({
    async getTemplate() {
      calls.push({ type: "getTemplate" });
      return { categories: [{ id: "cat-template", name: "Template", sortOrder: 0, subcategories: [] }] };
    },
    async openMonth(input: unknown) {
      calls.push({ type: "openMonth", input });
      return month;
    },
    async depositToPocket(input: unknown) {
      calls.push({ type: "depositToPocket", input });
      return month;
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");

    const templateResponse = await fetch(`http://127.0.0.1:${address.port}/api/template`);
    const openResponse = await fetch(`http://127.0.0.1:${address.port}/api/months/open`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ year: 2026, month: 5 }),
    });
    const depositResponse = await fetch(`http://127.0.0.1:${address.port}/api/pockets/deposits`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceKind: "SUBCATEGORY", monthId: "month-1", sourceSubcategoryId: "sub-market", targetPocketId: "pocket-1", amount: 75, occurredAt: "2026-05-10", description: "Deposit" }),
    });

    assert.equal(templateResponse.status, 200);
    assert.deepEqual(await templateResponse.json(), { categories: [{ id: "cat-template", name: "Template", sortOrder: 0, subcategories: [] }] });
    assert.equal(openResponse.status, 201);
    assert.deepEqual(await openResponse.json(), month);
    assert.equal(depositResponse.status, 201);
    assert.deepEqual(await depositResponse.json(), { month });
    assert.deepEqual(calls, [
      { type: "getTemplate" },
      { type: "openMonth", input: { year: 2026, month: 5 } },
      {
        type: "depositToPocket",
        input: {
          sourceKind: "SUBCATEGORY",
          monthId: "month-1",
          sourceSubcategoryId: "sub-market",
          targetPocketId: "pocket-1",
          amount: 75,
          occurredAt: "2026-05-10",
          description: "Deposit",
        },
      },
    ]);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter cuts over pocket deposits to strict source contracts before service execution", async () => {
  let calls = 0;
  const server = createTestServer({
    async depositToPocket() {
      calls += 1;
      return month;
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");
    const legacyResponse = await fetch(`http://127.0.0.1:${address.port}/api/pockets/deposits`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ monthId: "month-1", sourceSubcategoryId: "sub-market", targetPocketId: "pocket-1", amount: 75 }),
    });
    const contradictoryResponse = await fetch(`http://127.0.0.1:${address.port}/api/pockets/deposits`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceKind: "EXTERNAL", monthId: "month-1", externalSourceLabel: "Bonus", targetPocketId: "pocket-1", amount: 75, occurredAt: "2026-05-10" }),
    });
    const invalidAmountResponse = await fetch(`http://127.0.0.1:${address.port}/api/pockets/deposits`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceKind: "EXTERNAL", targetPocketId: "pocket-1", amount: 0, occurredAt: "2026-05-10" }),
    });
    const invalidDateResponse = await fetch(`http://127.0.0.1:${address.port}/api/pockets/deposits`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceKind: "EXTERNAL", targetPocketId: "pocket-1", amount: 75, occurredAt: "not-a-date" }),
    });

    assert.equal(legacyResponse.status, 400);
    assert.deepEqual(await legacyResponse.json(), { code: "INVALID_DEPOSIT_SOURCE", message: "El tipo de origen del depósito al bolsillo debe ser SUBCATEGORY, MONTH_AVAILABLE o EXTERNAL." });
    assert.equal(contradictoryResponse.status, 400);
    assert.deepEqual(await contradictoryResponse.json(), { code: "INVALID_DEPOSIT_SOURCE", message: "Los depósitos externos al bolsillo no pueden indicar un mes ni una subcategoría." });
    assert.equal(invalidAmountResponse.status, 400);
    assert.deepEqual(await invalidAmountResponse.json(), { code: "INVALID_AMOUNT", message: "Monto del depósito debe ser mayor que cero." });
    assert.equal(invalidDateResponse.status, 400);
    assert.deepEqual(await invalidDateResponse.json(), { code: "INVALID_DATE", message: "Fecha del depósito al bolsillo debe ser una fecha válida en formato YYYY-MM-DD." });
    assert.equal(calls, 0);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter rejects missing and explicitly-null invalid deposit source fields before delegation", async () => {
  let calls = 0;
  const server = createTestServer({ async depositToPocket() { calls += 1; return month; } });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");
    const postDeposit = (body: object) => fetch(`http://127.0.0.1:${address.port}/api/pockets/deposits`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const base = { targetPocketId: "pocket-1", amount: 75, occurredAt: "2026-05-10" };
    for (const [body, message] of [
      [{ ...base, sourceKind: "SUBCATEGORY", monthId: "month-1" }, "Subcategoría de origen: valor obligatorio."],
      [{ ...base, sourceKind: "MONTH_AVAILABLE" }, "Identificador del mes: valor obligatorio."],
      [{ ...base, sourceKind: "MONTH_AVAILABLE", monthId: "month-1", sourceSubcategoryId: null }, "Los depósitos al bolsillo desde el dinero disponible no pueden indicar una subcategoría ni una etiqueta de origen externo."],
      [{ ...base, sourceKind: "EXTERNAL", monthId: null }, "Los depósitos externos al bolsillo no pueden indicar un mes ni una subcategoría."],
    ] as const) {
      const response = await postDeposit(body);
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { code: "INVALID_DEPOSIT_SOURCE", message });
    }
    assert.equal(calls, 0);
  } finally {
    server.close();
  }
});

test("Spanish pocket deposit conflict preserves status and code without writing movements", async () => {
  const created: unknown[] = [];
  const storedMonth = {
    ...month, status: "ACTIVE", incomes: [], movements: [], categories: [],
    openedAt: new Date(month.openedAt),
  };
  const before = structuredClone(storedMonth);
  const txPorts = {
    depositWriterGate: { async isEnabled() { return true; } },
    pockets: { async ensurePocketIsActive() {} },
    months: { async lockForMutation() { return storedMonth; } },
    movements: { async create(input: unknown) { created.push(input); } },
  };
  const ports = {
    transactionRunner: { async runSerializable(work: (tx: typeof txPorts) => Promise<unknown>) { return work(txPorts); } },
  } as unknown as MonthlyCyclePorts;
  const server = createTestServer({ depositToPocket: createStrictDepositToPocketUseCase(ports) });
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");
    const response = await fetch(`http://127.0.0.1:${address.port}/api/pockets/deposits`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceKind: "MONTH_AVAILABLE", monthId: "month-1", targetPocketId: "pocket-1", amount: 75, occurredAt: "2026-05-10" }),
    });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { code: "INSUFFICIENT_FUNDS", message: "Fondos insuficientes para este depósito al bolsillo." });
    assert.deepEqual(created, []);
    assert.deepEqual(storedMonth, before);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter preserves strict pocket-deposit error codes", async () => {
  const server = createTestServer({
    async depositToPocket() {
      throw new SemanticError("INSUFFICIENT_FUNDS", 409, "Fondos insuficientes para este depósito al bolsillo.");
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");
    const response = await fetch(`http://127.0.0.1:${address.port}/api/pockets/deposits`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceKind: "MONTH_AVAILABLE", monthId: "month-1", targetPocketId: "pocket-1", amount: 75, occurredAt: "2026-05-10" }),
    });

    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { code: "INSUFFICIENT_FUNDS", message: "Fondos insuficientes para este depósito al bolsillo." });
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter returns the service quiescence conflict for pocket deposits", async () => {
  const server = createTestServer({
    async depositToPocket() {
      throw new DomainError(409, "Los depósitos a bolsillos están deshabilitados temporalmente.");
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");
    const response = await fetch(`http://127.0.0.1:${address.port}/api/pockets/deposits`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceKind: "EXTERNAL", targetPocketId: "pocket-1", amount: 75, occurredAt: "2026-05-10", description: "Deposit", externalSourceLabel: "Bonus" }),
    });

    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { message: "Los depósitos a bolsillos están deshabilitados temporalmente." });
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter validates and delegates pocket withdrawals with semantic errors", async () => {
  const calls: unknown[] = [];
  const server = createTestServer({
    async withdrawFromPocket(input: unknown) {
      calls.push(input);
      return null;
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");
    const valid = await fetch(`http://127.0.0.1:${address.port}/api/pockets/withdrawals`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourcePocketId: "pocket-1", amount: 75, occurredAt: "2026-05-10", description: "Groceries" }),
    });
    const invalid = await fetch(`http://127.0.0.1:${address.port}/api/pockets/withdrawals`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourcePocketId: "pocket-1", amount: 0, occurredAt: "2026-05-10" }),
    });

    assert.equal(valid.status, 201);
    assert.deepEqual(await valid.json(), { month: null });
    assert.equal(invalid.status, 400);
    assert.deepEqual(await invalid.json(), { code: "INVALID_AMOUNT", message: "Monto del depósito debe ser mayor que cero." });
    assert.deepEqual(calls, [{ sourcePocketId: "pocket-1", amount: 75, occurredAt: "2026-05-10", description: "Groceries" }]);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter preserves PUT /api/template payload and response contract", async () => {
  const calls: unknown[] = [];
  const server = createTestServer({
    async updateTemplate(input: unknown) {
      calls.push(input);
      return {
        categories: [
          {
            id: "cat-template",
            name: "Template",
            sortOrder: 0,
            subcategories: [
              {
                id: "sub-buffer",
                name: "Buffer",
                plannedAmount: 100,
                defaultPocketId: "pocket-buffer",
                active: true,
                sortOrder: 0,
              },
            ],
          },
        ],
      };
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");

    const response = await fetch(`http://127.0.0.1:${address.port}/api/template`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        categories: [{ name: " Template ", subcategories: [{ name: " Buffer ", plannedAmount: 100, defaultPocketId: "pocket-buffer" }] }],
      }),
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      categories: [
        {
          id: "cat-template",
          name: "Template",
          sortOrder: 0,
          subcategories: [
            {
              id: "sub-buffer",
              name: "Buffer",
              plannedAmount: 100,
              defaultPocketId: "pocket-buffer",
              active: true,
              sortOrder: 0,
            },
          ],
        },
      ],
    });
    assert.deepEqual(calls, [
      { categories: [{ name: "Template", subcategories: [{ name: "Buffer", plannedAmount: 100, defaultPocketId: "pocket-buffer" }] }] },
    ]);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter parses PATCH /api/months/:id/expenses/:expenseId and returns the updated month", async () => {
  const calls: unknown[] = [];
  const server = createTestServer({
    async getBasicReport() {
      return report;
    },
    async updateExpense(input: unknown) {
      calls.push(input);
      return month;
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");

    const response = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/expenses/expense-1`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sourceSubcategoryId: "sub-market",
        amount: 125,
        description: "Updated",
        occurredAt: "2026-05-12",
        paymentMethod: PaymentMethod.NON_CASH,
      }),
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), month);
    assert.deepEqual(calls, [
      {
        monthId: "month-1",
        expenseId: "expense-1",
        sourceSubcategoryId: "sub-market",
        amount: 125,
        description: "Updated",
        occurredAt: "2026-05-12",
        paymentMethod: PaymentMethod.NON_CASH,
      },
    ]);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter exposes DELETE /api/months/:id/expenses/:expenseId and maps missing expense domain errors", async () => {
  const calls: unknown[] = [];
  const server = createTestServer({
    async getBasicReport() {
      return report;
    },
    async deleteExpense(monthId: string, expenseId: string) {
      calls.push({ monthId, expenseId });
      throw new DomainError(404, "No se encontró el gasto en este mes.");
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");

    const response = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/expenses/expense-foreign`, {
      method: "DELETE",
    });

    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { message: "No se encontró el gasto en este mes." });
    assert.deepEqual(calls, [{ monthId: "month-1", expenseId: "expense-foreign" }]);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter rejects malformed PATCH expense payloads before service execution", async () => {
  let calls = 0;
  const server = createTestServer({
    async getBasicReport() {
      return report;
    },
    async updateExpense() {
      calls += 1;
      return month;
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");

    const invalidPaymentResponse = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/expenses/expense-1`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sourceSubcategoryId: "sub-market",
        amount: 125,
        occurredAt: "2026-05-12",
        paymentMethod: "CARD",
      }),
    });
    const invalidDateResponse = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/expenses/expense-1`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sourceSubcategoryId: "sub-market",
        amount: 125,
        occurredAt: "not-a-date",
        paymentMethod: PaymentMethod.NON_CASH,
      }),
    });
    const blankMonthResponse = await fetch(`http://127.0.0.1:${address.port}/api/months/%20%20%20/expenses/expense-1`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sourceSubcategoryId: "sub-market",
        amount: 125,
        occurredAt: "2026-05-12",
        paymentMethod: PaymentMethod.NON_CASH,
      }),
    });
    const malformedJsonResponse = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/expenses/expense-1`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: "{",
    });

    assert.equal(invalidPaymentResponse.status, 400);
    assert.deepEqual(await invalidPaymentResponse.json(), { message: "El medio de pago debe ser CASH o NON_CASH." });
    assert.equal(invalidDateResponse.status, 400);
    assert.deepEqual(await invalidDateResponse.json(), { message: "Fecha del gasto debe ser una fecha válida en formato YYYY-MM-DD." });
    assert.equal(blankMonthResponse.status, 400);
    assert.deepEqual(await blankMonthResponse.json(), { message: "Identificador del mes: valor obligatorio." });
    assert.equal(malformedJsonResponse.status, 400);
    assert.equal(calls, 0);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter rejects blank DELETE expense route ids before service execution", async () => {
  let calls = 0;
  const server = createTestServer({
    async getBasicReport() {
      return report;
    },
    async deleteExpense() {
      calls += 1;
      return month;
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");

    const blankExpenseResponse = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/expenses/%20%20%20`, {
      method: "DELETE",
    });
    const blankMonthResponse = await fetch(`http://127.0.0.1:${address.port}/api/months/%20%20%20/expenses/expense-1`, {
      method: "DELETE",
    });

    assert.equal(blankExpenseResponse.status, 400);
    assert.deepEqual(await blankExpenseResponse.json(), { message: "Identificador del gasto: valor obligatorio." });
    assert.equal(blankMonthResponse.status, 400);
    assert.deepEqual(await blankMonthResponse.json(), { message: "Identificador del mes: valor obligatorio." });
    assert.equal(calls, 0);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter parses PATCH /api/months/:id/categories/:categoryId and returns the updated month", async () => {
  const calls: unknown[] = [];
  const server = createTestServer({
    async getBasicReport() {
      return report;
    },
    async updateMonthCategory(input: unknown) {
      calls.push(input);
      return { ...month, categories: [{ ...month.categories[0]!, name: "Variables" }] };
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");

    const response = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/categories/cat-food`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Variables" }),
    });

    assert.equal(response.status, 200);
    assert.equal(((await response.json()) as MonthView).categories[0]?.name, "Variables");
    assert.deepEqual(calls, [{ monthId: "month-1", categoryId: "cat-food", name: "Variables", updateTemplate: false }]);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter parses PATCH /api/months/:id/subcategories/:subcategoryId and returns the updated month", async () => {
  const calls: unknown[] = [];
  const server = createTestServer({
    async getBasicReport() {
      return report;
    },
    async updateMonthSubcategory(input: unknown) {
      calls.push(input);
      return {
        ...month,
        categories: [
          {
            ...month.categories[0]!,
            subcategories: [{ ...month.categories[0]!.subcategories[0]!, name: "Supermercado", plannedAmount: 300 }],
          },
        ],
      };
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");

    const response = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/subcategories/sub-market`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Supermercado", plannedAmount: 300, defaultPocketId: "pocket-buffer", updateTemplate: true }),
    });

    const body = (await response.json()) as MonthView;
    assert.equal(response.status, 200);
    assert.equal(body.categories[0]?.subcategories[0]?.name, "Supermercado");
    assert.deepEqual(calls, [
      { monthId: "month-1", subcategoryId: "sub-market", name: "Supermercado", plannedAmount: 300, defaultPocketId: "pocket-buffer", updateTemplate: true },
    ]);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter accepts zero plannedAmount for PATCH month subcategories", async () => {
  const calls: unknown[] = [];
  const server = createTestServer({
    async getBasicReport() {
      return report;
    },
    async updateMonthSubcategory(input: unknown) {
      calls.push(input);
      return {
        ...month,
        categories: [
          {
            ...month.categories[0]!,
            subcategories: [{ ...month.categories[0]!.subcategories[0]!, plannedAmount: 0 }],
          },
        ],
      };
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");

    const response = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/subcategories/sub-market`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Supermercado", plannedAmount: 0 }),
    });

    const body = (await response.json()) as MonthView;
    assert.equal(response.status, 200);
    assert.equal(body.categories[0]?.subcategories[0]?.plannedAmount, 0);
    assert.deepEqual(calls, [{ monthId: "month-1", subcategoryId: "sub-market", name: "Supermercado", plannedAmount: 0, updateTemplate: false }]);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter parses POST /api/months/:id/categories with explicit addToTemplate", async () => {
  const calls: unknown[] = [];
  const server = createTestServer({
    async getBasicReport() {
      return report;
    },
    async createMonthCategory(input: unknown) {
      calls.push(input);
      return {
        ...month,
        categories: [...month.categories, { id: "cat-new", name: "Variables", sortOrder: 1, templateCategoryId: null, subcategories: [] }],
      };
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");

    const response = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/categories`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "  Variables  ", addToTemplate: false }),
    });

    const body = (await response.json()) as MonthView;
    assert.equal(response.status, 201);
    assert.equal(body.categories[1]?.name, "Variables");
    assert.deepEqual(calls, [{ monthId: "month-1", name: "Variables", addToTemplate: false }]);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter parses POST /api/months/:id/categories/:categoryId/subcategories and allows plannedAmount zero", async () => {
  const calls: unknown[] = [];
  const server = createTestServer({
    async getBasicReport() {
      return report;
    },
    async createMonthSubcategory(input: unknown) {
      calls.push(input);
      return {
        ...month,
        categories: [
          {
            ...month.categories[0]!,
            subcategories: [
              ...month.categories[0]!.subcategories,
              { id: "sub-new", name: "Taxi", plannedAmount: 0, available: 0, defaultPocketId: "pocket-buffer", sortOrder: 1, templateSubcategoryId: null },
            ],
          },
        ],
      };
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");

    const response = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/categories/cat-food/subcategories`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Taxi", plannedAmount: 0, defaultPocketId: "pocket-buffer", addToTemplate: true }),
    });

    const body = (await response.json()) as MonthView;
    assert.equal(response.status, 201);
    assert.equal(body.categories[0]?.subcategories[1]?.plannedAmount, 0);
    assert.deepEqual(calls, [
      { monthId: "month-1", categoryId: "cat-food", name: "Taxi", plannedAmount: 0, defaultPocketId: "pocket-buffer", addToTemplate: true },
    ]);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter rejects malformed POST month structure payloads before service execution", async () => {
  let calls = 0;
  const server = createTestServer({
    async getBasicReport() {
      return report;
    },
    async createMonthCategory() {
      calls += 1;
      return month;
    },
    async createMonthSubcategory() {
      calls += 1;
      return month;
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");

    const missingFlag = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/categories`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Variables" }),
    });
    const badFlag = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/categories`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Variables", addToTemplate: "yes" }),
    });
    const negativeAmount = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/categories/cat-food/subcategories`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Taxi", plannedAmount: -1, addToTemplate: false }),
    });
    const blankParent = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/categories/%20%20%20/subcategories`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Taxi", plannedAmount: 0, addToTemplate: false }),
    });

    assert.equal(missingFlag.status, 400);
    assert.deepEqual(await missingFlag.json(), { message: "addToTemplate: valor obligatorio." });
    assert.equal(badFlag.status, 400);
    assert.deepEqual(await badFlag.json(), { message: "addToTemplate debe ser true o false." });
    assert.equal(negativeAmount.status, 400);
    assert.deepEqual(await negativeAmount.json(), { message: "El monto planeado debe ser mayor o igual a cero." });
    assert.equal(blankParent.status, 400);
    assert.deepEqual(await blankParent.json(), { message: "Identificador de la categoría: valor obligatorio." });
    assert.equal(calls, 0);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter maps POST month structure domain errors", async () => {
  const calls: unknown[] = [];
  const server = createTestServer({
    async getBasicReport() {
      return report;
    },
    async createMonthCategory(input: unknown) {
      calls.push({ type: "category", input });
      throw new DomainError(409, "Los meses cerrados no se pueden modificar.");
    },
    async createMonthSubcategory(input: unknown) {
      calls.push({ type: "subcategory", input });
      throw new DomainError(404, "No se encontró la categoría en este mes.");
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");

    const categoryResponse = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/categories`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Variables", addToTemplate: false }),
    });
    const subcategoryResponse = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/categories/missing-category/subcategories`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Taxi", plannedAmount: 0, addToTemplate: false }),
    });

    assert.equal(categoryResponse.status, 409);
    assert.deepEqual(await categoryResponse.json(), { message: "Los meses cerrados no se pueden modificar." });
    assert.equal(subcategoryResponse.status, 404);
    assert.deepEqual(await subcategoryResponse.json(), { message: "No se encontró la categoría en este mes." });
    assert.deepEqual(calls, [
      { type: "category", input: { monthId: "month-1", name: "Variables", addToTemplate: false } },
      { type: "subcategory", input: { monthId: "month-1", categoryId: "missing-category", name: "Taxi", plannedAmount: 0, addToTemplate: false } },
    ]);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter maps month structure PATCH domain errors", async () => {
  const calls: unknown[] = [];
  const server = createTestServer({
    async getBasicReport() {
      return report;
    },
    async updateMonthCategory(input: unknown) {
      calls.push({ type: "category", input });
      throw new DomainError(404, "No se encontró la categoría en este mes.");
    },
    async updateMonthSubcategory(input: unknown) {
      calls.push({ type: "subcategory", input });
      throw new DomainError(409, "Los meses cerrados no se pueden modificar.");
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");

    const categoryResponse = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/categories/missing-category`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Variables" }),
    });
    const subcategoryResponse = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/subcategories/sub-market`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Supermercado", plannedAmount: 300 }),
    });

    assert.equal(categoryResponse.status, 404);
    assert.deepEqual(await categoryResponse.json(), { message: "No se encontró la categoría en este mes." });
    assert.equal(subcategoryResponse.status, 409);
    assert.deepEqual(await subcategoryResponse.json(), { message: "Los meses cerrados no se pueden modificar." });
    assert.deepEqual(calls, [
      { type: "category", input: { monthId: "month-1", categoryId: "missing-category", name: "Variables", updateTemplate: false } },
      { type: "subcategory", input: { monthId: "month-1", subcategoryId: "sub-market", name: "Supermercado", plannedAmount: 300, updateTemplate: false } },
    ]);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter exposes DELETE month structure routes and maps delete guard domain errors", async () => {
  const calls: unknown[] = [];
  const server = createTestServer({
    async getBasicReport() {
      return report;
    },
    async deleteMonthSubcategory(monthId: string, subcategoryId: string) {
      calls.push({ type: "subcategory", monthId, subcategoryId });
      throw new DomainError(409, "No se puede eliminar una subcategoría con movimientos asociados.");
    },
    async deleteMonthCategory(monthId: string, categoryId: string) {
      calls.push({ type: "category", monthId, categoryId });
      throw new DomainError(409, "Elimine primero las subcategorías antes de eliminar esta categoría.");
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");

    const subcategoryResponse = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/subcategories/sub-market`, {
      method: "DELETE",
    });
    const categoryResponse = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/categories/cat-food`, {
      method: "DELETE",
    });

    assert.equal(subcategoryResponse.status, 409);
    assert.deepEqual(await subcategoryResponse.json(), { message: "No se puede eliminar una subcategoría con movimientos asociados." });
    assert.equal(categoryResponse.status, 409);
    assert.deepEqual(await categoryResponse.json(), { message: "Elimine primero las subcategorías antes de eliminar esta categoría." });
    assert.deepEqual(calls, [
      { type: "subcategory", monthId: "month-1", subcategoryId: "sub-market" },
      { type: "category", monthId: "month-1", categoryId: "cat-food" },
    ]);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter maps missing month structure DELETE domain errors", async () => {
  const calls: unknown[] = [];
  const server = createTestServer({
    async getBasicReport() {
      return report;
    },
    async deleteMonthSubcategory(monthId: string, subcategoryId: string) {
      calls.push({ type: "subcategory", monthId, subcategoryId });
      throw new DomainError(404, "No se encontró la subcategoría en este mes.");
    },
    async deleteMonthCategory(monthId: string, categoryId: string) {
      calls.push({ type: "category", monthId, categoryId });
      throw new DomainError(404, "No se encontró la categoría en este mes.");
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");

    const subcategoryResponse = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/subcategories/missing-subcategory`, {
      method: "DELETE",
    });
    const categoryResponse = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/categories/missing-category`, {
      method: "DELETE",
    });

    assert.equal(subcategoryResponse.status, 404);
    assert.deepEqual(await subcategoryResponse.json(), { message: "No se encontró la subcategoría en este mes." });
    assert.equal(categoryResponse.status, 404);
    assert.deepEqual(await categoryResponse.json(), { message: "No se encontró la categoría en este mes." });
    assert.deepEqual(calls, [
      { type: "subcategory", monthId: "month-1", subcategoryId: "missing-subcategory" },
      { type: "category", monthId: "month-1", categoryId: "missing-category" },
    ]);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter rejects malformed month structure payloads and blank ids before service execution", async () => {
  let calls = 0;
  const server = createTestServer({
    async getBasicReport() {
      return report;
    },
    async updateMonthCategory() {
      calls += 1;
      return month;
    },
    async updateMonthSubcategory() {
      calls += 1;
      return month;
    },
    async deleteMonthCategory() {
      calls += 1;
      return month;
    },
    async deleteMonthSubcategory() {
      calls += 1;
      return month;
    },
  });

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");

    const blankCategoryPatch = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/categories/%20%20%20`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Variables" }),
    });
    const blankNamePatch = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/categories/cat-food`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "   " }),
    });
    const negativeAmountPatch = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/subcategories/sub-market`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Supermercado", plannedAmount: -1 }),
    });
    const blankDelete = await fetch(`http://127.0.0.1:${address.port}/api/months/%20%20%20/subcategories/sub-market`, {
      method: "DELETE",
    });

    assert.equal(blankCategoryPatch.status, 400);
    assert.deepEqual(await blankCategoryPatch.json(), { message: "Identificador de la categoría: valor obligatorio." });
    assert.equal(blankNamePatch.status, 400);
    assert.deepEqual(await blankNamePatch.json(), { message: "Nombre de la categoría: valor obligatorio." });
    assert.equal(negativeAmountPatch.status, 400);
    assert.deepEqual(await negativeAmountPatch.json(), { message: "El monto planeado debe ser mayor o igual a cero." });
    assert.equal(blankDelete.status, 400);
    assert.deepEqual(await blankDelete.json(), { message: "Identificador del mes: valor obligatorio." });
    assert.equal(calls, 0);
  } finally {
    server.close();
  }
});


test("monthlyCycleRouter replays idempotent expense creates without calling the service again", async () => {
  const calls: unknown[] = [];
  const server = createTestServer({
    async recordExpense(input: unknown) {
      calls.push(input);
      return { ...month, id: `month-${calls.length}` };
    },
  }, createMemoryIdempotencyStore());

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");
    const url = `http://127.0.0.1:${address.port}/api/months/month-1/expenses`;
    const init = {
      method: "POST",
      headers: { "content-type": "application/json", "Idempotency-Key": "expense-key-1" },
      body: JSON.stringify({ sourceSubcategoryId: "sub-market", amount: 125, occurredAt: "2026-05-12", paymentMethod: PaymentMethod.NON_CASH }),
    };

    const first = await fetch(url, init);
    const replay = await fetch(url, init);

    assert.equal(first.status, 201);
    assert.equal(replay.status, 201);
    assert.deepEqual(await replay.json(), await first.json());
    assert.equal(calls.length, 1);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter rejects same-key financial creates with a different fingerprint before service execution", async () => {
  let calls = 0;
  const server = createTestServer({
    async depositToPocket() {
      calls += 1;
      return month;
    },
  }, createMemoryIdempotencyStore());

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");
    const url = `http://127.0.0.1:${address.port}/api/pockets/deposits`;
    const headers = { "content-type": "application/json", "Idempotency-Key": "deposit-key-1" };
    const first = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ sourceKind: "EXTERNAL", targetPocketId: "pocket-1", amount: 75, occurredAt: "2026-05-10" }),
    });
    const conflict = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ sourceKind: "EXTERNAL", targetPocketId: "pocket-1", amount: 80, occurredAt: "2026-05-10" }),
    });

    assert.equal(first.status, 201);
    assert.equal(conflict.status, 409);
    assert.deepEqual(await conflict.json(), { message: "Idempotency-Key ya se utilizó para una solicitud diferente." });
    assert.equal(calls, 1);
  } finally {
    server.close();
  }
});

test("monthlyCycleRouter keeps missing Idempotency-Key compatible for selected creates", async () => {
  let calls = 0;
  const server = createTestServer({
    async createMonthlyIncome() {
      calls += 1;
      return { ...month, id: `month-${calls}` };
    },
  }, createMemoryIdempotencyStore());

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceName: "Salary", amount: 1000, receivedAt: "2026-05-01" }),
    };

    const first = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/incomes`, init);
    const second = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/incomes`, init);

    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.equal(calls, 2);
  } finally {
    server.close();
  }
});

const createLinkedExpensePorts = (links: { paidInCardStatement: boolean; fundedCardInstallments: boolean }) => {
  const writes: string[] = [];
  const monthRecord = { id: "month-1", year: 2026, month: 5, status: "ACTIVE", openedAt: new Date("2026-05-01T00:00:00.000Z"), closedAt: null, incomes: [], categories: [], movements: [] };
  const txPorts = {
    months: { async lockForMutation() { return monthRecord; }, async findById() { return monthRecord; } },
    movements: {
      async findById(id: string) { return { id, type: "EXPENSE", monthId: "month-1", amount: { toString: () => "75.00" }, occurredAt: new Date("2026-05-10T00:00:00.000Z"), creditCardId: null }; },
      async findPaymentLinks() { return links; },
      async updateExpense() { writes.push("update"); },
      async delete() { writes.push("delete"); },
    },
    creditCards: { async ensureCreditCardIsActive() {} },
  };
  const ports = { transactionRunner: { async run<T>(work: (tx: never) => Promise<T>) { return work(txPorts as never); } } } as unknown as MonthlyCyclePorts;
  return { ports, writes };
};

test("DELETE /api/months/:id/expenses/:expenseId answers 409 with a plain message for an expense paid in a card statement", async () => {
  const { ports, writes } = createLinkedExpensePorts({ paidInCardStatement: true, fundedCardInstallments: false });
  const server = createTestServer(createMovementUseCases(ports) as unknown as Parameters<typeof monthlyCycleRouter>[0]);

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");
    const response = await fetch(`http://127.0.0.1:${address.port}/api/months/month-1/expenses/expense-1`, { method: "DELETE" });

    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { message: "Esta compra ya se pagó en un extracto de la tarjeta; no se puede borrar." });
    assert.deepEqual(writes, []);
  } finally {
    server.close();
  }
});

test("PATCH and DELETE on an installment funding expense answer 409 and change nothing", async () => {
  const { ports, writes } = createLinkedExpensePorts({ paidInCardStatement: false, fundedCardInstallments: true });
  const server = createTestServer(createMovementUseCases(ports) as unknown as Parameters<typeof monthlyCycleRouter>[0]);
  const message = "Este movimiento pagó cuotas de una tarjeta de crédito; no se puede borrar ni cambiar el monto o la fecha.";

  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");
    const url = `http://127.0.0.1:${address.port}/api/months/month-1/expenses/expense-1`;
    const patched = await fetch(url, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ amount: 80, occurredAt: "2026-05-10", paymentMethod: PaymentMethod.NON_CASH }) });
    const deleted = await fetch(url, { method: "DELETE" });

    assert.equal(patched.status, 409);
    assert.deepEqual(await patched.json(), { message });
    assert.equal(deleted.status, 409);
    assert.deepEqual(await deleted.json(), { message });
    assert.deepEqual(writes, []);
  } finally {
    server.close();
  }
});

const splitUrl = (server: ReturnType<typeof createTestServer>, action: "apply" | "pocket") => {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");
  return `http://127.0.0.1:${address.port}/api/months/month-1/card-purchase-splits/split-1/${action}`;
};
const post = (url: string, body: unknown, key?: string) => fetch(url, { method: "POST", headers: { "content-type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });

test("POST /api/months/:id/card-purchase-splits/:splitId/apply parses an optional subcategory and returns the month", async () => {
  const calls: unknown[] = [];
  const server = createTestServer({ async applyCardPurchaseSplit(input: unknown) { calls.push(input); return month; } });

  try {
    const withSubcategory = await post(splitUrl(server, "apply"), { subcategoryId: "sub-fun" });
    const withoutBody = await post(splitUrl(server, "apply"), undefined);
    const blank = await post(splitUrl(server, "apply"), { subcategoryId: "  " });

    assert.equal(withSubcategory.status, 201);
    assert.equal((await withSubcategory.json() as MonthView).id, "month-1");
    assert.equal(withoutBody.status, 201);
    assert.equal(blank.status, 400);
    assert.deepEqual(calls, [{ monthId: "month-1", splitId: "split-1", subcategoryId: "sub-fun" }, { monthId: "month-1", splitId: "split-1" }]);
  } finally {
    server.close();
  }
});

test("POST /api/months/:id/card-purchase-splits/:splitId/pocket requires a pocket and returns the month", async () => {
  const calls: unknown[] = [];
  const server = createTestServer({ async payCardPurchaseSplitFromPocket(input: unknown) { calls.push(input); return month; } });

  try {
    const ok = await post(splitUrl(server, "pocket"), { pocketId: "pocket-1" });
    const missing = await post(splitUrl(server, "pocket"), {});

    assert.equal(ok.status, 201);
    assert.equal(missing.status, 400);
    assert.deepEqual(calls, [{ monthId: "month-1", splitId: "split-1", pocketId: "pocket-1" }]);
  } finally {
    server.close();
  }
});

test("split resolution answers keep status and message: rules of the split, funding rules and semantic codes", async () => {
  for (const [error, status, body] of [
    [new CardPurchaseSplitRuleError(409, "Esa parte del mes siguiente ya se resolvió."), 409, { message: "Esa parte del mes siguiente ya se resolvió." }],
    [new CardPurchaseSplitRuleError(404, "No se encontró la parte pendiente del mes siguiente."), 404, { message: "No se encontró la parte pendiente del mes siguiente." }],
    [new SemanticError("INSUFFICIENT_FUNDS", 409, "Fondos insuficientes para este retiro del bolsillo."), 409, { code: "INSUFFICIENT_FUNDS", message: "Fondos insuficientes para este retiro del bolsillo." }],
    [new SemanticError("MONTH_NOT_ACTIVE", 409, "Los meses cerrados no se pueden modificar."), 409, { code: "MONTH_NOT_ACTIVE", message: "Los meses cerrados no se pueden modificar." }],
    [new DomainError(404, "No se encontró el mes."), 404, { message: "No se encontró el mes." }],
  ] as const) {
    const server = createTestServer({ async applyCardPurchaseSplit() { throw error; }, async payCardPurchaseSplitFromPocket() { throw error; } });
    try {
      const apply = await post(splitUrl(server, "apply"), {});
      const pocket = await post(splitUrl(server, "pocket"), { pocketId: "pocket-1" });
      assert.equal(apply.status, status);
      assert.deepEqual(await apply.json(), body);
      assert.equal(pocket.status, status);
      assert.deepEqual(await pocket.json(), body);
    } finally {
      server.close();
    }
  }
});

test("split resolutions replay with the same Idempotency-Key and store only definitive answers", async () => {
  let applyCalls = 0;
  let outcome: "ok" | "rule" | "funding" = "ok";
  const server = createTestServer({
    async applyCardPurchaseSplit() {
      applyCalls += 1;
      if (outcome === "rule") throw new CardPurchaseSplitRuleError(409, "Esa parte del mes siguiente ya se resolvió.");
      if (outcome === "funding") throw new SemanticError("MONTH_NOT_ACTIVE", 409, "Los meses cerrados no se pueden modificar.");
      return month;
    },
  }, createMemoryIdempotencyStore());

  try {
    const url = splitUrl(server, "apply");
    const first = await post(url, {}, "apply-1");
    const replay = await post(url, {}, "apply-1");
    assert.deepEqual([first.status, replay.status, applyCalls], [201, 201, 1]);
    assert.deepEqual(await replay.json(), await first.json());

    const different = await post(url, { subcategoryId: "sub-fun" }, "apply-1");
    assert.equal(different.status, 409);
    assert.deepEqual(await different.json(), { message: "Idempotency-Key ya se utilizó para una solicitud diferente." });
    assert.equal(applyCalls, 1);

    outcome = "rule";
    await post(url, {}, "apply-rule");
    await post(url, {}, "apply-rule");
    assert.equal(applyCalls, 2);

    outcome = "funding";
    await post(url, {}, "apply-funding");
    outcome = "ok";
    const retried = await post(url, {}, "apply-funding");
    assert.equal(retried.status, 201);
    assert.equal(applyCalls, 4);
  } finally {
    server.close();
  }
});

test("split resolutions answer an unexpected failure with a generic 500 and release the Idempotency-Key, while parse errors are answered 400 and stored", async () => {
  let applyCalls = 0;
  let failing = true;
  const server = createTestServer({
    async applyCardPurchaseSplit() {
      applyCalls += 1;
      if (failing) throw new Error("could not serialize access due to concurrent update");
      return month;
    },
  }, createMemoryIdempotencyStore());
  const originalError = console.error;
  console.error = () => {};

  try {
    const url = splitUrl(server, "apply");
    const failed = await post(url, {}, "apply-boom");
    assert.equal(failed.status, 500);
    assert.deepEqual(await failed.json(), { message: "No se pudo resolver la parte pendiente. Intentá de nuevo." });

    failing = false;
    const retried = await post(url, {}, "apply-boom");
    assert.equal(retried.status, 201);
    assert.equal(applyCalls, 2);

    const invalid = await post(url, { subcategoryId: "  " }, "apply-invalid");
    assert.equal(invalid.status, 400);
    const reused = await post(url, {}, "apply-invalid");
    assert.equal(reused.status, 409);
    assert.deepEqual(await reused.json(), { message: "Idempotency-Key ya se utilizó para una solicitud diferente." });
    assert.equal(applyCalls, 2);
  } finally {
    console.error = originalError;
    server.close();
  }
});
