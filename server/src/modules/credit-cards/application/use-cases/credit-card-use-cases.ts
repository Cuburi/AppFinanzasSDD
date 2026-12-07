import { createCreditCard, CreditCardValidationError, normalizeCreditCardName, normalizeCreditCardUpdate, toCreditCardView } from "../../domain/credit-card.js";
import { calculateStatementPeriodSplit } from "../../domain/statement-cycle.js";
import { summarizeStatementPayments, toCents } from "../../domain/statement-status.js";
import type {
  CreateCreditCardInput,
  CreditCardListFilter,
  CreditCardStatementHistoryView,
  CreditCardStatementSummaryView,
  CreditCardStoredStatementView,
  RegisterStatementPaymentInput,
  UpdateCreditCardInput,
} from "../../shared/types.js";
import type { CreditCardMovementSummaryPort } from "../ports/credit-card-movement-summary.port.js";
import type { CreditCardRepository } from "../ports/credit-card-repository.port.js";
import type { CreditCardStatementRepository, StoredCreditCardStatement } from "../ports/credit-card-statement-repository.port.js";

import { businessDateFromPrisma, businessDateToPrisma, todayInBogota } from "../../../../shared/business-date.js";

export class CreditCardNotFoundError extends Error {
  public readonly statusCode = 404;

  constructor() {
    super("No se encontró Tarjeta de crédito.");
    this.name = "CreditCardNotFoundError";
  }
}

export class CreditCardStatementNotFoundError extends Error {
  public readonly statusCode = 404;

  constructor() {
    super("No se encontró el extracto de la tarjeta.");
    this.name = "CreditCardStatementNotFoundError";
  }
}

export class CreditCardStatementPaymentError extends Error {
  public readonly statusCode = 409;

  constructor(message: string) {
    super(message);
    this.name = "CreditCardStatementPaymentError";
  }
}

/** Statement periods and statuses use the Bogotá business day, not the UTC date of the server clock. */
const businessToday = (today?: Date) => (today ? businessDateFromPrisma(today) : todayInBogota());

const toStoredStatementView = (statement: StoredCreditCardStatement, today: string): CreditCardStoredStatementView => ({
  id: statement.id,
  creditCardId: statement.creditCardId,
  periodStart: statement.periodStart,
  periodEnd: statement.periodEnd,
  cutoffDate: statement.cutoffDate,
  dueDate: statement.dueDate,
  amount: statement.amount,
  ...summarizeStatementPayments({ amount: statement.amount, dueDate: statement.dueDate, today, payments: statement.payments }),
  payments: statement.payments.map((payment) => ({ ...payment })),
});

const ensureUniqueName = async (creditCards: CreditCardRepository, ownerId: string, name: string, currentId?: string) => {
  const existing = await creditCards.findByNameForOwner(ownerId, normalizeCreditCardName(name));
  if (existing && existing.id !== currentId) throw new CreditCardValidationError("Ya existe una tarjeta de crédito con ese nombre.");
};

