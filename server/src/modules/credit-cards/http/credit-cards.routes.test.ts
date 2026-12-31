import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createMemoryIdempotencyStore } from "../../../lib/idempotency.js";
import { CreditCardStatementNotFoundError, CreditCardStatementPaymentError } from "../application/use-cases/credit-card-use-cases.js";
import { InstallmentPurchaseLockedError, InstallmentPurchaseNotFoundError } from "../application/use-cases/credit-card-installment-use-cases.js";
import { CreditCardNotFoundError } from "../application/use-cases/credit-card-use-cases.js";
import { CreditCardValidationError } from "../domain/credit-card.js";
import { InstallmentFundingError, InstallmentPaymentConflictError } from "../application/use-cases/credit-card-installment-payment-use-cases.js";
import type { CreditCardStatementSummaryListView, CreditCardStoredStatementView, InstallmentPurchaseView } from "../shared/types.js";
import { createCreditCardsRouter, type CreditCardsHttpService } from "./credit-cards.routes.js";

const card = { id: "card-1", ownerId: "owner-1", issuer: "Visa", name: "Main", limit: null, closingDay: 15, dueDay: 28, active: true };
const statementSummary: CreditCardStatementSummaryListView = {
  estimation: "APP_ESTIMATED" as const,
  cards: [
    {
      creditCardId: "card-1",
      name: "Main",
      issuer: "Visa",
      limit: null,
      closedStatement: {
        id: "st-1",
        creditCardId: "card-1",
        periodStart: "2026-06-16",
        periodEnd: "2026-07-15",
        cutoffDate: "2026-07-15",
        dueDate: "2026-08-28",
        purchases: [],
        amount: 125.5,
        purchasesAmount: 125.5,
        installments: [],
        installmentsAmount: 0,
        installmentsPaidAmount: 0,
        purchasesPaidAmount: 0,
        paidAmount: 0,
        remainingAmount: 125.5,
        status: "PENDING",
        payments: [],
        pendingSplits: [],
      },
      inProgressCycle: { periodStart: "2026-07-16", periodEnd: "2026-08-15", cutoffDate: "2026-08-15", amount: 75, purchasesAmount: 75, installments: [], installmentsAmount: 0, installmentsPaidAmount: 0 },
      debt: { totalDebt: 200.5, remainingInstallments: 0, paidInFull: false },
    },
  ],
};

const storedStatement: CreditCardStoredStatementView = {
  id: "st-1",
  creditCardId: "card-1",
  periodStart: "2026-06-16",
  periodEnd: "2026-07-15",
  cutoffDate: "2026-07-15",
  dueDate: "2026-08-28",
  purchases: [{ id: "m-1", description: "Mercado", amount: 100_000, occurredAt: "2026-07-01", paid: false }],
  amount: 400_000,
  purchasesAmount: 100_000,
  installments: [{ id: "i-1", description: "Televisor", number: 2, installmentCount: 3, amount: 300_000, paid: false, paymentSource: null }],
  installmentsAmount: 300_000,
  installmentsPaidAmount: 0,
  purchasesPaidAmount: 40_000,
  paidAmount: 40_000,
  remainingAmount: 360_000,
  status: "PARTIAL",
  payments: [{ id: "pay-1", amount: 40_000, paidAt: "2026-07-20", notes: "Abono" }],
  pendingSplits: [],
};

const purchaseView: InstallmentPurchaseView = {
  id: "ip-1",
  creditCardId: "card-1",
  description: "Televisor",
  totalAmount: 1_000_000,
  installmentCount: 3,
  purchaseDate: "2026-12-20",
  installmentsPaidBefore: 0,
  paidCount: 0,
  remainingCount: 3,
  remainingAmount: 1_000_000,
  nextInstallment: { number: 1, amount: 333_333, cutoffDate: "2027-01-06" },
  installments: [{ id: "i-1", number: 1, amount: 333_333, cutoffDate: "2027-01-06", paidBeforeTracking: false, paidAt: null, paymentSource: null }],
};

const baseService = (overrides: Partial<CreditCardsHttpService> = {}): CreditCardsHttpService => ({
  async listCreditCards() {
    return { cards: [] };
  },
  async listCurrentStatementSummaries() {
    return { estimation: "APP_ESTIMATED", cards: [] };
  },
  async getCreditCard() {
    return card;
  },
  async createCreditCard() {
    return card;
  },
  async updateCreditCard() {
    return card;
  },
  async activateCreditCard() {
    return card;
  },
  async inactivateCreditCard() {
    return card;
  },
  async listCardStatements() {
    return { creditCardId: "card-1", statements: [] };
  },
  async registerStatementPayment() {
    return storedStatement;
  },
  async registerInstallmentPurchase() {
    return purchaseView;
  },
  async listInstallmentPurchases(_ownerId, creditCardId) {
    return { creditCardId, purchases: [] };
  },
  async updateInstallmentPurchase() {
    return purchaseView;
  },
  async deleteInstallmentPurchase() {},
  async registerStatementItemPayment() {
    return storedStatement;
  },
  async payOffInstallmentPurchase() {
    return purchaseView;
  },
  ...overrides,
});

const createTestServer = (service: CreditCardsHttpService, options: Partial<Parameters<typeof createCreditCardsRouter>[0]> = {}) => {
  const app = express();
  app.use(express.json());
  app.use("/api", createCreditCardsRouter({ service, ownerProvider: () => "owner-1", ...options }));
  return app.listen(0);
};

const request = async (server: ReturnType<typeof createTestServer>, path: string, init?: RequestInit) => {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind to a port.");
  return fetch(`http://127.0.0.1:${address.port}${path}`, { ...init, headers: { "content-type": "application/json", ...init?.headers } });
};

