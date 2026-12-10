-- Store the quote (issue) date proposals show.
-- Backfill is the Europe/London calendar day of createdAt, at 12:00 UTC,
-- so a late-evening summer row stays on the London day. validUntil is unchanged.
ALTER TABLE "Proposal" ADD COLUMN IF NOT EXISTS "quoteDate" TIMESTAMP(3);

UPDATE "Proposal"
SET "quoteDate" = (
  (timezone('Europe/London', "createdAt" AT TIME ZONE 'UTC'))::date::timestamp
  + interval '12 hours'
)
WHERE "quoteDate" IS NULL;

ALTER TABLE "Proposal" ALTER COLUMN "quoteDate" SET NOT NULL;
