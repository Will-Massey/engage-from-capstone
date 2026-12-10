import {
  calculateLineItem,
  monthlyEquivalentFor,
  normaliseHourlyBillingMode,
  roundMoney,
  type BillingFrequency,
} from '@shared/pricingEngine';
import { evaluatePricingRules } from '@shared/evaluatePricingRules';
import { parseFrequencyOptions } from '../../../utils/billingCadence';
import { buildCustomFieldsPayload, type PricingTier } from '../../../utils/proposalCustomFields';
import type { CreateProposalPayload } from '../../../types/proposals';
import type { Client, SelectedService, Service } from './shared';

export function mapCatalogueVatPercent(service: Service): number {
  if (service.isVatApplicable === false) return 0;
  if (service.vatRate === 'REDUCED_5') return 5;
  if (service.vatRate === 'ZERO' || service.vatRate === 'EXEMPT') return 0;
  return 20;
}

export function newSelectedLineId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `line-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function isServiceLineAlreadySelected(
  selectedServices: SelectedService[],
  templateId: string
): boolean {
  return selectedServices.some((line) => line.templateId === templateId);
}

/** Pure builder for add-service — mirrors ProposalBuilderContext.addServiceWithCadence */
export function buildSelectedServiceLine(
  service: Service,
  opts: {
    billingFrequency?: string;
    overridePrice?: number;
    includeVat: boolean;
    lineId?: string;
  }
): SelectedService {
  const price = opts.overridePrice ?? service.priceAmount ?? 0;
  const frequency =
    opts.billingFrequency || service.billingCycle || service.defaultFrequency || 'MONTHLY';
  const vatPercent = opts.includeVat ? mapCatalogueVatPercent(service) : 0;
  const line = calculateLineItem({
    basePrice: price,
    billingFrequency: frequency as BillingFrequency,
    quantity: 1,
    discountPercent: 0,
    vatRate: vatPercent,
  });

  return {
    ...service,
    id: opts.lineId ?? newSelectedLineId(),
    templateId: service.id,
    quantity: 1,
    discountPercent: 0,
    displayPrice: price,
    billingCycle: frequency,
    priceAmount: price,
    annualEquivalent: line.annualEquivalent,
    lineTotal: line.netTotal,
    vatRate: vatPercent,
    vatAmount: line.vatAmount,
    grossTotal: line.grossTotal,
    allowedCadences: parseFrequencyOptions(service.frequencyOptions),
    oneOffDueDate: frequency === 'ONE_TIME' ? '' : undefined,
    hourlyBillingMode: frequency === 'HOURLY' ? 'ONE_OFF' : undefined,
  };
}

export function applyCatalogueFormulasToLines(
  lines: SelectedService[],
  catalogue: Service[],
  client: { turnover?: number | null; employeeCount?: number | null },
  includeVat: boolean
): { lines: SelectedService[]; appliedNames: string[] } {
  const byId = new Map(catalogue.map((service) => [service.id, service]));
  const appliedNames: string[] = [];

  const next = lines.map((line) => {
    const service = byId.get(line.templateId);
    const rules = service?.pricingRules;
    if (!service || !rules?.length) return line;

    const result = evaluatePricingRules(service.priceAmount ?? line.priceAmount, client, rules);
    if (result.applied.length === 0) return line;

    appliedNames.push(...result.applied.map((name) => `${line.name}: ${name}`));
    const calc = calculateLineItem({
      basePrice: result.price,
      billingFrequency: line.billingCycle as BillingFrequency,
      quantity: line.quantity,
      discountPercent: line.discountPercent,
      vatRate: includeVat ? line.vatRate : 0,
    });

    return {
      ...line,
      displayPrice: result.price,
      priceAmount: result.price,
      lineTotal: calc.netTotal,
      vatAmount: calc.vatAmount,
      vatRate: includeVat ? line.vatRate : 0,
      grossTotal: calc.grossTotal,
      annualEquivalent: calc.annualEquivalent,
    };
  });

  return { lines: next, appliedNames };
}

/**
 * Derive a one-off catch-up fee line from a recurring line: months-behind ×
 * the line's monthly equivalent, due today. Pure — the result is an ordinary
 * ONE_TIME line, so money, PDF, e-sign, and Stripe treat it like any one-off.
 */
export function buildCatchUpLine(
  source: SelectedService,
  opts: {
    months: number;
    hours?: number;
    discountPercent?: number;
    includeVat: boolean;
    todayIso: string;
  }
): SelectedService | null {
  if (source.billingCycle === 'ONE_TIME') return null;
  if (source.billingCycle === 'HOURLY') {
    const hours = Math.max(1, Math.min(999, Math.round(opts.hours ?? source.quantity ?? 1)));
    const discountPercent = Math.max(0, Math.min(100, opts.discountPercent ?? 0));
    const line = calculateLineItem({
      basePrice: source.displayPrice,
      billingFrequency: 'HOURLY',
      quantity: hours,
      discountPercent,
      vatRate: opts.includeVat ? source.vatRate : 0,
      hourlyBillingMode: 'ONE_OFF',
    });
    const hoursLabel = `${hours} hour${hours === 1 ? '' : 's'}`;
    return {
      ...source,
      id: newSelectedLineId(),
      name: `Catch-up: ${source.name} (${hoursLabel})`,
      description: `One-off catch-up bringing ${source.name} up to date, billed as the hourly rate times ${hoursLabel}.`,
      quantity: hours,
      discountPercent,
      displayPrice: source.displayPrice,
      billingCycle: 'HOURLY',
      hourlyBillingMode: 'ONE_OFF',
      priceAmount: source.displayPrice,
      annualEquivalent: line.annualEquivalent,
      lineTotal: line.netTotal,
      vatRate: source.vatRate,
      vatAmount: line.vatAmount,
      grossTotal: line.grossTotal,
      allowedCadences: ['HOURLY'],
      oneOffDueDate: undefined,
      amountNeedsCheck: false,
    };
  }
  const months = Math.max(1, Math.min(24, Math.round(opts.months)));
  const discountPercent = Math.max(0, Math.min(100, opts.discountPercent ?? 0));
  const monthly = monthlyEquivalentFor(
    source.displayPrice * source.quantity,
    source.billingCycle as BillingFrequency
  );
  const basePrice = roundMoney(monthly * months);
  if (basePrice <= 0) return null;

  const line = calculateLineItem({
    basePrice,
    billingFrequency: 'ONE_TIME',
    quantity: 1,
    discountPercent,
    vatRate: opts.includeVat ? source.vatRate : 0,
  });

  const monthsLabel = `${months} month${months === 1 ? '' : 's'}`;
  return {
    ...source,
    id: newSelectedLineId(),
    name: `Catch-up — ${source.name} (${monthsLabel})`,
    description: `One-off catch-up bringing ${monthsLabel} of ${source.name} up to date before the ongoing service begins.`,
    quantity: 1,
    discountPercent,
    displayPrice: basePrice,
    billingCycle: 'ONE_TIME',
    priceAmount: basePrice,
    annualEquivalent: line.annualEquivalent,
    lineTotal: line.netTotal,
    vatRate: source.vatRate,
    vatAmount: line.vatAmount,
    grossTotal: line.grossTotal,
    allowedCadences: ['ONE_TIME'],
    oneOffDueDate: opts.todayIso,
  };
}

export interface ProposalValidationInput {
  selectedClient: Client | null;
  selectedServices: SelectedService[];
  proposalTitle: string;
  quoteDate: string;
  validUntil: string;
  todayIso: string;
  coverLetter: string;
}

export function collectProposalValidationErrors(input: ProposalValidationInput): string[] {
  const errors: string[] = [];
  if (!input.selectedClient) errors.push('Select a client');
  if (input.selectedServices.length === 0) errors.push('Add at least one service');

  const missingCatalogue = input.selectedServices.filter((s) => !s.templateId);
  if (missingCatalogue.length > 0) {
    errors.push(
      `${missingCatalogue.length} service line(s) are not linked to your catalogue — remove and re-add them`
    );
  }

  if (!input.proposalTitle.trim()) errors.push('Enter a proposal title');
  if (!input.quoteDate) errors.push('Set a quote date');
  if (!input.validUntil) errors.push('Set a proposal expiry date');
  if (input.quoteDate && input.validUntil && input.validUntil < input.quoteDate) {
    errors.push('The valid until date must be on or after the quote date.');
  }
  if (input.coverLetter.trim().length > 0 && input.coverLetter.trim().length < 80) {
    errors.push('Proposal letter is very short — regenerate with Clara or expand it');
  }
  if (!input.coverLetter.trim()) {
    errors.push('Generate the client proposal letter before saving');
  }
  return errors;
}

export interface ProposalSaveInput {
  selectedClient: Client;
  selectedServices: SelectedService[];
  proposalTitle: string;
  quoteDate: string;
  validUntil: string;
  contractStartDate: string;
  coverLetter: string;
  proposalTerms: string;
  defaultPaymentTermsDays: number;
  includeVat: boolean;
  offerThreePackages: boolean;
  pricingTiers: PricingTier[];
  requireTwoSigners: boolean;
}

export function buildProposalSavePayload(input: ProposalSaveInput): CreateProposalPayload {
  const servicesData = input.selectedServices
    .filter((s) => s.templateId)
    .map((s) => ({
      serviceId: s.templateId,
      name: s.name,
      description: s.description ?? null,
      displayPrice: s.displayPrice,
      billingFrequency:
        s.billingCycle as CreateProposalPayload['services'][number]['billingFrequency'],
      quantity: s.quantity,
      discountPercent: s.discountPercent,
      vatRate: input.includeVat ? s.vatRate : 0,
      ...(s.billingCycle === 'ONE_TIME' && s.oneOffDueDate?.trim()
        ? { oneOffDueDate: s.oneOffDueDate.trim() }
        : {}),
      ...(s.billingCycle === 'HOURLY'
        ? { hourlyBillingMode: normaliseHourlyBillingMode(s.hourlyBillingMode) }
        : {}),
    }));

  return {
    clientId: input.selectedClient.id,
    title: input.proposalTitle,
    services: servicesData,
    ...(input.quoteDate ? { quoteDate: `${input.quoteDate}T12:00:00.000Z` } : {}),
    ...(input.validUntil ? { validUntil: `${input.validUntil}T12:00:00.000Z` } : {}),
    contractStartDate: input.contractStartDate.trim()
      ? `${input.contractStartDate.trim()}T12:00:00.000Z`
      : null,
    coverLetter: input.coverLetter.trim(),
    paymentTerms: `${input.defaultPaymentTermsDays} day${input.defaultPaymentTermsDays === 1 ? '' : 's'}`,
    ...(input.proposalTerms.trim() ? { terms: input.proposalTerms.trim() } : {}),
    customFields: buildCustomFieldsPayload({
      offerThreePackages: input.offerThreePackages,
      pricingTiers: input.pricingTiers,
      requireTwoSigners: input.requireTwoSigners,
    }),
  };
}
