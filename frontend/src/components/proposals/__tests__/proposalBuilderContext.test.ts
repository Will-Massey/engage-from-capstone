import { describe, expect, it } from 'vitest';
import {
  applyCatalogueFormulasToLines,
  buildCatchUpLine,
  buildProposalSavePayload,
  buildSelectedServiceLine,
  collectProposalValidationErrors,
  isServiceLineAlreadySelected,
  mapCatalogueVatPercent,
} from '../builder/proposalBuilderActions';
import type { Client, SelectedService, Service } from '../builder/shared';

const sampleClient: Client = {
  id: 'client-1',
  name: 'Acme Ltd',
  companyType: 'LIMITED_COMPANY',
  contactEmail: 'billing@acme.test',
};

const catalogueService: Service = {
  id: 'svc-bookkeeping',
  name: 'Bookkeeping',
  description: 'Monthly books',
  priceAmount: 85,
  priceDisplayMode: 'PER_MONTH',
  billingCycle: 'MONTHLY',
  defaultFrequency: 'MONTHLY',
  category: 'COMPLIANCE',
  isVatApplicable: true,
  vatRate: 20,
};

const selectedLine = (overrides: Partial<SelectedService> = {}): SelectedService => ({
  ...catalogueService,
  id: 'line-1',
  templateId: catalogueService.id,
  quantity: 1,
  discountPercent: 0,
  displayPrice: 85,
  annualEquivalent: 1020,
  lineTotal: 85,
  vatRate: 20,
  vatAmount: 17,
  grossTotal: 102,
  allowedCadences: ['MONTHLY'],
  ...overrides,
});

