import { Prisma, PrismaClient } from '@prisma/client';
import { getTenantStore, tenantAls, type TenantStore } from '../db/tenantContext.js';

// Extend PrismaClient for row-level security and multi-tenancy
const globalForPrisma = global as unknown as { prisma: PrismaClient; prismaBase: PrismaClient };

const prismaClientSingleton = () => {
  return new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
    datasources: {
      db: {
        url: process.env.DATABASE_URL,
      },
    },
  });
};

const basePrisma = globalForPrisma.prismaBase ?? prismaClientSingleton();

function needsRls(store: TenantStore | undefined): boolean {
  if (!store) return false;
  if (store.tenantId) return true;
  const lookup = store.lookup;
  if (!lookup) return false;
  return Boolean(
    lookup.connectorKeyHash ||
    lookup.mcpKeyHash ||
    lookup.mailboxClientState ||
    lookup.proposalShareToken ||
    lookup.clientPortalToken ||
    lookup.proposalIdLookup
  );
}

function delegateName(model: string): string {
  return model.charAt(0).toLowerCase() + model.slice(1);
}

async function applyRlsSettings(tx: Prisma.TransactionClient, store: TenantStore): Promise<void> {
  const lookup = store.lookup ?? {};
  await tx.$executeRaw`
    SELECT
      set_config('app.tenant_id', ${store.tenantId ?? ''}, true),
      set_config('app.connector_key_hash', ${lookup.connectorKeyHash ?? ''}, true),
      set_config('app.mcp_key_hash', ${lookup.mcpKeyHash ?? ''}, true),
      set_config('app.mailbox_client_state', ${lookup.mailboxClientState ?? ''}, true),
      set_config('app.proposal_share_token', ${lookup.proposalShareToken ?? ''}, true),
      set_config('app.client_portal_token', ${lookup.clientPortalToken ?? ''}, true),
      set_config('app.proposal_id_lookup', ${lookup.proposalIdLookup ?? ''}, true)
  `;
}

async function runOnTx(
  tx: Prisma.TransactionClient,
  model: string | undefined,
  operation: string,
  args: unknown
): Promise<unknown> {
  if (model) {
    const delegate = (tx as unknown as Record<string, Record<string, (a: unknown) => unknown>>)[
      delegateName(model)
    ];
    return delegate[operation](args);
  }
  const raw = (tx as unknown as Record<string, (...a: unknown[]) => unknown>)[operation];
  if (typeof raw !== 'function') {
    throw new Error(`Unsupported Prisma operation under RLS: ${operation}`);
  }
  if (Array.isArray(args)) {
    return raw.apply(tx, args);
  }
  return raw.call(tx, args);
}

const extendedPrisma = basePrisma.$extends({
  query: {
    async $allOperations({ model, operation, args, query }) {
      const store = getTenantStore();
      if (store?.tx) {
        return runOnTx(store.tx, model, operation, args);
      }
      if (!needsRls(store)) {
        return query(args);
      }
      return basePrisma.$transaction(async (tx) => {
        await applyRlsSettings(tx, store!);
        return tenantAls.run({ ...store, tx }, () => runOnTx(tx, model, operation, args));
      });
    },
  },
});

type TransactionArg = Parameters<PrismaClient['$transaction']>[0];
type TransactionOptions = Parameters<PrismaClient['$transaction']>[1];

async function rlsTransaction(arg: TransactionArg, options?: TransactionOptions): Promise<unknown> {
  const store = getTenantStore();

  if (typeof arg === 'function') {
    return basePrisma.$transaction(async (tx) => {
      if (needsRls(store)) {
        await applyRlsSettings(tx, store!);
      }
      return tenantAls.run({ ...(store ?? {}), tx }, () =>
        (arg as (client: Prisma.TransactionClient) => Promise<unknown>)(tx)
      );
    }, options);
  }

  if (Array.isArray(arg)) {
    return basePrisma.$transaction(async (tx) => {
      if (needsRls(store)) {
        await applyRlsSettings(tx, store!);
      }
      return tenantAls.run({ ...(store ?? {}), tx }, () => Promise.all(arg));
    }, options);
  }

  return basePrisma.$transaction(arg as never, options);
}

(extendedPrisma as unknown as { $transaction: typeof rlsTransaction }).$transaction =
  rlsTransaction;

export const prisma = (globalForPrisma.prisma ??
  (extendedPrisma as unknown as PrismaClient)) as PrismaClient;

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
  globalForPrisma.prismaBase = basePrisma;
}

// Handle graceful shutdown
process.on('beforeExit', async () => {
  await basePrisma.$disconnect();
});

// Tenant-aware database operations
export class TenantPrismaClient {
  private tenantId: string;

  constructor(tenantId: string) {
    this.tenantId = tenantId;
  }

  // Apply tenant filter to queries
  private withTenant<T extends { tenantId?: string }>(args: T): T {
    return {
      ...args,
      where: {
        ...(args as any).where,
        tenantId: this.tenantId,
      },
    };
  }

  // Client operations
  async findClients(args: any = {}) {
    return prisma.client.findMany(this.withTenant(args));
  }

  async findClientById(id: string) {
    return prisma.client.findFirst({
      where: { id, tenantId: this.tenantId },
    });
  }

  async createClient(data: any) {
    return prisma.client.create({
      data: { ...data, tenantId: this.tenantId },
    });
  }

  // Proposal operations
  async findProposals(args: any = {}) {
    return prisma.proposal.findMany(this.withTenant(args));
  }

  async findProposalById(id: string) {
    return prisma.proposal.findFirst({
      where: { id, tenantId: this.tenantId },
      include: {
        client: true,
        services: true,
        createdBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
  }

  async createProposal(data: any) {
    return prisma.proposal.create({
      data: { ...data, tenantId: this.tenantId },
      include: {
        client: true,
        services: true,
      },
    });
  }

  // Service template operations
  async findServiceTemplates(args: any = {}) {
    return prisma.serviceTemplate.findMany(
      this.withTenant({
        ...args,
        where: {
          ...(args as any).where,
          isActive: true,
        },
      })
    );
  }

  // User operations
  async findUsers(args: any = {}) {
    return prisma.user.findMany(
      this.withTenant({
        ...args,
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          role: true,
          isActive: true,
          lastLoginAt: true,
          createdAt: true,
        },
      })
    );
  }
}

// Health check function
export async function checkDatabaseHealth(): Promise<{ healthy: boolean; error?: string }> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { healthy: true };
  } catch (error: any) {
    return { healthy: false, error: error.message };
  }
}

export default prisma;
