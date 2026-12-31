/** The pending part of a split card purchase (next month's amount) of a card expense, read to guard statement payments (S6). */
export type PendingPurchaseSplit = {
  splitId: string;
  /** The card expense that was split. */
  movementId: string;
  description: string | null;
  /** The part still owed for the next month. */
  amount: number;
  /** Date of the purchase, YYYY-MM-DD. */
  occurredAt: string;
};

export type CreditCardPurchaseSplitPort = {
  /** PENDING splits of card expenses of the card dated inside the (inclusive) statement period. */
  listPendingInPeriod(creditCardId: string, periodStart: string, periodEnd: string): Promise<PendingPurchaseSplit[]>;
};
