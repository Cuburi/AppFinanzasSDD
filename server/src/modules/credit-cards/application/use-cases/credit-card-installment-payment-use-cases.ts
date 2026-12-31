import { CreditCardValidationError } from "../../domain/credit-card.js";
import { summarizeStatement, toCents } from "../../domain/statement-status.js";
import type { InstallmentPurchaseView, PayOffInstallmentPurchaseInput, RegisterItemPaymentInput } from "../../shared/types.js";
import type { CreditCardInstallmentRepository } from "../ports/credit-card-installment-repository.port.js";
import type { CreditCardStatementRepository } from "../ports/credit-card-statement-repository.port.js";
import type { InstallmentPaymentMark, InstallmentPaymentUnitOfWork } from "../ports/installment-payment.port.js";
import { InstallmentPurchaseNotFoundError, toPurchaseView } from "./credit-card-installment-use-cases.js";
import { CreditCardStatementNotFoundError, CreditCardStatementPaymentError, PENDING_SPLIT_MESSAGE, toStoredStatementView } from "./credit-card-use-cases.js";

import { todayInBogota } from "../../../../shared/business-date.js";

/** A rule of the funding module (monthly-cycle) that rejected the payment; it keeps that module's status and message. */
export class InstallmentFundingError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "InstallmentFundingError";
  }
}

/** The payment conflicts with what is already paid. */
export class InstallmentPaymentConflictError extends Error {
  public readonly statusCode = 409;

  constructor(message: string) {
    super(message);
    this.name = "InstallmentPaymentConflictError";
  }
}

const SELECT_ITEMS_MESSAGE = "Selecciona al menos una compra o una cuota para pagar.";
const PURCHASE_NOT_IN_STATEMENT_MESSAGE = "La compra seleccionada no pertenece a este extracto.";
const INSTALLMENT_NOT_IN_STATEMENT_MESSAGE = "La cuota seleccionada no pertenece a este extracto.";

const INSTALLMENTS_INCOMPLETE_MESSAGE = "Las cuotas de este extracto se cobran completas: incluí todas las cuotas pendientes del corte.";
const FUTURE_PAYMENT_MESSAGE = "La fecha del pago no puede ser futura.";


const SPLIT_NOT_IN_STATEMENT_MESSAGE = "La parte pendiente seleccionada no pertenece a este extracto o ya se resolvió.";

const hasDuplicates = (values: string[]) => new Set(values).size !== values.length;

const installmentDescription = (line: { number: number; installmentCount: number; description: string }, cardName: string) =>
  `Cuota ${line.number}/${line.installmentCount} · ${line.description} · ${cardName}`;

const businessToday = (today?: Date) => todayInBogota(today);

/** Which installments a pay-off covers: a range when they are contiguous, otherwise the listed numbers. */
const describeInstallmentNumbers = (numbers: number[]) => {
  if (numbers.length === 1) return `cuota ${numbers[0]}`;
  const contiguous = numbers.every((number, index) => index === 0 || number === numbers[index - 1]! + 1);
  return contiguous ? `cuotas ${numbers[0]} a ${numbers[numbers.length - 1]}` : `cuotas ${numbers.join(", ")}`;
};

