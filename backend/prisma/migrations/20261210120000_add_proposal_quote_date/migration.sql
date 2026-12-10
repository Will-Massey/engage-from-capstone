-- Store the quote (issue) date that proposals already show.
-- The PDF prints "Date" from createdAt, so existing rows copy that timestamp
-- and their valid-until date is left as stored.
ALTER TABLE "Proposal" ADD COLUMN IF NOT EXISTS "quoteDate" TIMESTAMP(3);

UPDATE "Proposal"
SET "quoteDate" = "createdAt"
WHERE "quoteDate" IS NULL;

ALTER TABLE "Proposal" ALTER COLUMN "quoteDate" SET NOT NULL;
