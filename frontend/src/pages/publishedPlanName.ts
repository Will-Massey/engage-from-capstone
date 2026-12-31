const PUBLISHED_PLAN_NAMES: Record<string, string> = {
  STARTER: 'Solo',
  STARTER_ANNUAL: 'Solo',
  SOLO: 'Solo',
  PROFESSIONAL: 'Practice',
  PROFESSIONAL_ANNUAL: 'Practice',
  PRACTICE: 'Practice',
};

/** Customer-facing plan name. Internal keys such as PROFESSIONAL stay unpublished. */
export function publishedPlanName(tierKey?: string | null, fallbackName?: string | null): string {
  if (fallbackName?.trim()) return fallbackName.trim();
  if (!tierKey) return 'No plan';
  return PUBLISHED_PLAN_NAMES[tierKey] || 'Current plan';
}
