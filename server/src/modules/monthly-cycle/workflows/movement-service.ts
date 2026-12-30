import { MovementType, PaymentMethod } from "../application/monthly-cycle-types.js";

import type { DepositToPocketInput, MonthView, RecordExpenseInput, UpdateExpenseInput } from "../dto/index.js";
import { readIsoDateString } from "../dto/shared-parsers.js";
import { mapMonth } from "../mappers/monthly-cycle-mappers.js";
import { assertOccurredAtWithinMonth, calculateCashBalance } from "../shared/cash-ledger.js";
import {
  CARD_PURCHASE_FUNDING_EXCLUSIVE_MESSAGE,
  CARD_PURCHASE_FUNDING_LOCKED_MESSAGE,
  CARD_PURCHASE_FUNDING_STATEMENT_PAID_MESSAGE,
  CARD_PURCHASE_SPLIT_LOCKED_DELETE_MESSAGE,
  CARD_PURCHASE_SPLIT_LOCKED_EDIT_MESSAGE,
  CARD_PURCHASE_SPLIT_RESOLUTION_LOCKED_MESSAGE,
  CARD_PURCHASE_SPLIT_RESOLVED_MESSAGE,
  CARD_PURCHASE_SPLIT_STATEMENT_PAID_MESSAGE,
  assertCardPurchaseCanBeFunded,
  isFundedAtRegistration,
  prepareCardPurchaseSplit,
} from "../shared/card-purchase-split.js";
import { preparePocketWithdrawal, withdrawFromPocketInTransaction } from "../shared/pocket-withdrawal.js";
import { decimal } from "../shared/money.js";
import { randomUUID } from "node:crypto";
import { findMonthSubcategory, lockMutableMonthForMutation } from "../shared/month-queries.js";
import { DomainError } from "../shared/service-errors.js";
import type { MonthlyCyclePorts, MovementRecord } from "../application/ports/monthly-cycle-ports.js";
import { resolveMonthlyCyclePorts, type MonthlyCycleWorkflowDependencies } from "./workflow-dependencies.js";

import { businessDateFromPrisma, businessDateToPrisma, isBusinessDateInMonth, todayInBogota } from "../../../shared/business-date.js";

const SINGLE_USER_OWNER_ID = "single-user";

const assertExpenseDateWithinMonth = (value: string, month: Parameters<typeof assertOccurredAtWithinMonth>[1]) => {
  const day = readIsoDateString(value, "Fecha del gasto");
  if (!isBusinessDateInMonth(day, month)) {
    throw new DomainError(400, "La fecha del gasto debe estar dentro del mes vinculado.");
  }
};

const assertExpenseBelongsToMonth = (
  movement: MovementRecord | null,
  monthId: string,
) => {
  if (!movement || movement.type !== MovementType.EXPENSE || movement.monthId !== monthId) {
    throw new DomainError(404, "No se encontró el gasto en este mes.");
  }

  return movement;
};

const PAID_PURCHASE_DELETE_MESSAGE = "Esta compra ya se pagó en un extracto de la tarjeta; no se puede borrar.";
const PAID_PURCHASE_EDIT_MESSAGE = "Esta compra ya se pagó en un extracto de la tarjeta; no se puede cambiar el monto, la fecha ni la tarjeta.";
const INSTALLMENT_FUNDING_MESSAGE = "Este movimiento pagó cuotas de una tarjeta de crédito; no se puede borrar ni cambiar el monto o la fecha.";
const INSTALLMENT_FUNDING_CARD_MESSAGE = "Este movimiento pagó cuotas de una tarjeta de crédito; no se le puede asignar una tarjeta.";

type MonthlyCycleTransactionPorts = Omit<MonthlyCyclePorts, "transactionRunner">;

/** Validates the requested split of a card purchase (rules S9/S10 and the template subcategory) and returns what to store. */
const prepareSplit = async (txPorts: MonthlyCycleTransactionPorts, input: RecordExpenseInput) => {
  if (!input.split) return undefined;

  const split = prepareCardPurchaseSplit(input, input.split);
  if (split.nextTemplateSubcategoryId && !await txPorts.movements.activeTemplateSubcategoryExists(split.nextTemplateSubcategoryId)) {
    throw new DomainError(404, "No se encontró la subcategoría del mes siguiente en la plantilla.");
  }

  return split;
};

/**
 * Funds a card purchase at registration (S11, S12): a pocket withdrawal dated the purchase date (checked and made in the caller's
 * transaction, reusing the pocket withdrawal rules) or money outside the app. Returns the split record to store, born resolved
 * with the whole amount deferred, so the month and its subcategory count nothing and nothing is pending next month.
 */
