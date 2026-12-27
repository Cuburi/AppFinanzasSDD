import { CreditCardValidationError, type CreditCard } from "../../domain/credit-card.js";
import { hasInAppInstallmentPayments, planInstallments, summarizeInstallments } from "../../domain/installment-plan.js";
import type { InstallmentPurchaseInput, InstallmentPurchaseListView, InstallmentPurchaseView } from "../../shared/types.js";
import type {
  CreditCardInstallmentRepository,
  NewCreditCardInstallmentPurchase,
  StoredCreditCardInstallmentPurchase,
} from "../ports/credit-card-installment-repository.port.js";
import type { CreditCardRepository } from "../ports/credit-card-repository.port.js";
import { CreditCardNotFoundError } from "./credit-card-use-cases.js";

import { businessDateFromPrisma, todayInBogota } from "../../../../shared/business-date.js";

const MAX_DESCRIPTION_LENGTH = 120;
const INACTIVE_CARD_MESSAGE = "La tarjeta de crédito debe estar activa para registrar compras a cuotas.";

export class InstallmentPurchaseNotFoundError extends Error {
  public readonly statusCode = 404;

  constructor() {
    super("No se encontró la compra a cuotas.");
    this.name = "InstallmentPurchaseNotFoundError";
  }
}

export class InstallmentPurchaseLockedError extends Error {
  public readonly statusCode = 409;

  constructor() {
    super("La compra ya tiene cuotas pagadas en la app; no se puede editar ni borrar.");
    this.name = "InstallmentPurchaseLockedError";
  }
}

/** Purchase dates are bounded by the Bogotá business day, not the UTC date of the server clock. */
const businessToday = (today?: Date) => (today ? businessDateFromPrisma(today) : todayInBogota());

const normalizeDescription = (value: string) => {
  const description = value.trim();
  if (description === "") throw new CreditCardValidationError("La descripción de la compra es obligatoria.");
  if (description.length > MAX_DESCRIPTION_LENGTH) throw new CreditCardValidationError(`La descripción no puede superar ${MAX_DESCRIPTION_LENGTH} caracteres.`);
  return description;
};

export const toPurchaseView = (purchase: StoredCreditCardInstallmentPurchase): InstallmentPurchaseView => ({
  id: purchase.id,
  creditCardId: purchase.creditCardId,
  description: purchase.description,
  totalAmount: purchase.totalAmount,
  installmentCount: purchase.installmentCount,
  purchaseDate: purchase.purchaseDate,
  installmentsPaidBefore: purchase.installmentsPaidBefore,
  ...summarizeInstallments(purchase.installments),
  installments: purchase.installments.map((installment) => ({ ...installment })),
});

const buildPurchase = (card: CreditCard, input: InstallmentPurchaseInput, today: string): NewCreditCardInstallmentPurchase => {
  if (!card.active) throw new CreditCardValidationError(INACTIVE_CARD_MESSAGE);
  const description = normalizeDescription(input.description);
  const installments = planInstallments({
    totalAmount: input.totalAmount,
    installmentCount: input.installmentCount,
    installmentsPaidBefore: input.installmentsPaidBefore,
    purchaseDate: input.purchaseDate,
    today,
    closingDay: card.closingDay,
  });
  return {
    creditCardId: card.id,
    description,
    totalAmount: input.totalAmount,
    installmentCount: input.installmentCount,
    purchaseDate: input.purchaseDate,
    installmentsPaidBefore: input.installmentsPaidBefore,
    installments,
  };
};

const assertEditable = (current: StoredCreditCardInstallmentPurchase) => {
  if (hasInAppInstallmentPayments(current.installments)) throw new InstallmentPurchaseLockedError();
};

export const createCreditCardInstallmentUseCases = ({
  creditCards,
  installments,
}: {
  creditCards: CreditCardRepository;
  installments: CreditCardInstallmentRepository;
}) => ({
  /** Registers a purchase in 2+ installments. It is not a movement: the month is untouched until installments are paid. */
  async registerInstallmentPurchase(ownerId: string, creditCardId: string, input: InstallmentPurchaseInput, todayInstant?: Date): Promise<InstallmentPurchaseView> {
    const card = await creditCards.findByIdForOwner(ownerId, creditCardId);
    if (!card) throw new CreditCardNotFoundError();
    return toPurchaseView(await installments.create(buildPurchase(card, input, businessToday(todayInstant))));
  },

  async listInstallmentPurchases(ownerId: string, creditCardId: string): Promise<InstallmentPurchaseListView> {
    const card = await creditCards.findByIdForOwner(ownerId, creditCardId);
    if (!card) throw new CreditCardNotFoundError();
    return { creditCardId: card.id, purchases: (await installments.listByCard(card.id)).map(toPurchaseView) };
  },

  async updateInstallmentPurchase(ownerId: string, purchaseId: string, input: InstallmentPurchaseInput, todayInstant?: Date): Promise<InstallmentPurchaseView> {
    const existing = await installments.findByIdForOwner(ownerId, purchaseId);
    if (!existing) throw new InstallmentPurchaseNotFoundError();
    const card = await creditCards.findByIdForOwner(ownerId, existing.creditCardId);
    if (!card) throw new CreditCardNotFoundError();
    const replacement = buildPurchase(card, input, businessToday(todayInstant));
    const updated = await installments.replace(ownerId, purchaseId, replacement, assertEditable);
    if (!updated) throw new InstallmentPurchaseNotFoundError();
    return toPurchaseView(updated);
  },

  async deleteInstallmentPurchase(ownerId: string, purchaseId: string): Promise<void> {
    if (!(await installments.delete(ownerId, purchaseId, assertEditable))) throw new InstallmentPurchaseNotFoundError();
  },
});