test("credit card router exposes lifecycle endpoints with owner seam", async () => {
  const owners: string[] = [];
  const service: CreditCardsHttpService = baseService({
    async listCreditCards(ownerId) {
      owners.push(ownerId);
      return { cards: [card] };
    },
    async getCreditCard(ownerId) {
      owners.push(ownerId);
      return card;
    },
    async createCreditCard(ownerId) {
      owners.push(ownerId);
      return card;
    },
    async updateCreditCard(ownerId) {
      owners.push(ownerId);
      return { ...card, name: "Renamed" };
    },
    async activateCreditCard(ownerId) {
      owners.push(ownerId);
      return card;
    },
    async inactivateCreditCard(ownerId) {
      owners.push(ownerId);
      return { ...card, active: false };
    },
  });
  const server = createTestServer(service);

  try {
    const list = await request(server, "/api/credit-cards");
    const created = await request(server, "/api/credit-cards", { method: "POST", body: JSON.stringify({ issuer: "Visa", name: "Main", closingDay: 15, dueDay: 28 }) });
    const inactive = await request(server, "/api/credit-cards/card-1/inactivate", { method: "PATCH" });

    assert.equal(list.status, 200);
    assert.deepEqual(await list.json(), { cards: [card] });
    assert.equal(created.status, 201);
    assert.equal((await inactive.json()).active, false);
    assert.deepEqual(owners, ["owner-1", "owner-1", "owner-1"]);
  } finally {
    server.close();
  }
});

test("credit card router rejects invalid create payload before persistence", async () => {
  const service: CreditCardsHttpService = baseService({
    async createCreditCard() {
      throw new Error("Should not persist invalid payload.");
    },
  });
  const server = createTestServer(service);

  try {
    const response = await request(server, "/api/credit-cards", { method: "POST", body: JSON.stringify({ issuer: "", name: "Main", closingDay: 0, dueDay: 28 }) });

    assert.equal(response.status, 400);
    assert.match((await response.json()).message, /emisor/i);
  } finally {
    server.close();
  }
});

test("credit card router returns one owned card by id", async () => {
  const calls: unknown[] = [];
  const service: CreditCardsHttpService = baseService({
    async getCreditCard(ownerId, id) {
      calls.push({ ownerId, id });
      return card;
    },
  });
  const server = createTestServer(service);

  try {
    const response = await request(server, "/api/credit-cards/card-1");

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), card);
    assert.deepEqual(calls, [{ ownerId: "owner-1", id: "card-1" }]);
  } finally {
    server.close();
  }
});

test("credit card router patches one owned card with parsed update input", async () => {
  const calls: unknown[] = [];
  const service: CreditCardsHttpService = baseService({
    async updateCreditCard(ownerId, id, input) {
      calls.push({ ownerId, id, input });
      return { ...card, name: "Renamed", limit: 999.99 };
    },
  });
  const server = createTestServer(service);

  try {
    const response = await request(server, "/api/credit-cards/card-1", { method: "PATCH", body: JSON.stringify({ name: "Renamed", limit: 999.99 }) });

    assert.equal(response.status, 200);
    assert.equal((await response.json()).name, "Renamed");
    assert.deepEqual(calls, [{ ownerId: "owner-1", id: "card-1", input: { name: "Renamed", limit: 999.99 } }]);
  } finally {
    server.close();
  }
});

test("credit card router activates one owned card", async () => {
  const calls: unknown[] = [];
  const service: CreditCardsHttpService = baseService({
    async activateCreditCard(ownerId, id) {
      calls.push({ ownerId, id });
      return { ...card, active: true };
    },
    async inactivateCreditCard() {
      return { ...card, active: false };
    },
  });
  const server = createTestServer(service);

  try {
    const response = await request(server, "/api/credit-cards/card-1/activate", { method: "PATCH" });

    assert.equal(response.status, 200);
    assert.equal((await response.json()).active, true);
    assert.deepEqual(calls, [{ ownerId: "owner-1", id: "card-1" }]);
  } finally {
    server.close();
  }
});

test("credit card router exposes current statement summaries before id capture", async () => {
  const calls: unknown[] = [];
  const service = baseService({
    async listCurrentStatementSummaries(ownerId) {
      calls.push({ listCurrentStatementSummaries: { ownerId } });
      return statementSummary;
    },
    async getCreditCard() {
      throw new Error("Statement route should not be captured as a card id.");
    },
  });
  const server = createTestServer(service);

  try {
    const response = await request(server, "/api/credit-cards/statements/current");

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), statementSummary);
    assert.deepEqual(calls, [{ listCurrentStatementSummaries: { ownerId: "owner-1" } }]);
  } finally {
    server.close();
  }
});

test("statement payments are registered with the parsed body and return the updated statement", async () => {
  const calls: unknown[] = [];
  const server = createTestServer(
    baseService({
      async registerStatementPayment(ownerId, statementId, input) {
        calls.push({ ownerId, statementId, input });
        return storedStatement;
      },
    }),
  );

  try {
    const response = await request(server, "/api/credit-cards/statements/st-1/payments", {
      method: "POST",
      body: JSON.stringify({ amount: 40_000, paidAt: "2026-07-20", notes: "  Abono  " }),
    });

    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), storedStatement);
    assert.deepEqual(calls, [{ ownerId: "owner-1", statementId: "st-1", input: { amount: 40_000, paidAt: "2026-07-20", notes: "Abono" } }]);
  } finally {
    server.close();
  }
});

test("invalid statement payments are rejected with 400 before reaching the service", async () => {
  let called = false;
  const server = createTestServer(
    baseService({
      async registerStatementPayment() {
        called = true;
        return storedStatement;
      },
    }),
  );
  const cases: Array<[unknown, string]> = [
    [{ amount: 0, paidAt: "2026-07-20" }, "El monto del pago debe ser mayor que cero y tener máximo dos decimales."],
    [{ amount: -5, paidAt: "2026-07-20" }, "El monto del pago debe ser mayor que cero y tener máximo dos decimales."],
    [{ amount: 10.123, paidAt: "2026-07-20" }, "El monto del pago debe ser mayor que cero y tener máximo dos decimales."],
    [{ amount: "abc", paidAt: "2026-07-20" }, "El monto del pago debe ser mayor que cero y tener máximo dos decimales."],
    [{ amount: 10, paidAt: "2026-02-30" }, "La fecha del pago debe ser una fecha válida en formato YYYY-MM-DD."],
    [{ amount: 10, paidAt: "2026-07-20", notes: "x".repeat(201) }, "La nota del pago no puede superar 200 caracteres."],
    [{}, "El monto del pago debe ser mayor que cero y tener máximo dos decimales."],
  ];

  try {
    for (const [body, message] of cases) {
      const response = await request(server, "/api/credit-cards/statements/st-1/payments", { method: "POST", body: JSON.stringify(body) });
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { message });
    }
    assert.equal(called, false);
  } finally {
    server.close();
  }
});

