/**
 * Postgres RLS isolation. Runs as a non-superuser role so policies apply.
 * Superuser connections bypass RLS and would hide a missing tenant bind.
 */
import { PrismaClient } from '@prisma/client';
import { execSync } from 'child_process';

const ADMIN_URL = process.env.DATABASE_URL || 'postgresql://test:test@localhost:5432/engage_test';

const APP_ROLE = 'engage_app';
const APP_PASSWORD = 'engage_app_rls_test';

function appUrl(): string {
  const url = new URL(ADMIN_URL);
  url.username = APP_ROLE;
  url.password = APP_PASSWORD;
  return url.toString();
}

const COVERED_TENANT_TABLES = [
  'grok_connector_tokens',
  'grok_connector_audits',
  'grok_draft_confirmations',
  'mcp_api_keys',
  'MailMessage',
  'MailboxSyncState',
  'mail_ai_reply_drafts',
  'xai_usages',
  'voice_pending_changes',
  'Client',
  'Proposal',
] as const;

const CHILD_TABLES = [
  'MailAttachment',
  'ProposalService',
  'ProposalDocument',
  'ProposalView',
  'ProposalSignature',
] as const;

describe('tenant row-level security', () => {
  const admin = new PrismaClient({ datasources: { db: { url: ADMIN_URL } } });
  let app: PrismaClient;
  const suffix = `rls${Date.now()}`;
  const tenantA = `tenant-a-${suffix}`;
  const tenantB = `tenant-b-${suffix}`;
  const userA = `user-a-${suffix}`;
  const userB = `user-b-${suffix}`;
  const clientA = `client-a-${suffix}`;
  const clientB = `client-b-${suffix}`;
  const proposalA = `proposal-a-${suffix}`;
  const proposalB = `proposal-b-${suffix}`;

  async function asTenant<T>(
    tenantId: string | null,
    fn: (tx: PrismaClient) => Promise<T>
  ): Promise<T> {
    return app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId ?? ''}, true)`;
      return fn(tx as unknown as PrismaClient);
    });
  }

  beforeAll(async () => {
    try {
      execSync('npx prisma migrate deploy', {
        cwd: `${__dirname}/..`,
        env: { ...process.env, DATABASE_URL: ADMIN_URL },
        stdio: 'pipe',
      });
    } catch {
      // CI already runs migrate deploy before the suite.
    }

    await admin.$executeRawUnsafe(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${APP_ROLE}') THEN
          CREATE ROLE ${APP_ROLE} LOGIN PASSWORD '${APP_PASSWORD}' NOSUPERUSER NOBYPASSRLS;
        ELSE
          ALTER ROLE ${APP_ROLE} LOGIN PASSWORD '${APP_PASSWORD}' NOSUPERUSER NOBYPASSRLS;
        END IF;
      END $$;
    `);
    await admin.$executeRawUnsafe(
      `GRANT CONNECT ON DATABASE ${new URL(ADMIN_URL).pathname.slice(1)} TO ${APP_ROLE}`
    );
    await admin.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO ${APP_ROLE}`);
    await admin.$executeRawUnsafe(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${APP_ROLE}`
    );
    await admin.$executeRawUnsafe(
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE}`
    );
    await admin.$executeRawUnsafe(
      `GRANT EXECUTE ON FUNCTION app_current_tenant_id() TO ${APP_ROLE}`
    );
    await admin.$executeRawUnsafe(`GRANT EXECUTE ON FUNCTION app_setting(text) TO ${APP_ROLE}`);

    app = new PrismaClient({ datasources: { db: { url: appUrl() } } });

    await admin.$executeRaw`
      INSERT INTO "Tenant" (id, subdomain, name, "updatedAt")
      VALUES
        (${tenantA}, ${`a-${suffix}`}, 'Practice A', NOW()),
        (${tenantB}, ${`b-${suffix}`}, 'Practice B', NOW())
    `;
    await admin.$executeRaw`
      INSERT INTO "User" (id, email, "passwordHash", "firstName", "lastName", role, "tenantId", "updatedAt")
      VALUES
        (${userA}, ${`a-${suffix}@example.test`}, 'x', 'Ann', 'A', 'ADMIN', ${tenantA}, NOW()),
        (${userB}, ${`b-${suffix}@example.test`}, 'x', 'Ben', 'B', 'ADMIN', ${tenantB}, NOW())
    `;
    await admin.$executeRaw`
      INSERT INTO "Client" (id, name, "contactEmail", "companyType", "tenantId", "updatedAt")
      VALUES
        (${clientA}, 'Client A', ${`ca-${suffix}@example.test`}, 'LIMITED_COMPANY', ${tenantA}, NOW()),
        (${clientB}, 'Client B', ${`cb-${suffix}@example.test`}, 'LIMITED_COMPANY', ${tenantB}, NOW())
    `;
    await admin.$executeRaw`
      INSERT INTO "Proposal" (id, reference, title, status, "quoteDate", "validUntil", "tenantId", "clientId", "createdById", "updatedAt")
      VALUES
        (${proposalA}, ${`RA-${suffix}`}, 'Proposal A', 'DRAFT', NOW(), NOW() + interval '30 days', ${tenantA}, ${clientA}, ${userA}, NOW()),
        (${proposalB}, ${`RB-${suffix}`}, 'Proposal B', 'DRAFT', NOW(), NOW() + interval '30 days', ${tenantB}, ${clientB}, ${userB}, NOW())
    `;
    await admin.$executeRaw`
      INSERT INTO "ProposalService" (id, name, "proposalId", "displayPricePence", "unitPricePence", "lineTotalPence")
      VALUES
        (${`ps-a-${suffix}`}, 'Line A', ${proposalA}, 1000, 1000, 1000),
        (${`ps-b-${suffix}`}, 'Line B', ${proposalB}, 1000, 1000, 1000)
    `;
    await admin.$executeRaw`
      INSERT INTO "ProposalDocument" (id, name, "fileUrl", "fileType", "fileSize", "proposalId")
      VALUES
        (${`pd-a-${suffix}`}, 'a.pdf', '/a.pdf', 'application/pdf', 10, ${proposalA}),
        (${`pd-b-${suffix}`}, 'b.pdf', '/b.pdf', 'application/pdf', 10, ${proposalB})
    `;
    await admin.$executeRaw`
      INSERT INTO "ProposalView" (id, "proposalId")
      VALUES (${`pv-a-${suffix}`}, ${proposalA}), (${`pv-b-${suffix}`}, ${proposalB})
    `;
    await admin.$executeRaw`
      INSERT INTO "ProposalSignature" (id, "signedBy", "signedByRole", "proposalId", "agreementVersion", "agreementAccepted")
      VALUES
        (${`sig-a-${suffix}`}, 'Ann', 'Director', ${proposalA}, '1', true),
        (${`sig-b-${suffix}`}, 'Ben', 'Director', ${proposalB}, '1', true)
    `;
    await admin.$executeRaw`
      INSERT INTO "MailMessage" (id, provider, "externalId", direction, "fromAddress", "toAddresses", subject, "receivedAt", "updatedAt", "tenantId")
      VALUES
        (${`mm-a-${suffix}`}, 'SMTP', ${`ext-a-${suffix}`}, 'INBOUND', 'a@example.test', 'p@example.test', 'A', NOW(), NOW(), ${tenantA}),
        (${`mm-b-${suffix}`}, 'SMTP', ${`ext-b-${suffix}`}, 'INBOUND', 'b@example.test', 'p@example.test', 'B', NOW(), NOW(), ${tenantB})
    `;
    await admin.$executeRaw`
      INSERT INTO "MailAttachment" (id, "externalId", name, "contentType", "sizeBytes", "messageId")
      VALUES
        (${`ma-a-${suffix}`}, 'att-a', 'a.txt', 'text/plain', 1, ${`mm-a-${suffix}`}),
        (${`ma-b-${suffix}`}, 'att-b', 'b.txt', 'text/plain', 1, ${`mm-b-${suffix}`})
    `;
    await admin.$executeRaw`
      INSERT INTO "MailboxSyncState" (id, provider, "tenantId", "clientState")
      VALUES
        (${`ms-a-${suffix}`}, 'MICROSOFT365', ${tenantA}, ${`cs-a-${suffix}`}),
        (${`ms-b-${suffix}`}, 'MICROSOFT365', ${tenantB}, ${`cs-b-${suffix}`})
    `;
    await admin.$executeRaw`
      INSERT INTO mail_ai_reply_drafts (id, "tenantId", "inboundMessageId", "conversationId", subject, "bodyText", status)
      VALUES
        (${`ai-a-${suffix}`}, ${tenantA}, ${`mm-a-${suffix}`}, 'conv-a', 'A', 'body', 'pending'),
        (${`ai-b-${suffix}`}, ${tenantB}, ${`mm-b-${suffix}`}, 'conv-b', 'B', 'body', 'pending')
    `;
    await admin.$executeRaw`
      INSERT INTO grok_connector_tokens (id, "userId", "tenantId", name, prefix, "keyHash", scopes, created_at)
      VALUES
        (${`gt-a-${suffix}`}, ${userA}, ${tenantA}, 'A', 'eng_grok_a', ${`hash-a-${suffix}`}, 'read', NOW()),
        (${`gt-b-${suffix}`}, ${userB}, ${tenantB}, 'B', 'eng_grok_b', ${`hash-b-${suffix}`}, 'read', NOW())
    `;
    await admin.$executeRaw`
      INSERT INTO grok_connector_audits (id, "tokenId", "userId", "tenantId", tool, summary, changes, created_at)
      VALUES
        (${`ga-a-${suffix}`}, ${`gt-a-${suffix}`}, ${userA}, ${tenantA}, 'list', 'A', '{}', NOW()),
        (${`ga-b-${suffix}`}, ${`gt-b-${suffix}`}, ${userB}, ${tenantB}, 'list', 'B', '{}', NOW())
    `;
    await admin.$executeRaw`
      INSERT INTO grok_draft_confirmations (id, "tenantId", "proposalId", "userId", content_hash, created_at)
      VALUES
        (${`gc-a-${suffix}`}, ${tenantA}, ${proposalA}, ${userA}, 'hash-a', NOW()),
        (${`gc-b-${suffix}`}, ${tenantB}, ${proposalB}, ${userB}, 'hash-b', NOW())
    `;
    await admin.$executeRaw`
      INSERT INTO mcp_api_keys (id, "tenantId", name, prefix, "keyHash", scopes, created_at)
      VALUES
        (${`mk-a-${suffix}`}, ${tenantA}, 'A', 'eng_mcp_a', ${`mcp-a-${suffix}`}, 'read', NOW()),
        (${`mk-b-${suffix}`}, ${tenantB}, 'B', 'eng_mcp_b', ${`mcp-b-${suffix}`}, 'read', NOW())
    `;
    await admin.$executeRaw`
      INSERT INTO xai_usages (id, "userId", "tenantId", started_at, seconds, created_at)
      VALUES
        (${`xu-a-${suffix}`}, ${userA}, ${tenantA}, NOW(), 1, NOW()),
        (${`xu-b-${suffix}`}, ${userB}, ${tenantB}, NOW(), 1, NOW())
    `;
    await admin.$executeRaw`
      INSERT INTO voice_pending_changes (id, "userId", "tenantId", tool, summary, before_json, after_json, payload, status, expires_at, created_at)
      VALUES
        (${`vp-a-${suffix}`}, ${userA}, ${tenantA}, 'note', 'A', '{}', '{}', '{}', 'PENDING', NOW() + interval '2 minutes', NOW()),
        (${`vp-b-${suffix}`}, ${userB}, ${tenantB}, 'note', 'B', '{}', '{}', '{}', 'PENDING', NOW() + interval '2 minutes', NOW())
    `;
  }, 120000);

  afterAll(async () => {
    await admin.$executeRaw`DELETE FROM "ProposalSignature" WHERE "proposalId" IN (${proposalA}, ${proposalB})`;
    await admin.$executeRaw`DELETE FROM "Tenant" WHERE id IN (${tenantA}, ${tenantB})`;
    await app?.$disconnect();
    await admin.$disconnect();
  });

  it('returns no covered rows when app.tenant_id is unset', async () => {
    for (const table of COVERED_TENANT_TABLES) {
      const rows = await asTenant(null, (tx) =>
        tx.$queryRawUnsafe<Array<{ n: bigint }>>(
          `SELECT COUNT(*)::bigint AS n FROM "${table}" WHERE "tenantId" IN ('${tenantA}', '${tenantB}')`
        )
      );
      expect(Number(rows[0].n)).toBe(0);
    }
    for (const table of CHILD_TABLES) {
      const rows = await asTenant(null, (tx) =>
        tx.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT COUNT(*)::bigint AS n FROM "${table}"`)
      );
      expect(Number(rows[0].n)).toBe(0);
    }
  });

  it('lets tenant A read only tenant A rows on each covered table', async () => {
    for (const table of COVERED_TENANT_TABLES) {
      const rows = await asTenant(tenantA, (tx) =>
        tx.$queryRawUnsafe<Array<{ tenantId: string }>>(
          `SELECT "tenantId" FROM "${table}" WHERE "tenantId" IN ('${tenantA}', '${tenantB}')`
        )
      );
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.tenantId === tenantA)).toBe(true);
    }
  });

  it('lets tenant A read only tenant A child rows', async () => {
    const services = await asTenant(
      tenantA,
      (tx) =>
        tx.$queryRaw<
          Array<{ id: string }>
        >`SELECT id FROM "ProposalService" WHERE id IN (${`ps-a-${suffix}`}, ${`ps-b-${suffix}`})`
    );
    expect(services.map((r) => r.id)).toEqual([`ps-a-${suffix}`]);

    const attachments = await asTenant(
      tenantA,
      (tx) =>
        tx.$queryRaw<
          Array<{ id: string }>
        >`SELECT id FROM "MailAttachment" WHERE id IN (${`ma-a-${suffix}`}, ${`ma-b-${suffix}`})`
    );
    expect(attachments.map((r) => r.id)).toEqual([`ma-a-${suffix}`]);
  });

  it('stops tenant A writing tenant B rows', async () => {
    const updated = await asTenant(
      tenantA,
      (tx) => tx.$executeRaw`UPDATE "Client" SET name = 'Hijacked' WHERE id = ${clientB}`
    );
    expect(updated).toBe(0);

    const stillB = await admin.$queryRaw<
      Array<{ name: string }>
    >`SELECT name FROM "Client" WHERE id = ${clientB}`;
    expect(stillB[0].name).toBe('Client B');

    await expect(
      asTenant(
        tenantA,
        (tx) =>
          tx.$executeRaw`
          INSERT INTO "Client" (id, name, "contactEmail", "companyType", "tenantId", "updatedAt")
          VALUES (${`client-x-${suffix}`}, 'Cross', ${`cx-${suffix}@example.test`}, 'LIMITED_COMPANY', ${tenantB}, NOW())
        `
      )
    ).rejects.toThrow();
  });

  it('resolves a connector token by hash without a tenant, then isolates by the token practice', async () => {
    const found = await app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.connector_key_hash', ${`hash-a-${suffix}`}, true)`;
      return tx.$queryRaw<Array<{ tenantId: string }>>`
        SELECT "tenantId" FROM grok_connector_tokens WHERE "keyHash" = ${`hash-a-${suffix}`}
      `;
    });
    expect(found).toEqual([{ tenantId: tenantA }]);
  });

  it('resolves mailbox clientState uniquely', async () => {
    const found = await app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.mailbox_client_state', ${`cs-a-${suffix}`}, true)`;
      return tx.$queryRaw<Array<{ tenantId: string }>>`
        SELECT "tenantId" FROM "MailboxSyncState" WHERE "clientState" = ${`cs-a-${suffix}`}
      `;
    });
    expect(found).toEqual([{ tenantId: tenantA }]);
  });
});
