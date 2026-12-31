-- Additive: human approvals queue for automatic client-facing emails.
-- Existing rows and columns are left unchanged.

CREATE TYPE "ClientEmailApprovalStatus" AS ENUM ('PENDING', 'SENT', 'REJECTED', 'EXPIRED');

CREATE TYPE "ClientEmailApprovalSource" AS ENUM (
  'EMAIL_AUTOMATION',
  'PROPOSAL_CHASE',
  'TOUCHPOINT',
  'MAIL_AUTO_REPLY',
  'DOCUMENT_REQUEST'
);

CREATE TABLE "client_email_approvals" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "status" "ClientEmailApprovalStatus" NOT NULL DEFAULT 'PENDING',
  "source" "ClientEmailApprovalSource" NOT NULL,
  "sourceJob" TEXT NOT NULL,
  "sourceKey" TEXT NOT NULL,
  "recipientEmail" TEXT NOT NULL,
  "recipientName" TEXT,
  "subject" TEXT NOT NULL,
  "bodyText" TEXT NOT NULL,
  "bodyHtml" TEXT,
  "replyTo" TEXT,
  "messageType" TEXT NOT NULL,
  "relatedProposalId" TEXT,
  "relatedClientId" TEXT,
  "relatedTouchpointId" TEXT,
  "relatedMailDraftId" TEXT,
  "relatedDocumentRequestId" TEXT,
  "payloadJson" TEXT NOT NULL DEFAULT '{}',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "decidedAt" TIMESTAMP(3),
  "decidedById" TEXT,
  "sentAt" TIMESTAMP(3),
  "rejectReason" TEXT,

  CONSTRAINT "client_email_approvals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "client_email_approvals_tenantId_sourceKey_key"
  ON "client_email_approvals"("tenantId", "sourceKey");

CREATE INDEX "client_email_approvals_tenantId_status_createdAt_idx"
  ON "client_email_approvals"("tenantId", "status", "createdAt");

CREATE INDEX "client_email_approvals_status_expiresAt_idx"
  ON "client_email_approvals"("status", "expiresAt");

ALTER TABLE "client_email_approvals"
  ADD CONSTRAINT "client_email_approvals_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