test("statement payment domain errors map to 404 and 409", async () => {
  let failure: Error = new CreditCardStatementNotFoundError();
  const server = createTestServer(
    baseService({
      async registerStatementPayment() {
        throw failure;
      },
    }),
  );
  const post = () => request(server, "/api/credit-cards/statements/st-1/payments", { method: "POST", body: JSON.stringify({ amount: 10, paidAt: "2026-07-20" }) });

  try {
    let response = await post();
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { message: "No se encontró el extracto de la tarjeta." });

    failure = new CreditCardStatementPaymentError("El pago supera el saldo pendiente del extracto.");
    response = await post();
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { message: "El pago supera el saldo pendiente del extracto." });
  } finally {
    server.close();
  }
});

test("a retried statement payment with the same Idempotency-Key is stored once", async () => {
  let registrations = 0;
  const server = createTestServer(
    baseService({
      async registerStatementPayment() {
        registrations += 1;
        return storedStatement;
      },
    }),
    { idempotencyStore: createMemoryIdempotencyStore() },
  );
  const init = { method: "POST", headers: { "Idempotency-Key": "pay-key-1" }, body: JSON.stringify({ amount: 40_000, paidAt: "2026-07-20" }) };

  try {
    const first = await request(server, "/api/credit-cards/statements/st-1/payments", init);
    const second = await request(server, "/api/credit-cards/statements/st-1/payments", init);
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.deepEqual(await second.json(), await first.json());
    assert.equal(registrations, 1);
  } finally {
    server.close();
  }
});

test("statement history is listed per owned card", async () => {
  const calls: unknown[] = [];
  const server = createTestServer(
    baseService({
      async listCardStatements(ownerId, creditCardId) {
        calls.push({ ownerId, creditCardId });
        return { creditCardId, statements: [storedStatement] };
      },
    }),
  );

  try {
    const response = await request(server, "/api/credit-cards/card-1/statements");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { creditCardId: "card-1", statements: [storedStatement] });
    assert.deepEqual(calls, [{ ownerId: "owner-1", creditCardId: "card-1" }]);
  } finally {
    server.close();
  }
});

test("an unexpected failure is not stored for the Idempotency-Key, so a retry runs the payment again", async () => {
  let attempts = 0;
  const server = createTestServer(
    baseService({
      async registerStatementPayment() {
        attempts += 1;
        if (attempts === 1) throw new Error("connection reset by peer");
        return storedStatement;
      },
    }),
    { idempotencyStore: createMemoryIdempotencyStore() },
  );
  const init = { method: "POST", headers: { "Idempotency-Key": "pay-key-2" }, body: JSON.stringify({ amount: 40_000, paidAt: "2026-07-20" }) };

  try {
    const failed = await request(server, "/api/credit-cards/statements/st-1/payments", init);
    assert.equal(failed.status, 500);
    assert.deepEqual(await failed.json(), { message: "No se pudo registrar el pago. Intentá de nuevo." });

    const retried = await request(server, "/api/credit-cards/statements/st-1/payments", init);
    assert.equal(retried.status, 201);
    assert.deepEqual(await retried.json(), storedStatement);
    assert.equal(attempts, 2);
  } finally {
    server.close();
  }
});

const purchaseBody = { description: " Televisor ", totalAmount: 1_000_000, installmentCount: 3, purchaseDate: "2026-12-20" };

test("installment purchases are registered with the parsed body (paid-before defaults to 0) and return 201 + view", async () => {
  const calls: unknown[] = [];
  const server = createTestServer(
    baseService({
      async registerInstallmentPurchase(ownerId, creditCardId, input) {
        calls.push({ ownerId, creditCardId, input });
        return purchaseView;
      },
    }),
  );
  try {
    const response = await request(server, "/api/credit-cards/card-1/installment-purchases", { method: "POST", body: JSON.stringify(purchaseBody) });
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), purchaseView);
    assert.deepEqual(calls, [
      { ownerId: "owner-1", creditCardId: "card-1", input: { description: "Televisor", totalAmount: 1_000_000, installmentCount: 3, purchaseDate: "2026-12-20", installmentsPaidBefore: 0 } },
    ]);
    await request(server, "/api/credit-cards/card-1/installment-purchases", { method: "POST", body: JSON.stringify({ ...purchaseBody, totalAmount: "1500.50", installmentCount: "3", installmentsPaidBefore: 2 }) });
    assert.deepEqual((calls[1] as { input: unknown }).input, { description: "Televisor", totalAmount: 1500.5, installmentCount: 3, purchaseDate: "2026-12-20", installmentsPaidBefore: 2 });
  } finally {
    server.close();
  }
});

