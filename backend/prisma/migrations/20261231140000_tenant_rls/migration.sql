-- Defence in depth: practice isolation in Postgres, keyed on app.tenant_id.
-- Additive only. No row data is changed.
--
-- Session settings (SET LOCAL from the API):
--   app.tenant_id                 current practice
--   app.connector_key_hash        grok connector token lookup
--   app.mcp_key_hash              MCP key lookup
--   app.mailbox_client_state      Graph webhook tenant lookup
--   app.proposal_share_token      public proposal lookup
--   app.client_portal_token       client portal lookup
--   app.proposal_id_lookup        webhook lookup by proposal id, then bind tenant from the row
--
-- FORCE ROW LEVEL SECURITY: table owners bypass RLS unless FORCE is set.
-- FORCE is applied when engage_app owns the table, or when the migration
-- role owns it (the usual case when DATABASE_URL is the owner). When
-- engage_app is not the owner, ENABLE is already enough for the app role;
-- FORCE is still applied if the owner is the migration role so the owner
-- cannot bypass. See COMPLIANCE.md.
--
-- Rollback: backend/prisma/migrations/20261231140000_tenant_rls/rollback.sql

CREATE OR REPLACE FUNCTION app_current_tenant_id()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '');
$$;

CREATE OR REPLACE FUNCTION app_setting(setting_name text)
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting(setting_name, true), '');
$$;

-- clientState must identify at most one mailbox. Multiple NULLs stay allowed.
CREATE UNIQUE INDEX IF NOT EXISTS "MailboxSyncState_clientState_key"
  ON "MailboxSyncState" ("clientState")
  WHERE "clientState" IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Policies: tenantId column matches app.tenant_id exactly.
-- ---------------------------------------------------------------------------

CREATE POLICY tenant_isolation ON "grok_connector_tokens"
  FOR ALL
  USING ("tenantId" = app_current_tenant_id())
  WITH CHECK ("tenantId" = app_current_tenant_id());

CREATE POLICY grok_connector_token_lookup ON "grok_connector_tokens"
  FOR SELECT
  USING ("keyHash" = app_setting('app.connector_key_hash'));

CREATE POLICY tenant_isolation ON "grok_connector_audits"
  FOR ALL
  USING ("tenantId" = app_current_tenant_id())
  WITH CHECK ("tenantId" = app_current_tenant_id());

CREATE POLICY tenant_isolation ON "grok_draft_confirmations"
  FOR ALL
  USING ("tenantId" = app_current_tenant_id())
  WITH CHECK ("tenantId" = app_current_tenant_id());

CREATE POLICY tenant_isolation ON "mcp_api_keys"
  FOR ALL
  USING ("tenantId" = app_current_tenant_id())
  WITH CHECK ("tenantId" = app_current_tenant_id());

CREATE POLICY mcp_api_key_lookup ON "mcp_api_keys"
  FOR SELECT
  USING ("keyHash" = app_setting('app.mcp_key_hash'));

CREATE POLICY tenant_isolation ON "MailMessage"
  FOR ALL
  USING ("tenantId" = app_current_tenant_id())
  WITH CHECK ("tenantId" = app_current_tenant_id());

CREATE POLICY tenant_isolation ON "MailboxSyncState"
  FOR ALL
  USING ("tenantId" = app_current_tenant_id())
  WITH CHECK ("tenantId" = app_current_tenant_id());

CREATE POLICY mailbox_client_state_lookup ON "MailboxSyncState"
  FOR SELECT
  USING ("clientState" = app_setting('app.mailbox_client_state'));

CREATE POLICY tenant_isolation ON "mail_ai_reply_drafts"
  FOR ALL
  USING ("tenantId" = app_current_tenant_id())
  WITH CHECK ("tenantId" = app_current_tenant_id());

CREATE POLICY tenant_isolation ON "xai_usages"
  FOR ALL
  USING ("tenantId" = app_current_tenant_id())
  WITH CHECK ("tenantId" = app_current_tenant_id());

CREATE POLICY tenant_isolation ON "voice_pending_changes"
  FOR ALL
  USING ("tenantId" = app_current_tenant_id())
  WITH CHECK ("tenantId" = app_current_tenant_id());

CREATE POLICY tenant_isolation ON "Client"
  FOR ALL
  USING ("tenantId" = app_current_tenant_id())
  WITH CHECK ("tenantId" = app_current_tenant_id());

