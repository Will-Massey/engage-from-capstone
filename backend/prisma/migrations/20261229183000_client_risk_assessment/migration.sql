-- Practice-recorded client risk assessment. No automated provider is involved.
CREATE TYPE "ClientRiskRating" AS ENUM ('NOT_ASSESSED', 'LOW', 'MEDIUM', 'HIGH');

ALTER TABLE "Client" ADD COLUMN "riskRating" "ClientRiskRating" NOT NULL DEFAULT 'NOT_ASSESSED';
ALTER TABLE "Client" ADD COLUMN "riskAssessmentNotes" TEXT;
ALTER TABLE "Client" ADD COLUMN "riskAssessedAt" TIMESTAMP(3);
ALTER TABLE "Client" ADD COLUMN "riskAssessedByUserId" TEXT;
ALTER TABLE "Client" ADD COLUMN "riskReviewDueAt" TIMESTAMP(3);