test("invalid installment purchase bodies are rejected with 400 before reaching the service", async () => {
  let calls = 0;
  const server = createTestServer(baseService({ async registerInstallmentPurchase() { calls += 1; return purchaseView; } }));
  const cases: Array<[unknown, string]> = [
    [{ ...purchaseBody, description: " " }, "Descripción de la compra: valor obligatorio."],
    [{ ...purchaseBody, totalAmount: 0 }, "El total de la compra debe ser mayor que cero y tener máximo dos decimales."],
    [{ ...purchaseBody, totalAmount: 10.123 }, "El total de la compra debe ser mayor que cero y tener máximo dos decimales."],
    [{ ...purchaseBody, totalAmount: "abc" }, "El total de la compra debe ser mayor que cero y tener máximo dos decimales."],
    [{ ...purchaseBody, installmentCount: 2.5 }, "Las cuotas deben ser un número entero."],
    [{ ...purchaseBody, installmentCount: undefined }, "Las cuotas deben ser un número entero."],
    [{ ...purchaseBody, purchaseDate: "20/12/2026" }, "La fecha de compra debe ser una fecha válida en formato YYYY-MM-DD."],
    [{ ...purchaseBody, installmentsPaidBefore: 1.5 }, "Las cuotas ya pagadas deben ser un número entero."],
  ];
  try {
    for (const [body, message] of cases) {
      const response = await request(server, "/api/credit-cards/card-1/installment-purchases", { method: "POST", body: JSON.stringify(body) });
      assert.equal(response.status, 400, message);
      assert.deepEqual(await response.json(), { message });
    }
    assert.equal(calls, 0);
  } finally {
    server.close();
  }
});

test("installment purchase registration maps domain errors to 400 and 404", async () => {
  let failure: Error = new CreditCardNotFoundError();
  const server = createTestServer(baseService({ async registerInstallmentPurchase() { throw failure; } }));
  const post = () => request(server, "/api/credit-cards/card-1/installment-purchases", { method: "POST", body: JSON.stringify(purchaseBody) });
  try {
    let response = await post();
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { message: "No se encontró Tarjeta de crédito." });
    failure = new CreditCardValidationError("La tarjeta de crédito debe estar activa para registrar compras a cuotas.");
    response = await post();
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { message: "La tarjeta de crédito debe estar activa para registrar compras a cuotas." });
  } finally {
    server.close();
  }
});

test("a retried installment purchase with the same Idempotency-Key is registered once", async () => {
  let registrations = 0;
  const server = createTestServer(baseService({ async registerInstallmentPurchase() { registrations += 1; return purchaseView; } }), { idempotencyStore: createMemoryIdempotencyStore() });
  const init = { method: "POST", headers: { "Idempotency-Key": "ip-key-1" }, body: JSON.stringify(purchaseBody) };
  try {
    const first = await request(server, "/api/credit-cards/card-1/installment-purchases", init);
    const second = await request(server, "/api/credit-cards/card-1/installment-purchases", init);
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.deepEqual(await second.json(), await first.json());
    assert.equal(registrations, 1);
  } finally {
    server.close();
  }
});

test("an unexpected installment registration failure is not stored for the key and returns 500", async () => {
  let attempts = 0;
  const server = createTestServer(
    baseService({
      async registerInstallmentPurchase() {
        attempts += 1;
        if (attempts === 1) throw new Error("connection reset by peer");
        return purchaseView;
      },
    }),
    { idempotencyStore: createMemoryIdempotencyStore() },
  );
  const init = { method: "POST", headers: { "Idempotency-Key": "ip-key-2" }, body: JSON.stringify(purchaseBody) };
  try {
    const failed = await request(server, "/api/credit-cards/card-1/installment-purchases", init);
    assert.equal(failed.status, 500);
    assert.deepEqual(await failed.json(), { message: "No se pudo registrar la compra a cuotas. Intentá de nuevo." });
    const retried = await request(server, "/api/credit-cards/card-1/installment-purchases", init);
    assert.equal(retried.status, 201);
    assert.equal(attempts, 2);
  } finally {
    server.close();
  }
});

test("installment purchases are listed per owned card and unknown cards are 404", async () => {
  const calls: unknown[] = [];
  let fail = false;
  const server = createTestServer(
    baseService({
      async listInstallmentPurchases(ownerId, creditCardId) {
        calls.push({ ownerId, creditCardId });
        if (fail) throw new CreditCardNotFoundError();
        return { creditCardId, purchases: [purchaseView] };
      },
    }),
  );
  try {
    const response = await request(server, "/api/credit-cards/card-1/installment-purchases");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { creditCardId: "card-1", purchases: [purchaseView] });
    assert.deepEqual(calls, [{ ownerId: "owner-1", creditCardId: "card-1" }]);
    fail = true;
    const missing = await request(server, "/api/credit-cards/nope/installment-purchases");
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { message: "No se encontró Tarjeta de crédito." });
  } finally {
    server.close();
  }
});

test("installment purchases are updated and deleted through their own path, not swallowed by /credit-cards/:id", async () => {
  const calls: unknown[] = [];
  const server = createTestServer(
    baseService({
      async updateInstallmentPurchase(ownerId, purchaseId, input) {
        calls.push({ update: { ownerId, purchaseId, input } });
        return purchaseView;
      },
      async deleteInstallmentPurchase(ownerId, purchaseId) {
        calls.push({ delete: { ownerId, purchaseId } });
      },
    }),
  );
  try {
    const patched = await request(server, "/api/credit-cards/installment-purchases/ip-1", { method: "PATCH", body: JSON.stringify({ ...purchaseBody, installmentsPaidBefore: 1 }) });
    assert.equal(patched.status, 200);
    assert.deepEqual(await patched.json(), purchaseView);
    const deleted = await request(server, "/api/credit-cards/installment-purchases/ip-1", { method: "DELETE" });
    assert.equal(deleted.status, 204);
    assert.equal(await deleted.text(), "");
    assert.deepEqual(calls, [
      { update: { ownerId: "owner-1", purchaseId: "ip-1", input: { description: "Televisor", totalAmount: 1_000_000, installmentCount: 3, purchaseDate: "2026-12-20", installmentsPaidBefore: 1 } } },
      { delete: { ownerId: "owner-1", purchaseId: "ip-1" } },
    ]);
    const invalid = await request(server, "/api/credit-cards/installment-purchases/ip-1", { method: "PATCH", body: JSON.stringify({ ...purchaseBody, totalAmount: -1 }) });
    assert.equal(invalid.status, 400);
    assert.equal(calls.length, 2);
  } finally {
    server.close();
  }
});

