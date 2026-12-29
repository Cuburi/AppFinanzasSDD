import assert from "node:assert/strict";
import test from "node:test";

import { MonthStatus, MovementType, PaymentMethod, Prisma } from "../../../lib/prisma-client.js";
import type { MonthlyCyclePorts } from "../application/ports/monthly-cycle-ports.js";
import { DomainError } from "../shared/service-errors.js";
import { createFundingOperations } from "./funding-service.js";

type TxPorts = Omit<MonthlyCyclePorts, "transactionRunner">;

const amount = (value: number) => new Prisma.Decimal(value.toFixed(2));

const buildMonth = (overrides: Record<string, unknown> = {}) => ({
  id: "month-1",
  year: 2026,
  month: 12,
  status: MonthStatus.ACTIVE,
  incomes: [],
  categories: [{ id: "cat", name: "Food", sortOrder: 0, templateCategoryId: null, subcategories: [{ id: "sub-market", name: "Market", plannedAmount: amount(250), defaultPocketId: null, templateSubcategoryId: null, sortOrder: 0 }] }],
  movements: [],
  ...overrides,
});

const createPorts = (options: { active?: boolean; month?: Record<string, unknown>; balance?: number; strictPocketError?: Error } = {}) => {
  const created: Array<Record<string, unknown>> = [];
  const month = buildMonth(options.month);
  const ports = {
    months: {
      async findActive() {
        return options.active === false ? null : month;
      },
      async lockForMutation() {
        return month;
      },
    },
    movements: {
      async create(args: Record<string, unknown>) {
        created.push(args);
      },
    },
    pockets: {
      async ensurePocketIsActive() {},
      async ensureStrictPocketIsActive() {
        if (options.strictPocketError) throw options.strictPocketError;
      },
      async getBalance() {
        return options.balance ?? 100;
      },
    },
    creditCards: {
      async ensureCreditCardIsActive() {
        throw new Error("the funding expense never links a credit card");
      },
    },
  } as unknown as TxPorts;
  return { ports, created };
};

const monthRequest = { source: { type: "CURRENT_MONTH", subcategoryId: "sub-market" }, amount: 333_333, description: "Cuota 1/3 · Celular · Visa", paidAt: "2026-12-20", movementId: "mov-fixed" } as const;
const pocketRequest = { source: { type: "POCKET", pocketId: "pocket-1" }, amount: 50, description: "Cuota 1/3 · Celular · Visa", paidAt: "2026-12-20", movementId: "mov-fixed" } as const;

test("current month funding records a non-cash expense without a credit card in the chosen subcategory", async () => {
  const { ports, created } = createPorts();
  await createFundingOperations(ports).fund(monthRequest);

  assert.equal(created.length, 1);
  const expense = created[0]!;
  assert.equal(expense.type, MovementType.EXPENSE);
  assert.equal(expense.paymentMethod, PaymentMethod.NON_CASH);
  assert.equal(expense.monthId, "month-1");
  assert.equal(expense.sourceSubcategoryId, "sub-market");
  assert.equal(expense.id, "mov-fixed");
  assert.equal(expense.description, "Cuota 1/3 · Celular · Visa");
  assert.equal((expense.amount as Prisma.Decimal).toString(), "333333");
  assert.equal((expense.occurredAt as Date).toISOString(), "2026-12-20T00:00:00.000Z");
  assert.equal(expense.creditCardId ?? null, null);
});

test("current month funding keeps the monthly-cycle rules and errors", async () => {
  const cases: Array<[string, Parameters<typeof createPorts>[0], typeof monthRequest | (Omit<typeof monthRequest, "paidAt" | "source"> & { paidAt: string; source: { type: "CURRENT_MONTH"; subcategoryId: string } }), number, string]> = [
    ["no active month", { active: false }, monthRequest, 409, "No hay un mes activo para registrar el pago de la cuota."],
    ["closed month", { month: { status: MonthStatus.CLOSED } }, monthRequest, 409, "Los meses cerrados no se pueden modificar."],
    ["date outside the month", {}, { ...monthRequest, paidAt: "2027-01-02" }, 400, "La fecha del gasto debe estar dentro del mes vinculado."],
    ["unknown subcategory", {}, { ...monthRequest, source: { type: "CURRENT_MONTH", subcategoryId: "nope" } }, 404, "No se encontró la subcategoría en este mes."],
  ];
  for (const [name, options, request, status, message] of cases) {
    const { ports, created } = createPorts(options);
    await assert.rejects(() => createFundingOperations(ports).fund(request), (error: unknown) => error instanceof DomainError && error.statusCode === status && error.message === message, name);
    assert.equal(created.length, 0, name);
  }
});

test("pocket funding withdraws from the pocket with the given movement id", async () => {
  const { ports, created } = createPorts({ balance: 50 });
  await createFundingOperations(ports).fund(pocketRequest);

  assert.equal(created.length, 1);
  assert.equal(created[0]!.type, MovementType.DEFICIT_COVER_FROM_POCKET);
  assert.equal(created[0]!.sourcePocketId, "pocket-1");
  assert.equal(created[0]!.id, "mov-fixed");
  assert.equal(created[0]!.monthId ?? null, null);
  assert.equal((created[0]!.occurredAt as Date).toISOString(), "2026-12-20T00:00:00.000Z");
});

test("pocket funding rejects insufficient funds and unknown pockets without creating a movement", async () => {
  const insufficient = createPorts({ balance: 49.99 });
  await assert.rejects(() => createFundingOperations(insufficient.ports).fund(pocketRequest), (error: unknown) => error instanceof DomainError && error.statusCode === 409 && error.message === "Fondos insuficientes para este retiro del bolsillo.");
  assert.equal(insufficient.created.length, 0);

  const unknown = createPorts({ strictPocketError: new DomainError(404, "No se encontró Bolsillo de origen.") });
  await assert.rejects(() => createFundingOperations(unknown.ports).fund(pocketRequest), (error: unknown) => error instanceof DomainError && error.statusCode === 404 && error.message === "No se encontró Bolsillo de origen.");
  assert.equal(unknown.created.length, 0);
});
