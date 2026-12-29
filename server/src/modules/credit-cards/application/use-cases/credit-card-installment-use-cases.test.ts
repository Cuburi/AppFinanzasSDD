import test from "node:test";
import assert from "node:assert/strict";

import { CreditCardValidationError, rehydrateCreditCard, type CreditCard } from "../../domain/credit-card.js";
import type {
  CreditCardInstallmentRepository,
  StoredCreditCardInstallmentPurchase,
} from "../ports/credit-card-installment-repository.port.js";
import type { CreditCardRepository } from "../ports/credit-card-repository.port.js";
import { CreditCardNotFoundError } from "./credit-card-use-cases.js";
import {
  createCreditCardInstallmentUseCases,
  InstallmentPurchaseLockedError,
  InstallmentPurchaseNotFoundError,
} from "./credit-card-installment-use-cases.js";

const TODAY = new Date("2026-12-27T12:00:00.000Z");

const buildCard = (id: string, ownerId = "owner-1", active = true): CreditCard =>
  rehydrateCreditCard({ id, ownerId, issuer: "Visa", name: `Card ${id}`, limit: null, closingDay: 6, dueDay: 20, active });

const createCardsStub = (cards: CreditCard[]): CreditCardRepository => ({
  async findAllByOwner() {
    return cards;
  },
  async findByIdForOwner(ownerId, id) {
    return cards.find((card) => card.ownerId === ownerId && card.id === id) ?? null;
  },
  async findByNameForOwner() {
    return null;
  },
  async create() {
    throw new Error("unused");
  },
  async update() {
    throw new Error("unused");
  },
});

const createInstallmentStore = () => {
  const rows: Array<StoredCreditCardInstallmentPurchase & { ownerId: string }> = [];
  let sequence = 0;
  const copy = (row: StoredCreditCardInstallmentPurchase): StoredCreditCardInstallmentPurchase => {
    const { ownerId: _ownerId, ...rest } = row as StoredCreditCardInstallmentPurchase & { ownerId?: string };
    return structuredClone(rest);
  };
  const ownerOf = (cardId: string) => (cardId.startsWith("other") ? "owner-2" : "owner-1");
  const repository: CreditCardInstallmentRepository = {
    async create(purchase) {
      const id = `ip-${++sequence}`;
      const row = {
        ...purchase,
        id,
        ownerId: ownerOf(purchase.creditCardId),
        installments: purchase.installments.map((installment, index) => ({ ...installment, id: `${id}-i${index + 1}`, paidAt: null })),
      };
      rows.push(row);
      return copy(row);
    },
    async listByCard(creditCardId) {
      return rows.filter((row) => row.creditCardId === creditCardId).map(copy);
    },
    async listInstallmentsByCutoffs() {
      return [];
    },
    async listUnpaidInstallments() {
      return [];
    },
    async findByIdForOwner(ownerId, id) {
      const row = rows.find((candidate) => candidate.id === id && candidate.ownerId === ownerId);
      return row ? copy(row) : null;
    },
    async replace(ownerId, id, purchase, guard) {
      const row = rows.find((candidate) => candidate.id === id && candidate.ownerId === ownerId);
      if (!row) return null;
      guard(copy(row));
      Object.assign(row, purchase, {
        installments: purchase.installments.map((installment, index) => ({ ...installment, id: `${id}-r${index + 1}`, paidAt: null })),
      });
      return copy(row);
    },
    async delete(ownerId, id, guard) {
      const index = rows.findIndex((candidate) => candidate.id === id && candidate.ownerId === ownerId);
      if (index < 0) return false;
      guard(copy(rows[index]!));
      rows.splice(index, 1);
      return true;
    },
  };
  return { repository, rows };
};

const setup = (cards: CreditCard[] = [buildCard("card-1"), buildCard("card-off", "owner-1", false), buildCard("other-card", "owner-2")]) => {
  const store = createInstallmentStore();
  const useCases = createCreditCardInstallmentUseCases({ creditCards: createCardsStub(cards), installments: store.repository });
  return { ...store, useCases };
};

const input = { description: "Televisor", totalAmount: 1_000_000, installmentCount: 3, purchaseDate: "2026-12-20", installmentsPaidBefore: 0 };