test("installment purchase update and delete map 404 and 409", async () => {
  let failure: Error = new InstallmentPurchaseNotFoundError();
  const server = createTestServer(
    baseService({
      async updateInstallmentPurchase() { throw failure; },
      async deleteInstallmentPurchase() { throw failure; },
    }),
  );
  const patch = () => request(server, "/api/credit-cards/installment-purchases/ip-1", { method: "PATCH", body: JSON.stringify(purchaseBody) });
  const del = () => request(server, "/api/credit-cards/installment-purchases/ip-1", { method: "DELETE" });
  try {
    for (const call of [patch, del]) {
      failure = new InstallmentPurchaseNotFoundError();
      let response = await call();
      assert.equal(response.status, 404);
      assert.deepEqual(await response.json(), { message: "No se encontró la compra a cuotas." });
      failure = new InstallmentPurchaseLockedError();
      response = await call();
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), { message: "La compra ya tiene cuotas pagadas en la app; no se puede editar ni borrar." });
    }
  } finally {
    server.close();
  }
});

const itemPaymentBody = {
  paidAt: "2026-12-20",
  purchaseMovementIds: ["m-1"],
  installments: [
    { installmentId: "i-1", source: { type: "CURRENT_MONTH", subcategoryId: "sub-1" } },
    { installmentId: "i-2", source: { type: "POCKET", pocketId: "pocket-1" } },
    { installmentId: "i-3", source: { type: "EXTERNAL", ignored: "x" } },
  ],
};
const itemPaymentPath = "/api/credit-cards/statements/st-1/item-payments";

test("item payments parse the body and answer with the updated statement", async () => {
  const calls: unknown[] = [];
  const server = createTestServer(
    baseService({
      async registerStatementItemPayment(ownerId, statementId, input) {
        calls.push({ ownerId, statementId, input });
        return storedStatement;
      },
    }),
  );

  try {
    const response = await request(server, itemPaymentPath, { method: "POST", body: JSON.stringify(itemPaymentBody) });
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), storedStatement);
    assert.deepEqual(calls, [
      {
        ownerId: "owner-1",
        statementId: "st-1",
        input: {
          paidAt: "2026-12-20",
          purchaseMovementIds: ["m-1"],
          installments: [
            { installmentId: "i-1", source: { type: "CURRENT_MONTH", subcategoryId: "sub-1" } },
            { installmentId: "i-2", source: { type: "POCKET", pocketId: "pocket-1" } },
            { installmentId: "i-3", source: { type: "EXTERNAL" } },
          ],
        },
      },
    ]);

    const onlyInstallments = await request(server, itemPaymentPath, { method: "POST", body: JSON.stringify({ paidAt: "2026-12-20", installments: [{ installmentId: "i-1", source: { type: "EXTERNAL" } }] }) });
    assert.equal(onlyInstallments.status, 201);
    assert.deepEqual((calls[1] as { input: unknown }).input, { paidAt: "2026-12-20", purchaseMovementIds: [], installments: [{ installmentId: "i-1", source: { type: "EXTERNAL" } }] });
  } finally {
    server.close();
  }
});

test("invalid item payments are rejected with 400 before reaching the service", async () => {
  let called = false;
  const server = createTestServer(baseService({ async registerStatementItemPayment() { called = true; return storedStatement; } }));
  const item = (source: unknown) => ({ paidAt: "2026-12-20", installments: [{ installmentId: "i-1", source }] });
  const cases: Array<[unknown, string]> = [
    [{ paidAt: "2026-12-20" }, "Selecciona al menos una compra o una cuota para pagar."],
    [{ paidAt: "2026-12-20", purchaseMovementIds: [], installments: [] }, "Selecciona al menos una compra o una cuota para pagar."],
    [{ purchaseMovementIds: ["m-1"] }, "La fecha del pago debe ser una fecha válida en formato YYYY-MM-DD."],
    [{ paidAt: "2026-02-30", purchaseMovementIds: ["m-1"] }, "La fecha del pago debe ser una fecha válida en formato YYYY-MM-DD."],
    [{ paidAt: "2026-12-20", purchaseMovementIds: "m-1" }, "Las compras a pagar deben ser una lista de identificadores."],
    [{ paidAt: "2026-12-20", purchaseMovementIds: [""] }, "Las compras a pagar deben ser una lista de identificadores."],
    [{ paidAt: "2026-12-20", installments: "i-1" }, "Las cuotas a pagar deben ser una lista."],
    [{ paidAt: "2026-12-20", installments: [{ source: { type: "EXTERNAL" } }] }, "Cuota a pagar: valor obligatorio."],
    [item(undefined), "La fuente de pago debe ser CURRENT_MONTH, POCKET o EXTERNAL."],
    [item({ type: "CARD" }), "La fuente de pago debe ser CURRENT_MONTH, POCKET o EXTERNAL."],
    [item({ type: "CURRENT_MONTH" }), "Subcategoría del mes: valor obligatorio."],
    [item({ type: "POCKET", pocketId: "  " }), "Bolsillo: valor obligatorio."],
    [{ paidAt: "2026-12-20", purchaseMovementIds: ["m-1", "m-1"] }, "Hay compras repetidas en el pago."],
    [{ paidAt: "2026-12-20", installments: [{ installmentId: "i-1", source: { type: "EXTERNAL" } }, { installmentId: "i-1", source: { type: "EXTERNAL" } }] }, "Hay cuotas repetidas en el pago."],
  ];

  try {
    for (const [body, message] of cases) {
      const response = await request(server, itemPaymentPath, { method: "POST", body: JSON.stringify(body) });
      assert.equal(response.status, 400, message);
      assert.deepEqual(await response.json(), { message });
    }
    assert.equal(called, false);
  } finally {
    server.close();
  }
});

