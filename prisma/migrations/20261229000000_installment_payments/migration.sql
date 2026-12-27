-- Additive: payment source and funding movement of installments, and the card purchases paid by an item payment.
-- No existing rows are rewritten: every new column is nullable and the new table starts empty.
CREATE TYPE "InstallmentPaymentSource" AS ENUM ('CURRENT_MONTH', 'POCKET', 'EXTERNAL');

ALTER TABLE "CreditCardInstallment" ADD COLUMN "paymentSource" "InstallmentPaymentSource";
ALTER TABLE "CreditCardInstallment" ADD COLUMN "movementId" TEXT;

CREATE TABLE "CreditCardStatementPaymentPurchase" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "movementId" TEXT NOT NULL,

    CONSTRAINT "CreditCardStatementPaymentPurchase_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CreditCardInstallment_movementId_idx" ON "CreditCardInstallment"("movementId");
CREATE UNIQUE INDEX "CreditCardStatementPaymentPurchase_movementId_key" ON "CreditCardStatementPaymentPurchase"("movementId");
CREATE INDEX "CreditCardStatementPaymentPurchase_paymentId_idx" ON "CreditCardStatementPaymentPurchase"("paymentId");

ALTER TABLE "CreditCardInstallment" ADD CONSTRAINT "CreditCardInstallment_movementId_fkey" FOREIGN KEY ("movementId") REFERENCES "Movement"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CreditCardStatementPaymentPurchase" ADD CONSTRAINT "CreditCardStatementPaymentPurchase_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "CreditCardStatementPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CreditCardStatementPaymentPurchase" ADD CONSTRAINT "CreditCardStatementPaymentPurchase_movementId_fkey" FOREIGN KEY ("movementId") REFERENCES "Movement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
