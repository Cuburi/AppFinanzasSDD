-- Additive: the part of a single-installment card purchase deferred to the next month.
-- No existing rows are rewritten: the new table starts empty.
CREATE TYPE "CardPurchaseSplitStatus" AS ENUM ('PENDING', 'APPLIED', 'POCKET', 'EXTERNAL');

CREATE TABLE "CardPurchaseSplit" (
    "id" TEXT NOT NULL,
    "movementId" TEXT NOT NULL,
    "nextMonthAmount" DECIMAL(12,2) NOT NULL,
    "nextTemplateSubcategoryId" TEXT,
    "status" "CardPurchaseSplitStatus" NOT NULL DEFAULT 'PENDING',
    "resolutionMovementId" TEXT,
    "resolvedAt" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CardPurchaseSplit_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CardPurchaseSplit_nextMonthAmount_positive" CHECK ("nextMonthAmount" > 0)
);

CREATE UNIQUE INDEX "CardPurchaseSplit_movementId_key" ON "CardPurchaseSplit"("movementId");
CREATE UNIQUE INDEX "CardPurchaseSplit_resolutionMovementId_key" ON "CardPurchaseSplit"("resolutionMovementId");
CREATE INDEX "CardPurchaseSplit_status_idx" ON "CardPurchaseSplit"("status");
CREATE INDEX "CardPurchaseSplit_nextTemplateSubcategoryId_idx" ON "CardPurchaseSplit"("nextTemplateSubcategoryId");

ALTER TABLE "CardPurchaseSplit" ADD CONSTRAINT "CardPurchaseSplit_movementId_fkey" FOREIGN KEY ("movementId") REFERENCES "Movement"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CardPurchaseSplit" ADD CONSTRAINT "CardPurchaseSplit_nextTemplateSubcategoryId_fkey" FOREIGN KEY ("nextTemplateSubcategoryId") REFERENCES "TemplateSubcategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CardPurchaseSplit" ADD CONSTRAINT "CardPurchaseSplit_resolutionMovementId_fkey" FOREIGN KEY ("resolutionMovementId") REFERENCES "Movement"("id") ON DELETE SET NULL ON UPDATE CASCADE;
