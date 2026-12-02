-- Rename the savings ledger in place without discarding rows or operation receipts.
ALTER TABLE "savings_movement" RENAME COLUMN "description" TO "operationDetails";
ALTER TABLE "savings_movement" RENAME COLUMN "type" TO "balanceDirection";
ALTER TABLE "savings_goal" RENAME COLUMN "status" TO "fundingStatus";
ALTER TABLE "goal_contribution" RENAME TO "savings_goal_movement";
ALTER TABLE "savings_goal_movement" RENAME COLUMN "amountCents" TO "balanceChangeCents";
ALTER TABLE "savings_goal_movement" RENAME COLUMN "note" TO "operationDetails";
ALTER TABLE "savings_goal_movement" RENAME CONSTRAINT "goal_contribution_pkey" TO "savings_goal_movement_pkey";
ALTER TABLE "savings_goal_movement" RENAME CONSTRAINT "goal_contribution_goalId_fkey" TO "savings_goal_movement_goalId_fkey";
ALTER INDEX "goal_contribution_goalId_idx" RENAME TO "savings_goal_movement_goalId_idx";
ALTER SEQUENCE "goal_contribution_id_seq" RENAME TO "savings_goal_movement_id_seq";
