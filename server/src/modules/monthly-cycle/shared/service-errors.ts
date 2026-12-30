export class DomainError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "DomainError";
  }
}

export class SemanticError extends DomainError {
  constructor(
    public readonly code: string,
    statusCode: number,
    message: string,
  ) {
    super(statusCode, message);
    this.name = "SemanticError";
  }
}

/**
 * A rule of a split card purchase itself (it does not exist, it belongs to another month, it is not pending, no subcategory to apply it to).
 * It depends only on the split, so a route may store it as the definitive answer of an Idempotency-Key; funding errors
 * (pocket funds, month state) stay plain DomainErrors and are never stored.
 */
export class CardPurchaseSplitRuleError extends DomainError {
  constructor(statusCode: number, message: string) {
    super(statusCode, message);
    this.name = "CardPurchaseSplitRuleError";
  }
}