const prepareFunding = async (txPorts: MonthlyCycleTransactionPorts, input: RecordExpenseInput, occurredAt: Date) => {
  if (!input.fundingSource) return undefined;

  assertCardPurchaseCanBeFunded(input);
  const base = { nextMonthAmount: decimal(input.amount), nextTemplateSubcategoryId: null };
  if (input.fundingSource.type === "EXTERNAL") return { ...base, resolved: { status: "EXTERNAL" as const, resolutionMovementId: null, resolvedAt: occurredAt } };

  const withdrawal = { sourcePocketId: input.fundingSource.pocketId, amount: input.amount, occurredAt: input.occurredAt, description: `Compra con tarjeta pagada desde bolsillo · ${input.description ?? "sin descripción"}` };
  const withdrawalId = randomUUID();
  await withdrawFromPocketInTransaction(txPorts, withdrawal, preparePocketWithdrawal(withdrawal), withdrawalId);

  return { ...base, resolved: { status: "POCKET" as const, resolutionMovementId: withdrawalId, resolvedAt: occurredAt } };
};

/** A split can only be created, changed or removed while no payment covers the statement that contains the purchase. */
const assertStatementsHaveNoPayments = async (txPorts: MonthlyCycleTransactionPorts, purchases: Array<{ creditCardId?: string | null; occurredAt?: Date }>) => {
  const checked = new Set<string>();
  for (const { creditCardId, occurredAt } of purchases) {
    if (!creditCardId || !occurredAt || checked.has(`${creditCardId}|${occurredAt.toISOString()}`)) continue;
    checked.add(`${creditCardId}|${occurredAt.toISOString()}`);
    if (await txPorts.movements.cardStatementHasPayments({ creditCardId, occurredAt })) throw new DomainError(409, CARD_PURCHASE_SPLIT_STATEMENT_PAID_MESSAGE);
  }
};

/**
 * Records an expense inside a transaction the caller already opened: locks the mutable month, checks the
 * subcategory, the date and (for cash) the balance. `movementId` lets the caller reference the new expense.
 */
export const recordExpenseInTransaction = async (txPorts: MonthlyCycleTransactionPorts, input: RecordExpenseInput, movementId?: string): Promise<void> => {
  if (input.fundingSource && input.split) throw new DomainError(400, CARD_PURCHASE_FUNDING_EXCLUSIVE_MESSAGE);
  const existingMonth = await lockMutableMonthForMutation(txPorts.months, input.monthId);

  if (input.sourceSubcategoryId && !findMonthSubcategory(existingMonth, input.sourceSubcategoryId)) {
    throw new DomainError(404, "No se encontró la subcategoría en este mes.");
  }

  assertExpenseDateWithinMonth(input.occurredAt, existingMonth);
  const occurredAt = businessDateToPrisma(input.occurredAt);
  const cardPurchaseSplit = await prepareSplit(txPorts, input);
  if (cardPurchaseSplit) await assertStatementsHaveNoPayments(txPorts, [{ creditCardId: input.creditCardId, occurredAt }]);
  if (input.fundingSource) assertCardPurchaseCanBeFunded(input);

  if (input.paymentMethod === PaymentMethod.CASH && calculateCashBalance(existingMonth.movements) < input.amount) {
    throw new DomainError(409, "Efectivo insuficiente para este gasto.");
  }

  if (input.creditCardId) {
    await txPorts.creditCards.ensureCreditCardIsActive(SINGLE_USER_OWNER_ID, input.creditCardId);
  }

  const fundedSplit = await prepareFunding(txPorts, input, occurredAt);

  await txPorts.movements.create({
    ...(movementId ? { id: movementId } : {}),
    type: MovementType.EXPENSE,
    amount: decimal(input.amount),
    description: input.description,
    occurredAt,
    paymentMethod: input.paymentMethod,
    monthId: input.monthId,
    sourceSubcategoryId: input.sourceSubcategoryId,
    creditCardId: input.creditCardId ?? null,
    ...(cardPurchaseSplit || fundedSplit ? { cardPurchaseSplit: cardPurchaseSplit ?? fundedSplit } : {}),
  });
};

