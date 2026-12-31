# Engage compliance evidence

This note records how Engage isolates practice data and which controls the
Postgres row-level security work supports. It is evidence for reviewers, not a
certificate.

## Scope

Engage is multi-tenant. Each practice is a `Tenant`. Application queries already
filter on `tenantId`. Postgres now enforces the same boundary on the connector,
mailbox, AI, and related client-data tables listed below.

`tenant_ai_provider_keys` is not on `master`. Draft PR #176 adds that table. The
RLS migration enables the same tenant policy if the table is already present.
Until #176 lands, there is no live table to cover.

## Tables covered

Connector:

- `grok_connector_tokens`
- `grok_connector_audits`
- `grok_draft_confirmations`
- `mcp_api_keys`

Mailbox:

- `MailMessage`
- `MailAttachment` (via `MailMessage.tenantId`)
- `MailboxSyncState`

AI:

- `xai_usages`
- `voice_pending_changes`
- `mail_ai_reply_drafts`

Client data those features read:

- `Client`
- `Proposal`
- `ProposalService`
- `ProposalDocument`
- `ProposalView`
- `ProposalSignature`

## How the practice is set

The API stores the current practice in AsyncLocalStorage, then runs
`set_config(..., true)` (`SET LOCAL`) inside a Prisma transaction:

- Signed-in sessions: `authenticate` binds `user.tenantId` from the JWT user
  row. `X-Tenant-Id` cannot select or switch the practice.
- Grok connector and MCP: the practice comes from the token row after a hash
  lookup. The request cannot supply the practice.
- Graph mailbox webhook: the practice comes from the `MailboxSyncState` row
  matched by unique `clientState`.
- Public proposal and portal links: the practice comes from the proposal or
  client row matched by the share or portal token.
- Stripe and email webhooks: the practice comes from signed metadata or from
  the proposal row, never from an untrusted tenant header.
- Background jobs: list practice ids from `Tenant` (no RLS), then run each
  practice inside `runWithTenant`. Cross-practice work is only that loop.

A query with no practice set returns no rows on covered tables.

## FORCE ROW LEVEL SECURITY

Postgres table owners bypass RLS unless `FORCE ROW LEVEL SECURITY` is set.
The migration enables RLS on every covered table. It applies FORCE when
`engage_app` owns the table, and when the migration role owns it. If
`engage_app` is not the owner, `ENABLE` already subjects the app role to the
policies. FORCE is still applied for the owner so the owner cannot bypass.

The production database is Neon `engage_london`. The app role is `engage_app`.
Confirm table ownership after migrate:

```sql
SELECT tablename, tableowner, rowsecurity, forcerowsecurity
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;
```

## Migration safety

Migration `20261231140000_tenant_rls` is additive:

- Enables RLS and creates policies
- Adds a unique index on non-null `MailboxSyncState.clientState`
- Does not update or delete practice data

If two mailboxes already share a non-null `clientState`, the unique index
cannot be created. Resolve the duplicate before migrate. New Graph
subscriptions already mint a UUID.

Rollback SQL (Prisma does not run this automatically):

`backend/prisma/migrations/20261231140000_tenant_rls/rollback.sql`

Then:

```bash
npx prisma migrate resolve --rolled-back 20261231140000_tenant_rls
```

## ISO 27001

### A.8.3 Information access restriction

Covered tables reject reads and writes unless `app.tenant_id` matches the row
practice, or a documented lookup key matches a stored secret. Tests in
`backend/tests/rls-isolation.test.ts` show that an unset practice returns
nothing, and that practice A cannot read or write practice B rows.

### A.5.15 Access control

Access control stays in the application (JWT, roles, tenant filters) and is
repeated in the database. `X-Tenant-Id` is ignored as a practice selector.
A mismatched or repeated header is rejected for signed-in sessions.

## SOC 2

### CC6.1 Logical access

Logical access to covered tables requires the current practice to be set for
the transaction. Connector calls take the practice from the token row.
Background jobs that span practices use the documented per-practice loop
only.

## Paths that still rely on application filters

Tables that are not in the list above still depend on application `tenantId`
filters. That includes `User`, `Tenant`, `ActivityLog`, `EmailLog`, `Job`,
and catalogue tables such as `ServiceTemplate`. Login and session lookup
read `User` before a practice is bound.

CI currently connects as a Postgres superuser, which bypasses RLS. Isolation
tests create `engage_app` without `BYPASSRLS` so the policies are actually
exercised.
