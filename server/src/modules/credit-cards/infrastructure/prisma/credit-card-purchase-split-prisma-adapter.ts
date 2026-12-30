import type { PrismaClient } from "../../../../lib/prisma-client.js";
import type { CreditCardPurchaseSplitPort, PendingPurchaseSplit } from "../../application/ports/credit-card-purchase-split.port.js";

import { businessDateFromPrisma, businessDateToPrisma } from "../../../../shared/business-date.js";

type SplitClient = Pick<PrismaClient, "cardPurchaseSplit">;

/** PENDING split parts of the card expenses dated inside the statement period; `client` may be the database or an open transaction. */
export const listPendingSplitsInPeriod = async (client: SplitClient, creditCardId: string, periodStart: string, periodEnd: string): Promise<PendingPurchaseSplit[]> => {
  const records = await client.cardPurchaseSplit.findMany({
    where: { status: "PENDING", movement: { type: "EXPENSE", creditCardId, occurredAt: { gte: businessDateToPrisma(periodStart), lte: businessDateToPrisma(periodEnd) } } },
    select: { id: true, nextMonthAmount: true, movement: { select: { id: true, description: true, occurredAt: true } } },
    orderBy: [{ movement: { occurredAt: "asc" } }, { id: "asc" }],
  });

  return records.map((record) => ({
    splitId: record.id,
    movementId: record.movement.id,
    description: record.movement.description,
    amount: Number(record.nextMonthAmount.toString()),
    occurredAt: businessDateFromPrisma(record.movement.occurredAt),
  }));
};

export const createCreditCardPurchaseSplitPrismaAdapter = (db: SplitClient): CreditCardPurchaseSplitPort => ({
  listPendingInPeriod: (creditCardId, periodStart, periodEnd) => listPendingSplitsInPeriod(db, creditCardId, periodStart, periodEnd),
});
