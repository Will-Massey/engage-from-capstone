-- Staff confirmation of a draft's commercial content, required before the
-- Grok connector can send that draft. Existing proposal rows are unchanged.
-- New connector tokens include send_proposals; tokens already minted keep
-- the scopes they were given.

ALTER TABLE "grok_connector_tokens"
  ALTER COLUMN "scopes" SET DEFAULT 'read,draft_proposals,send_proposals';

CREATE TABLE "grok_draft_confirmations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "proposalId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "content_hash" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "grok_draft_confirmations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "grok_draft_confirmations_proposalId_created_at_idx"
  ON "grok_draft_confirmations"("proposalId", "created_at");

CREATE INDEX "grok_draft_confirmations_tenantId_proposalId_idx"
  ON "grok_draft_confirmations"("tenantId", "proposalId");

ALTER TABLE "grok_draft_confirmations"
  ADD CONSTRAINT "grok_draft_confirmations_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "grok_draft_confirmations"
  ADD CONSTRAINT "grok_draft_confirmations_proposalId_fkey"
  FOREIGN KEY ("proposalId") REFERENCES "Proposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "grok_draft_confirmations"
  ADD CONSTRAINT "grok_draft_confirmations_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