test("item payment errors keep their status and Spanish message", async () => {
  let failure: Error = new CreditCardStatementNotFoundError();
  const server = createTestServer(baseService({ async registerStatementItemPayment() { throw failure; } }));
  const cases: Array<[Error, number, string]> = [
    [new CreditCardStatementNotFoundError(), 404, "No se encontró el extracto de la tarjeta."],
    [new CreditCardValidationError("La cuota seleccionada no pertenece a este extracto."), 400, "La cuota seleccionada no pertenece a este extracto."],
    [new InstallmentPaymentConflictError("La cuota seleccionada ya está pagada."), 409, "La cuota seleccionada ya está pagada."],
    [new InstallmentPaymentConflictError("Las cuotas de este extracto se cobran completas: incluí todas las cuotas pendientes del corte."), 409, "Las cuotas de este extracto se cobran completas: incluí todas las cuotas pendientes del corte."],
    [new CreditCardStatementPaymentError("El pago supera el saldo pendiente de compras del extracto."), 409, "El pago supera el saldo pendiente de compras del extracto."],
    [new InstallmentFundingError(409, "Fondos insuficientes para este retiro del bolsillo."), 409, "Fondos insuficientes para este retiro del bolsillo."],
    [new InstallmentFundingError(409, "Los meses cerrados no se pueden modificar."), 409, "Los meses cerrados no se pueden modificar."],
    [new InstallmentFundingError(400, "La fecha del gasto debe estar dentro del mes vinculado."), 400, "La fecha del gasto debe estar dentro del mes vinculado."],
    [new InstallmentFundingError(404, "No se encontró la subcategoría en este mes."), 404, "No se encontró la subcategoría en este mes."],
  ];

  try {
    for (const [error, status, message] of cases) {
      failure = error;
      const response = await request(server, itemPaymentPath, { method: "POST", body: JSON.stringify(itemPaymentBody) });
      assert.equal(response.status, status, message);
      assert.deepEqual(await response.json(), { message });
    }
  } finally {
    server.close();
  }
});

test("a retried item payment with the same Idempotency-Key is stored once and an unexpected failure is retryable", async () => {
  let registrations = 0;
  let failNext = true;
  const server = createTestServer(
    baseService({
      async registerStatementItemPayment() {
        registrations += 1;
        if (failNext) {
          failNext = false;
          throw new Error("connection lost");
        }
        return storedStatement;
      },
    }),
    { idempotencyStore: createMemoryIdempotencyStore() },
  );
  const init = { method: "POST", headers: { "Idempotency-Key": "item-key-1" }, body: JSON.stringify(itemPaymentBody) };

  try {
    const failed = await request(server, itemPaymentPath, init);
    assert.equal(failed.status, 500);
    assert.deepEqual(await failed.json(), { message: "No se pudo registrar el pago. Intentá de nuevo." });
    const first = await request(server, itemPaymentPath, init);
    const second = await request(server, itemPaymentPath, init);
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.deepEqual(await second.json(), await first.json());
    assert.equal(registrations, 2);
  } finally {
    server.close();
  }
});

test("the incomplete-installments 409 is stored for the Idempotency-Key and replayed without running again", async () => {
  const message = "Las cuotas de este extracto se cobran completas: incluí todas las cuotas pendientes del corte.";
  let registrations = 0;
  const server = createTestServer(
    baseService({ async registerStatementItemPayment() { registrations += 1; throw new InstallmentPaymentConflictError(message); } }),
    { idempotencyStore: createMemoryIdempotencyStore() },
  );
  const init = { method: "POST", headers: { "Idempotency-Key": "item-key-409" }, body: JSON.stringify({ paidAt: "2026-12-20", purchaseMovementIds: ["m-1"] }) };
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await request(server, itemPaymentPath, init);
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), { message });
    }
    assert.equal(registrations, 1);
  } finally {
    server.close();
  }
});

const payoffPath = "/api/credit-cards/installment-purchases/ip-1/payoff";

test("paying off a purchase parses the source and answers with the purchase", async () => {
  const calls: unknown[] = [];
  const server = createTestServer(
    baseService({
      async payOffInstallmentPurchase(ownerId, purchaseId, input) {
        calls.push({ ownerId, purchaseId, input });
        return purchaseView;
      },
    }),
  );

  try {
    const response = await request(server, payoffPath, { method: "POST", body: JSON.stringify({ paidAt: "2026-12-20", source: { type: "POCKET", pocketId: "pocket-1" } }) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), purchaseView);
    assert.deepEqual(calls, [{ ownerId: "owner-1", purchaseId: "ip-1", input: { paidAt: "2026-12-20", source: { type: "POCKET", pocketId: "pocket-1" } } }]);
  } finally {
    server.close();
  }
});

test("invalid pay-offs are rejected with 400 and domain errors keep their status", async () => {
  let failure: Error | null = null;
  let called = 0;
  const server = createTestServer(baseService({ async payOffInstallmentPurchase() { called += 1; if (failure) throw failure; return purchaseView; } }));
  const post = (body: unknown) => request(server, payoffPath, { method: "POST", body: JSON.stringify(body) });

  try {
    const invalid: Array<[unknown, string]> = [
      [{ source: { type: "EXTERNAL" } }, "La fecha del pago debe ser una fecha válida en formato YYYY-MM-DD."],
      [{ paidAt: "2026-12-20" }, "La fuente de pago debe ser CURRENT_MONTH, POCKET o EXTERNAL."],
      [{ paidAt: "2026-12-20", source: { type: "CURRENT_MONTH" } }, "Subcategoría del mes: valor obligatorio."],
    ];
    for (const [body, message] of invalid) {
      const response = await post(body);
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { message });
    }
    assert.equal(called, 0);

    const valid = { paidAt: "2026-12-20", source: { type: "EXTERNAL" } };
    const cases: Array<[Error, number, string]> = [
      [new InstallmentPurchaseNotFoundError(), 404, "No se encontró la compra a cuotas."],
      [new InstallmentPaymentConflictError("La compra no tiene cuotas pendientes por pagar."), 409, "La compra no tiene cuotas pendientes por pagar."],
      [new InstallmentFundingError(409, "Fondos insuficientes para este retiro del bolsillo."), 409, "Fondos insuficientes para este retiro del bolsillo."],
      [new InstallmentFundingError(404, "No se encontró Bolsillo de origen."), 404, "No se encontró Bolsillo de origen."],
    ];
    for (const [error, status, message] of cases) {
      failure = error;
      const response = await post(valid);
      assert.equal(response.status, status);
      assert.deepEqual(await response.json(), { message });
    }
  } finally {
    server.close();
  }
});