test("registering plans installments with the card closing day, trims the description and returns the view", async () => {
  const { useCases, rows } = setup();
  const view = await useCases.registerInstallmentPurchase("owner-1", "card-1", { ...input, description: "  Televisor  " }, TODAY);

  assert.equal(view.description, "Televisor");
  assert.deepEqual(
    view.installments.map((i) => [i.number, i.amount, i.cutoffDate, i.paidBeforeTracking, i.paidAt]),
    [
      [1, 333_333, "2027-01-06", false, null],
      [2, 333_333, "2027-02-06", false, null],
      [3, 333_334, "2027-03-06", false, null],
    ],
  );
  assert.deepEqual(
    { paidCount: view.paidCount, remainingCount: view.remainingCount, remainingAmount: view.remainingAmount, nextInstallment: view.nextInstallment },
    { paidCount: 0, remainingCount: 3, remainingAmount: 1_000_000, nextInstallment: { number: 1, amount: 333_333, cutoffDate: "2027-01-06" } },
  );
  assert.equal(view.creditCardId, "card-1");
  assert.equal(view.installmentsPaidBefore, 0);
  assert.equal(rows.length, 1);
});

test("listing shows how each installment was paid and null when it has no source", async () => {
  const { useCases, rows } = setup();
  await useCases.registerInstallmentPurchase("owner-1", "card-1", input, TODAY);
  Object.assign(rows[0]!.installments[0]!, { paidAt: "2027-01-10", paymentSource: "CURRENT_MONTH" });

  const { purchases } = await useCases.listInstallmentPurchases("owner-1", "card-1");
  assert.deepEqual(purchases[0]!.installments.map((i) => i.paymentSource), ["CURRENT_MONTH", null, null]);
});

test("an in-progress purchase registers paid-before installments with no other effect", async () => {
  const { useCases, rows } = setup();
  const view = await useCases.registerInstallmentPurchase("owner-1", "card-1", { ...input, installmentsPaidBefore: 2 }, TODAY);

  assert.deepEqual(view.installments.map((i) => [i.paidBeforeTracking, i.paidAt]), [[true, null], [true, null], [false, null]]);
  assert.deepEqual(
    { paidCount: view.paidCount, remainingCount: view.remainingCount, remainingAmount: view.remainingAmount, nextInstallment: view.nextInstallment?.number },
    { paidCount: 2, remainingCount: 1, remainingAmount: 333_334, nextInstallment: 3 },
  );
  assert.equal(rows.length, 1);
});

test("registering rejects unknown, foreign and inactive cards", async () => {
  const { useCases, rows } = setup();
  await assert.rejects(() => useCases.registerInstallmentPurchase("owner-1", "missing", input, TODAY), CreditCardNotFoundError);
  await assert.rejects(() => useCases.registerInstallmentPurchase("owner-1", "other-card", input, TODAY), CreditCardNotFoundError);
  await assert.rejects(() => useCases.registerInstallmentPurchase("owner-1", "card-off", input, TODAY), {
    name: "CreditCardValidationError",
    message: "La tarjeta de crédito debe estar activa para registrar compras a cuotas.",
  });
  assert.equal(rows.length, 0);
});

test("registering validates the description and the plan", async () => {
  const { useCases, rows } = setup();
  await assert.rejects(() => useCases.registerInstallmentPurchase("owner-1", "card-1", { ...input, description: "   " }, TODAY), CreditCardValidationError);
  await assert.rejects(
    () => useCases.registerInstallmentPurchase("owner-1", "card-1", { ...input, description: "a".repeat(121) }, TODAY),
    { message: "La descripción no puede superar 120 caracteres." },
  );
  assert.equal((await useCases.registerInstallmentPurchase("owner-1", "card-1", { ...input, description: "a".repeat(120) }, TODAY)).description.length, 120);
  await assert.rejects(() => useCases.registerInstallmentPurchase("owner-1", "card-1", { ...input, installmentCount: 1 }, TODAY), CreditCardValidationError);
  await assert.rejects(() => useCases.registerInstallmentPurchase("owner-1", "card-1", { ...input, purchaseDate: "2026-12-28" }, TODAY), {
    message: "La fecha de compra no puede ser futura.",
  });
  assert.equal(rows.length, 1);
});

test("the purchase date limit uses the Bogotá business day", async () => {
  const { useCases } = setup();
  // 2026-12-28T03:00Z is still 2026-12-27 in Bogotá (UTC-5 at 22:00).
  const view = await useCases.registerInstallmentPurchase("owner-1", "card-1", { ...input, purchaseDate: "2026-12-27" }, new Date("2026-12-28T03:00:00.000Z"));
  assert.equal(view.purchaseDate, "2026-12-27");
  // At that instant the UTC date is already 2026-12-28, but in Bogotá the 28th is still in the future.
  await assert.rejects(
    () => useCases.registerInstallmentPurchase("owner-1", "card-1", { ...input, purchaseDate: "2026-12-28" }, new Date("2026-12-28T03:00:00.000Z")),
    { message: "La fecha de compra no puede ser futura." },
  );
});

