/**
 * Choose the starter catalogue and proposal templates from the firm sector.
 * Accountancy remains the default for every existing firm.
 */
import type { TenantSector } from '@uk-proposal-platform/shared';
import { DEFAULT_TENANT_SECTOR } from '@uk-proposal-platform/shared';
import { allServices, serviceCategories, type ServiceTemplate } from './ukAccountancyServices.js';
import { agencyServices, agencyServiceCategories } from './ukAgencyServices.js';
import {
  getUkProposalTemplatePackages,
  type ProposalTemplatePackageDef,
} from './ukProposalTemplatePackages.js';
import { getAgencyProposalTemplatePackages } from './ukAgencyProposalTemplatePackages.js';

export function getCatalogueServicesForSector(
  sector: TenantSector = DEFAULT_TENANT_SECTOR
): ServiceTemplate[] {
  return sector === 'agency' ? agencyServices : allServices;
}

export function getServiceCategoriesForSector(sector: TenantSector = DEFAULT_TENANT_SECTOR) {
  return sector === 'agency' ? agencyServiceCategories : serviceCategories;
}

export function getProposalTemplatePackagesForSector(
  sector: TenantSector = DEFAULT_TENANT_SECTOR
): ProposalTemplatePackageDef[] {
  return sector === 'agency'
    ? getAgencyProposalTemplatePackages()
    : getUkProposalTemplatePackages();
}

export function getExpectedPackageCountForSector(
  sector: TenantSector = DEFAULT_TENANT_SECTOR
): number {
  return getProposalTemplatePackagesForSector(sector).length;
}

export function getMinimumCatalogueForSector(sector: TenantSector = DEFAULT_TENANT_SECTOR): number {
  const catalogue = getCatalogueServicesForSector(sector);
  return Math.min(20, catalogue.length);
}
