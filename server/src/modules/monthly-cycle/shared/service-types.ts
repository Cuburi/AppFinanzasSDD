import type { MonthStatus, MovementType, PaymentMethod } from "../application/monthly-cycle-types.js";
import type { CardPurchaseSplitStatusValue } from "./card-purchase-split.js";
import type { MonthlyCycleMoney } from "./money.js";

/** The deferred part of a split card purchase, as stored. */
export type CardPurchaseSplitRecord = {
  nextMonthAmount: MonthlyCycleMoney;
  nextTemplateSubcategoryId: string | null;
  nextTemplateSubcategory?: { id: string; name: string } | null;
  status: CardPurchaseSplitStatusValue;
};

export const cardPurchaseSplitInclude = { cardPurchaseSplit: { include: { nextTemplateSubcategory: { select: { id: true, name: true } } } } };

export const templateInclude = {
  subcategories: {
    orderBy: { sortOrder: "asc" as const },
  },
};

export const monthInclude = {
  categories: {
    orderBy: { sortOrder: "asc" as const },
    include: {
      subcategories: {
        orderBy: { sortOrder: "asc" as const },
      },
    },
  },
  movements: {
    orderBy: [{ occurredAt: "asc" as const }, { createdAt: "asc" as const }],
    include: cardPurchaseSplitInclude,
  },
  incomes: {
    orderBy: [{ receivedAt: "asc" as const }, { createdAt: "asc" as const }],
  },
};

export type TemplateCategoryRecord = {
  id: string;
  name: string;
  sortOrder: number;
  subcategories: Array<{
    id: string;
    name: string;
    plannedAmount: MonthlyCycleMoney;
    defaultPocketId: string | null;
    active: boolean;
    sortOrder: number;
  }>;
};

export type MonthRecord = {
  id: string;
  year: number;
  month: number;
  status: MonthStatus;
  openedAt: Date;
  closedAt: Date | null;
  openingBalance?: MonthlyCycleMoney;
  openingSourceMonthId?: string | null;
  closureCarryAmount?: MonthlyCycleMoney | null;
  closureExcludedAmount?: MonthlyCycleMoney | null;
  closureShortfallAmount?: MonthlyCycleMoney | null;
  incomes?: Array<{
    id: string;
    monthId: string;
    sourceName: string;
    amount: MonthlyCycleMoney;
    receivedAt: Date;
    notes: string | null;
    createdAt: Date;
    updatedAt: Date;
  }>;
  categories: Array<{
    id: string;
    name: string;
    sortOrder: number;
    templateCategoryId: string | null;
    subcategories: Array<{
      id: string;
      name: string;
      plannedAmount: MonthlyCycleMoney;
      defaultPocketId: string | null;
      templateSubcategoryId: string | null;
      sortOrder: number;
    }>;
  }>;
  movements: Array<{
    id?: string;
    type: MovementType;
    amount: MonthlyCycleMoney;
    monthId?: string | null;
    occurredAt?: Date;
    createdAt?: Date;
    description?: string | null;
    paymentMethod?: PaymentMethod | null;
    sourceSubcategoryId: string | null;
    targetSubcategoryId: string | null;
    sourcePocketId: string | null;
    targetPocketId: string | null;
    creditCardId?: string | null;
    cardPurchaseSplit?: CardPurchaseSplitRecord | null;
  }>;
};

export type MonthlyIncomeRecord = NonNullable<MonthRecord["incomes"]>[number];