CREATE POLICY client_portal_token_lookup ON "Client"
  FOR SELECT
  USING ("portalToken" = app_setting('app.client_portal_token'));

CREATE POLICY tenant_isolation ON "Proposal"
  FOR ALL
  USING ("tenantId" = app_current_tenant_id())
  WITH CHECK ("tenantId" = app_current_tenant_id());

CREATE POLICY proposal_share_token_lookup ON "Proposal"
  FOR SELECT
  USING ("shareToken" = app_setting('app.proposal_share_token'));

CREATE POLICY proposal_id_lookup ON "Proposal"
  FOR SELECT
  USING (id = app_setting('app.proposal_id_lookup'));

-- Child tables inherit the parent practice. Matches application joins.
CREATE POLICY tenant_isolation ON "MailAttachment"
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM "MailMessage" m
      WHERE m.id = "MailAttachment"."messageId"
        AND m."tenantId" = app_current_tenant_id()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "MailMessage" m
      WHERE m.id = "MailAttachment"."messageId"
        AND m."tenantId" = app_current_tenant_id()
    )
  );

CREATE POLICY tenant_isolation ON "ProposalService"
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM "Proposal" p
      WHERE p.id = "ProposalService"."proposalId"
        AND p."tenantId" = app_current_tenant_id()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "Proposal" p
      WHERE p.id = "ProposalService"."proposalId"
        AND p."tenantId" = app_current_tenant_id()
    )
  );

CREATE POLICY tenant_isolation ON "ProposalDocument"
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM "Proposal" p
      WHERE p.id = "ProposalDocument"."proposalId"
        AND p."tenantId" = app_current_tenant_id()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "Proposal" p
      WHERE p.id = "ProposalDocument"."proposalId"
        AND p."tenantId" = app_current_tenant_id()
    )
  );

CREATE POLICY tenant_isolation ON "ProposalView"
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM "Proposal" p
      WHERE p.id = "ProposalView"."proposalId"
        AND p."tenantId" = app_current_tenant_id()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "Proposal" p
      WHERE p.id = "ProposalView"."proposalId"
        AND p."tenantId" = app_current_tenant_id()
    )
  );

CREATE POLICY tenant_isolation ON "ProposalSignature"
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM "Proposal" p
      WHERE p.id = "ProposalSignature"."proposalId"
        AND p."tenantId" = app_current_tenant_id()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "Proposal" p
      WHERE p.id = "ProposalSignature"."proposalId"
        AND p."tenantId" = app_current_tenant_id()
    )
  );

-- tenant_ai_provider_keys is not on master. Draft PR #176 adds that table.
-- If it is already present, cover it with the same tenant policy.
DO $$
BEGIN
  IF to_regclass('public.tenant_ai_provider_keys') IS NOT NULL THEN
    EXECUTE 'CREATE POLICY tenant_isolation ON tenant_ai_provider_keys
      FOR ALL
      USING ("tenantId" = app_current_tenant_id())
      WITH CHECK ("tenantId" = app_current_tenant_id())';
  END IF;
END $$;

-- Enable RLS, then FORCE where the owner would otherwise bypass policies.
DO $$
DECLARE
  tbl text;
  owner_name text;
  covered text[] := ARRAY[
    'grok_connector_tokens',
    'grok_connector_audits',
    'grok_draft_confirmations',
    'mcp_api_keys',
    'MailMessage',
    'MailAttachment',
    'MailboxSyncState',
    'mail_ai_reply_drafts',
    'xai_usages',
    'voice_pending_changes',
    'Client',
    'Proposal',
    'ProposalService',
    'ProposalDocument',
    'ProposalView',
    'ProposalSignature',
    'tenant_ai_provider_keys'
  ];
BEGIN
  FOREACH tbl IN ARRAY covered LOOP
    IF to_regclass(format('public.%I', tbl)) IS NULL THEN
      CONTINUE;
    END IF;

    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);

    SELECT c.relowner::regrole::text
      INTO owner_name
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = tbl;

    -- FORCE when engage_app owns the table (owners bypass RLS without FORCE),
    -- and when the migration role owns it. Documented in COMPLIANCE.md.
    IF owner_name = 'engage_app' OR owner_name = current_user THEN
      EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    END IF;
  END LOOP;
END $$;
