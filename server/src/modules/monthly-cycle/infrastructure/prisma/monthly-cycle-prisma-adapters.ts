import { MonthStatus, MovementType, PaymentMethod, Prisma } from "../../../../lib/prisma-client.js";
import type { CardPurchaseSplitData, MonthlyCyclePorts } from "../../application/ports/monthly-cycle-ports.js";
import { decimal, roundMoney } from "../../shared/money.js";
import type { MonthlyCycleMoney } from "../../shared/money.js";
import { DomainError, SemanticError } from "../../shared/service-errors.js";
import { cardPurchaseSplitInclude, lockedCardPurchaseSplitInclude, monthInclude, pendingCardPurchaseSplitInclude, templateInclude, type MonthRecord, type MonthlyCycleDb } from "../../shared/service-types.js";
import type { TemplateInput } from "../../dto/index.js";

import { businessDateToPrisma } from "../../../../shared/business-date.js";

export type MonthlyCyclePrismaPortSet = Omit<MonthlyCyclePorts, "transactionRunner">;

/**
 * An ACTIVE month also carries the parts of last month's split card purchases that are still pending (S6): its Disponible
 * deducts them and it cannot be closed until they are resolved. Other months, and months without pending parts, are returned as stored.
 */
const withPendingSplits = async (db: MonthlyCycleDb, month: MonthRecord): Promise<MonthRecord> => {
  if (month.status !== MonthStatus.ACTIVE) return month;
  const previous = month.month === 1 ? { year: month.year - 1, month: 12 } : { year: month.year, month: month.month - 1 };
  const pending = await db.cardPurchaseSplit.findMany({
    where: { status: "PENDING", movement: { month: previous } },
    include: pendingCardPurchaseSplitInclude,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  return pending.length > 0 ? { ...month, pendingCardPurchaseSplits: pending } : month;
};

const readMonthById = async (db: MonthlyCycleDb, monthId: string): Promise<MonthRecord> => {
  const month = await db.month.findUnique({ where: { id: monthId }, include: monthInclude });

  if (!month) {
    throw new SemanticError("NOT_FOUND", 404, "No se encontró el mes.");
  }

  return withPendingSplits(db, month as MonthRecord);
};

const ensurePocketIsActive = async (db: MonthlyCycleDb, pocketId: string, label: string, strict = false) => {
  const pocket = await db.savingsPocket.findUnique({
    where: { id: pocketId },
    select: { id: true, active: true },
  });

  if (!pocket || !pocket.active) {
    if (strict) throw new SemanticError("NOT_FOUND", 404, `No se encontró ${label}.`);
    throw new DomainError(400, `${label}: debe existir y tener estado activo.`);
  }
};

const ensureCreditCardIsActive = async (db: MonthlyCycleDb, ownerId: string, creditCardId: string) => {
  const creditCard = await db.creditCard.findFirst({
    where: { id: creditCardId, ownerId, active: true },
    select: { id: true },
  });

  if (!creditCard) {
    throw new DomainError(400, "La tarjeta de crédito debe existir, pertenecer al usuario actual y estar activa.");
  }
};

const toPrismaDecimal = (value: MonthlyCycleMoney) => new Prisma.Decimal(value.toString());

const toPrismaSplit = (split: CardPurchaseSplitData) => ({
  nextMonthAmount: toPrismaDecimal(split.nextMonthAmount),
  nextTemplateSubcategoryId: split.nextTemplateSubcategoryId,
  ...(split.resolved ? { status: split.resolved.status, resolutionMovementId: split.resolved.resolutionMovementId, resolvedAt: split.resolved.resolvedAt } : {}),
});

export const createMonthlyCyclePrismaAdapters = (db: MonthlyCycleDb): MonthlyCyclePrismaPortSet => ({
  months: {
    async findActive() {
      const month = await db.month.findFirst({
        where: { status: MonthStatus.ACTIVE },
        orderBy: { openedAt: "desc" },
        include: monthInclude,
      });

      return month ? withPendingSplits(db, month as MonthRecord) : null;
    },
    async findLatestClosed() {
      return await db.month.findFirst({ where: { status: MonthStatus.CLOSED }, orderBy: [{ year: "desc" }, { month: "desc" }], include: monthInclude }) as MonthRecord | null;
    },
    async findOpeningRecipient(sourceMonthId) {
      return await db.month.findFirst({ where: { openingSourceMonthId: sourceMonthId }, include: monthInclude }) as MonthRecord | null;
    },
    async findActiveSummary(status) {
      return (await db.month.findFirst({
        where: { status },
        select: { id: true, year: true, month: true },
      })) as { id: string; year: number; month: number } | null;
    },
    findById(monthId) {
      return readMonthById(db, monthId);
    },
    async lockForMutation(monthId) {
      await db.$queryRaw(Prisma.sql`SELECT "id" FROM "Month" WHERE "id" = ${monthId} FOR UPDATE`);
      return readMonthById(db, monthId);
    },
    async findByYearMonth(year, month) {
      return (await db.month.findUnique({
        where: { year_month: { year, month } },
        select: { id: true },
      })) as { id: string } | null;
    },
    async findPriorClosedBefore(year, month) {
      const priorClosedMonth = await db.month.findFirst({
        where: {
          status: MonthStatus.CLOSED,
          OR: [{ year: { lt: year } }, { year, month: { lt: month } }],
        },
        orderBy: [{ year: "desc" }, { month: "desc" }],
        include: monthInclude,
      });

      return priorClosedMonth && "categories" in priorClosedMonth ? (priorClosedMonth as MonthRecord) : null;
    },
    async createFromTemplate(input) {
      return withPendingSplits(db, await db.month.create({
        data: {
          year: input.year,
          month: input.month,
          status: input.status,
          ...(input.openingBalance ? { openingBalance: toPrismaDecimal(input.openingBalance) } : {}),
          ...(input.openingSourceMonthId ? { openingSourceMonthId: input.openingSourceMonthId } : {}),
          categories: {
            create: input.template.map((category, categoryIndex) => ({
              name: category.name,
              sortOrder: categoryIndex,
              templateCategoryId: category.id,
              subcategories: {
                create: category.subcategories.map((subcategory, subcategoryIndex) => ({
                  name: subcategory.name,
                  plannedAmount: toPrismaDecimal(subcategory.plannedAmount),
                  defaultPocketId: subcategory.defaultPocketId,
                  templateSubcategoryId: subcategory.id,
                  sortOrder: subcategoryIndex,
                })),
              },
            })),
          },
        },
        include: monthInclude,
      }));
    },
    close(monthId, allocation) {
      return db.month.update({
        where: { id: monthId },
        data: {
          status: MonthStatus.CLOSED, closedAt: new Date(),
          ...(allocation ? {
            closureCarryAmount: toPrismaDecimal(decimal(allocation.carryAmount)),
            closureExcludedAmount: toPrismaDecimal(decimal(allocation.excludedAmount)),
            closureShortfallAmount: toPrismaDecimal(decimal(allocation.shortfallAmount ?? 0)),
          } : {}),
        },
        include: monthInclude,
      });
    },
  },
  templates: {
    readCategories() {
      return db.templateCategory.findMany({ orderBy: { sortOrder: "asc" }, include: templateInclude });
    },
    async replaceCategories(input: TemplateInput) {
      const existing = await db.templateCategory.findMany({ include: templateInclude });
      const knownCategories = new Map(existing.map((category) => [category.id, category]));
      const subcategoryParents = new Map(existing.flatMap((category) => category.subcategories.map((subcategory) => [subcategory.id, category.id] as const)));
      const retainedCategories = new Set<string>();
      const retainedSubcategories = new Set<string>();

      // Validate the complete identity graph before mutating anything. Names are not identities.
      for (const category of input.categories) {
        if (category.id !== undefined) {
          if (!knownCategories.has(category.id) || retainedCategories.has(category.id)) {
            throw new DomainError(400, "El identificador de la categoría de la plantilla debe ser conocido y único.");
          }
          retainedCategories.add(category.id);
        }
        for (const subcategory of category.subcategories) {
          if (subcategory.id === undefined) continue;
          if (!subcategoryParents.has(subcategory.id) || retainedSubcategories.has(subcategory.id) || subcategoryParents.get(subcategory.id) !== category.id) {
            throw new DomainError(400, "El identificador de la subcategoría de la plantilla debe ser conocido, único y pertenecer a su categoría.");
          }
          retainedSubcategories.add(subcategory.id);
        }
      }

      for (const [categoryIndex, category] of input.categories.entries()) {
        const data = { name: category.name, sortOrder: categoryIndex };
        let categoryId = category.id;
        if (categoryId !== undefined) {
          await db.templateCategory.update({ where: { id: categoryId }, data });
        } else {
          const created = await db.templateCategory.create({ data: { ...data, subcategories: { create: [] } } });
          categoryId = created.id;
          retainedCategories.add(categoryId);
        }
        for (const [subcategoryIndex, subcategory] of category.subcategories.entries()) {
          const subcategoryData = {
            name: subcategory.name,
            plannedAmount: toPrismaDecimal(decimal(subcategory.plannedAmount)),
            defaultPocketId: subcategory.defaultPocketId ?? null,
            sortOrder: subcategoryIndex,
          };
          if (subcategory.id !== undefined) {
            await db.templateSubcategory.update({ where: { id: subcategory.id }, data: subcategoryData });
          } else {
            await db.templateSubcategory.create({ data: { ...subcategoryData, categoryId } });
          }
        }
        const removedIds = (knownCategories.get(categoryId)?.subcategories ?? [])
          .filter((subcategory) => !retainedSubcategories.has(subcategory.id)).map((subcategory) => subcategory.id);
        if (removedIds.length > 0) {
          await db.templateSubcategory.deleteMany({ where: { categoryId, id: { in: removedIds } } });
        }
      }
      await db.templateCategory.deleteMany({ where: { id: { notIn: [...retainedCategories] } } });
    },
  },
  movements: {
    async activeTemplateSubcategoryExists(templateSubcategoryId) {
      return (await db.templateSubcategory.findFirst({ where: { id: templateSubcategoryId, active: true }, select: { id: true } })) !== null;
    },
    findById(movementId) {
      return db.movement.findUnique({ where: { id: movementId }, include: cardPurchaseSplitInclude });
    },
    async findPaymentLinks(movementId) {
      const [statementLink, fundedInstallments, resolvedSplits] = await Promise.all([
        db.creditCardStatementPaymentPurchase.count({ where: { movementId } }),
        db.creditCardInstallment.count({ where: { movementId } }),
        db.cardPurchaseSplit.count({ where: { resolutionMovementId: movementId } }),
      ]);
      return { paidInCardStatement: statementLink > 0, fundedCardInstallments: fundedInstallments > 0, resolvesCardPurchaseSplit: resolvedSplits > 0 };
    },
    async cardStatementHasPayments({ creditCardId, occurredAt }) {
      const rows = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT s."id" FROM "CreditCardStatement" s
        WHERE s."creditCardId" = ${creditCardId} AND ${occurredAt}::date BETWEEN s."periodStart" AND s."periodEnd"
          AND EXISTS (SELECT 1 FROM "CreditCardStatementPayment" p WHERE p."statementId" = s."id")
        LIMIT 1`);
      return rows.length > 0;
    },
    async lockCardPurchaseSplit(splitId) {
      const locked = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT "id" FROM "CardPurchaseSplit" WHERE "id" = ${splitId} FOR UPDATE`);
      if (locked.length === 0) return null;
      // Read after locking so a resolution committed by a concurrent request is seen.
      return db.cardPurchaseSplit.findUnique({ where: { id: splitId }, include: lockedCardPurchaseSplitInclude });
    },
    async resolveCardPurchaseSplit({ splitId, status, resolutionMovementId, resolvedAt }) {
      const result = await db.cardPurchaseSplit.updateMany({ where: { id: splitId, status: "PENDING" }, data: { status, resolutionMovementId, resolvedAt } });
      if (result.count !== 1) throw new DomainError(409, "La parte del mes siguiente ya se resolvió.");
    },
    async create(args: {
      id?: string;
      type: MovementType;
      amount: MonthlyCycleMoney;
      description?: string | null;
      occurredAt?: Date;
      paymentMethod?: PaymentMethod | null;
      monthId?: string | null;
      sourceSubcategoryId?: string | null;
      targetSubcategoryId?: string | null;
      sourcePocketId?: string | null;
      targetPocketId?: string | null;
      externalSourceLabel?: string | null;
      creditCardId?: string | null;
      cardPurchaseSplit?: CardPurchaseSplitData;
    }) {
      const { cardPurchaseSplit, ...movement } = args;
      await db.movement.create({
        data: {
          ...movement,
          amount: toPrismaDecimal(args.amount),
          sourceSubcategoryId: args.sourceSubcategoryId ?? null,
          ...(cardPurchaseSplit ? { cardPurchaseSplit: { create: toPrismaSplit(cardPurchaseSplit) } } : {}),
        },
      });
    },
    async updateExpense(input) {
      await db.movement.update({
        where: { id: input.expenseId },
        data: {
          amount: toPrismaDecimal(input.amount),
          description: input.description,
          occurredAt: input.occurredAt,
          paymentMethod: input.paymentMethod,
          sourceSubcategoryId: input.sourceSubcategoryId,
          creditCardId: input.creditCardId,
          ...(input.cardPurchaseSplit === undefined
            ? {}
            : { cardPurchaseSplit: input.cardPurchaseSplit === null ? { delete: true as const } : { upsert: { create: toPrismaSplit(input.cardPurchaseSplit), update: toPrismaSplit(input.cardPurchaseSplit) } } }),
        },
      });
    },
    async delete(movementId) {
      await db.movement.delete({ where: { id: movementId } });
    },
    findExpenseHistory(input) {
      return db.movement.findMany({
        where: {
          monthId: input.monthId,
          type: MovementType.EXPENSE,
          ...(input.paymentMethod ? { paymentMethod: input.paymentMethod } : {}),
          ...(input.classification === "UNCATEGORIZED" ? { sourceSubcategoryId: null } : input.subcategoryId ? { sourceSubcategoryId: input.subcategoryId } : {}),
          ...(input.creditCardId ? { creditCardId: input.creditCardId } : {}),
          ...(input.from || input.to
            ? {
                occurredAt: {
                  ...(input.from ? { gte: businessDateToPrisma(input.from) } : {}),
                  ...(input.to ? { lte: businessDateToPrisma(input.to) } : {}),
                },
              }
            : {}),
        },
        orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
        include: cardPurchaseSplitInclude,
      });
    },
    async findCashLedgerEvents(monthId) {
      const movements = await db.movement.findMany({
        where: { monthId, type: { in: [MovementType.CASH_WITHDRAWAL, MovementType.CASH_CARRYOVER_IN, MovementType.EXPENSE] } },
        orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }],
      });

      return movements.filter(
        (movement) =>
          movement.type === MovementType.CASH_WITHDRAWAL || movement.type === MovementType.CASH_CARRYOVER_IN || movement.paymentMethod === PaymentMethod.CASH,
      );
    },
  },
  incomes: {
    findById(incomeId) {
      return db.monthlyIncome.findUnique({ where: { id: incomeId } });
    },
    async create(input) {
      await db.monthlyIncome.create({ data: { ...input, amount: toPrismaDecimal(input.amount) } });
    },
    async update(input) {
      const { incomeId, amount, ...data } = input;
      await db.monthlyIncome.update({ where: { id: incomeId }, data: { ...data, ...(amount ? { amount: toPrismaDecimal(amount) } : {}) } });
    },
    async delete(incomeId) {
      await db.monthlyIncome.delete({ where: { id: incomeId } });
    },
  },
  ledger: {
    read(monthId) {
      return readMonthById(db, monthId);
    },
  },
  structure: {
    createMonthCategory(input) {
      return db.monthCategory.create({ data: { monthId: input.monthId, name: input.name, sortOrder: input.sortOrder, templateCategoryId: input.templateCategoryId } });
    },
    async updateMonthCategory(input) {
      await db.monthCategory.update({ where: { id: input.categoryId }, data: { name: input.name } });
    },
    async linkMonthCategory(categoryId, templateCategoryId) {
      await db.monthCategory.update({ where: { id: categoryId }, data: { templateCategoryId } });
    },
    async deleteMonthCategory(categoryId) {
      await db.monthCategory.delete({ where: { id: categoryId } });
    },
    createMonthSubcategory(input) {
      return db.monthSubcategory.create({
        data: {
          monthCategoryId: input.categoryId,
          name: input.name,
          plannedAmount: toPrismaDecimal(input.plannedAmount),
          defaultPocketId: input.defaultPocketId,
          templateSubcategoryId: input.templateSubcategoryId,
          sortOrder: input.sortOrder,
        },
      });
    },
    async updateMonthSubcategory(input) {
      await db.monthSubcategory.update({
        where: { id: input.subcategoryId },
        data: {
          name: input.name,
          plannedAmount: toPrismaDecimal(input.plannedAmount),
          ...(input.defaultPocketId !== undefined ? { defaultPocketId: input.defaultPocketId } : {}),
        },
      });
    },
    async linkMonthSubcategory(subcategoryId, templateSubcategoryId) {
      await db.monthSubcategory.update({ where: { id: subcategoryId }, data: { templateSubcategoryId } });
    },
    async deleteMonthSubcategory(subcategoryId) {
      await db.monthSubcategory.delete({ where: { id: subcategoryId } });
    },
    async updateTemplateCategory(input) {
      const repository = db.templateCategory as typeof db.templateCategory & {
        update(args: { where: { id: string }; data: { name: string } }): Promise<unknown>;
      };
      await repository.update({ where: { id: input.categoryId }, data: { name: input.name } });
    },
    async updateTemplateSubcategory(input) {
      const repository = db.templateSubcategory as typeof db.templateSubcategory & {
        update(args: { where: { id: string }; data: { name: string; plannedAmount: Prisma.Decimal; defaultPocketId: string | null } }): Promise<unknown>;
      };
      await repository.update({
        where: { id: input.subcategoryId },
        data: { name: input.name, plannedAmount: toPrismaDecimal(input.plannedAmount), defaultPocketId: input.defaultPocketId },
      });
    },
    createTemplateCategory(input) {
      return db.templateCategory.create({ data: { name: input.name, sortOrder: input.sortOrder, subcategories: { create: [] } } });
    },
    createTemplateSubcategory(input) {
      return db.templateSubcategory.create({
        data: {
          categoryId: input.categoryId,
          name: input.name,
          plannedAmount: toPrismaDecimal(input.plannedAmount),
          defaultPocketId: input.defaultPocketId,
          sortOrder: input.sortOrder,
        },
      });
    },
  },
  pockets: {
    ensurePocketIsActive(pocketId, label) {
      return ensurePocketIsActive(db, pocketId, label);
    },
    ensureStrictDepositTargetPocketIsActive(pocketId) {
      return ensurePocketIsActive(db, pocketId, "Bolsillo de destino", true);
    },
    ensureStrictPocketIsActive(pocketId, label) {
      return ensurePocketIsActive(db, pocketId, label, true);
    },
    async getBalance(pocketId) {
      const movements = await db.movement.findMany({
        where: { OR: [{ targetPocketId: pocketId }, { sourcePocketId: pocketId }] },
      });
      const balance = movements.reduce((total, movement) => {
        const value = Number(movement.amount.toString());
        if (movement.targetPocketId === pocketId) return total + value;
        if (movement.sourcePocketId === pocketId) return total - value;
        return total;
      }, 0);
      return roundMoney(balance);
    },
    async ensureTemplateDefaultPocketsAreActive(input) {
      const defaultPocketIds = new Set(
        input.categories
          .flatMap((category) => category.subcategories)
          .map((subcategory) => subcategory.defaultPocketId)
          .filter((defaultPocketId): defaultPocketId is string => Boolean(defaultPocketId)),
      );

      for (const defaultPocketId of defaultPocketIds) {
        await ensurePocketIsActive(db, defaultPocketId, "Bolsillo predeterminado");
      }
    },
  },
  creditCards: {
    ensureCreditCardIsActive(ownerId, creditCardId) {
      return ensureCreditCardIsActive(db, ownerId, creditCardId);
    },
  },
  depositWriterGate: {
    async isEnabled() {
      const relation = await db.$queryRawUnsafe<Array<{ exists: boolean }>>(
        `SELECT to_regclass(current_schema() || '."MonthlyLedgerBackfillControl"') IS NOT NULL AS "exists"`,
      );
      if (!relation[0]?.exists) return true;

      const control = await db.$queryRawUnsafe<Array<{ writersEnabled: boolean }>>(
        `SELECT "writersEnabled" FROM "MonthlyLedgerBackfillControl" WHERE "id" = 'pocket-deposit-from-available'`,
      );
      return control[0]?.writersEnabled === true;
    },
  },
});

