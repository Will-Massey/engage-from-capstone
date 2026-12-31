import { AsyncLocalStorage } from 'async_hooks';

type AiTenantStore = { tenantId: string };

const storage = new AsyncLocalStorage<AiTenantStore>();

export function getAiTenantId(): string | undefined {
  return storage.getStore()?.tenantId;
}

export function runWithAiTenant<T>(tenantId: string, fn: () => T): T {
  return storage.run({ tenantId }, fn);
}

export function bindAiTenant(tenantId: string | undefined, next: () => void): void {
  if (!tenantId) {
    next();
    return;
  }
  storage.run({ tenantId }, next);
}
