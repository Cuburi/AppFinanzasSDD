import { Prisma, type PrismaClient } from "../../../../lib/prisma-client.js";
import { runFundingTransaction } from "../../../monthly-cycle/infrastructure/prisma/monthly-cycle-funding-transaction.js";
import type { PrismaClientLike } from "../../../monthly-cycle/infrastructure/prisma/monthly-cycle-prisma-adapters.js";
import type { CardPurchaseSplitOperations } from "../../../monthly-cycle/workflows/card-purchase-split-service.js";
import type { FundingOperations } from "../../../monthly-cycle/workflows/funding-service.js";
import { DomainError, SemanticError } from "../../../monthly-cycle/shared/service-errors.js";
import type { InstallmentPaymentTransaction, InstallmentPaymentUnitOfWork } from "../../application/ports/installment-payment.port.js";
import { InstallmentFundingError, InstallmentPaymentConflictError } from "../../application/use-cases/credit-card-installment-payment-use-cases.js";
import { includeInstallments, lockPurchase, mapPurchase } from "./credit-card-installment-prisma-repository.js";
import { listPendingSplitsInPeriod } from "./credit-card-purchase-split-prisma-adapter.js";
import { listStatementPurchases, lockStatement } from "./credit-card-statement-prisma-repository.js";

import { businessDateFromPrisma, businessDateToPrisma } from "../../../../shared/business-date.js";

type TransactionClient = Prisma.TransactionClient;

const toDecimal = (amount: number) => new Prisma.Decimal(amount.toFixed(2));

/**
 * Locks the purchases first and then the installments, always in id order, so item payments, pay-offs and purchase
 * edits (which lock the purchase row) cannot deadlock or double-pay an installment.
 */
const lockInstallmentRows = async (tx: TransactionClient, ownerId: string, installmentIds: string[]) => {
  const purchases = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT p."id" FROM "CreditCardInstallmentPurchase" p
    JOIN "CreditCard" c ON c."id" = p."creditCardId"
    WHERE c."ownerId" = ${ownerId}
      AND p."id" IN (SELECT i."purchaseId" FROM "CreditCardInstallment" i WHERE i."id" IN (${Prisma.join(installmentIds)}))
    ORDER BY p."id"
    FOR UPDATE OF p`;
  if (purchases.length === 0) return [];
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT i."id" FROM "CreditCardInstallment" i
    WHERE i."id" IN (${Prisma.join(installmentIds)}) AND i."purchaseId" IN (${Prisma.join(purchases.map((purchase) => purchase.id))})
    ORDER BY i."id"
    FOR UPDATE OF i`;
  return rows.map((row) => row.id);
};

const toPayable = (record: {
  id: string;
  purchaseId: string;
  number: number;
  amount: Prisma.Decimal;
  cutoffDate: Date;
  paidBeforeTracking: boolean;
  paidAt: Date | null;
  purchase: { description: string; installmentCount: number; creditCardId: string; creditCard: { name: string } };
}) => ({
  id: record.id,
  purchaseId: record.purchaseId,
  description: record.purchase.description,
  number: record.number,
  installmentCount: record.purchase.installmentCount,
  amount: Number(record.amount.toString()),
  cutoffDate: businessDateFromPrisma(record.cutoffDate),
  paid: record.paidBeforeTracking || record.paidAt !== null,
  creditCardId: record.purchase.creditCardId,
  cardName: record.purchase.creditCard.name,
});

