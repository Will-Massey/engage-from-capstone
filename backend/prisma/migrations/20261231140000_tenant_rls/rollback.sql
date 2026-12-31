-- Rollback for 20261231140000_tenant_rls.
-- Prisma migrate does not run this file. Apply it by hand against the same
-- database, then mark the migration rolled back if needed:
--   npx prisma migrate resolve --rolled-back 20261231140000_tenant_rls
--
-- This drops policies and disables RLS. It does not change row data.
-- The unique clientState index is left in place: it is a correctness fix
-- and dropping it is not required to restore pre-RLS query behaviour.

DO $$
DECLARE
  tbl text;
  pol record;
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

    FOR pol IN
      SELECT policyname
        FROM pg_policies
       WHERE schemaname = 'public' AND tablename = tbl
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I', pol.policyname, tbl);
    END LOOP;

    EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;

DROP FUNCTION IF EXISTS app_setting(text);
DROP FUNCTION IF EXISTS app_current_tenant_id();
