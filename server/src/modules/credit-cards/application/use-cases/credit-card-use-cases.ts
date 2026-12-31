import { createCreditCard, CreditCardValidationError, normalizeCreditCardName, normalizeCreditCardUpdate, toCreditCardView } from "../../domain/credit-card.js";
import { calculateStatementPeriodSplit } from "../../domain/statement-cycle.js";
import { summarizeCardDebt, summarizeStatement, toCents } from "../../domain/statement-status.js";
import type {
  CreateCreditCardInput,
  CreditCardListFilter,
  CreditCardStatementBucketView,
  CreditCardStatementHistoryView,
  CreditCardStatementInstallmentView,
  CreditCardStatementSummaryView,
  CreditCardStoredStatementView,
  RegisterStatementPaymentInput,
  UpdateCreditCardInput,
} from "../../shared/types.js";
import type { CreditCardInstallmentRepository, StoredCreditCardInstallmentLine } from "../ports/credit-card-installment-repository.port.js";
import type { CreditCardPurchaseSplitPort, PendingPurchaseSplit } from "../ports/credit-card-purchase-split.port.js";
import type { CreditCardMovementSummaryPort } from "../ports/credit-card-movement-summary.port.js";
import type { CreditCardRepository } from "../ports/credit-card-repository.port.js";
import type { CreditCardStatementRepository, StoredCreditCardStatement, StoredStatementPurchase } from "../ports/credit-card-statement-repository.port.js";

import { businessDateToPrisma, todayInBogota } from "../../../../shared/business-date.js";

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

export const PENDING_SPLIT_MESSAGE = "Esta compra tiene una parte pendiente del mes siguiente: abrí el mes siguiente y resolvela, o cubrila desde un bolsillo o como plata externa al pagar el extracto.";

/** Statement periods and statuses use the Bogotá business day, not the UTC date of the server clock. */
const businessToday = (today?: Date) => todayInBogota(today);

const toInstallmentViews = (lines: StoredCreditCardInstallmentLine[]): CreditCardStatementInstallmentView[] =>
  lines.map((line) => ({ id: line.id, description: line.description, number: line.number, installmentCount: line.installmentCount, amount: line.amount, paid: line.paid, paymentSource: line.paymentSource ?? null }));

/** v1.0 statements (includesInstallments=false) never show installments (S14). */
export const toStoredStatementView = (
  statement: StoredCreditCardStatement,
  today: string,
  cutoffLines: StoredCreditCardInstallmentLine[],
  purchases: StoredStatementPurchase[],
  pendingSplits: PendingPurchaseSplit[] = [],
): CreditCardStoredStatementView => {
  const lines = statement.includesInstallments ? cutoffLines.filter((line) => line.cutoffDate === statement.cutoffDate) : [];
  const summary = summarizeStatement({ purchasesAmount: statement.amount, dueDate: statement.dueDate, today, payments: statement.payments, installments: lines });
  return {
    id: statement.id,
    creditCardId: statement.creditCardId,
    periodStart: statement.periodStart,
    periodEnd: statement.periodEnd,
    cutoffDate: statement.cutoffDate,
    dueDate: statement.dueDate,
    purchases: purchases.map((purchase) => ({ ...purchase })),
    amount: summary.amount,
    purchasesAmount: statement.amount,
    installments: toInstallmentViews(lines),
    installmentsAmount: summary.installmentsAmount,
    installmentsPaidAmount: summary.installmentsPaidAmount,
    purchasesPaidAmount: summary.purchasesPaidAmount,
    paidAmount: summary.paidAmount,
    remainingAmount: summary.remainingAmount,
    status: summary.status,
    payments: statement.payments.map((payment) => ({ ...payment })),
    pendingSplits: pendingSplits.map(({ splitId, movementId, description, amount }) => ({ splitId, movementId, description, amount })),
  };
};

const toInProgressView = (
  period: { periodStart: string; periodEnd: string; cutoffDate: string },
  purchasesAmount: number,
  allLines: StoredCreditCardInstallmentLine[],
): CreditCardStatementBucketView => {
  const lines = allLines.filter((line) => line.cutoffDate === period.cutoffDate);
  const summary = summarizeStatement({ purchasesAmount, dueDate: period.cutoffDate, today: period.cutoffDate, payments: [], installments: lines });
  return {
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
    cutoffDate: period.cutoffDate,
    amount: summary.amount,
    purchasesAmount,
    installments: toInstallmentViews(lines),
    installmentsAmount: summary.installmentsAmount,
    installmentsPaidAmount: summary.installmentsPaidAmount,
  };
};

const ensureUniqueName = async (creditCards: CreditCardRepository, ownerId: string, name: string, currentId?: string) => {
  const existing = await creditCards.findByNameForOwner(ownerId, normalizeCreditCardName(name));
  if (existing && existing.id !== currentId) throw new CreditCardValidationError("Ya existe una tarjeta de crédito con ese nombre.");
};