export type PrismaClientLike = {
  $transaction<T>(work: (tx: MonthlyCycleDb) => Promise<T>, options?: unknown): Promise<T>;
};

const SERIALIZABLE_TRANSACTION_OPTIONS = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable } as const;
const MAX_SERIALIZABLE_ATTEMPTS = 3;
type SerializableConflictClassification = "P2034" | "P2010_40001";
type SerializableTransactionEvent = Readonly<{
  attempt: number;
  maxAttempts: number;
  classification: SerializableConflictClassification;
  outcome: "retrying" | "recovered" | "exhausted";
}>;
export type SerializableTransactionEventObserver = (event: SerializableTransactionEvent) => void;

const classifySerializableConflict = (error: unknown): SerializableConflictClassification | null => {
  if (typeof error !== "object" || error === null || !("code" in error)) return null;
  if (error.code === "P2034") return "P2034";
  if (error.code !== "P2010" || !("meta" in error) || typeof error.meta !== "object" || error.meta === null) return null;

  return "code" in error.meta && error.meta.code === "40001" ? "P2010_40001" : null;
};

const observeSerializableTransactionEvent = (observer: SerializableTransactionEventObserver, event: SerializableTransactionEvent) => {
  try {
    observer(event);
  } catch {
    // Observability is best-effort and must not affect transaction outcomes.
  }
};