test("a retried pay-off with the same Idempotency-Key is stored once", async () => {
  let payoffs = 0;
  const server = createTestServer(baseService({ async payOffInstallmentPurchase() { payoffs += 1; return purchaseView; } }), { idempotencyStore: createMemoryIdempotencyStore() });
  const init = { method: "POST", headers: { "Idempotency-Key": "payoff-key-1" }, body: JSON.stringify({ paidAt: "2026-12-20", source: { type: "EXTERNAL" } }) };

  try {
    const first = await request(server, payoffPath, init);
    const second = await request(server, payoffPath, init);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.deepEqual(await second.json(), await first.json());
    assert.equal(payoffs, 1);
  } finally {
    server.close();
  }
});

test("funding errors are answered but not stored for the Idempotency-Key: a retry after fixing the state runs again (item payments)", async () => {
  const failures = [new InstallmentFundingError(409, "No hay un mes activo para registrar el pago de la cuota."), new InstallmentFundingError(409, "Fondos insuficientes para este retiro del bolsillo."), new InstallmentFundingError(400, "La fecha del gasto debe estar dentro del mes vinculado.")];
  let attempts = 0;
  const server = createTestServer(
    baseService({
      async registerStatementItemPayment() {
        const failure = failures[attempts];
        attempts += 1;
        if (failure) throw failure;
        return storedStatement;
      },
    }),
    { idempotencyStore: createMemoryIdempotencyStore() },
  );
  const init = { method: "POST", headers: { "Idempotency-Key": "item-key-funding" }, body: JSON.stringify(itemPaymentBody) };

  try {
    for (const failure of failures) {
      const response = await request(server, itemPaymentPath, init);
      assert.equal(response.status, failure.statusCode);
      assert.deepEqual(await response.json(), { message: failure.message });
    }
    const fixed = await request(server, itemPaymentPath, init);
    const replay = await request(server, itemPaymentPath, init);
    assert.equal(fixed.status, 201);
    assert.equal(replay.status, 201);
    assert.equal(attempts, 4);
  } finally {
    server.close();
  }
});

test("validation and ownership answers stay stored for the Idempotency-Key (item payments and pay-offs)", async () => {
  let itemCalls = 0;
  let payoffCalls = 0;
  const server = createTestServer(
    baseService({
      async registerStatementItemPayment() { itemCalls += 1; throw new CreditCardValidationError("La cuota seleccionada no pertenece a este extracto."); },
      async payOffInstallmentPurchase() { payoffCalls += 1; throw new InstallmentPaymentConflictError("La compra no tiene cuotas pendientes por pagar."); },
    }),
    { idempotencyStore: createMemoryIdempotencyStore() },
  );

  try {
    const itemInit = { method: "POST", headers: { "Idempotency-Key": "item-key-validation" }, body: JSON.stringify(itemPaymentBody) };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await request(server, itemPaymentPath, itemInit);
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { message: "La cuota seleccionada no pertenece a este extracto." });
    }
    const payoffInit = { method: "POST", headers: { "Idempotency-Key": "payoff-key-conflict" }, body: JSON.stringify({ paidAt: "2026-12-20", source: { type: "EXTERNAL" } }) };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await request(server, payoffPath, payoffInit);
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), { message: "La compra no tiene cuotas pendientes por pagar." });
    }
    assert.deepEqual([itemCalls, payoffCalls], [1, 1]);
  } finally {
    server.close();
  }
});

test("funding errors are answered but not stored for the Idempotency-Key: a retry runs again (pay-off)", async () => {
  let attempts = 0;
  const server = createTestServer(
    baseService({
      async payOffInstallmentPurchase() {
        attempts += 1;
        if (attempts === 1) throw new InstallmentFundingError(409, "Fondos insuficientes para este retiro del bolsillo.");
        return purchaseView;
      },
    }),
    { idempotencyStore: createMemoryIdempotencyStore() },
  );
  const init = { method: "POST", headers: { "Idempotency-Key": "payoff-key-funding" }, body: JSON.stringify({ paidAt: "2026-12-20", source: { type: "POCKET", pocketId: "pocket-1" } }) };

  try {
    const rejected = await request(server, payoffPath, init);
    assert.equal(rejected.status, 409);
    assert.deepEqual(await rejected.json(), { message: "Fondos insuficientes para este retiro del bolsillo." });
    const retried = await request(server, payoffPath, init);
    assert.equal(retried.status, 200);
    assert.equal(attempts, 2);
  } finally {
    server.close();
  }
});

test("unexpected failures of item payments, pay-offs and installment purchases are logged with their scope before answering 500", async () => {
  const boom = new Error("connection lost");
  const server = createTestServer(
    baseService({
      async registerStatementItemPayment() { throw boom; },
      async payOffInstallmentPurchase() { throw boom; },
      async registerInstallmentPurchase() { throw boom; },
    }),
  );
  const logged: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { logged.push(args); };

  try {
    const responses = [
      await request(server, itemPaymentPath, { method: "POST", body: JSON.stringify(itemPaymentBody) }),
      await request(server, payoffPath, { method: "POST", body: JSON.stringify({ paidAt: "2026-12-20", source: { type: "EXTERNAL" } }) }),
      await request(server, "/api/credit-cards/card-1/installment-purchases", { method: "POST", body: JSON.stringify(purchaseBody) }),
    ];
    assert.deepEqual(responses.map((response) => response.status), [500, 500, 500]);
  } finally {
    console.error = original;
    server.close();
  }
  assert.deepEqual(logged, [
    ["[credit-cards] POST /credit-cards/statements/:id/item-payments failed", boom],
    ["[credit-cards] POST /credit-cards/installment-purchases/:id/payoff failed", boom],
    ["[credit-cards] POST /credit-cards/:id/installment-purchases failed", boom],
  ]);
});

