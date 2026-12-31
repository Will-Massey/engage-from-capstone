-- Additive only. Existing connector tokens keep a null expires_at, so they
-- continue to work with no expiry until an admin rotates them.

ALTER TABLE "grok_connector_tokens" ADD COLUMN "expires_at" TIMESTAMP(3);

CREATE INDEX "grok_connector_tokens_expires_at_idx" ON "grok_connector_tokens"("expires_at");

CREATE TABLE "tenant_ai_provider_keys" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "wrapped_dek" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "encryption_key_id" TEXT NOT NULL,
    "key_last_four" TEXT NOT NULL,
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_ai_provider_keys_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "tenant_ai_provider_keys_tenantId_provider_key" ON "tenant_ai_provider_keys"("tenantId", "provider");
CREATE INDEX "tenant_ai_provider_keys_tenantId_idx" ON "tenant_ai_provider_keys"("tenantId");

ALTER TABLE "tenant_ai_provider_keys"
  ADD CONSTRAINT "tenant_ai_provider_keys_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "tenant_ai_provider_keys"
  ADD CONSTRAINT "tenant_ai_provider_keys_created_by_user_id_fkey"
  FOREIGN KEY ("created_by_user_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
