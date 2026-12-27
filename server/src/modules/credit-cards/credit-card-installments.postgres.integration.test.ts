import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { PrismaClient } from "../../lib/prisma-client.js";
import { createCreditCardsModule } from "./credit-cards.module.js";

const prisma = new PrismaClient();
const OWNER = "single-user";

// Locally these tests need a disposable schema; CI uses an ephemeral database.
const assertIsolatedDev = () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.port, "5433");
  assert.equal(url.pathname, "/appfinanzas_dev");
  const schema = url.searchParams.get("schema") ?? "";
  if (process.env.CI === "true" && schema === "public") return;
  assert.match(schema, /^credit_card_installments_t1_[a-z0-9_]+$/);
};
test.after(() => prisma.$disconnect());

test("installment purchases persist, list with progress, and lock once an installment is paid in the app", async () => {
  assertIsolatedDev();
  const cards = createCreditCardsModule(prisma).service;
  const card = await cards.createCreditCard(OWNER, { issuer: "Visa", name: `Fixture ${randomUUID()}`, limit: null, closingDay: 6, dueDay: 20 });
  const today = new Date("2097-07-01T12:00:00.000Z");
  const movementsBefore = await prisma.movement.count();

  const created = await cards.registerInstallmentPurchase(
    OWNER,
    card.id,
    { description: "Televisor", totalAmount: 1_000_000, installmentCount: 3, purchaseDate: "2097-06-20", installmentsPaidBefore: 1 },
    today,
  );
  assert.deepEqual(created.installments.map((i) => [i.number, i.amount, i.cutoffDate, i.paidBeforeTracking]), [
    [1, 333_333, "2097-07-06", true],
    [2, 333_333, "2097-08-06", false],
    [3, 333_334, "2097-09-06", false],
  ]);
  assert.deepEqual({ paid: created.paidCount, remaining: created.remainingAmount }, { paid: 1, remaining: 666_667 });
  assert.equal(await prisma.movement.count(), movementsBefore);

  const updated = await cards.updateInstallmentPurchase(OWNER, created.id, { description: "Nevera", totalAmount: 600_000, installmentCount: 2, purchaseDate: "2097-06-20", installmentsPaidBefore: 0 }, today);
  assert.equal(updated.installments.length, 2);
  assert.equal((await cards.listInstallmentPurchases(OWNER, card.id)).purchases.length, 1);
  await assert.rejects(() => cards.deleteInstallmentPurchase("another-owner", created.id), { message: "No se encontró la compra a cuotas." });

  // An installment paid in the app (T3 will do this through a use case) locks the purchase.
  await prisma.creditCardInstallment.updateMany({ where: { purchaseId: created.id, number: 1 }, data: { paidAt: new Date("2097-07-10T00:00:00.000Z") } });
  const locked = "La compra ya tiene cuotas pagadas en la app; no se puede editar ni borrar.";
  await assert.rejects(() => cards.updateInstallmentPurchase(OWNER, created.id, { description: "X", totalAmount: 600_000, installmentCount: 2, purchaseDate: "2097-06-20", installmentsPaidBefore: 0 }, today), { message: locked });
  await assert.rejects(() => cards.deleteInstallmentPurchase(OWNER, created.id), { message: locked });
  assert.equal((await cards.listInstallmentPurchases(OWNER, card.id)).purchases[0]!.description, "Nevera");
});
