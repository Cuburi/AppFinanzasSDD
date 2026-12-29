import { createFundingOperations, type FundingOperations } from "../../workflows/funding-service.js";
import type { MonthlyCycleDb } from "../../shared/service-types.js";
import { createMonthlyCyclePrismaAdapters, runSerializableTransaction, type PrismaClientLike } from "./monthly-cycle-prisma-adapters.js";

/**
 * Opens one serializable database transaction and hands the caller both the transaction client and the monthly-cycle
 * funding operations bound to it. Anything the caller writes through `tx` commits or rolls back together with the
 * funding movements, so a payment in another module and its movement are never half-done.
 * This is the documented adapter-boundary entry other modules' infrastructure uses; it adds no rules of its own.
 */
export const runFundingTransaction = <T>(db: PrismaClientLike, work: (tx: MonthlyCycleDb, funding: FundingOperations) => Promise<T>): Promise<T> =>
  runSerializableTransaction(db, (tx) => work(tx, createFundingOperations(createMonthlyCyclePrismaAdapters(tx))));
