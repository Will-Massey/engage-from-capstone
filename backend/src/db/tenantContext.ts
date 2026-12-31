import { AsyncLocalStorage } from 'async_hooks';
import type { NextFunction, Request, Response } from 'express';
import type { Prisma } from '@prisma/client';

/**
 * Request and job scoped practice (tenant) context for Postgres RLS.
 *
 * `app.tenant_id` is applied with SET LOCAL inside a transaction so pooled
 * connections cannot leak a practice id to the next request.
 *
 * Lookup keys are narrow, documented exceptions used only to resolve a
 * practice from a stored secret (connector token hash, mailbox clientState,
 * proposal share token, client portal token). The practice is then taken
 * from that row, never from the request.
 */

export type TenantLookup = {
  connectorKeyHash?: string;
  mcpKeyHash?: string;
  mailboxClientState?: string;
  proposalShareToken?: string;
  clientPortalToken?: string;
  proposalIdLookup?: string;
};

export type TenantStore = {
  tenantId?: string;
  lookup?: TenantLookup;
  tx?: Prisma.TransactionClient;
};

export const tenantAls = new AsyncLocalStorage<TenantStore>();

export function getTenantStore(): TenantStore | undefined {
  return tenantAls.getStore();
}

export function getBoundTenantId(): string | undefined {
  return tenantAls.getStore()?.tenantId;
}

/** Start an empty store for this HTTP request so later binds cannot leak. */
export function tenantContextMiddleware(_req: Request, _res: Response, next: NextFunction): void {
  tenantAls.run({}, () => next());
}

/** Bind the current practice on the request store. Never reads X-Tenant-Id. */
export function bindRequestTenant(tenantId: string): void {
  const store = tenantAls.getStore();
  if (store) {
    store.tenantId = tenantId;
    store.lookup = undefined;
    return;
  }
  tenantAls.enterWith({ tenantId });
}

export async function runWithTenant<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
  return tenantAls.run({ tenantId }, fn);
}

export async function runWithLookup<T>(lookup: TenantLookup, fn: () => Promise<T>): Promise<T> {
  const parent = tenantAls.getStore() ?? {};
  return tenantAls.run({ ...parent, lookup, tx: undefined }, fn);
}

/**
 * Cross-tenant background jobs list practice ids from Tenant (no RLS), then
 * run work once per practice with app.tenant_id set. Covered tables must not
 * be queried outside this helper or runWithTenant.
 */
export async function forEachPractice<T>(
  tenantIds: string[],
  fn: (tenantId: string) => Promise<T>
): Promise<T[]> {
  const results: T[] = [];
  for (const tenantId of tenantIds) {
    results.push(await runWithTenant(tenantId, () => fn(tenantId)));
  }
  return results;
}