export const createCreditCardUseCases = ({
  creditCards,
  movementSummary,
  statements,
  installments,
  purchaseSplits,
}: {
  creditCards: CreditCardRepository;
  movementSummary: CreditCardMovementSummaryPort;
  statements: CreditCardStatementRepository;
  installments: CreditCardInstallmentRepository;
  purchaseSplits: CreditCardPurchaseSplitPort;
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

      // The first read after a cutoff freezes the statement; later reads keep its original purchases amount.
      const stored = await statements.findOrCreate({
        creditCardId: card.id,
        periodStart: periods.closedStatement.periodStart,
        periodEnd: periods.closedStatement.periodEnd,
        cutoffDate: periods.closedStatement.cutoffDate,
        dueDate: periods.closedStatement.dueDate,
        amount: closedAmount,
      });
      const cutoffs = [periods.inProgressCycle.cutoffDate, ...(stored.includesInstallments ? [stored.cutoffDate] : [])];
      const lines = await installments.listInstallmentsByCutoffs(card.id, cutoffs);
      const closedStatement = toStoredStatementView(stored, todayDay, lines, await statements.listPurchases(card.id, stored.periodStart, stored.periodEnd), await purchaseSplits.listPendingInPeriod(card.id, stored.periodStart, stored.periodEnd));
      const debt = summarizeCardDebt({
        closedRemainingAmount: closedStatement.remainingAmount,
        closedStatus: closedStatement.status,
        closedCutoffDate: stored.cutoffDate,
        closedIncludesInstallments: stored.includesInstallments,
        inProgressPurchasesAmount: inProgressAmount,
        unpaidInstallments: await installments.listUnpaidInstallments(card.id),
      });

      summaries.push({
        creditCardId: card.id,
        name: card.name,
        issuer: card.issuer,
        limit: card.limit,
        closedStatement,
        inProgressCycle: toInProgressView(periods.inProgressCycle, inProgressAmount, lines),
        debt,
      });
    }

    return { estimation: "APP_ESTIMATED" as const, cards: summaries };
  },

  async listCardStatements(ownerId: string, creditCardId: string, todayInstant?: Date): Promise<CreditCardStatementHistoryView> {
    const card = await creditCards.findByIdForOwner(ownerId, creditCardId);
    if (!card) throw new CreditCardNotFoundError();
    const todayDay = businessToday(todayInstant);
    const stored = await statements.listByCard(card.id);
    const lines = await installments.listInstallmentsByCutoffs(card.id, stored.filter((statement) => statement.includesInstallments).map((statement) => statement.cutoffDate));
    const views: CreditCardStoredStatementView[] = [];
    for (const statement of stored) {
      views.push(toStoredStatementView(statement, todayDay, lines, await statements.listPurchases(card.id, statement.periodStart, statement.periodEnd), await purchaseSplits.listPendingInPeriod(card.id, statement.periodStart, statement.periodEnd)));
    }
    return { creditCardId: card.id, statements: views };
  },

  /** Records that the bank statement was (partly) paid. It is not a movement: availability already counted the card expenses. */
  async registerStatementPayment(ownerId: string, statementId: string, input: RegisterStatementPaymentInput, todayInstant?: Date) {
    const todayDay = businessToday(todayInstant);
    const before = await statements.findByIdForOwner(ownerId, statementId);
    if (!before) throw new CreditCardStatementNotFoundError();
    // Without installments the cap means what it meant in v1.0, so the v1.0 message stays.
    const hasInstallments = before.includesInstallments && (await installments.listInstallmentsByCutoffs(before.creditCardId, [before.cutoffDate])).length > 0;
    const overpaymentMessage = hasInstallments ? "El pago supera el saldo pendiente de compras del extracto." : "El pago supera el saldo pendiente del extracto.";
    const updated = await statements.addPayment(ownerId, statementId, { amount: input.amount, paidAt: input.paidAt, notes: input.notes }, async (current, context) => {
      // S6: an amount payment cannot cover a purchase whose next-month part is still pending (only an item payment can resolve it with the payment).
      // Read inside the locked unit of work so a split registered meanwhile cannot slip past the check.
      if ((await context.listPendingSplits(current.creditCardId, current.periodStart, current.periodEnd)).length > 0) throw new CreditCardStatementPaymentError(PENDING_SPLIT_MESSAGE);
      // v1.0 amount payments only cover the single purchases; installments are paid per item.
      if (toCents(current.amount) === 0) throw new CreditCardStatementPaymentError("Este extracto no tiene consumos para pagar.");
      const { purchasesRemainingAmount } = summarizeStatement({ purchasesAmount: current.amount, dueDate: current.dueDate, today: todayDay, payments: current.payments, installments: [] });
      if (toCents(input.amount) > toCents(purchasesRemainingAmount)) throw new CreditCardStatementPaymentError(overpaymentMessage);
    });
    if (!updated) throw new CreditCardStatementNotFoundError();
    const lines = updated.includesInstallments ? await installments.listInstallmentsByCutoffs(updated.creditCardId, [updated.cutoffDate]) : [];
    return toStoredStatementView(updated, todayDay, lines, await statements.listPurchases(updated.creditCardId, updated.periodStart, updated.periodEnd));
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
