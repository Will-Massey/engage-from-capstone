/**
 * Agency catalogue and templates, plus proof that the accountancy library
 * stays the default for existing firms.
 */
import { describe, expect, it } from '@jest/globals';
import { agencyServices } from '../../data/ukAgencyServices.js';
import { getAgencyProposalTemplatePackages } from '../../data/ukAgencyProposalTemplatePackages.js';
import {
  getCatalogueServicesForSector,
  getExpectedPackageCountForSector,
  getProposalTemplatePackagesForSector,
} from '../../data/sectorCatalogue.js';
import { allServices } from '../../data/ukAccountancyServices.js';
import { getUkProposalTemplatePackages } from '../../data/ukProposalTemplatePackages.js';
import baseline from './fixtures/ukProposalTemplatePackages.baseline.json';
import { getTenantSector } from '@uk-proposal-platform/shared';

const SERVICE_CATEGORIES = [
  'COMPLIANCE',
  'ADVISORY',
  'TAX',
  'PAYROLL',
  'BOOKKEEPING',
  'AUDIT',
  'CONSULTING',
  'TECHNICAL',
  'SPECIALIZED',
];
const BILLING_CYCLES = [
  'FIXED_DATE',
  'WEEKLY',
  'HOURLY',
  'MONTHLY',
  'QUARTERLY',
  'ANNUALLY',
  'ONE_TIME',
];

describe('agency service catalogue', () => {
  it('covers retainers, projects, day rates, hourly support, design, content, SEO, paid media and web build', () => {
    const names = agencyServices.map((s) => s.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'Website build project',
        'Brand identity project',
        'Design project',
        'Monthly marketing retainer',
        'Content creation retainer',
        'SEO retainer',
        'Paid media management',
        'Hourly support',
        'Day rate consultancy',
      ])
    );
  });

  it('keeps hourly, fixed and recurring billing on the existing enums', () => {
    const hourly = agencyServices.find((s) => s.name === 'Hourly support');
    const project = agencyServices.find((s) => s.name === 'Website build project');
    const retainer = agencyServices.find((s) => s.name === 'Monthly marketing retainer');
    expect(hourly?.pricingModel).toBe('HOURLY');
    expect(hourly?.billingCycle).toBe('HOURLY');
    expect(project?.pricingModel).toBe('FIXED');
    expect(project?.billingCycle).toBe('ONE_TIME');
    expect(retainer?.pricingModel).toBe('FIXED');
    expect(retainer?.billingCycle).toBe('MONTHLY');
  });

  it('is schema-valid and uses existing service categories', () => {
    const names = agencyServices.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
    for (const svc of agencyServices) {
      expect(SERVICE_CATEGORIES).toContain(svc.category);
      expect(BILLING_CYCLES).toContain(svc.billingCycle);
      expect(svc.basePrice).toBeGreaterThan(0);
      expect(svc.frequencyOptions).toContain(svc.defaultFrequency);
    }
  });

  it('does not reuse accountancy service names, so existing catalogues stay distinct', () => {
    const accountancy = new Set(allServices.map((s) => s.name));
    for (const svc of agencyServices) {
      expect(accountancy.has(svc.name)).toBe(false);
    }
  });
});

describe('agency proposal templates', () => {
  const packages = getAgencyProposalTemplatePackages();
  const serviceNames = new Set(agencyServices.map((s) => s.name));

  it('includes a fixed-price project template and a monthly retainer template', () => {
    const names = packages.map((p) => p.name);
    expect(names).toContain('Fixed-price project');
    expect(names).toContain('Monthly retainer');
  });

  it('resolves every package service to the agency catalogue by name', () => {
    for (const pkg of packages) {
      expect(pkg.serviceNames.length).toBeGreaterThan(0);
      for (const name of pkg.serviceNames) {
        expect(serviceNames.has(name)).toBe(true);
      }
    }
  });
});

describe('sector catalogue selection', () => {
  it('returns the accountancy catalogue and library when sector is missing', () => {
    const sector = getTenantSector(
      JSON.stringify({ professionalBody: 'ACCA', sectorOrRegion: 'Fortis' })
    );
    expect(sector).toBe('accountancy');
    expect(getCatalogueServicesForSector(sector)).toBe(allServices);
    expect(getProposalTemplatePackagesForSector(sector)).toEqual(getUkProposalTemplatePackages());
    expect(getExpectedPackageCountForSector(sector)).toBe(getUkProposalTemplatePackages().length);
  });

  it('returns the agency catalogue and templates when sector is agency', () => {
    expect(getCatalogueServicesForSector('agency')).toBe(agencyServices);
    expect(getProposalTemplatePackagesForSector('agency')).toEqual(
      getAgencyProposalTemplatePackages()
    );
  });

  it('keeps the pre-R4.3 accountancy library byte-identical', () => {
    const packages = getUkProposalTemplatePackages();
    const byName = new Map(packages.map((p) => [p.name, p]));
    for (const entry of baseline as Array<{ name: string }>) {
      expect(byName.get(entry.name)).toEqual(entry);
    }
  });
});
