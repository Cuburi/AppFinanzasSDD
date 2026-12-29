-- Additive: credit-card purchases in installments and their installments. No existing rows are rewritten.
CREATE TABLE "CreditCardInstallmentPurchase" (
    "id" TEXT NOT NULL,
    "creditCardId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "totalAmount" DECIMAL(12,2) NOT NULL,
    "installmentCount" INTEGER NOT NULL,
    "purchaseDate" DATE NOT NULL,
    "installmentsPaidBefore" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CreditCardInstallmentPurchase_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CreditCardInstallmentPurchase_total_check" CHECK ("totalAmount" > 0),
    CONSTRAINT "CreditCardInstallmentPurchase_count_check" CHECK ("installmentCount" BETWEEN 2 AND 120),
    CONSTRAINT "CreditCardInstallmentPurchase_paid_before_check" CHECK ("installmentsPaidBefore" >= 0 AND "installmentsPaidBefore" < "installmentCount")
);

CREATE TABLE "CreditCardInstallment" (
    "id" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "cutoffDate" DATE NOT NULL,
    "paidBeforeTracking" BOOLEAN NOT NULL DEFAULT false,
    "paidAt" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditCardInstallment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CreditCardInstallment_amount_check" CHECK ("amount" > 0),
    CONSTRAINT "CreditCardInstallment_number_check" CHECK ("number" >= 1)
);

CREATE INDEX "CreditCardInstallmentPurchase_creditCardId_purchaseDate_idx" ON "CreditCardInstallmentPurchase"("creditCardId", "purchaseDate");
CREATE UNIQUE INDEX "CreditCardInstallment_purchaseId_number_key" ON "CreditCardInstallment"("purchaseId", "number");
CREATE INDEX "CreditCardInstallment_cutoffDate_idx" ON "CreditCardInstallment"("cutoffDate");

ALTER TABLE "CreditCardInstallmentPurchase" ADD CONSTRAINT "CreditCardInstallmentPurchase_creditCardId_fkey" FOREIGN KEY ("creditCardId") REFERENCES "CreditCard"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CreditCardInstallment" ADD CONSTRAINT "CreditCardInstallment_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "CreditCardInstallmentPurchase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
