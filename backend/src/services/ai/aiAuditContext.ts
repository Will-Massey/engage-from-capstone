import { AsyncLocalStorage } from 'async_hooks';

export type AiAuditStore = {
  tenantId: string;
  userId?: string;
  feature?: string;
};

const storage = new AsyncLocalStorage<AiAuditStore>();

export function runWithAiAudit<T>(store: AiAuditStore, fn: () => T): T {
  return storage.run(store, fn);
}

export function getAiAuditStore(): AiAuditStore | undefined {
  return storage.getStore();
}

export function setAiAuditFeature(feature: string): void {
  const store = storage.getStore();
  if (store) store.feature = feature;
}