test("item payments parse the pending split parts to resolve from a pocket or as external (S8) and omit them when absent", async () => {
  const calls: unknown[] = [];
  const server = createTestServer(baseService({ async registerStatementItemPayment(_ownerId, _statementId, input) { calls.push(input); return storedStatement; } }));

  try {
    const response = await request(server, itemPaymentPath, {
      method: "POST",
      body: JSON.stringify({ paidAt: "2026-12-20", purchaseMovementIds: ["m-1"], pendingSplits: [{ splitId: "sp-1", source: { type: "POCKET", pocketId: "pocket-1", ignored: 1 } }, { splitId: "sp-2", source: { type: "EXTERNAL" } }] }),
    });
    assert.equal(response.status, 201);
    assert.deepEqual(calls[0], { paidAt: "2026-12-20", purchaseMovementIds: ["m-1"], installments: [], pendingSplits: [{ splitId: "sp-1", source: { type: "POCKET", pocketId: "pocket-1" } }, { splitId: "sp-2", source: { type: "EXTERNAL" } }] });

    await request(server, itemPaymentPath, { method: "POST", body: JSON.stringify({ paidAt: "2026-12-20", purchaseMovementIds: ["m-1"], pendingSplits: [] }) });
    await request(server, itemPaymentPath, { method: "POST", body: JSON.stringify({ paidAt: "2026-12-20", purchaseMovementIds: ["m-1"] }) });
    assert.equal("pendingSplits" in (calls[1] as object), false);
    assert.equal("pendingSplits" in (calls[2] as object), false);
  } finally {
    server.close();
  }
});

test("invalid pending split parts are rejected with 400 before reaching the service", async () => {
  let called = false;
  const server = createTestServer(baseService({ async registerStatementItemPayment() { called = true; return storedStatement; } }));
  const body = (pendingSplits: unknown) => ({ paidAt: "2026-12-20", purchaseMovementIds: ["m-1"], pendingSplits });
  const cases: Array<[unknown, string]> = [
    [body("sp-1"), "Las partes pendientes a resolver deben ser una lista."],
    [body([{ source: { type: "EXTERNAL" } }]), "Parte pendiente a resolver: valor obligatorio."],
    [body([{ splitId: "sp-1" }]), "La fuente de la parte pendiente debe ser POCKET o EXTERNAL."],
    [body([{ splitId: "sp-1", source: { type: "CURRENT_MONTH", subcategoryId: "sub-1" } }]), "La fuente de la parte pendiente debe ser POCKET o EXTERNAL."],
    [body([{ splitId: "sp-1", source: { type: "POCKET", pocketId: " " } }]), "Bolsillo: valor obligatorio."],
    [body([{ splitId: "sp-1", source: { type: "EXTERNAL" } }, { splitId: "sp-1", source: { type: "EXTERNAL" } }]), "Hay partes pendientes repetidas en el pago."],
  ];

  try {
    for (const [payload, message] of cases) {
      const response = await request(server, itemPaymentPath, { method: "POST", body: JSON.stringify(payload) });
      assert.equal(response.status, 400, message);
      assert.deepEqual(await response.json(), { message });
    }
    assert.equal(called, false);
  } finally {
    server.close();
  }
});

test("the pending-split block answers 409 on item and amount payments and is stored for the Idempotency-Key", async () => {
  const message = "Esta compra tiene una parte pendiente del mes siguiente: abrí el mes siguiente y resolvela, o cubrila desde un bolsillo o como plata externa al pagar el extracto.";
  let registrations = 0;
  const server = createTestServer(
    baseService({
      async registerStatementItemPayment() { registrations += 1; throw new CreditCardStatementPaymentError(message); },
      async registerStatementPayment() { registrations += 1; throw new CreditCardStatementPaymentError(message); },
    }),
    { idempotencyStore: createMemoryIdempotencyStore() },
  );
  try {
    for (const [path, body] of [[itemPaymentPath, itemPaymentBody], ["/api/credit-cards/statements/st-1/payments", { amount: 10, paidAt: "2026-12-20" }]] as const) {
      const init = { method: "POST", headers: { "Idempotency-Key": `block-${path}` }, body: JSON.stringify(body) };
      const first = await request(server, path, init);
      const second = await request(server, path, init);
      assert.equal(first.status, 409);
      assert.deepEqual(await first.json(), { message });
      assert.equal(second.status, 409);
    }
    assert.equal(registrations, 2);
  } finally {
    server.close();
  }
});

test("an item payment built from the pending parts listed by the statement history resolves them (S8)", async () => {
  const calls: unknown[] = [];
  const withPending: CreditCardStoredStatementView = { ...storedStatement, pendingSplits: [{ splitId: "sp-1", movementId: "m-1", description: "TV", amount: 40_000 }, { splitId: "sp-2", movementId: "m-2", description: null, amount: 15_000 }] };
  const server = createTestServer(baseService({
    async listCardStatements() { return { creditCardId: "card-1", statements: [withPending] }; },
    async registerStatementItemPayment(_ownerId, _statementId, input) { calls.push(input); return { ...withPending, pendingSplits: [] }; },
  }));

  try {
    const listed = await (await request(server, "/api/credit-cards/card-1/statements")).json() as { statements: CreditCardStoredStatementView[] };
    assert.deepEqual(listed.statements[0]!.pendingSplits, withPending.pendingSplits);

    const pendingSplits = listed.statements[0]!.pendingSplits.map((split, index) => ({ splitId: split.splitId, source: index === 0 ? { type: "POCKET", pocketId: "pocket-1" } : { type: "EXTERNAL" } }));
    const response = await request(server, itemPaymentPath, { method: "POST", body: JSON.stringify({ paidAt: "2026-12-20", purchaseMovementIds: ["m-1", "m-2"], pendingSplits }) });
    assert.equal(response.status, 201);
    assert.deepEqual((await response.json() as CreditCardStoredStatementView).pendingSplits, []);
    assert.deepEqual((calls[0] as { pendingSplits: unknown }).pendingSplits, pendingSplits);
  } finally {
    server.close();
  }
});