describe('ProposalBuilderContext actions', () => {
  describe('mapCatalogueVatPercent', () => {
    it('maps standard, reduced, and exempt catalogue VAT rates', () => {
      expect(mapCatalogueVatPercent(catalogueService)).toBe(20);
      expect(mapCatalogueVatPercent({ ...catalogueService, vatRate: 'REDUCED_5' })).toBe(5);
      expect(mapCatalogueVatPercent({ ...catalogueService, vatRate: 'ZERO' })).toBe(0);
      expect(mapCatalogueVatPercent({ ...catalogueService, isVatApplicable: false })).toBe(0);
    });
  });

  describe('buildSelectedServiceLine', () => {
    it('creates a priced line with catalogue VAT when includeVat is true', () => {
      const line = buildSelectedServiceLine(catalogueService, {
        includeVat: true,
        lineId: 'line-x',
      });
      expect(line.id).toBe('line-x');
      expect(line.templateId).toBe('svc-bookkeeping');
      expect(line.displayPrice).toBe(85);
      expect(line.vatRate).toBe(20);
      expect(line.grossTotal).toBe(102);
    });

    it('zeroes VAT on the line when includeVat is false', () => {
      const line = buildSelectedServiceLine(catalogueService, { includeVat: false });
      expect(line.vatRate).toBe(0);
      expect(line.grossTotal).toBe(85);
    });

    it('honours override price and billing frequency', () => {
      const line = buildSelectedServiceLine(catalogueService, {
        includeVat: true,
        overridePrice: 500,
        billingFrequency: 'ONE_TIME',
      });
      expect(line.displayPrice).toBe(500);
      expect(line.billingCycle).toBe('ONE_TIME');
      expect(line.oneOffDueDate).toBe('');
    });
  });

  describe('applyCatalogueFormulasToLines', () => {
    const pricedService: Service = {
      ...catalogueService,
      pricingRules: [
        {
          name: 'Larger company +10%',
          conditionField: 'turnover',
          conditionOperator: 'GTE',
          conditionValue: 250_000,
          adjustmentType: 'PERCENTAGE',
          adjustmentValue: 10,
        },
      ],
    };

    it('uplifts selected lines when the client matches a catalogue rule', () => {
      const { lines, appliedNames } = applyCatalogueFormulasToLines(
        [selectedLine()],
        [pricedService],
        { turnover: 300_000 },
        true
      );
      expect(lines[0].displayPrice).toBe(94);
      expect(appliedNames).toEqual(['Bookkeeping: Larger company +10%']);
    });

    it('leaves prices unchanged when the client field is missing', () => {
      const { lines, appliedNames } = applyCatalogueFormulasToLines(
        [selectedLine()],
        [pricedService],
        {},
        true
      );
      expect(lines[0].displayPrice).toBe(85);
      expect(appliedNames).toHaveLength(0);
    });
  });

  describe('isServiceLineAlreadySelected', () => {
    it('detects duplicate catalogue template ids', () => {
      expect(isServiceLineAlreadySelected([selectedLine()], catalogueService.id)).toBe(true);
      expect(isServiceLineAlreadySelected([], catalogueService.id)).toBe(false);
    });
  });

  describe('collectProposalValidationErrors', () => {
    const todayIso = '2026-07-07';
    const validCover =
      'Thank you for considering our proposal. We look forward to supporting your business with reliable compliance and advisory services throughout the year.';

    it('returns no errors for a complete draft', () => {
      expect(
        collectProposalValidationErrors({
          selectedClient: sampleClient,
          selectedServices: [selectedLine()],
          proposalTitle: 'Annual compliance',
          quoteDate: '2026-07-07',
          validUntil: '2026-08-01',
          todayIso,
          coverLetter: validCover,
        })
      ).toEqual([]);
    });

    it('flags missing client, services, title, expiry, and cover letter', () => {
      const errors = collectProposalValidationErrors({
        selectedClient: null,
        selectedServices: [],
        proposalTitle: '  ',
        quoteDate: '',
        validUntil: '',
        todayIso,
        coverLetter: '',
      });
      expect(errors).toContain('Select a client');
      expect(errors).toContain('Add at least one service');
      expect(errors).toContain('Enter a proposal title');
      expect(errors).toContain('Set a quote date');
      expect(errors).toContain('Set a proposal expiry date');
      expect(errors).toContain('Generate the client proposal letter before saving');
    });

    it('rejects a valid until date before the quote date', () => {
      const errors = collectProposalValidationErrors({
        selectedClient: sampleClient,
        selectedServices: [selectedLine()],
        proposalTitle: 'Title',
        quoteDate: '2026-08-01',
        validUntil: '2026-07-01',
        todayIso,
        coverLetter: 'Too short',
      });
      expect(errors).toContain('The valid until date must be on or after the quote date.');
      expect(errors).toContain(
        'Proposal letter is very short — regenerate with Clara or expand it'
      );
    });

    it('flags catalogue lines missing templateId', () => {
      const errors = collectProposalValidationErrors({
        selectedClient: sampleClient,
        selectedServices: [selectedLine({ templateId: '' })],
        proposalTitle: 'Title',
        quoteDate: '2026-07-07',
        validUntil: '2026-08-01',
        todayIso,
        coverLetter: validCover,
      });
      expect(errors[0]).toMatch(/not linked to your catalogue/);
    });
  });

  describe('buildProposalSavePayload', () => {
    it('maps selected lines to API service payload with dates and custom fields', () => {
      const payload = buildProposalSavePayload({
        selectedClient: sampleClient,
        selectedServices: [
          selectedLine({
            billingCycle: 'ONE_TIME',
            oneOffDueDate: '2026-09-15',
          }),
        ],
        proposalTitle: 'Annual compliance',
        quoteDate: '2026-07-07',
        validUntil: '2026-08-01',
        contractStartDate: '2026-08-15',
        coverLetter: '  Client letter body  ',
        proposalTerms: ' Standard terms ',
        defaultPaymentTermsDays: 30,
        includeVat: true,
        offerThreePackages: true,
        pricingTiers: [],
        requireTwoSigners: true,
      });

      expect(payload.clientId).toBe('client-1');
      expect(payload.title).toBe('Annual compliance');
      expect(payload.quoteDate).toBe('2026-07-07T12:00:00.000Z');
      expect(payload.validUntil).toBe('2026-08-01T12:00:00.000Z');
      expect(payload.contractStartDate).toBe('2026-08-15T12:00:00.000Z');
      expect(payload.coverLetter).toBe('Client letter body');
      expect(payload.terms).toBe('Standard terms');
      expect(payload.paymentTerms).toBe('30 days');
      expect(payload.services[0]).toMatchObject({
        serviceId: 'svc-bookkeeping',
        billingFrequency: 'ONE_TIME',
        oneOffDueDate: '2026-09-15',
        vatRate: 20,
      });
      expect(payload.customFields).toMatchObject({
        offerThreePackages: true,
        requiredSigners: 2,
      });
    });

    it('strips VAT from payload when includeVat is false', () => {
      const payload = buildProposalSavePayload({
        selectedClient: sampleClient,
        selectedServices: [selectedLine()],
        proposalTitle: 'VAT off',
        quoteDate: '2026-07-07',
        validUntil: '2026-08-01',
        contractStartDate: '',
        coverLetter: 'Letter long enough to pass validation checks for the builder save path.',
        proposalTerms: '',
        defaultPaymentTermsDays: 1,
        includeVat: false,
        offerThreePackages: false,
        pricingTiers: [],
        requireTwoSigners: false,
      });

      expect(payload.services[0].vatRate).toBe(0);
      expect(payload.paymentTerms).toBe('1 day');
      expect(payload.terms).toBeUndefined();
    });
  });

  describe('buildCatchUpLine', () => {
    it('derives a one-off line: months x monthly equivalent, due today', () => {
      const line = buildCatchUpLine(selectedLine(), {
        months: 6,
        includeVat: true,
        todayIso: '2026-08-05',
      });
      expect(line).not.toBeNull();
      expect(line!.billingCycle).toBe('ONE_TIME');
      expect(line!.displayPrice).toBe(510); // 85 x 6
      expect(line!.grossTotal).toBe(612); // + 20% VAT
      expect(line!.name).toContain('Catch-up');
      expect(line!.name).toContain('6 months');
      expect(line!.oneOffDueDate).toBe('2026-08-05');
      expect(line!.id).not.toBe('line-1');
      expect(line!.templateId).toBe('svc-bookkeeping');
    });

    it('converts non-monthly cadences via the monthly equivalent', () => {
      const quarterly = selectedLine({ billingCycle: 'QUARTERLY', displayPrice: 300 });
      const line = buildCatchUpLine(quarterly, {
        months: 3,
        includeVat: true,
        todayIso: '2026-08-05',
      });
      expect(line!.displayPrice).toBe(300); // 300/quarter = 100/mo x 3
    });

    it('applies the discount and clamps months into 1-24', () => {
      const line = buildCatchUpLine(selectedLine(), {
        months: 99,
        discountPercent: 50,
        includeVat: false,
        todayIso: '2026-08-05',
      });
      expect(line!.name).toContain('24 months');
      expect(line!.displayPrice).toBe(2040); // 85 x 24
      expect(line!.lineTotal).toBe(1020); // 50% off
      expect(line!.vatAmount).toBe(0); // VAT excluded
    });

    it('resolves quarterly 9-months-behind to an exact figure (single rounding)', () => {
      const quarterly = selectedLine({ billingCycle: 'QUARTERLY', displayPrice: 1200 });
      const line = buildCatchUpLine(quarterly, {
        months: 9,
        includeVat: true,
        todayIso: '2026-08-05',
      });
      expect(line!.displayPrice).toBe(3600); // 1200/q = 400/mo x 9, exact
      expect(line!.grossTotal).toBe(4320); // + 20% VAT, exact
    });

    it('composes discount before VAT: 100/mo x 3, 20% off, inc VAT = 288 gross', () => {
      const line = buildCatchUpLine(selectedLine({ displayPrice: 100 }), {
        months: 3,
        discountPercent: 20,
        includeVat: true,
        todayIso: '2026-08-05',
      });
      expect(line!.displayPrice).toBe(300);
      expect(line!.lineTotal).toBe(240); // discount on net
      expect(line!.vatAmount).toBe(48); // VAT on discounted net
      expect(line!.grossTotal).toBe(288);
    });

    it('bills an hourly catch-up as the rate times hours, once', () => {
      const hourly = selectedLine({
        billingCycle: 'HOURLY',
        displayPrice: 75,
        quantity: 2,
        name: 'Advisory',
      });
      const line = buildCatchUpLine(hourly, {
        months: 3,
        hours: 4,
        includeVat: true,
        todayIso: '2026-08-05',
      });
      expect(line).not.toBeNull();
      expect(line!.billingCycle).toBe('HOURLY');
      expect(line!.hourlyBillingMode).toBe('ONE_OFF');
      expect(line!.displayPrice).toBe(75);
      expect(line!.quantity).toBe(4);
      expect(line!.lineTotal).toBe(300);
      expect(line!.grossTotal).toBe(360);
      expect(line!.name).toContain('4 hours');
    });

    it('returns null for one-time source lines', () => {
      const oneOff = selectedLine({ billingCycle: 'ONE_TIME' });
      expect(
        buildCatchUpLine(oneOff, { months: 3, includeVat: true, todayIso: '2026-08-05' })
      ).toBeNull();
    });
  });
});