export const createCreditCardInstallmentPaymentUseCases = ({
  statements,
  installments,
  unitOfWork,
}: {
  statements: CreditCardStatementRepository;
  installments: CreditCardInstallmentRepository;
  unitOfWork: InstallmentPaymentUnitOfWork;
}) => ({
  /**
   * Pays the chosen items of a closed statement (S9): the card expenses as one payment with links (so the app knows
   * which are paid) and each installment from its own source (S4). Everything runs in one transaction with the
   * funding movements: either all of it is stored or none of it.
   */
  async registerStatementItemPayment(ownerId: string, statementId: string, input: RegisterItemPaymentInput, todayInstant?: Date) {
    if (input.purchaseMovementIds.length === 0 && input.installments.length === 0) throw new CreditCardValidationError(SELECT_ITEMS_MESSAGE);
    if (hasDuplicates(input.purchaseMovementIds)) throw new CreditCardValidationError("Hay compras repetidas en el pago.");
    if (hasDuplicates(input.installments.map((item) => item.installmentId))) throw new CreditCardValidationError("Hay cuotas repetidas en el pago.");
    const pendingSplitRequests = input.pendingSplits ?? [];
    if (hasDuplicates(pendingSplitRequests.map((item) => item.splitId))) throw new CreditCardValidationError("Hay partes pendientes repetidas en el pago.");
    const todayDay = businessToday(todayInstant);
    if (input.paidAt > todayDay) throw new CreditCardValidationError(FUTURE_PAYMENT_MESSAGE);

    await unitOfWork.run(async (transaction) => {
      const statement = await transaction.lockStatement(ownerId, statementId);
      if (!statement) throw new CreditCardStatementNotFoundError();

      // S6/S8: a statement with the pending next-month part of a split purchase is paid only if this request resolves every such part.
      const pendingSplits = await transaction.listPendingSplits(statement.creditCardId, statement.periodStart, statement.periodEnd);
      const pendingIds = new Set(pendingSplits.map((split) => split.splitId));
      if (pendingSplitRequests.some((item) => !pendingIds.has(item.splitId))) throw new CreditCardValidationError(SPLIT_NOT_IN_STATEMENT_MESSAGE);
      const requestedIds = new Set(pendingSplitRequests.map((item) => item.splitId));
      if (pendingSplits.some((split) => !requestedIds.has(split.splitId))) throw new CreditCardStatementPaymentError(PENDING_SPLIT_MESSAGE);

      let purchasesCents = 0;
      if (input.purchaseMovementIds.length > 0) {
        const available = await transaction.listStatementPurchases(statement.creditCardId, statement.periodStart, statement.periodEnd);
        for (const movementId of input.purchaseMovementIds) {
          const purchase = available.find((candidate) => candidate.id === movementId);
          if (!purchase) throw new CreditCardValidationError(PURCHASE_NOT_IN_STATEMENT_MESSAGE);
          if (purchase.paid) throw new InstallmentPaymentConflictError("La compra seleccionada ya está pagada.");
          purchasesCents += toCents(purchase.amount);
        }
        const { purchasesRemainingAmount } = summarizeStatement({ purchasesAmount: statement.amount, dueDate: statement.dueDate, today: todayDay, payments: statement.payments, installments: [] });
        if (purchasesCents > toCents(purchasesRemainingAmount)) throw new CreditCardStatementPaymentError("El pago supera el saldo pendiente de compras del extracto.");
      }

      // The statement's installments are locked and read here, so a concurrent payment or pay-off cannot slip between the check and the marks.
      const statementLines = statement.includesInstallments ? await transaction.lockStatementInstallments(ownerId, statement.creditCardId, statement.cutoffDate) : [];

      const lines = input.installments.length > 0 ? await transaction.lockInstallments(ownerId, input.installments.map((item) => item.installmentId)) : [];
      const selected = input.installments.map((item) => {
        const line = lines.find((candidate) => candidate.id === item.installmentId);
        if (!line || !statement.includesInstallments || line.creditCardId !== statement.creditCardId || line.cutoffDate !== statement.cutoffDate) {
          throw new CreditCardValidationError(INSTALLMENT_NOT_IN_STATEMENT_MESSAGE);
        }
        if (line.paid) throw new InstallmentPaymentConflictError("La cuota seleccionada ya está pagada.");
        return { line, source: item.source };
      });

      // S9 (L19): installments are never optional; only purchases can be partially paid.
      const selectedIds = new Set(selected.map(({ line }) => line.id));
      if (statementLines.some((line) => !line.paid && !selectedIds.has(line.id))) throw new InstallmentPaymentConflictError(INSTALLMENTS_INCOMPLETE_MESSAGE);

      // Every rule of this module passed: fund each installment (monthly-cycle rules decide the rest), then store.
      const marks: InstallmentPaymentMark[] = [];
      for (const { line, source } of selected) {
        const movementId = source.type === "EXTERNAL" ? null : await transaction.fund({ source, amount: line.amount, description: installmentDescription(line, line.cardName), paidAt: input.paidAt });
        marks.push({ installmentId: line.id, paidAt: input.paidAt, source: source.type, movementId });
      }
      if (marks.length > 0) await transaction.markInstallmentsPaid(marks);
      for (const { splitId, source } of pendingSplitRequests) await transaction.resolveSplit({ splitId, source, paidAt: input.paidAt });
      if (input.purchaseMovementIds.length > 0) {
        await transaction.addPurchasesPayment(statement.id, { amount: purchasesCents / 100, paidAt: input.paidAt, movementIds: input.purchaseMovementIds });
      }
    });

    const updated = await statements.findByIdForOwner(ownerId, statementId);
    if (!updated) throw new CreditCardStatementNotFoundError();
    const lines = updated.includesInstallments ? await installments.listInstallmentsByCutoffs(updated.creditCardId, [updated.cutoffDate]) : [];
    // The payment resolved every pending part of the statement, so none is left to list.
    return toStoredStatementView(updated, todayDay, lines, await statements.listPurchases(updated.creditCardId, updated.periodStart, updated.periodEnd));
  },

  /** Pays every unpaid installment of a purchase (S12): month/pocket create one movement for the total. */
  async payOffInstallmentPurchase(ownerId: string, purchaseId: string, input: PayOffInstallmentPurchaseInput, todayInstant?: Date): Promise<InstallmentPurchaseView> {
    if (input.paidAt > businessToday(todayInstant)) throw new CreditCardValidationError(FUTURE_PAYMENT_MESSAGE);

    await unitOfWork.run(async (transaction) => {
      const locked = await transaction.lockInstallmentPurchase(ownerId, purchaseId);
      if (!locked) throw new InstallmentPurchaseNotFoundError();
      const { purchase, cardName } = locked;

      const unpaid = purchase.installments.filter((item) => !item.paidBeforeTracking && item.paidAt === null);
      if (unpaid.length === 0) throw new InstallmentPaymentConflictError("La compra no tiene cuotas pendientes por pagar.");

      const totalCents = unpaid.reduce((total, item) => total + toCents(item.amount), 0);
      const range = describeInstallmentNumbers(unpaid.map((item) => item.number));
      const movementId =
        input.source.type === "EXTERNAL"
          ? null
          : await transaction.fund({ source: input.source, amount: totalCents / 100, description: `Saldo de compra · ${purchase.description} · ${cardName} (${range})`, paidAt: input.paidAt });
      await transaction.markInstallmentsPaid(unpaid.map((item) => ({ installmentId: item.id, paidAt: input.paidAt, source: input.source.type, movementId })));
    });

    const updated = await installments.findByIdForOwner(ownerId, purchaseId);
    if (!updated) throw new InstallmentPurchaseNotFoundError();
    return toPurchaseView(updated);
  },
});
