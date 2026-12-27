-- Additive: statements frozen from now on include the installments of their cutoff. Existing rows keep false (v1.0 numbers).
ALTER TABLE "CreditCardStatement" ADD COLUMN "includesInstallments" BOOLEAN NOT NULL DEFAULT false;
