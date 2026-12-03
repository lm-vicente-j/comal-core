-- Historical rows remain NULL: timestamps cannot prove a shared collection.
ALTER TABLE "sales" ADD COLUMN "receiptCollectionId" UUID;
CREATE INDEX "sales_receiptCollectionId_idx" ON "sales"("receiptCollectionId");
