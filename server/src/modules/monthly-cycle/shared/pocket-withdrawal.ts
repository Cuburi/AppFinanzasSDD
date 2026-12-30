import { MovementType } from "../application/monthly-cycle-types.js";
import type { MonthlyCyclePorts } from "../application/ports/monthly-cycle-ports.js";
import type { WithdrawFromPocketInput } from "../dto/index.js";
import { decimal, roundMoney } from "./money.js";
import { SemanticError } from "./service-errors.js";

import { businessDateToPrisma, parseBusinessDate } from "../../../shared/business-date.js";

export const parsePocketDate = (value: string): Date => {
  try {
    return businessDateToPrisma(parseBusinessDate(value, "La fecha del movimiento del bolsillo"));
  } catch (error) {
    throw new SemanticError("INVALID_DATE", 400, (error as Error).message);
  }
};

export type PreparedPocketWithdrawal = { amount: number; occurredAt: Date };

/** Validates the amount and date of a pocket withdrawal before any transaction is opened. */
export const preparePocketWithdrawal = (input: WithdrawFromPocketInput): PreparedPocketWithdrawal => {
  const amount = roundMoney(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new SemanticError("INVALID_AMOUNT", 400, "El monto del retiro del bolsillo debe ser mayor que cero.");
  return { amount, occurredAt: parsePocketDate(input.occurredAt) };
};

/** Checks the pocket and its funds, then records the withdrawal, inside a transaction the caller already opened. */
export const withdrawFromPocketInTransaction = async (
  txPorts: Omit<MonthlyCyclePorts, "transactionRunner">,
  input: WithdrawFromPocketInput,
  prepared: PreparedPocketWithdrawal,
  movementId?: string,
): Promise<void> => {
  if (txPorts.pockets.ensureStrictPocketIsActive) {
    await txPorts.pockets.ensureStrictPocketIsActive(input.sourcePocketId, "Bolsillo de origen");
  } else {
    await txPorts.pockets.ensurePocketIsActive(input.sourcePocketId, "Bolsillo de origen");
  }
  const balance = txPorts.pockets.getBalance ? await txPorts.pockets.getBalance(input.sourcePocketId) : 0;
  if (roundMoney(balance) < prepared.amount) throw new SemanticError("INSUFFICIENT_FUNDS", 409, "Fondos insuficientes para este retiro del bolsillo.");

  await txPorts.movements.create({
    ...(movementId ? { id: movementId } : {}),
    type: MovementType.DEFICIT_COVER_FROM_POCKET,
    amount: decimal(prepared.amount),
    description: input.description,
    occurredAt: prepared.occurredAt,
    sourcePocketId: input.sourcePocketId,
  });
};

