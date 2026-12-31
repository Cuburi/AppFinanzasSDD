import assert from "node:assert/strict";
import test from "node:test";

import { Prisma } from "../../../../lib/prisma-client.js";
import { createCreditCardPurchaseSplitPrismaAdapter } from "./credit-card-purchase-split-prisma-adapter.js";

test("the purchase split adapter lists the pending parts of card expenses inside the statement period", async () => {
  const queries: unknown[] = [];
  const adapter = createCreditCardPurchaseSplitPrismaAdapter({
    cardPurchaseSplit: {
      async findMany(args: unknown) {
        queries.push(args);
        return [{ id: "sp-1", nextMonthAmount: new Prisma.Decimal("40000.50"), movement: { id: "m-1", description: "TV", occurredAt: new Date("2026-06-01T00:00:00.000Z") } }];
      },
    },
  } as never);

  const pending = await adapter.listPendingInPeriod("card-1", "2026-05-16", "2026-06-15");

  assert.deepEqual(pending, [{ splitId: "sp-1", movementId: "m-1", description: "TV", amount: 40000.5, occurredAt: "2026-06-01" }]);
  assert.deepEqual(queries, [{
    where: { status: "PENDING", movement: { type: "EXPENSE", creditCardId: "card-1", occurredAt: { gte: new Date("2026-05-16T00:00:00.000Z"), lte: new Date("2026-06-15T00:00:00.000Z") } } },
    select: { id: true, nextMonthAmount: true, movement: { select: { id: true, description: true, occurredAt: true } } },
    orderBy: [{ movement: { occurredAt: "asc" } }, { id: "asc" }],
  }]);
});
