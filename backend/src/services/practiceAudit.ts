/**
 * One queryable audit trail for connector reads, AI provider calls,
 * approvals and sends. Rows store identifiers, counts and timestamps only.
 * No email bodies, prompt text, tokens or other secrets.
 */
import { prisma } from '../config/database.js';
import logger from '../config/logger.js';

export type PracticeAuditAction =
  | 'CONNECTOR_READ'
  | 'CONNECTOR_WRITE'
  | 'AI_PROVIDER_CALL'
  | 'APPROVAL'
  | 'SEND';

export type PracticeAuditInput = {
  tenantId: string;
  userId?: string | null;
  action: PracticeAuditAction;
  tool?: string | null;
  recordIds?: string[];
  feature?: string | null;
  provider?: string | null;
  model?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
};

const ID_RE = /^[A-Za-z0-9._:-]{1,80}$/;

function cleanIds(ids: string[] | undefined): string[] {
  if (!ids?.length) return [];
  const out: string[] = [];
  for (const id of ids) {
    if (typeof id === 'string' && ID_RE.test(id) && !out.includes(id)) out.push(id);
    if (out.length >= 50) break;
  }
  return out;
}

function cleanTokenCount(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

export async function writePracticeAudit(input: PracticeAuditInput): Promise<void> {
  if (!input.tenantId) return;
  try {
    await prisma.practiceAuditEvent.create({
      data: {
        tenantId: input.tenantId,
        userId: input.userId || null,
        action: input.action,
        tool: input.tool || null,
        recordIds: JSON.stringify(cleanIds(input.recordIds)),
        feature: input.feature || null,
        provider: input.provider || null,
        model: input.model || null,
        promptTokens: cleanTokenCount(input.promptTokens),
        completionTokens: cleanTokenCount(input.completionTokens),
        totalTokens: cleanTokenCount(input.totalTokens),
      },
    });
  } catch (err) {
    logger.warn('Practice audit write skipped', {
      action: input.action,
      tenantId: input.tenantId,
    });
    void err;
  }
}

export function recordIdsFromToolResult(data: unknown): string[] {
  if (!data || typeof data !== 'object') return [];
  const row = data as Record<string, unknown>;
  const ids: string[] = [];
  if (typeof row.id === 'string') ids.push(row.id);
  if (typeof row.proposal_id === 'string') ids.push(row.proposal_id);
  const items = Array.isArray(row.items) ? row.items : [];
  for (const item of items) {
    if (item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string') {
      ids.push((item as { id: string }).id);
    }
  }
  return ids;
}

export async function listPracticeAudit(input: {
  tenantId: string;
  action?: string;
  limit?: number;
  offset?: number;
}) {
  const take = Math.min(Math.max(input.limit ?? 50, 1), 100);
  const skip = Math.max(input.offset ?? 0, 0);
  const where: Record<string, unknown> = { tenantId: input.tenantId };
  if (input.action) where.action = input.action;

  const [total, rows] = await Promise.all([
    prisma.practiceAuditEvent.count({ where: where as never }),
    prisma.practiceAuditEvent.findMany({
      where: where as never,
      orderBy: { createdAt: 'desc' },
      skip,
      take,
      select: {
        id: true,
        userId: true,
        action: true,
        tool: true,
        recordIds: true,
        feature: true,
        provider: true,
        model: true,
        promptTokens: true,
        completionTokens: true,
        totalTokens: true,
        createdAt: true,
      },
    }),
  ]);

  return {
    total,
    count: rows.length,
    offset: skip,
    limit: take,
    items: rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      action: row.action,
      tool: row.tool,
      recordIds: safeParseIds(row.recordIds),
      feature: row.feature,
      provider: row.provider,
      model: row.model,
      promptTokens: row.promptTokens,
      completionTokens: row.completionTokens,
      totalTokens: row.totalTokens,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

function safeParseIds(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}