/** Runs `work` in a serializable transaction, retrying serialization conflicts a bounded number of times. */
export const runSerializableTransaction = async <T>(
  db: PrismaClientLike,
  work: (tx: MonthlyCycleDb) => Promise<T>,
  eventObserver: SerializableTransactionEventObserver = console.warn,
): Promise<T> => {
  let lastRetryClassification: SerializableConflictClassification | null = null;

  for (let attempt = 1; attempt <= MAX_SERIALIZABLE_ATTEMPTS; attempt += 1) {
    try {
      const result = await db.$transaction(work, SERIALIZABLE_TRANSACTION_OPTIONS);
      if (lastRetryClassification) {
        observeSerializableTransactionEvent(
          eventObserver,
          Object.freeze({ attempt, maxAttempts: MAX_SERIALIZABLE_ATTEMPTS, classification: lastRetryClassification, outcome: "recovered" }),
        );
      }
      return result;
    } catch (error) {
      const classification = classifySerializableConflict(error);
      if (!classification) throw error;
      if (attempt === MAX_SERIALIZABLE_ATTEMPTS) {
        observeSerializableTransactionEvent(
          eventObserver,
          Object.freeze({ attempt, maxAttempts: MAX_SERIALIZABLE_ATTEMPTS, classification, outcome: "exhausted" }),
        );
        throw new SemanticError("CONCURRENT_MODIFICATION", 409, "Una modificación simultánea impidió este movimiento del bolsillo.");
      }
      lastRetryClassification = classification;
      observeSerializableTransactionEvent(
        eventObserver,
        Object.freeze({ attempt, maxAttempts: MAX_SERIALIZABLE_ATTEMPTS, classification, outcome: "retrying" }),
      );
    }
  }

  throw new Error("Unreachable serializable transaction retry exhaustion.");
};

export const createMonthlyCyclePrismaTransactionRunner = (
  db: PrismaClientLike,
  eventObserver: SerializableTransactionEventObserver = console.warn,
): MonthlyCyclePorts["transactionRunner"] => ({
  run(work) {
    return db.$transaction((tx) => work(createMonthlyCyclePrismaAdapters(tx)));
  },
  runSerializable(work) {
    return runSerializableTransaction(db, (tx) => work(createMonthlyCyclePrismaAdapters(tx)), eventObserver);
  },
});
