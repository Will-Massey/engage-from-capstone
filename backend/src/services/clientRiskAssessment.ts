import { ClientRiskRating } from '@prisma/client';

export const CLIENT_RISK_RATINGS = ['NOT_ASSESSED', 'LOW', 'MEDIUM', 'HIGH'] as const;

export type ClientRiskRatingValue = (typeof CLIENT_RISK_RATINGS)[number];

export function isClientRiskRating(value: string): value is ClientRiskRatingValue {
  return (CLIENT_RISK_RATINGS as readonly string[]).includes(value);
}

export function riskAssessmentUpdate(input: {
  rating: ClientRiskRating;
  notes?: string | null;
  reviewDueAt?: Date | null;
  userId: string;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const assessed = input.rating !== 'NOT_ASSESSED';
  return {
    riskRating: input.rating,
    riskAssessmentNotes: input.notes?.trim() ? input.notes.trim() : null,
    riskAssessedAt: assessed ? now : null,
    riskAssessedByUserId: assessed ? input.userId : null,
    riskReviewDueAt: input.reviewDueAt ?? null,
  };
}
