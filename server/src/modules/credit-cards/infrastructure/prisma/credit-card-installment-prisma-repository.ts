import { Prisma, type PrismaClient } from "../../../../lib/prisma-client.js";
import type {
  CreditCardInstallmentRepository,
  NewCreditCardInstallmentPurchase,
  StoredCreditCardInstallmentPurchase,
} from "../../application/ports/credit-card-installment-repository.port.js";

import { businessDateFromPrisma, businessDateToPrisma } from "../../../../shared/business-date.js";

type DecimalLike = { toString(): string };

type PurchaseRecord = {
  id: string;
  creditCardId: string;
  description: string;
  totalAmount: DecimalLike;
  installmentCount: number;
  purchaseDate: Date;
  installmentsPaidBefore: number;
  installments: Array<{ id: string; number: number; amount: DecimalLike; cutoffDate: Date; paidBeforeTracking: boolean; paidAt: Date | null }>;
};

type TransactionClient = Prisma.TransactionClient;

const includeInstallments = { installments: { orderBy: { number: "asc" as const } } };

const toNumber = (value: DecimalLike) => Number(value.toString());
const toDecimal = (amount: number) => new Prisma.Decimal(amount.toFixed(2));

const mapPurchase = (record: PurchaseRecord): StoredCreditCardInstallmentPurchase => ({
  id: record.id,
  creditCardId: record.creditCardId,
  description: record.description,
  totalAmount: toNumber(record.totalAmount),
  installmentCount: record.installmentCount,
  purchaseDate: businessDateFromPrisma(record.purchaseDate),
  installmentsPaidBefore: record.installmentsPaidBefore,
  installments: record.installments.map((installment) => ({
    id: installment.id,
    number: installment.number,
    amount: toNumber(installment.amount),
    cutoffDate: businessDateFromPrisma(installment.cutoffDate),
    paidBeforeTracking: installment.paidBeforeTracking,
    paidAt: installment.paidAt ? businessDateFromPrisma(installment.paidAt) : null,
  })),
});

const purchaseData = (purchase: NewCreditCardInstallmentPurchase) => ({
  creditCardId: purchase.creditCardId,
  description: purchase.description,
  totalAmount: toDecimal(purchase.totalAmount),
  installmentCount: purchase.installmentCount,
  purchaseDate: businessDateToPrisma(purchase.purchaseDate),
  installmentsPaidBefore: purchase.installmentsPaidBefore,
});

const installmentRows = (purchase: NewCreditCardInstallmentPurchase) =>
  purchase.installments.map((installment) => ({
    number: installment.number,
    amount: toDecimal(installment.amount),
    cutoffDate: businessDateToPrisma(installment.cutoffDate),
    paidBeforeTracking: installment.paidBeforeTracking,
  }));

/** Locks the purchase row so edits, deletes and (later) payments are checked one at a time. */
const lockPurchase = async (tx: TransactionClient, ownerId: string, id: string) => {
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT p."id" FROM "CreditCardInstallmentPurchase" p
    JOIN "CreditCard" c ON c."id" = p."creditCardId"
    WHERE p."id" = ${id} AND c."ownerId" = ${ownerId}
    FOR UPDATE OF p`;
  if (locked.length === 0) return null;
  return mapPurchase(await tx.creditCardInstallmentPurchase.findUniqueOrThrow({ where: { id }, include: includeInstallments }));
};

export const createCreditCardInstallmentPrismaRepository = (db: PrismaClient): CreditCardInstallmentRepository => ({
  async create(purchase) {
    return mapPurchase(
      await db.creditCardInstallmentPurchase.create({
        data: { ...purchaseData(purchase), installments: { create: installmentRows(purchase) } },
        include: includeInstallments,
      }),
    );
  },

  async listByCard(creditCardId) {
    const records = await db.creditCardInstallmentPurchase.findMany({
      where: { creditCardId },
      orderBy: [{ purchaseDate: "asc" }, { createdAt: "asc" }],
      include: includeInstallments,
    });
    return records.map(mapPurchase);
  },

  async findByIdForOwner(ownerId, id) {
    const record = await db.creditCardInstallmentPurchase.findFirst({ where: { id, creditCard: { ownerId } }, include: includeInstallments });
    return record ? mapPurchase(record) : null;
  },

  async replace(ownerId, id, purchase, guard) {
    return db.$transaction(async (tx) => {
      const current = await lockPurchase(tx, ownerId, id);
      if (!current) return null;
      guard(current);
      await tx.creditCardInstallment.deleteMany({ where: { purchaseId: id } });
      return mapPurchase(
        await tx.creditCardInstallmentPurchase.update({
          where: { id },
          data: { ...purchaseData(purchase), installments: { create: installmentRows(purchase) } },
          include: includeInstallments,
        }),
      );
    });
  },

  async delete(ownerId, id, guard) {
    return db.$transaction(async (tx) => {
      const current = await lockPurchase(tx, ownerId, id);
      if (!current) return false;
      guard(current);
      await tx.creditCardInstallmentPurchase.delete({ where: { id } });
      return true;
    });
  },
});
