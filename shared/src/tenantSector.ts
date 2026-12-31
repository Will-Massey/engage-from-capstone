/**
 * Per-firm sector stored on Tenant.settings JSON as `sector`.
 *
 * Missing, empty or unrecognised values resolve to accountancy so every
 * existing firm keeps its current catalogue, templates and workflow.
 *
 * Distinct from:
 * - `sectorOrRegion`, a free-text cover-letter merge field
 * - linked "agency" accounts in agencyAccountService (multi-firm billing)
 */

export const TENANT_SECTORS = ['accountancy', 'agency'] as const;
export type TenantSector = (typeof TENANT_SECTORS)[number];
export const DEFAULT_TENANT_SECTOR: TenantSector = 'accountancy';

export function isTenantSector(value: unknown): value is TenantSector {
  return value === 'accountancy' || value === 'agency';
}

function parseSettingsObject(settings: unknown): Record<string, unknown> | null {
  if (settings == null) return null;

  if (typeof settings === 'string') {
    const trimmed = settings.trim();
    if (!trimmed) return null;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return null;
    } catch {
      return null;
    }
  }

  if (typeof settings === 'object' && !Array.isArray(settings)) {
    return settings as Record<string, unknown>;
  }

  return null;
}

/** Resolve the firm sector. Existing firms with no stored value are accountancy. */
export function getTenantSector(settings: unknown): TenantSector {
  const parsed = parseSettingsObject(settings);
  if (!parsed) return DEFAULT_TENANT_SECTOR;
  return isTenantSector(parsed.sector) ? parsed.sector : DEFAULT_TENANT_SECTOR;
}

export function isAgencySector(settings: unknown): boolean {
  return getTenantSector(settings) === 'agency';
}