export const createCreditCardUseCases = ({
  creditCards,
  movementSummary,
  statements,
}: {
  creditCards: CreditCardRepository;
  movementSummary: CreditCardMovementSummaryPort;
  statements: CreditCardStatementRepository;
}) => ({
  async listCreditCards(ownerId: string, filter: CreditCardListFilter) {
    return { cards: (await creditCards.findAllByOwner(ownerId, filter)).map(toCreditCardView) };
  },

  async listCurrentStatementSummaries(ownerId: string, todayInstant?: Date) {
    const todayDay = businessToday(todayInstant);
    const today = businessDateToPrisma(todayDay);
    const cards = await creditCards.findAllByOwner(ownerId, { active: true });
    const summaries: CreditCardStatementSummaryView[] = [];

    for (const card of cards) {
      const periods = calculateStatementPeriodSplit({ closingDay: card.closingDay, dueDay: card.dueDay, today });
      const closedAmount = await movementSummary.sumExpensesByCardInWindow({
        ownerId,
        creditCardId: card.id,
        from: periods.closedStatement.from,
        to: periods.closedStatement.to,
      });
      const inProgressAmount = await movementSummary.sumExpensesByCardInWindow({
        ownerId,
        creditCardId: card.id,
        from: periods.inProgressCycle.from,
        to: periods.inProgressCycle.to,
      });

      // The first read after a cutoff freezes the statement; later reads keep its original amount.
      const stored = await statements.findOrCreate({
        creditCardId: card.id,
        periodStart: periods.closedStatement.periodStart,
        periodEnd: periods.closedStatement.periodEnd,
        cutoffDate: periods.closedStatement.cutoffDate,
        dueDate: periods.closedStatement.dueDate,
        amount: closedAmount,
      });

      summaries.push({
        creditCardId: card.id,
        name: card.name,
        issuer: card.issuer,
        limit: card.limit,
        closedStatement: toStoredStatementView(stored, todayDay),
        inProgressCycle: {
          periodStart: periods.inProgressCycle.periodStart,
          periodEnd: periods.inProgressCycle.periodEnd,
          cutoffDate: periods.inProgressCycle.cutoffDate,
          amount: inProgressAmount,
        },
      });
    }

    return { estimation: "APP_ESTIMATED" as const, cards: summaries };
  },

  async listCardStatements(ownerId: string, creditCardId: string, todayInstant?: Date): Promise<CreditCardStatementHistoryView> {
    const card = await creditCards.findByIdForOwner(ownerId, creditCardId);
    if (!card) throw new CreditCardNotFoundError();
    const todayDay = businessToday(todayInstant);
    return { creditCardId: card.id, statements: (await statements.listByCard(card.id)).map((statement) => toStoredStatementView(statement, todayDay)) };
  },

  /** Records that the bank statement was (partly) paid. It is not a movement: availability already counted the card expenses. */
  async registerStatementPayment(ownerId: string, statementId: string, input: RegisterStatementPaymentInput, todayInstant?: Date) {
    const todayDay = businessToday(todayInstant);
    const updated = await statements.addPayment(ownerId, statementId, { amount: input.amount, paidAt: input.paidAt, notes: input.notes }, (current) => {
      const summary = summarizeStatementPayments({ amount: current.amount, dueDate: current.dueDate, today: todayDay, payments: current.payments });
      if (summary.status === "NO_CHARGES") throw new CreditCardStatementPaymentError("Este extracto no tiene consumos para pagar.");
      if (toCents(input.amount) > toCents(summary.remainingAmount)) throw new CreditCardStatementPaymentError("El pago supera el saldo pendiente del extracto.");
    });
    if (!updated) throw new CreditCardStatementNotFoundError();
    return toStoredStatementView(updated, todayDay);
  },

  async getCreditCard(ownerId: string, id: string) {
    const card = await creditCards.findByIdForOwner(ownerId, id);
    if (!card) throw new CreditCardNotFoundError();
    return toCreditCardView(card);
  },

  async createCreditCard(ownerId: string, input: CreateCreditCardInput) {
    await ensureUniqueName(creditCards, ownerId, input.name);
    return toCreditCardView(await creditCards.create(createCreditCard(ownerId, input)));
  },

  async updateCreditCard(ownerId: string, id: string, input: UpdateCreditCardInput) {
    const existing = await creditCards.findByIdForOwner(ownerId, id);
    if (!existing) throw new CreditCardNotFoundError();
    if (input.name !== undefined) await ensureUniqueName(creditCards, ownerId, input.name, id);
    return toCreditCardView(await creditCards.update(ownerId, id, normalizeCreditCardUpdate(input)));
  },

  async activateCreditCard(ownerId: string, id: string) {
    return this.updateCreditCard(ownerId, id, { active: true });
  },

  async inactivateCreditCard(ownerId: string, id: string) {
    return this.updateCreditCard(ownerId, id, { active: false });
  },
});
