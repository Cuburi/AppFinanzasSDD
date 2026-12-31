import { Prisma, type PrismaClient } from "../../../../lib/prisma-client.js";
import type { CreditCardStatementRepository, StoredCreditCardStatement, StoredStatementPurchase } from "../../application/ports/credit-card-statement-repository.port.js";
import { listPendingSplitsInPeriod } from "./credit-card-purchase-split-prisma-adapter.js";

import { businessDateFromPrisma, businessDateToPrisma } from "../../../../shared/business-date.js";

type DecimalLike = { toString(): string };

type StatementRecord = {
  id: string;
  creditCardId: string;
  periodStart: Date;
  periodEnd: Date;
  cutoffDate: Date;
  dueDate: Date;
  amount: DecimalLike;
  includesInstallments: boolean;
  payments: Array<{ id: string; amount: DecimalLike; paidAt: Date; notes: string | null }>;
};

export const includePayments = { payments: { orderBy: [{ paidAt: "asc" as const }, { createdAt: "asc" as const }] } };

const toNumber = (value: DecimalLike) => Number(value.toString());
const toDecimal = (amount: number) => new Prisma.Decimal(amount.toFixed(2));

export const mapStatement = (record: StatementRecord): StoredCreditCardStatement => ({
  id: record.id,
  creditCardId: record.creditCardId,
  periodStart: businessDateFromPrisma(record.periodStart),
  periodEnd: businessDateFromPrisma(record.periodEnd),
  cutoffDate: businessDateFromPrisma(record.cutoffDate),
  dueDate: businessDateFromPrisma(record.dueDate),
  amount: toNumber(record.amount),
  includesInstallments: record.includesInstallments,
  payments: record.payments.map((payment) => ({
    id: payment.id,
    amount: toNumber(payment.amount),
    paidAt: businessDateFromPrisma(payment.paidAt),
    notes: payment.notes,
  })),
});

type TransactionClient = Prisma.TransactionClient;

/** Locks the statement row so concurrent payments and item payments are checked one at a time. */
export const lockStatement = async (tx: TransactionClient, ownerId: string, statementId: string): Promise<StoredCreditCardStatement | null> => {
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT s."id" FROM "CreditCardStatement" s
    JOIN "CreditCard" c ON c."id" = s."creditCardId"
    WHERE s."id" = ${statementId} AND c."ownerId" = ${ownerId}
    FOR UPDATE OF s`;
  if (locked.length === 0) return null;
  return mapStatement(await tx.creditCardStatement.findUniqueOrThrow({ where: { id: statementId }, include: includePayments }));
};

/** Card expenses of the statement period (same window the frozen amount was summed over), oldest first. */
export const listStatementPurchases = async (
  client: Pick<PrismaClient, "movement">,
  creditCardId: string,
  periodStart: string,
  periodEnd: string,
): Promise<StoredStatementPurchase[]> => {
  const records = await client.movement.findMany({
    where: { type: "EXPENSE", creditCardId, occurredAt: { gte: businessDateToPrisma(periodStart), lte: businessDateToPrisma(periodEnd) } },
    orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true, description: true, amount: true, occurredAt: true, _count: { select: { paidStatementPurchases: true } } },
  });
  return records.map((record) => ({
    id: record.id,
    description: record.description,
    amount: toNumber(record.amount),
    occurredAt: businessDateFromPrisma(record.occurredAt),
    paid: record._count.paidStatementPurchases > 0,
  }));
};

const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

export const createCreditCardStatementPrismaRepository = (db: PrismaClient): CreditCardStatementRepository => ({
  async findOrCreate(statement) {
    const key = { creditCardId: statement.creditCardId, cutoffDate: businessDateToPrisma(statement.cutoffDate) };
    const existing = await db.creditCardStatement.findUnique({ where: { creditCardId_cutoffDate: key }, include: includePayments });
    if (existing) return mapStatement(existing);

    try {
      return mapStatement(
        await db.creditCardStatement.create({
          data: {
            ...key,
            periodStart: businessDateToPrisma(statement.periodStart),
            periodEnd: businessDateToPrisma(statement.periodEnd),
            dueDate: businessDateToPrisma(statement.dueDate),
            amount: toDecimal(statement.amount),
            includesInstallments: true,
          },
          include: includePayments,
        }),
      );
    } catch (error) {
      // A concurrent first read stored the same statement: keep that frozen amount.
      if (!isUniqueViolation(error)) throw error;
      return mapStatement(await db.creditCardStatement.findUniqueOrThrow({ where: { creditCardId_cutoffDate: key }, include: includePayments }));
    }
  },

  async findByIdForOwner(ownerId, id) {
    const record = await db.creditCardStatement.findFirst({ where: { id, creditCard: { ownerId } }, include: includePayments });
    return record ? mapStatement(record) : null;
  },

  listPurchases(creditCardId, periodStart, periodEnd) {
    return listStatementPurchases(db, creditCardId, periodStart, periodEnd);
  },

  async listByCard(creditCardId) {
    const records = await db.creditCardStatement.findMany({ where: { creditCardId }, orderBy: { cutoffDate: "desc" }, include: includePayments });
    return records.map(mapStatement);
  },

  async addPayment(ownerId, statementId, payment, guard) {
    return db.$transaction(async (tx) => {
      // Lock the statement so concurrent payments are checked one at a time against the remaining balance.
      const current = await lockStatement(tx, ownerId, statementId);
      if (!current) return null;
      await guard(current, { listPendingSplits: (creditCardId, periodStart, periodEnd) => listPendingSplitsInPeriod(tx, creditCardId, periodStart, periodEnd) });
      await tx.creditCardStatementPayment.create({
        data: { statementId, amount: toDecimal(payment.amount), paidAt: businessDateToPrisma(payment.paidAt), notes: payment.notes },
      });
      return mapStatement(await tx.creditCardStatement.findUniqueOrThrow({ where: { id: statementId }, include: includePayments }));
    });
  },
});