const createTransaction = (tx: TransactionClient, funding: FundingOperations, splits: CardPurchaseSplitOperations): InstallmentPaymentTransaction => ({
  lockStatement: (ownerId, statementId) => lockStatement(tx, ownerId, statementId),

  listStatementPurchases: (creditCardId, periodStart, periodEnd) => listStatementPurchases(tx, creditCardId, periodStart, periodEnd),

  async lockInstallments(ownerId, installmentIds) {
    if (installmentIds.length === 0) return [];
    const lockedIds = await lockInstallmentRows(tx, ownerId, installmentIds);
    if (lockedIds.length === 0) return [];
    // Read after locking so a payment committed by a concurrent request is seen.
    const records = await tx.creditCardInstallment.findMany({
      where: { id: { in: lockedIds } },
      include: { purchase: { select: { description: true, installmentCount: true, creditCardId: true, creditCard: { select: { name: true } } } } },
    });
    return records.map(toPayable);
  },

  async lockStatementInstallments(ownerId, creditCardId, cutoffDate) {
    const cutoff = businessDateToPrisma(cutoffDate);
    const purchases = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT p."id" FROM "CreditCardInstallmentPurchase" p
      JOIN "CreditCard" c ON c."id" = p."creditCardId"
      WHERE c."ownerId" = ${ownerId} AND p."creditCardId" = ${creditCardId}
        AND p."id" IN (SELECT i."purchaseId" FROM "CreditCardInstallment" i WHERE i."cutoffDate" = ${cutoff})
      ORDER BY p."id"
      FOR UPDATE OF p`;
    if (purchases.length === 0) return [];
    const purchaseIds = purchases.map((purchase) => purchase.id);
    await tx.$queryRaw`
      SELECT i."id" FROM "CreditCardInstallment" i
      WHERE i."cutoffDate" = ${cutoff} AND i."purchaseId" IN (${Prisma.join(purchaseIds)})
      ORDER BY i."id"
      FOR UPDATE OF i`;
    // Read after locking so a payment committed by a concurrent request is seen.
    const records = await tx.creditCardInstallment.findMany({
      where: { cutoffDate: cutoff, purchaseId: { in: purchaseIds } },
      include: { purchase: { select: { description: true, installmentCount: true, creditCardId: true, creditCard: { select: { name: true } } } } },
    });
    return records.map(toPayable);
  },

  async lockInstallmentPurchase(ownerId, purchaseId) {
    const locked = await lockPurchase(tx, ownerId, purchaseId);
    if (!locked) return null;
    await tx.$queryRaw`SELECT i."id" FROM "CreditCardInstallment" i WHERE i."purchaseId" = ${purchaseId} ORDER BY i."id" FOR UPDATE OF i`;
    const purchase = mapPurchase(await tx.creditCardInstallmentPurchase.findUniqueOrThrow({ where: { id: purchaseId }, include: includeInstallments }));
    const card = await tx.creditCard.findUniqueOrThrow({ where: { id: purchase.creditCardId }, select: { name: true } });
    return { purchase, cardName: card.name };
  },

  listPendingSplits: (creditCardId, periodStart, periodEnd) => listPendingSplitsInPeriod(tx, creditCardId, periodStart, periodEnd),

  async resolveSplit({ splitId, source, paidAt }) {
    if (source.type === "EXTERNAL") await splits.resolveExternal({ splitId, paidAt });
    else await splits.resolveFromPocket({ splitId, pocketId: source.pocketId, paidAt });
  },

  async fund(request) {
    return (await funding.fund(request)).movementId;
  },

  async markInstallmentsPaid(marks) {
    for (const mark of marks) {
      // Guarded write: an installment that was paid meanwhile is never paid twice.
      const result = await tx.creditCardInstallment.updateMany({
        where: { id: mark.installmentId, paidBeforeTracking: false, paidAt: null },
        data: { paidAt: businessDateToPrisma(mark.paidAt), paymentSource: mark.source, movementId: mark.movementId },
      });
      if (result.count !== 1) throw new InstallmentPaymentConflictError("La cuota seleccionada ya está pagada.");
    }
  },

  async addPurchasesPayment(statementId, payment) {
    await tx.creditCardStatementPayment.create({
      data: {
        statementId,
        amount: toDecimal(payment.amount),
        paidAt: businessDateToPrisma(payment.paidAt),
        notes: null,
        purchases: { create: payment.movementIds.map((movementId) => ({ movementId })) },
      },
    });
  },
});

/** Rules of the funding module keep their status and message; a retry-exhausted conflict stays unexpected (retryable). */
const translateFundingError = (error: unknown) => {
  if (error instanceof DomainError && !(error instanceof SemanticError && error.code === "CONCURRENT_MODIFICATION")) {
    return new InstallmentFundingError(error.statusCode, error.message);
  }
  return error;
};

/**
 * One serializable transaction for the funding movement (monthly-cycle rules) and the credit-card marks, so a failure
 * in the middle rolls back everything. Reusing the monthly-cycle transaction entry keeps its retry on serialization conflicts.
 */
export const createInstallmentPaymentPrismaUnitOfWork = (db: PrismaClient): InstallmentPaymentUnitOfWork => ({
  async run(work) {
    try {
      return await runFundingTransaction(db as unknown as PrismaClientLike, (tx, funding, splits) => work(createTransaction(tx as unknown as TransactionClient, funding, splits)));
    } catch (error) {
      throw translateFundingError(error);
    }
  },
});
