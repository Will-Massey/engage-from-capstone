const create = jest.fn();
const count = jest.fn();
const findMany = jest.fn();

jest.mock('../../config/database.js', () => ({
  prisma: {
    practiceAuditEvent: {
      create: (...args: unknown[]) => create(...args),
      count: (...args: unknown[]) => count(...args),
      findMany: (...args: unknown[]) => findMany(...args),
    },
  },
}));

import {
  listPracticeAudit,
  recordIdsFromToolResult,
  writePracticeAudit,
} from '../practiceAudit.js';

beforeEach(() => {
  jest.clearAllMocks();
  create.mockResolvedValue({});
});

describe('practice audit trail', () => {
  it('stores connector read identifiers without record content', async () => {
    await writePracticeAudit({
      tenantId: 't1',
      userId: 'u1',
      action: 'CONNECTOR_READ',
      tool: 'engage_list_clients',
      recordIds: ['c1', 'c2'],
    });

    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenantId: 't1',
        userId: 'u1',
        action: 'CONNECTOR_READ',
        tool: 'engage_list_clients',
        recordIds: JSON.stringify(['c1', 'c2']),
      }),
    });
    const stored = JSON.stringify(create.mock.calls[0][0]);
    expect(stored).not.toMatch(/@|bodyText|refreshToken|client@/i);
  });

  it('stores AI provider call counts without prompt text', async () => {
    await writePracticeAudit({
      tenantId: 't1',
      action: 'AI_PROVIDER_CALL',
      feature: 'mail_autoreply',
      provider: 'xai',
      model: 'grok-3-mini',
      promptTokens: 12,
      completionTokens: 8,
      totalTokens: 20,
    });
    const data = create.mock.calls[0][0].data;
    expect(data.feature).toBe('mail_autoreply');
    expect(data.totalTokens).toBe(20);
    expect(JSON.stringify(data)).not.toMatch(/UNTRUSTED_DATA|client question|<<<UNTRUSTED/i);
  });

  it('extracts record ids from a connector list result', () => {
    expect(
      recordIdsFromToolResult({
        items: [{ id: 'p1', title: 'Secret title' }, { id: 'p2' }],
      })
    ).toEqual(['p1', 'p2']);
  });

  it('lists the trail for one practice', async () => {
    count.mockResolvedValue(1);
    findMany.mockResolvedValue([
      {
        id: 'a1',
        userId: 'u1',
        action: 'APPROVAL',
        tool: 'grok_draft_confirm',
        recordIds: '["p1"]',
        feature: null,
        provider: null,
        model: null,
        promptTokens: null,
        completionTokens: null,
        totalTokens: null,
        createdAt: new Date('2026-12-31T10:00:00Z'),
      },
    ]);

    const page = await listPracticeAudit({ tenantId: 't1', action: 'APPROVAL' });
    expect(page.items[0].recordIds).toEqual(['p1']);
    expect(findMany.mock.calls[0][0].where).toEqual({ tenantId: 't1', action: 'APPROVAL' });
  });
});
