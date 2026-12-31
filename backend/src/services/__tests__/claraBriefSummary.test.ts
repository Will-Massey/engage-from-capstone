import { formatBriefSummary } from '../claraBriefSummary.js';

describe('formatBriefSummary', () => {
  it('uses singular nouns and one separator', () => {
    expect(
      formatBriefSummary(
        {
          overdueJobs: 0,
          helpNeeded: 0,
          unreadMail: 1,
          pendingForms: 0,
          unsignedProposals: 1,
          openMentions: 0,
        },
        '1 job needs attention'
      )
    ).toBe('1 unread message · 1 unsigned proposal · 1 job needs attention');
  });

  it('uses plural nouns', () => {
    expect(
      formatBriefSummary(
        {
          overdueJobs: 2,
          helpNeeded: 1,
          unreadMail: 3,
          pendingForms: 1,
          unsignedProposals: 3,
          openMentions: 0,
        },
        '2 jobs need attention'
      )
    ).toBe(
      '2 overdue jobs · 1 job needs help · 3 unread messages · 1 form waiting · 3 unsigned proposals · 2 jobs need attention'
    );
  });
});