export const createMovementService = (dependencies: MonthlyCycleWorkflowDependencies) => {
  const ports = resolveMonthlyCyclePorts(dependencies);

  return {
    async recordExpense(input: RecordExpenseInput): Promise<MonthView> {
      const month = await ports.transactionRunner.run(async (txPorts) => {
        await recordExpenseInTransaction(txPorts, input);

        return txPorts.months.findById(input.monthId);
      });

      return mapMonth(month);
    },

    async updateExpense(input: UpdateExpenseInput): Promise<MonthView> {
      const month = await ports.transactionRunner.run(async (txPorts) => {
        const existingMonth = await lockMutableMonthForMutation(txPorts.months, input.monthId);

        const existingExpense = assertExpenseBelongsToMonth(await txPorts.movements.findById(input.expenseId), input.monthId);

        const links = await txPorts.movements.findPaymentLinks(input.expenseId);
        const amountChanged = Number(existingExpense.amount?.toString()) !== input.amount;
        const existingDay = existingExpense.occurredAt ? businessDateFromPrisma(existingExpense.occurredAt) : null;
        const dateChanged = existingDay !== input.occurredAt;
        const cardChanged = (existingExpense.creditCardId ?? null) !== (input.creditCardId ?? null);
        // A purchase funded at registration keeps its money fixed: only description and subcategory change (S11).
        const existingSplit = existingExpense.cardPurchaseSplit ?? null;
        if (isFundedAtRegistration(existingExpense)) {
          const paymentMethodChanged = existingExpense.paymentMethod !== undefined && existingExpense.paymentMethod !== input.paymentMethod;
          if (amountChanged || dateChanged || cardChanged || paymentMethodChanged || input.split !== undefined || input.fundingSource !== undefined) throw new DomainError(409, CARD_PURCHASE_FUNDING_LOCKED_MESSAGE);
        } else if (input.fundingSource !== undefined) {
          throw new DomainError(409, CARD_PURCHASE_FUNDING_LOCKED_MESSAGE);
        }

        if (links.paidInCardStatement || links.fundedCardInstallments) {
          if (links.fundedCardInstallments && (amountChanged || dateChanged)) throw new DomainError(409, INSTALLMENT_FUNDING_MESSAGE);
          // A funding expense never carries a card: with one it would count again as a purchase in a statement.
          if (links.fundedCardInstallments && (input.creditCardId ?? null) !== null) throw new DomainError(409, INSTALLMENT_FUNDING_CARD_MESSAGE);
          if (links.paidInCardStatement && (amountChanged || dateChanged || cardChanged)) {
            throw new DomainError(409, PAID_PURCHASE_EDIT_MESSAGE);
          }
        }
        // The expense that resolved a split of a card purchase is money already accounted for: never a card purchase and not movable.
        if (links.resolvesCardPurchaseSplit && (amountChanged || dateChanged || cardChanged)) {
          throw new DomainError(409, CARD_PURCHASE_SPLIT_RESOLUTION_LOCKED_MESSAGE);
        }

        if (input.sourceSubcategoryId && !findMonthSubcategory(existingMonth, input.sourceSubcategoryId)) {
          throw new DomainError(404, "No se encontró la subcategoría en este mes.");
        }

        assertExpenseDateWithinMonth(input.occurredAt, existingMonth);
        const occurredAt = businessDateToPrisma(input.occurredAt);

        // While the deferred part is pending the split can be changed or removed (S7); once resolved the amount, date and card are locked.
        if (existingSplit && existingSplit.status !== "PENDING" && !isFundedAtRegistration(existingExpense)) {
          if (amountChanged || dateChanged || cardChanged) throw new DomainError(409, CARD_PURCHASE_SPLIT_LOCKED_EDIT_MESSAGE);
          if (input.split !== undefined) throw new DomainError(409, CARD_PURCHASE_SPLIT_RESOLVED_MESSAGE);
        }
        const cardPurchaseSplit = await prepareSplit(txPorts, input);
        const splitChanges = input.split === null
          ? existingSplit !== null
          : input.split !== undefined && (!existingSplit || Number(existingSplit.nextMonthAmount.toString()) !== input.split.nextMonthAmount || existingSplit.nextTemplateSubcategoryId !== (input.split.nextSubcategoryId ?? null));
        // A purchase that keeps or gains a split cannot move into (or out of) a statement that already has payments (S6/S7).
        const carriesSplit = cardPurchaseSplit !== null && cardPurchaseSplit !== undefined || (input.split === undefined && existingSplit !== null);
        if (splitChanges || (carriesSplit && (dateChanged || cardChanged))) await assertStatementsHaveNoPayments(txPorts, [existingExpense, { creditCardId: input.creditCardId, occurredAt }]);
        // An edit that does not mention the split keeps it, as long as the edited purchase can still carry it.
        if (input.split === undefined && existingSplit && !isFundedAtRegistration(existingExpense)) {
          prepareCardPurchaseSplit(input, { nextMonthAmount: Number(existingSplit.nextMonthAmount.toString()), nextSubcategoryId: existingSplit.nextTemplateSubcategoryId });
        }

        const movementsWithoutCurrentExpense = existingMonth.movements.filter((movement) => movement.id !== existingExpense.id);
        if (input.paymentMethod === PaymentMethod.CASH && calculateCashBalance(movementsWithoutCurrentExpense) < input.amount) {
          throw new DomainError(409, "Efectivo insuficiente para este gasto.");
        }

        if (input.creditCardId) {
          await txPorts.creditCards.ensureCreditCardIsActive(SINGLE_USER_OWNER_ID, input.creditCardId);
        }

        await txPorts.movements.updateExpense({
          expenseId: input.expenseId,
          amount: decimal(input.amount),
          description: input.description,
          occurredAt,
          paymentMethod: input.paymentMethod,
          sourceSubcategoryId: input.sourceSubcategoryId,
          creditCardId: input.creditCardId ?? null,
          ...(cardPurchaseSplit ? { cardPurchaseSplit } : input.split === null && existingSplit ? { cardPurchaseSplit: null } : {}),
        });

        return txPorts.months.findById(input.monthId);
      });

      return mapMonth(month);
    },

    async deleteExpense(monthId: string, expenseId: string): Promise<MonthView> {
      const month = await ports.transactionRunner.run(async (txPorts) => {
        const existingMonth = await lockMutableMonthForMutation(txPorts.months, monthId);

        const existingExpense = assertExpenseBelongsToMonth(await txPorts.movements.findById(expenseId), monthId);
        // A purchase funded at registration can be deleted until its statement has a payment; the pocket withdrawal goes with it (S11, S12).
        const fundedAtRegistration = isFundedAtRegistration(existingExpense);
        if (fundedAtRegistration && existingExpense.creditCardId && existingExpense.occurredAt
          && await txPorts.movements.cardStatementHasPayments({ creditCardId: existingExpense.creditCardId, occurredAt: existingExpense.occurredAt })) {
          throw new DomainError(409, CARD_PURCHASE_FUNDING_STATEMENT_PAID_MESSAGE);
        }
        // A pending split goes away with its purchase (S7); a resolved one keeps the purchase it resolves.
        if (!fundedAtRegistration && existingExpense.cardPurchaseSplit && existingExpense.cardPurchaseSplit.status !== "PENDING") throw new DomainError(409, CARD_PURCHASE_SPLIT_LOCKED_DELETE_MESSAGE);

        const links = await txPorts.movements.findPaymentLinks(expenseId);
        if (links.paidInCardStatement) throw new DomainError(409, PAID_PURCHASE_DELETE_MESSAGE);
        if (links.resolvesCardPurchaseSplit) throw new DomainError(409, CARD_PURCHASE_SPLIT_RESOLUTION_LOCKED_MESSAGE);
        if (links.fundedCardInstallments) throw new DomainError(409, INSTALLMENT_FUNDING_MESSAGE);

        await txPorts.movements.delete(expenseId);
        const withdrawalId = fundedAtRegistration ? existingExpense.cardPurchaseSplit?.resolutionMovementId : null;
        if (withdrawalId) await txPorts.movements.delete(withdrawalId);

        return txPorts.months.findById(monthId);
      });

      return mapMonth(month);
    },

    async depositToPocket(input: DepositToPocketInput): Promise<MonthView | null> {
      const month = await ports.transactionRunner.run(async (txPorts) => {
        if (!await txPorts.depositWriterGate.isEnabled()) {
          throw new DomainError(409, "Los depósitos a bolsillos están deshabilitados temporalmente.");
        }
        await txPorts.pockets.ensurePocketIsActive(input.targetPocketId, "Bolsillo de destino");

        const existingMonth = input.monthId ? await lockMutableMonthForMutation(txPorts.months, input.monthId) : null;

        if (input.sourceSubcategoryId) {
          if (!existingMonth) {
            throw new DomainError(400, "Se requiere el identificador del mes al depositar desde una subcategoría.");
          }

          if (!findMonthSubcategory(existingMonth, input.sourceSubcategoryId)) {
            throw new DomainError(400, "La subcategoría de origen no pertenece a este mes.");
          }
        }

        await txPorts.movements.create({
          type: input.sourceSubcategoryId ? MovementType.POCKET_DEPOSIT_FROM_SUBCATEGORY : MovementType.POCKET_DEPOSIT_EXTERNAL,
          occurredAt: businessDateToPrisma(todayInBogota()),
          amount: decimal(input.amount),
          description: input.description,
          monthId: input.monthId,
          sourceSubcategoryId: input.sourceSubcategoryId,
          targetPocketId: input.targetPocketId,
          externalSourceLabel: input.sourceSubcategoryId ? null : input.externalSourceLabel,
        });

        return input.monthId ? txPorts.months.findById(input.monthId) : null;
      });

      return month ? mapMonth(month) : null;
    },
  };
};