test("listing returns purchases of an owned card and 404s unknown cards", async () => {
  const { useCases } = setup();
  await useCases.registerInstallmentPurchase("owner-1", "card-1", input, TODAY);
  const list = await useCases.listInstallmentPurchases("owner-1", "card-1");
  assert.equal(list.creditCardId, "card-1");
  assert.equal(list.purchases.length, 1);
  assert.equal(list.purchases[0]!.remainingAmount, 1_000_000);
  assert.deepEqual((await useCases.listInstallmentPurchases("owner-1", "card-off")).purchases, []);
  await assert.rejects(() => useCases.listInstallmentPurchases("owner-1", "missing"), CreditCardNotFoundError);
  await assert.rejects(() => useCases.listInstallmentPurchases("owner-1", "other-card"), CreditCardNotFoundError);
});

test("updating fully replaces the purchase and re-plans its installments", async () => {
  const { useCases } = setup();
  const created = await useCases.registerInstallmentPurchase("owner-1", "card-1", input, TODAY);
  const updated = await useCases.updateInstallmentPurchase(
    "owner-1",
    created.id,
    { description: " Nevera ", totalAmount: 900_000, installmentCount: 2, purchaseDate: "2026-12-01", installmentsPaidBefore: 1 },
    TODAY,
  );
  assert.equal(updated.id, created.id);
  assert.equal(updated.description, "Nevera");
  assert.deepEqual(updated.installments.map((i) => [i.amount, i.cutoffDate, i.paidBeforeTracking]), [[450_000, "2026-12-06", true], [450_000, "2027-01-06", false]]);
  assert.equal(updated.paidCount, 1);
  assert.equal((await useCases.listInstallmentPurchases("owner-1", "card-1")).purchases.length, 1);
});

test("update and delete 404 for unknown or foreign purchases; update needs an active card", async () => {
  const { useCases, repository } = setupWithRepo();
  await assert.rejects(() => useCases.updateInstallmentPurchase("owner-1", "nope", input, TODAY), {
    name: "InstallmentPurchaseNotFoundError",
    message: "No se encontró la compra a cuotas.",
  });
  await assert.rejects(() => useCases.deleteInstallmentPurchase("owner-1", "nope"), InstallmentPurchaseNotFoundError);
  const created = await repository.useCases.registerInstallmentPurchase("owner-1", "card-1", input, TODAY);
  await assert.rejects(() => useCases.updateInstallmentPurchase("owner-2", created.id, input, TODAY), InstallmentPurchaseNotFoundError);
  await assert.rejects(() => useCases.deleteInstallmentPurchase("owner-2", created.id), InstallmentPurchaseNotFoundError);
});

function setupWithRepo() {
  const base = setup();
  return { useCases: base.useCases, repository: base };
}

test("updating a purchase whose card was inactivated is rejected and changes nothing", async () => {
  const cards = [buildCard("card-1")];
  const store = createInstallmentStore();
  const useCases = createCreditCardInstallmentUseCases({ creditCards: createCardsStub(cards), installments: store.repository });
  const created = await useCases.registerInstallmentPurchase("owner-1", "card-1", input, TODAY);
  cards[0] = buildCard("card-1", "owner-1", false);
  await assert.rejects(() => useCases.updateInstallmentPurchase("owner-1", created.id, { ...input, description: "Otro" }, TODAY), {
    message: "La tarjeta de crédito debe estar activa para registrar compras a cuotas.",
  });
  assert.equal(store.rows[0]!.description, "Televisor");
});

test("delete removes a purchase without in-app payments, including paid-before-tracking ones", async () => {
  const { useCases, rows } = setup();
  const created = await useCases.registerInstallmentPurchase("owner-1", "card-1", { ...input, installmentsPaidBefore: 1 }, TODAY);
  await useCases.deleteInstallmentPurchase("owner-1", created.id);
  assert.equal(rows.length, 0);
});

test("a purchase with an installment paid in the app is locked: 409 and the stored purchase is unchanged", async () => {
  const { useCases, rows } = setup();
  const created = await useCases.registerInstallmentPurchase("owner-1", "card-1", input, TODAY);
  rows[0]!.installments[0]!.paidAt = "2027-01-10";
  const snapshot = structuredClone(rows[0]);

  const message = "La compra ya tiene cuotas pagadas en la app; no se puede editar ni borrar.";
  await assert.rejects(() => useCases.updateInstallmentPurchase("owner-1", created.id, { ...input, description: "Otro" }, TODAY), (error: unknown) => {
    assert.ok(error instanceof InstallmentPurchaseLockedError);
    assert.equal(error.statusCode, 409);
    assert.equal(error.message, message);
    return true;
  });
  await assert.rejects(() => useCases.deleteInstallmentPurchase("owner-1", created.id), { message });
  assert.deepEqual(rows[0], snapshot);
});
