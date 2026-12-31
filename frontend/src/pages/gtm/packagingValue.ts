export type EngageTierId = 'SOLO' | 'PRACTICE';

export type EngageTier = {
  id: EngageTierId;
  name: string;
  monthly: number;
  users: number | null;
  clients: number | null;
  proposalsPerMonth: number | null;
};

/** Published Engage plans: Solo £29 and Practice £59 a month + VAT. */
export const ENGAGE_TIERS: EngageTier[] = [
  {
    id: 'SOLO',
    name: 'Solo',
    monthly: 29,
    users: 1,
    clients: null,
    proposalsPerMonth: null,
  },
  {
    id: 'PRACTICE',
    name: 'Practice',
    monthly: 59,
    users: null,
    clients: null,
    proposalsPerMonth: null,
  },
];

export const DEFAULT_ENGAGER_PER_CLIENT = 9;

export function recommendEngageTier(opts: { clients: number; users: number }): {
  tier: EngageTier;
  reasons: string[];
} {
  const users = Math.max(1, Math.round(Number(opts.users) || 1));
  const reasons: string[] = [];

  if (users > 1) {
    reasons.push('More than one person - Practice covers the whole team at one flat price.');
    reasons.push('Do not quote a per-client fee. The pack is the practice, not the book size.');
    return { tier: ENGAGE_TIERS[1], reasons };
  }

  reasons.push('Fits Solo: a sole practitioner at £29 a month + VAT.');
  reasons.push('Do not quote a per-client fee. The pack is the practice, not the book size.');
  return { tier: ENGAGE_TIERS[0], reasons };
}

export function engagePerClientEquivalent(monthly: number, clients: number): number | null {
  if (clients <= 0 || monthly <= 0) return null;
  return Math.round((monthly / clients) * 100) / 100;
}

export type PackagingComparison = {
  recommended: EngageTier;
  reasons: string[];
  engagerMonthly: number;
  engageMonthly: number;
  engagePerClient: number | null;
  engagerPerClient: number;
  stickerDelta: number;
  engageCheaperOnSticker: boolean;
};

export function comparePackaging(opts: {
  clients: number;
  users: number;
  engagerPerClient?: number;
}): PackagingComparison {
  const clients = Math.max(0, Math.round(Number(opts.clients) || 0));
  const engagerPerClient = Math.max(0, Number(opts.engagerPerClient) || DEFAULT_ENGAGER_PER_CLIENT);
  const { tier, reasons } = recommendEngageTier(opts);
  const engagerMonthly = clients * engagerPerClient;
  const engageMonthly = tier.monthly;
  return {
    recommended: tier,
    reasons,
    engagerMonthly,
    engageMonthly,
    engagePerClient: engagePerClientEquivalent(engageMonthly, clients),
    engagerPerClient,
    stickerDelta: engagerMonthly - engageMonthly,
    engageCheaperOnSticker: engagerMonthly > engageMonthly,
  };
}

export function formatPackagingPitch(opts: {
  clients: number;
  users: number;
  comparison: PackagingComparison;
}): string {
  const { comparison } = opts;
  const perClient =
    comparison.engagePerClient == null
      ? 'n/a (enter a client count)'
      : `£${comparison.engagePerClient.toFixed(2)}/client equivalent`;
  const sticker = comparison.engageCheaperOnSticker
    ? `Engage is ${formatDelta(comparison.stickerDelta)}/mo less on sticker than a £${comparison.engagerPerClient}/client book.`
    : `Sticker is not the close. A £${comparison.engagerPerClient}/client line looks cheap; it does not win, sign, or collect.`;

  return `Engage value pack (${opts.clients} clients · ${opts.users} users)
Recommended: ${comparison.recommended.name} at £${comparison.recommended.monthly}/mo + VAT (${perClient}).
Engager-class: £${comparison.engagerMonthly}/mo at £${comparison.engagerPerClient}/client.
${sticker}
We do not race to £8/client. The pack is the money loop + Clara + the published Solo or Practice plan.
(Not a quote. Solo is £29 a month + VAT. Practice is £59 a month + VAT for the whole team.)`;
}

function formatDelta(n: number): string {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    maximumFractionDigits: 0,
  }).format(Math.abs(n));
}
