/**
 * Load and persist Tenant.settings.sector.
 * The resolved value always comes from the shared helper so a missing key
 * stays accountancy for existing firms.
 */
import { prisma } from '../config/database.js';
import {
  DEFAULT_TENANT_SECTOR,
  getTenantSector,
  isTenantSector,
  type TenantSector,
} from '@uk-proposal-platform/shared';

export { DEFAULT_TENANT_SECTOR, getTenantSector, isTenantSector, type TenantSector };

export async function loadTenantSector(tenantId: string): Promise<TenantSector> {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { settings: true },
  });
  return getTenantSector(tenant?.settings);
}

export function parseTenantSettingsJson(raw?: string | null): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

export function mergeSectorIntoSettings(
  currentSettingsJson: string | null | undefined,
  sector: TenantSector
): string {
  const current = parseTenantSettingsJson(currentSettingsJson);
  return JSON.stringify({ ...current, sector });
}

export function tenantSectorPayload(settings: unknown): { sector: TenantSector } {
  return { sector: getTenantSector(settings) };
}
