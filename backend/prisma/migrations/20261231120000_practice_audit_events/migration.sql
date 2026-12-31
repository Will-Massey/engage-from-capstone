-- Additive audit trail for connector reads, AI provider calls, approvals and sends.
-- No prompt text, email bodies, tokens or other secrets are stored.

CREATE TABLE "practice_audit_events" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT,
    "action" TEXT NOT NULL,
    "tool" TEXT,
    "record_ids" TEXT NOT NULL DEFAULT '[]',
    "feature" TEXT,
    "provider" TEXT,
    "model" TEXT,
    "prompt_tokens" INTEGER,
    "completion_tokens" INTEGER,
    "total_tokens" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "practice_audit_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "practice_audit_events_tenantId_created_at_idx" ON "practice_audit_events"("tenantId", "created_at");
CREATE INDEX "practice_audit_events_tenantId_action_created_at_idx" ON "practice_audit_events"("tenantId", "action", "created_at");
CREATE INDEX "practice_audit_events_userId_created_at_idx" ON "practice_audit_events"("userId", "created_at");

ALTER TABLE "practice_audit_events"
  ADD CONSTRAINT "practice_audit_events_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "practice_audit_events"
  ADD CONSTRAINT "practice_audit_events_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
