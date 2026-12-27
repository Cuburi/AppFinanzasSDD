import { type Response, Router } from "express";

import { runIdempotentCreate, type IdempotencyStore } from "../../../lib/idempotency.js";
import { InstallmentFundingError, InstallmentPaymentConflictError } from "../application/use-cases/credit-card-installment-payment-use-cases.js";
import { InstallmentPurchaseLockedError, InstallmentPurchaseNotFoundError } from "../application/use-cases/credit-card-installment-use-cases.js";
import { CreditCardNotFoundError, CreditCardStatementNotFoundError, CreditCardStatementPaymentError } from "../application/use-cases/credit-card-use-cases.js";
import { CreditCardValidationError } from "../domain/credit-card.js";
import type {
  CreateCreditCardInput,
  CreditCardListFilter,
  CreditCardListView,
  CreditCardStatementHistoryView,
  CreditCardStatementSummaryListView,
  CreditCardStoredStatementView,
  CreditCardView,
  InstallmentPurchaseInput,
  InstallmentPurchaseListView,
  InstallmentPurchaseView,
  PayOffInstallmentPurchaseInput,
  RegisterItemPaymentInput,
  RegisterStatementPaymentInput,
  UpdateCreditCardInput,
} from "../shared/types.js";
import {
  parseCreateCreditCardInput,
  parseCreditCardListFilter,
  parseInstallmentPurchaseInput,
  parsePayOffInstallmentPurchaseInput,
  parseRegisterItemPaymentInput,
  parseRegisterStatementPaymentInput,
  parseUpdateCreditCardInput,
} from "./credit-cards.schemas.js";

export type CreditCardsHttpService = {
  listCreditCards: (ownerId: string, filter: CreditCardListFilter) => Promise<CreditCardListView>;
  listCurrentStatementSummaries: (ownerId: string) => Promise<CreditCardStatementSummaryListView>;
  getCreditCard: (ownerId: string, id: string) => Promise<CreditCardView>;
  createCreditCard: (ownerId: string, input: CreateCreditCardInput) => Promise<CreditCardView>;
  updateCreditCard: (ownerId: string, id: string, input: UpdateCreditCardInput) => Promise<CreditCardView>;
  activateCreditCard: (ownerId: string, id: string) => Promise<CreditCardView>;
  inactivateCreditCard: (ownerId: string, id: string) => Promise<CreditCardView>;
  listCardStatements: (ownerId: string, creditCardId: string) => Promise<CreditCardStatementHistoryView>;
  registerStatementPayment: (ownerId: string, statementId: string, input: RegisterStatementPaymentInput) => Promise<CreditCardStoredStatementView>;
  registerStatementItemPayment: (ownerId: string, statementId: string, input: RegisterItemPaymentInput) => Promise<CreditCardStoredStatementView>;
  payOffInstallmentPurchase: (ownerId: string, purchaseId: string, input: PayOffInstallmentPurchaseInput) => Promise<InstallmentPurchaseView>;
  registerInstallmentPurchase: (ownerId: string, creditCardId: string, input: InstallmentPurchaseInput) => Promise<InstallmentPurchaseView>;
  listInstallmentPurchases: (ownerId: string, creditCardId: string) => Promise<InstallmentPurchaseListView>;
  updateInstallmentPurchase: (ownerId: string, purchaseId: string, input: InstallmentPurchaseInput) => Promise<InstallmentPurchaseView>;
  deleteInstallmentPurchase: (ownerId: string, purchaseId: string) => Promise<void>;
};

export type CreditCardOwnerProvider = () => string;

const readMessage = (error: unknown) => (error instanceof Error ? error.message : "Error inesperado.");

const statusForError = (error: unknown) => {
  if (error instanceof CreditCardNotFoundError || error instanceof CreditCardStatementNotFoundError || error instanceof InstallmentPurchaseNotFoundError) return 404;
  if (error instanceof CreditCardStatementPaymentError || error instanceof InstallmentPurchaseLockedError) return 409;
  if (error instanceof CreditCardValidationError) return error.statusCode;
  return 400;
};

/** Rules of an installment payment that depend only on the statement or purchase: final answers for an Idempotency-Key. */
const paymentRuleStatus = (error: unknown): number | null => {
  if (error instanceof CreditCardStatementNotFoundError || error instanceof InstallmentPurchaseNotFoundError) return 404;
  if (error instanceof CreditCardStatementPaymentError || error instanceof InstallmentPaymentConflictError) return 409;
  if (error instanceof CreditCardValidationError) return error.statusCode;
  return null;
};

