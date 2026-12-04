import { createPrismaIdempotencyStore, type PrismaIdempotencyDb } from "../../lib/idempotency.js";
import { prisma } from "../../lib/prisma.js";
import { createCreditCardUseCases } from "./application/use-cases/credit-card-use-cases.js";
import { createCreditCardsRouter, type CreditCardOwnerProvider } from "./http/credit-cards.routes.js";
import { createCreditCardMovementSummaryPrismaAdapter } from "./infrastructure/prisma/credit-card-movement-summary-prisma-adapter.js";
import { createCreditCardPrismaRepository } from "./infrastructure/prisma/credit-card-prisma-repository.js";
import { createCreditCardStatementPrismaRepository } from "./infrastructure/prisma/credit-card-statement-prisma-repository.js";

const SINGLE_USER_OWNER_ID = "single-user";

type PrismaCreditCardsModuleDb = typeof prisma;

export const createCreditCardsModule = (db: PrismaCreditCardsModuleDb = prisma, ownerProvider: CreditCardOwnerProvider = () => SINGLE_USER_OWNER_ID) => {
  const creditCards = createCreditCardPrismaRepository(db as unknown as Parameters<typeof createCreditCardPrismaRepository>[0]);
  const movementSummary = createCreditCardMovementSummaryPrismaAdapter(db as unknown as Parameters<typeof createCreditCardMovementSummaryPrismaAdapter>[0]);
  const statements = createCreditCardStatementPrismaRepository(db);
  const service = createCreditCardUseCases({ creditCards, movementSummary, statements });

  return {
    router: createCreditCardsRouter({ service, ownerProvider, idempotencyStore: createPrismaIdempotencyStore(db as unknown as PrismaIdempotencyDb) }),
    service,
  };
};
