import { randomUUID } from "node:crypto";

import { PaymentMethod } from "../application/monthly-cycle-types.js";
import type { MonthlyCyclePorts } from "../application/ports/monthly-cycle-ports.js";
import { preparePocketWithdrawal, withdrawFromPocketInTransaction } from "../application/use-cases/movement-use-cases.js";
import { DomainError } from "../shared/service-errors.js";
import { recordExpenseInTransaction } from "./movement-service.js";

export type FundingSource = { type: "CURRENT_MONTH"; subcategoryId: string | null } | { type: "POCKET"; pocketId: string };

export type FundingRequest = {
  source: FundingSource;
  amount: number;
  description: string;
  /** YYYY-MM-DD business date of the payment. */
  paidAt: string;
  /** Optional id for the created movement; generated when omitted. */
  movementId?: string;
};

/**
 * Funding movements for payments made in other modules (credit-card installments). They run inside a transaction
 * the caller opened, reuse the expense and pocket-withdrawal rules unchanged, and return the id of the movement
 * they created so the caller can store it atomically with its own change. The month expense never carries a
 * credit card: it is the payment of a purchase that is already tracked as an installment.
 */
export const createFundingOperations = (txPorts: Omit<MonthlyCyclePorts, "transactionRunner">) => ({
  async fund(request: FundingRequest): Promise<{ movementId: string }> {
    const movementId = request.movementId ?? randomUUID();

    if (request.source.type === "CURRENT_MONTH") {
      const activeMonth = await txPorts.months.findActive();
      if (!activeMonth) throw new DomainError(409, "No hay un mes activo para registrar el pago de la cuota.");
      await recordExpenseInTransaction(
        txPorts,
        {
          monthId: activeMonth.id,
          sourceSubcategoryId: request.source.subcategoryId,
          amount: request.amount,
          description: request.description,
          occurredAt: request.paidAt,
          paymentMethod: PaymentMethod.NON_CASH,
        },
        movementId,
      );
    } else {
      const input = { sourcePocketId: request.source.pocketId, amount: request.amount, occurredAt: request.paidAt, description: request.description };
      await withdrawFromPocketInTransaction(txPorts, input, preparePocketWithdrawal(input), movementId);
    }

    return { movementId };
  },
});

export type FundingOperations = ReturnType<typeof createFundingOperations>;
