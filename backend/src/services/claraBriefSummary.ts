export type BriefSummaryStats = {
  overdueJobs: number;
  helpNeeded: number;
  unreadMail: number;
  pendingForms: number;
  unsignedProposals: number;
  openMentions: number;
};

export function formatBriefSummary(
  stats: BriefSummaryStats,
  boardSummary?: string | null
): string {
  const parts: string[] = [];
  if (stats.overdueJobs) {
    parts.push(`${stats.overdueJobs} overdue job${stats.overdueJobs === 1 ? '' : 's'}`);
  }
  if (stats.helpNeeded) {
    parts.push(
      `${stats.helpNeeded} job${stats.helpNeeded === 1 ? '' : 's'} need${stats.helpNeeded === 1 ? 's' : ''} help`
    );
  }
  if (stats.unreadMail) {
    parts.push(`${stats.unreadMail} unread message${stats.unreadMail === 1 ? '' : 's'}`);
  }
  if (stats.pendingForms) {
    parts.push(`${stats.pendingForms} form${stats.pendingForms === 1 ? '' : 's'} waiting`);
  }
  if (stats.unsignedProposals) {
    parts.push(
      `${stats.unsignedProposals} unsigned proposal${stats.unsignedProposals === 1 ? '' : 's'}`
    );
  }
  if (boardSummary) parts.push(boardSummary);
  if (!parts.length) return 'Inbox is calm, a good time to win work';
  return parts.join(' · ');
}
