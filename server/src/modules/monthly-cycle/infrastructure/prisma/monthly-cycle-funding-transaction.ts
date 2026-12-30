import { createCardPurchaseSplitOperations, type CardPurchaseSplitOperations } from "../../workflows/card-purchase-split-service.js";
import { createFundingOperations, type FundingOperations } from "../../workflows/funding-service.js";
import type { MonthlyCycleDb } from "../../shared/service-types.js";
import { createMonthlyCyclePrismaAdapters, runSerializableTransaction, type PrismaClientLike } from "./monthly-cycle-prisma-adapters.js";

/**
 * Opens one serializable database transaction and hands the caller both the transaction client and the monthly-cycle
 * funding operations bound to it. Anything the caller writes through `tx` commits or rolls back together with the
 * funding movements, so a payment in another module and its movement are never half-done.
 * `splits` resolves the pending next-month part of a split card purchase from a pocket or as external (statement payments).
 * This is the documented adapter-boundary entry other modules' infrastructure uses; it adds no rules of its own.
 */
export const runFundingTransaction = <T>(db: PrismaClientLike, work: (tx: MonthlyCycleDb, funding: FundingOperations, splits: CardPurchaseSplitOperations) => Promise<T>): Promise<T> =>
  runSerializableTransaction(db, (tx) => {
    const ports = createMonthlyCyclePrismaAdapters(tx);
    return work(tx, createFundingOperations(ports), createCardPurchaseSplitOperations(ports));
  });