/**
 * A rule of the funding module (no active month, insufficient pocket funds, inactive pocket, date outside the month)
 * depends on state outside the statement: it is answered, but it is thrown out of `runIdempotentCreate` so the
 * Idempotency-Key is released and a retry runs again after the user fixes that state.
 */
class UnstoredAnswer extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "UnstoredAnswer";
  }
}

/** Rule errors of the credit-card side are final answers stored for the key; funding errors are not stored. Anything else is unexpected. */
const storedRuleAnswer = (error: unknown): { statusCode: number; body: { message: string } } | null => {
  if (error instanceof InstallmentFundingError) throw new UnstoredAnswer(error.statusCode, error.message);
  const statusCode = paymentRuleStatus(error);
  return statusCode === null ? null : { statusCode, body: { message: (error as Error).message } };
};

const handleError = (response: Response, error: unknown) => {
  if (error instanceof CreditCardNotFoundError || error instanceof InstallmentPurchaseNotFoundError) {
    response.status(404).json({ message: error.message });
    return;
  }
  if (error instanceof InstallmentPurchaseLockedError) {
    response.status(409).json({ message: error.message });
    return;
  }
  if (error instanceof CreditCardValidationError) {
    response.status(error.statusCode).json({ message: error.message });
    return;
  }
  response.status(400).json({ message: readMessage(error) });
};