export type MonthlyCycleDb = {
  $transaction<T>(callback: (tx: MonthlyCycleDb) => Promise<T>): Promise<T>;
  $queryRaw<T>(query: unknown): Promise<T>;
  $queryRawUnsafe<T>(query: string): Promise<T>;
  templateCategory: {
    findMany(args: { orderBy?: { sortOrder: "asc" }; include: typeof templateInclude }): Promise<TemplateCategoryRecord[]>;
    deleteMany(args?: { where?: { id?: { notIn?: string[] } } }): Promise<unknown>;
    create(args: {
      data: {
        name: string;
        sortOrder: number;
        subcategories: {
          create: Array<{
            name: string;
            plannedAmount: MonthlyCycleMoney;
            defaultPocketId: string | null;
            sortOrder: number;
          }>;
        };
      };
    }): Promise<{ id: string }>;
    update(args: { where: { id: string }; data: { name: string; sortOrder: number } }): Promise<unknown>;
  };
  templateSubcategory: {
    findFirst(args: { where: { id: string; active: true }; select: { id: true } }): Promise<{ id: string } | null>;
    create(args: {
      data: {
        categoryId: string;
        name: string;
        plannedAmount: MonthlyCycleMoney;
        defaultPocketId: string | null;
        sortOrder: number;
      };
    }): Promise<{ id: string }>;
    update(args: {
      where: { id: string };
      data: { name: string; plannedAmount: MonthlyCycleMoney; defaultPocketId: string | null; sortOrder: number };
    }): Promise<unknown>;
    deleteMany(args: { where: { categoryId: string; id: { in: string[] } } }): Promise<unknown>;
  };
  month: {
    findFirst(args: unknown): Promise<MonthRecord | { id: string; year: number; month: number } | null>;
    findUnique(args: unknown): Promise<unknown>;
    create(args: {
      data: {
        year: number;
        month: number;
        status: MonthStatus;
        openingBalance?: MonthlyCycleMoney;
        openingSourceMonthId?: string | null;
        categories: {
          create: Array<{
            name: string;
            sortOrder: number;
            templateCategoryId: string;
            subcategories: {
              create: Array<{
                name: string;
                plannedAmount: MonthlyCycleMoney;
                defaultPocketId: string | null;
                templateSubcategoryId: string;
                sortOrder: number;
              }>;
            };
            movements?: { create: Array<{ type: MovementType; amount: MonthlyCycleMoney; description?: string | null; occurredAt?: Date }> };
          }>;
        };
      };
      include: typeof monthInclude;
    }): Promise<MonthRecord>;
    update(args: {
      where: { id: string };
      data: { status: MonthStatus; closedAt: Date; closureCarryAmount?: MonthlyCycleMoney; closureExcludedAmount?: MonthlyCycleMoney; closureShortfallAmount?: MonthlyCycleMoney };
      include: typeof monthInclude;
    }): Promise<MonthRecord>;
  };
  movement: {
    findUnique(args: { where: { id: string }; include?: typeof cardPurchaseSplitInclude }): Promise<MonthRecord["movements"][number] | null>;
    findMany(args: unknown): Promise<
      Array<{
        id?: string;
        type: MovementType;
        amount: MonthlyCycleMoney;
        occurredAt?: Date;
        createdAt?: Date;
        description?: string | null;
        paymentMethod?: PaymentMethod | null;
        monthId?: string | null;
        sourceSubcategoryId: string | null;
        targetSubcategoryId: string | null;
        sourcePocketId: string | null;
        targetPocketId: string | null;
        creditCardId?: string | null;
        cardPurchaseSplit?: CardPurchaseSplitRecord | null;
      }>
    >;
    create(args: {
      data: {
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
        cardPurchaseSplit?: { create: { nextMonthAmount: MonthlyCycleMoney; nextTemplateSubcategoryId: string } };
      };
    }): Promise<unknown>;
    update(args: {
      where: { id: string };
      data: {
        amount?: MonthlyCycleMoney;
        description?: string | null;
        occurredAt?: Date;
        paymentMethod?: PaymentMethod;
        sourceSubcategoryId?: string | null;
        creditCardId?: string | null;
        cardPurchaseSplit?:
          | { upsert: { create: { nextMonthAmount: MonthlyCycleMoney; nextTemplateSubcategoryId: string }; update: { nextMonthAmount: MonthlyCycleMoney; nextTemplateSubcategoryId: string } } }
          | { delete: true };
      };
    }): Promise<unknown>;
    delete(args: { where: { id: string } }): Promise<unknown>;
  };
  monthCategory: {
    create(args: { data: { monthId: string; name: string; sortOrder: number; templateCategoryId: string | null } }): Promise<{ id: string }>;
    update(args: { where: { id: string }; data: { name?: string; templateCategoryId?: string | null } }): Promise<unknown>;
    delete(args: { where: { id: string } }): Promise<unknown>;
  };
  monthSubcategory: {
    create(args: {
      data: {
        monthCategoryId: string;
        name: string;
        plannedAmount: MonthlyCycleMoney;
        defaultPocketId: string | null;
        templateSubcategoryId: string | null;
        sortOrder: number;
      };
    }): Promise<{ id: string }>;
    update(args: {
      where: { id: string };
      data: { name?: string; plannedAmount?: MonthlyCycleMoney; defaultPocketId?: string | null; templateSubcategoryId?: string | null };
    }): Promise<unknown>;
    delete(args: { where: { id: string } }): Promise<unknown>;
  };
  monthlyIncome: {
    findUnique(args: { where: { id: string } }): Promise<MonthlyIncomeRecord | null>;
    create(args: {
      data: {
        monthId: string;
        sourceName: string;
        amount: MonthlyCycleMoney;
        receivedAt: Date;
        notes: string | null;
      };
    }): Promise<unknown>;
    update(args: {
      where: { id: string };
      data: {
        sourceName?: string;
        amount?: MonthlyCycleMoney;
        receivedAt?: Date;
        notes?: string | null;
      };
    }): Promise<unknown>;
    delete(args: { where: { id: string } }): Promise<unknown>;
  };
  savingsPocket: {
    findUnique(args: { where: { id: string }; select: { id: true; active: true } }): Promise<{ id: string; active: boolean } | null>;
  };
  creditCard: {
    findFirst(args: { where: { id: string; ownerId: string; active: boolean }; select: { id: true } }): Promise<{ id: string } | null>;
  };
  /** Read-only links other modules attach to a movement (see `MovementPaymentLinks`). */
  creditCardStatementPaymentPurchase: {
    count(args: { where: { movementId: string } }): Promise<number>;
  };
  creditCardInstallment: {
    count(args: { where: { movementId: string } }): Promise<number>;
  };
};
