-- Additive: frozen closed statements and their payments. No existing rows are rewritten.
CREATE TABLE "CreditCardStatement" (
    "id" TEXT NOT NULL,
    "creditCardId" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "cutoffDate" DATE NOT NULL,
    "dueDate" DATE NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditCardStatement_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CreditCardStatement_amount_check" CHECK ("amount" >= 0),
    CONSTRAINT "CreditCardStatement_period_check" CHECK ("periodStart" <= "periodEnd" AND "cutoffDate" = "periodEnd" AND "dueDate" > "cutoffDate")
);

CREATE TABLE "CreditCardStatementPayment" (
    "id" TEXT NOT NULL,
    "statementId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "paidAt" DATE NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditCardStatementPayment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CreditCardStatementPayment_amount_check" CHECK ("amount" > 0)
);

CREATE UNIQUE INDEX "CreditCardStatement_creditCardId_cutoffDate_key" ON "CreditCardStatement"("creditCardId", "cutoffDate");
CREATE INDEX "CreditCardStatementPayment_statementId_idx" ON "CreditCardStatementPayment"("statementId");

ALTER TABLE "CreditCardStatement" ADD CONSTRAINT "CreditCardStatement_creditCardId_fkey" FOREIGN KEY ("creditCardId") REFERENCES "CreditCard"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CreditCardStatementPayment" ADD CONSTRAINT "CreditCardStatementPayment_statementId_fkey" FOREIGN KEY ("statementId") REFERENCES "CreditCardStatement"("id") ON DELETE CASCADE ON UPDATE CASCADE;