export const createCreditCardsRouter = ({
  service,
  ownerProvider,
  idempotencyStore,
}: {
  service: CreditCardsHttpService;
  ownerProvider: CreditCardOwnerProvider;
  idempotencyStore?: IdempotencyStore;
}) => {
  const router = Router();

  router.get("/credit-cards", async (request, response) => {
    try {
      response.json(await service.listCreditCards(ownerProvider(), parseCreditCardListFilter(request.query.active)));
    } catch (error) {
      handleError(response, error);
    }
  });

  router.get("/credit-cards/statements/current", async (_request, response) => {
    try {
      response.json(await service.listCurrentStatementSummaries(ownerProvider()));
    } catch (error) {
      handleError(response, error);
    }
  });

  // A statement payment is a financial create: a retried request with the same Idempotency-Key is stored once.
  // Only definitive answers (validation and domain errors, success) are stored for the key; an unexpected
  // failure is rethrown so the reservation is released and a retry with the same key runs the payment again.
  router.post("/credit-cards/statements/:id/payments", async (request, response) => {
    let input: RegisterStatementPaymentInput;
    try {
      input = parseRegisterStatementPaymentInput(request.body);
    } catch (error) {
      response.status(400).json({ message: readMessage(error) });
      return;
    }

    try {
      const result = await runIdempotentCreate({
        request,
        scope: "POST /api/credit-cards/statements/:id/payments",
        store: idempotencyStore,
        execute: async () => {
          try {
            return { statusCode: 201, body: await service.registerStatementPayment(ownerProvider(), request.params.id, input) };
          } catch (error) {
            if (error instanceof CreditCardStatementNotFoundError || error instanceof CreditCardStatementPaymentError) {
              return { statusCode: statusForError(error), body: { message: error.message } };
            }
            throw error;
          }
        },
      });
      response.status(result.statusCode).json(result.body);
    } catch {
      response.status(500).json({ message: "No se pudo registrar el pago. Intentá de nuevo." });
    }
  });

  // Item payments (S9): the chosen purchases and installments of a statement, each installment with its own source.
  // Same idempotency contract as statement payments; the funding module's rule errors keep their status and message.
  router.post("/credit-cards/statements/:id/item-payments", async (request, response) => {
    let input: RegisterItemPaymentInput;
    try {
      input = parseRegisterItemPaymentInput(request.body);
    } catch (error) {
      response.status(400).json({ message: readMessage(error) });
      return;
    }

    try {
      const result = await runIdempotentCreate({
        request,
        scope: "POST /api/credit-cards/statements/:id/item-payments",
        store: idempotencyStore,
        execute: async () => {
          try {
            return { statusCode: 201, body: await service.registerStatementItemPayment(ownerProvider(), request.params.id, input) };
          } catch (error) {
            const answer = storedRuleAnswer(error);
            if (answer) return answer;
            throw error;
          }
        },
      });
      response.status(result.statusCode).json(result.body);
    } catch (error) {
      if (error instanceof UnstoredAnswer) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }
      console.error("[credit-cards] POST /credit-cards/statements/:id/item-payments failed", error);
      response.status(500).json({ message: "No se pudo registrar el pago. Intentá de nuevo." });
    }
  });

  // Pay off the rest of a purchase (S12) with one source.
  router.post("/credit-cards/installment-purchases/:id/payoff", async (request, response) => {
    let input: PayOffInstallmentPurchaseInput;
    try {
      input = parsePayOffInstallmentPurchaseInput(request.body);
    } catch (error) {
      response.status(400).json({ message: readMessage(error) });
      return;
    }

    try {
      const result = await runIdempotentCreate({
        request,
        scope: "POST /api/credit-cards/installment-purchases/:id/payoff",
        store: idempotencyStore,
        execute: async () => {
          try {
            return { statusCode: 200, body: await service.payOffInstallmentPurchase(ownerProvider(), request.params.id, input) };
          } catch (error) {
            const answer = storedRuleAnswer(error);
            if (answer) return answer;
            throw error;
          }
        },
      });
      response.status(result.statusCode).json(result.body);
    } catch (error) {
      if (error instanceof UnstoredAnswer) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }
      console.error("[credit-cards] POST /credit-cards/installment-purchases/:id/payoff failed", error);
      response.status(500).json({ message: "No se pudo saldar la compra. Intentá de nuevo." });
    }
  });

  // Same idempotency contract as statement payments: only definitive answers are stored for the key.
  router.post("/credit-cards/:id/installment-purchases", async (request, response) => {
    let input: InstallmentPurchaseInput;
    try {
      input = parseInstallmentPurchaseInput(request.body);
    } catch (error) {
      response.status(400).json({ message: readMessage(error) });
      return;
    }

    try {
      const result = await runIdempotentCreate({
        request,
        scope: "POST /api/credit-cards/:id/installment-purchases",
        store: idempotencyStore,
        execute: async () => {
          try {
            return { statusCode: 201, body: await service.registerInstallmentPurchase(ownerProvider(), request.params.id, input) };
          } catch (error) {
            if (error instanceof CreditCardNotFoundError || error instanceof CreditCardValidationError) {
              return { statusCode: statusForError(error), body: { message: error.message } };
            }
            throw error;
          }
        },
      });
      response.status(result.statusCode).json(result.body);
    } catch (error) {
      if (error instanceof UnstoredAnswer) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }
      console.error("[credit-cards] POST /credit-cards/:id/installment-purchases failed", error);
      response.status(500).json({ message: "No se pudo registrar la compra a cuotas. Intentá de nuevo." });
    }
  });

  router.get("/credit-cards/:id/installment-purchases", async (request, response) => {
    try {
      response.json(await service.listInstallmentPurchases(ownerProvider(), request.params.id));
    } catch (error) {
      handleError(response, error);
    }
  });

  router.patch("/credit-cards/installment-purchases/:purchaseId", async (request, response) => {
    try {
      response.json(await service.updateInstallmentPurchase(ownerProvider(), request.params.purchaseId, parseInstallmentPurchaseInput(request.body)));
    } catch (error) {
      handleError(response, error);
    }
  });

  router.delete("/credit-cards/installment-purchases/:purchaseId", async (request, response) => {
    try {
      await service.deleteInstallmentPurchase(ownerProvider(), request.params.purchaseId);
      response.status(204).end();
    } catch (error) {
      handleError(response, error);
    }
  });

  router.get("/credit-cards/:id/statements", async (request, response) => {
    try {
      response.json(await service.listCardStatements(ownerProvider(), request.params.id));
    } catch (error) {
      handleError(response, error);
    }
  });

  router.get("/credit-cards/:id", async (request, response) => {
    try {
      response.json(await service.getCreditCard(ownerProvider(), request.params.id));
    } catch (error) {
      handleError(response, error);
    }
  });

  router.post("/credit-cards", async (request, response) => {
    try {
      response.status(201).json(await service.createCreditCard(ownerProvider(), parseCreateCreditCardInput(request.body)));
    } catch (error) {
      handleError(response, error);
    }
  });

  router.patch("/credit-cards/:id", async (request, response) => {
    try {
      response.json(await service.updateCreditCard(ownerProvider(), request.params.id, parseUpdateCreditCardInput(request.body)));
    } catch (error) {
      handleError(response, error);
    }
  });

  router.patch("/credit-cards/:id/activate", async (request, response) => {
    try {
      response.json(await service.activateCreditCard(ownerProvider(), request.params.id));
    } catch (error) {
      handleError(response, error);
    }
  });

  router.patch("/credit-cards/:id/inactivate", async (request, response) => {
    try {
      response.json(await service.inactivateCreditCard(ownerProvider(), request.params.id));
    } catch (error) {
      handleError(response, error);
    }
  });

  return router;
};
