import { type Response, Router } from "express";

import { runIdempotentCreate, type IdempotencyStore } from "../../../lib/idempotency.js";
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
  RegisterStatementPaymentInput,
  UpdateCreditCardInput,
} from "../shared/types.js";
import { parseCreateCreditCardInput, parseCreditCardListFilter, parseRegisterStatementPaymentInput, parseUpdateCreditCardInput } from "./credit-cards.schemas.js";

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
};

export type CreditCardOwnerProvider = () => string;

const readMessage = (error: unknown) => (error instanceof Error ? error.message : "Error inesperado.");

const statusForError = (error: unknown) => {
  if (error instanceof CreditCardNotFoundError || error instanceof CreditCardStatementNotFoundError) return 404;
  if (error instanceof CreditCardStatementPaymentError) return 409;
  if (error instanceof CreditCardValidationError) return error.statusCode;
  return 400;
};

const handleError = (response: Response, error: unknown) => {
  if (error instanceof CreditCardNotFoundError) {
    response.status(404).json({ message: error.message });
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
