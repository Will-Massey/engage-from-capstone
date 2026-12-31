import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  DocumentTextIcon,
  UsersIcon,
  CurrencyPoundIcon,
  CheckCircleIcon,
  ArrowTrendingUpIcon,
  ClockIcon,
  ChartBarIcon,
  SparklesIcon,
  CalendarIcon,
  BellIcon,
  BriefcaseIcon,
} from '@heroicons/react/24/outline';
import { apiClient } from '../utils/api';
import { formatCurrency } from '../utils/formatters';
import { useAuthStore } from '../stores/authStore';
import QuickStart from '../components/dashboard/QuickStart';
import PracticeDayRail from '../components/dashboard/PracticeDayRail';
import ClaraMorningBrief from '../components/dashboard/ClaraMorningBrief';
import MoneyLoopStrip from '../components/dashboard/MoneyLoopStrip';
import ClaraAttentionQueue from '../components/dashboard/ClaraAttentionQueue';
import FirstProposalWizard from '../components/onboarding/FirstProposalWizard';
import { isFirstProposalWizardDismissed } from '../components/onboarding/firstProposalWizardStorage';
import RecurringRevenueWidget from '../components/analytics/RecurringRevenueWidget';
import DunningQueue from '../components/analytics/DunningQueue';
import PendingClientEmailsFlag from '../components/dashboard/PendingClientEmailsFlag';
import type { EmailApprovalSummary } from '../utils/emailApprovals';

const RevenueAndPieCharts = lazy(() =>
  import('./DashboardRecharts').then((m) => ({ default: m.RevenueAndPieCharts }))
);
const WeeklyActivityChart = lazy(() =>
  import('./DashboardRecharts').then((m) => ({ default: m.WeeklyActivityChart }))
);

// Default/loading data for charts (will be replaced with API data)
const defaultRevenueData = [
  { name: 'Jan', value: 0 },
  { name: 'Feb', value: 0 },
  { name: 'Mar', value: 0 },
  { name: 'Apr', value: 0 },
  { name: 'May', value: 0 },
  { name: 'Jun', value: 0 },
];

const defaultProposalStatusData = [
  { name: 'Draft', value: 0, color: '#9CA3AF' },
  { name: 'Sent', value: 0, color: '#3B82F6' },
  { name: 'Accepted', value: 0, color: '#10B981' },
  { name: 'Declined', value: 0, color: '#EF4444' },
];

const defaultWeeklyActivity = [
  { day: 'Mon', proposals: 0, views: 0 },
  { day: 'Tue', proposals: 0, views: 0 },
  { day: 'Wed', proposals: 0, views: 0 },
  { day: 'Thu', proposals: 0, views: 0 },
  { day: 'Fri', proposals: 0, views: 0 },
  { day: 'Sat', proposals: 0, views: 0 },
  { day: 'Sun', proposals: 0, views: 0 },
];

const defaultRecentActivity: any[] = [];

function ChartsRowSkeleton() {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 animate-pulse" aria-hidden>
      <div className="card lg:col-span-2 p-6 h-80 rounded-xl bg-slate-100/80 dark:bg-slate-800/40" />
      <div className="card p-6 h-80 rounded-xl bg-slate-100/80 dark:bg-slate-800/40" />
    </div>
  );
}

function WeeklyChartSkeleton() {
  return (
    <div
      className="card p-6 lg:col-span-2 h-80 rounded-xl animate-pulse bg-slate-100/80 dark:bg-slate-800/40"
      aria-hidden
    />
  );
}

const Dashboard = () => {
  const { tenant, user } = useAuthStore();
  const [stats, setStats] = useState({
    totalProposals: 0,
    sentProposals: 0,
    viewedProposals: 0,
    acceptedProposals: 0,
    pipelineValue: 0,
    totalClients: 0,
    mtditsaClients: 0,
    totalRevenue: 0,
    conversionRate: 0,
    viewRate: 0,
    signRate: 0,
    recentProposals: [] as any[],
    recentClients: [] as any[],
  });
  const [chartData, setChartData] = useState({
    revenueData: defaultRevenueData,
    proposalStatusData: defaultProposalStatusData,
    weeklyActivity: defaultWeeklyActivity,
    recentActivity: defaultRecentActivity,
  });
  const [attentionClients, setAttentionClients] = useState<any[]>([]);
  const [renewalProposals, setRenewalProposals] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [dateRange, setDateRange] = useState('30days');
  const [sentProposalCount, setSentProposalCount] = useState<number | null>(null);
  const [showFirstProposalWizard, setShowFirstProposalWizard] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [emailApprovalSummary, setEmailApprovalSummary] = useState<EmailApprovalSummary | null>(
    null
  );
  const [jobsPipeline, setJobsPipeline] = useState<{
    openCount: number;
    openFeePence: number;
    overdueCount: number;
    overdueFeePence: number;
    estimatedMonthlyRecurringPence: number;
  } | null>(null);
  const [atRiskJobs, setAtRiskJobs] = useState<
    Array<{
      id: string;
      title: string;
      boardColumn: string;
      dueAt: string | null;
      proposedFeePence: number;
      client: { name: string };
    }>
  >([]);

  useEffect(() => {
    loadDashboardData();
  }, []);

  useEffect(() => {
    if (searchParams.get('openWizard') === '1') {
      setShowFirstProposalWizard(true);
      const next = new URLSearchParams(searchParams);
      next.delete('openWizard');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    if (isLoading || sentProposalCount === null) return;
    if (sentProposalCount === 0 && !isFirstProposalWizardDismissed(tenant?.id)) {
      setShowFirstProposalWizard(true);
    }
  }, [isLoading, sentProposalCount, tenant?.id]);

  const loadDashboardData = async () => {
    try {
      setIsLoading(true);

      // Guard against hanging requests during backend cold-start
      const timeout = (promise: Promise<any>, ms: number) =>
        Promise.race([
          promise,
          new Promise((_, reject) => setTimeout(() => reject(new Error('Request timed out')), ms)),
        ]);

      const [proposalsRes, clientsRes, dashboardRes] = await Promise.all([
        timeout(apiClient.getProposals({ limit: 5 }) as Promise<any>, 15000),
        timeout(apiClient.getClients({ limit: 5 }) as Promise<any>, 15000),
        timeout(apiClient.getDashboardStats() as Promise<any>, 15000),
      ]);

      const proposals = proposalsRes.data || [];
      const clients = clientsRes.data || [];

      const dash = dashboardRes.success ? dashboardRes.data : null;

      setStats({
        totalProposals: dash?.proposals?.total ?? proposalsRes.meta?.total ?? 0,
        sentProposals: dash?.proposals?.sent ?? 0,
        viewedProposals: dash?.proposals?.viewed ?? 0,
        acceptedProposals: dash?.proposals?.signed ?? dash?.revenue?.accepted ?? 0,
        pipelineValue: dash?.pipeline?.value ?? 0,
        totalClients: dash?.clients?.total ?? clientsRes.meta?.total ?? 0,
        mtditsaClients: clients.filter((c: any) => c.mtditsaEligible).length,
        totalRevenue: dash?.revenue?.acceptedValue ?? dash?.revenue?.total ?? 0,
        conversionRate: dash?.conversion?.rate ?? 0,
        viewRate: dash?.conversion?.viewRate ?? 0,
        signRate: dash?.conversion?.signRate ?? 0,
        recentProposals: proposals.slice(0, 5),
        recentClients: clients.slice(0, 5),
      });

      if (dash) {
        setChartData({
          revenueData: dash.revenueData?.length > 0 ? dash.revenueData : defaultRevenueData,
          proposalStatusData:
            dash.proposalStatusData?.length > 0
              ? dash.proposalStatusData
              : defaultProposalStatusData,
          weeklyActivity:
            dash.weeklyActivity?.length > 0 ? dash.weeklyActivity : defaultWeeklyActivity,
          recentActivity: dash.recentActivity || [],
        });
      }

      // Fetch clients needing attention (new automated lifecycle feature)
      try {
        const clientsRes = (await timeout(
          apiClient.getClients({ limit: 100 }) as Promise<any>,
          10000
        )) as any;
        const attentionStages = ['AML_PENDING', 'INFO_REQUESTED', 'ENGAGEMENT_LETTER_SENT'];
        const needing = (clientsRes.data || []).filter((c: any) =>
          attentionStages.includes(c.lifecycleStage)
        );
        setAttentionClients(needing.slice(0, 8));
      } catch {
        /* non-critical dashboard widget - ignore */
      }

      try {
        const sentCountRes = (await timeout(
          apiClient.getProposals({ limit: 1, status: 'SENT' }) as Promise<any>,
          10000
        )) as any;
        setSentProposalCount(sentCountRes.meta?.total ?? 0);
      } catch {
        setSentProposalCount(null);
      }

      try {
        const pipe = (await timeout(
          apiClient.get('/jobs/meta/pipeline') as Promise<any>,
          8000
        )) as any;
        const d = pipe?.data?.data ?? pipe?.data;
        if (d && typeof d.openCount === 'number') {
          setJobsPipeline({
            openCount: d.openCount,
            openFeePence: d.openFeePence || 0,
            overdueCount: d.overdueCount || 0,
            overdueFeePence: d.overdueFeePence || 0,
            estimatedMonthlyRecurringPence: d.estimatedMonthlyRecurringPence || 0,
          });
        }
      } catch {
        setJobsPipeline(null);
      }

      try {
        const jobsRes = (await timeout(apiClient.get('/jobs') as Promise<any>, 8000)) as any;
        const payload = jobsRes?.data?.data ?? jobsRes?.data;
        const list: any[] = payload?.jobs || [];
        const now = Date.now();
        const week = 7 * 24 * 60 * 60 * 1000;
        const risk = list
          .filter((j) => j.boardColumn !== 'COMPLETE')
          .filter((j) => {
            if (j.boardColumn === 'HELP_NEEDED') return true;
            if (!j.dueAt) return false;
            const t = new Date(j.dueAt).getTime();
            return t < now || t - now <= week;
          })
          .sort((a, b) => {
            const ad = a.dueAt ? new Date(a.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
            const bd = b.dueAt ? new Date(b.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
            return ad - bd;
          })
          .slice(0, 6)
          .map((j) => ({
            id: j.id,
            title: j.title,
            boardColumn: j.boardColumn,
            dueAt: j.dueAt,
            proposedFeePence: j.proposedFeePence || 0,
            client: { name: j.client?.name || 'Client' },
          }));
        setAtRiskJobs(risk);
      } catch {
        setAtRiskJobs([]);
      }

      try {
        const allProposals = (await timeout(
          apiClient.getProposals({ limit: 50, status: 'SENT' }) as Promise<any>,
          10000
        )) as any;
        const viewed = (await timeout(
          apiClient.getProposals({ limit: 50, status: 'VIEWED' }) as Promise<any>,
          10000
        )) as any;
        const accepted = (await timeout(
          apiClient.getProposals({ limit: 50, status: 'ACCEPTED' }) as Promise<any>,
          10000
        )) as any;
        const combined = [
          ...(allProposals.data || []),
          ...(viewed.data || []),
          ...(accepted.data || []),
        ];
        const seen = new Set<string>();
        const unique = combined.filter((p: any) => {
          if (seen.has(p.id)) return false;
          seen.add(p.id);
          return true;
        });
        const now = Date.now();
        const in14Days = 14 * 24 * 60 * 60 * 1000;
        const in30Days = 30 * 24 * 60 * 60 * 1000;
        const expiring = unique
          .filter((p: any) => {
            if (p.renewalDate) {
              const renewalMs = new Date(p.renewalDate).getTime();
              return renewalMs >= now && renewalMs - now <= in30Days;
            }
            if (['SENT', 'VIEWED'].includes(p.status) && p.validUntil) {
              return new Date(p.validUntil).getTime() - now <= in14Days;
            }
            return false;
          })
          .sort((a: any, b: any) => {
            const aDate = a.renewalDate || a.validUntil;
            const bDate = b.renewalDate || b.validUntil;
            return new Date(aDate).getTime() - new Date(bDate).getTime();
          })
          .slice(0, 8);
        setRenewalProposals(expiring);
      } catch {
        /* non-critical dashboard widget - ignore */
      }

      try {
        const approvalRes = (await timeout(
          apiClient.getEmailApprovalSummary() as Promise<any>,
          8000
        )) as any;
        setEmailApprovalSummary(approvalRes?.data || null);
      } catch {
        setEmailApprovalSummary(null);
      }
    } catch (error) {
      // Error handled by UI - will use default empty data
    } finally {
      setIsLoading(false);
    }
  };

  const statsCards = [
    {
      name: 'Pipeline Value',
      value: formatCurrency(stats.pipelineValue),
      change: `${stats.sentProposals} sent · ${stats.viewedProposals} viewed`,
      icon: CurrencyPoundIcon,
      money: true,
    },
    {
      name: 'Signed Proposals',
      value: stats.acceptedProposals,
      change: `${formatCurrency(stats.totalRevenue)} accepted`,
      icon: CheckCircleIcon,
      money: false,
    },
    {
      name: 'Conversion Rate',
      value: `${stats.conversionRate}%`,
      change: `${stats.viewRate}% viewed · ${stats.signRate}% signed`,
      icon: ChartBarIcon,
      money: false,
    },
    {
      name: 'Total Clients',
      value: stats.totalClients,
      change: `${stats.totalProposals} ${stats.totalProposals === 1 ? 'proposal' : 'proposals'}`,
      icon: UsersIcon,
      money: false,
    },
  ];

  const hasProposals = stats.totalProposals > 0;

  const kpiRow = (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
      {statsCards.map((stat) => (
        <div key={stat.name} className="card p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-slate-400">
              {stat.name}
            </p>
            <stat.icon
              className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500"
              aria-hidden
            />
          </div>
          <p
            className={`mt-2.5 text-2xl sm:text-3xl font-bold tabular-nums tracking-tight ${
              stat.money
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {stat.value}
          </p>
          <p
            className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate"
            title={stat.change}
          >
            {stat.change}
          </p>
        </div>
      ))}
    </div>
  );

  if (isLoading) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Loading dashboard">
        <div className="skeleton h-10 w-64" />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="skeleton h-20" />
          ))}
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="skeleton h-28" />
          ))}
        </div>
        <div className="skeleton h-48 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <FirstProposalWizard
        open={showFirstProposalWizard}
        onClose={() => setShowFirstProposalWizard(false)}
        onSent={() => {
          setSentProposalCount(1);
          void loadDashboardData();
        }}
      />

      {/* Welcome - quiet chrome; primary paths live in the day rail */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-emerald-700/80 dark:text-emerald-400/90">
            {tenant?.name || 'Practice'}
          </p>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50 tracking-tight">
            Good{' '}
            {new Date().getHours() < 12
              ? 'morning'
              : new Date().getHours() < 17
                ? 'afternoon'
                : 'evening'}
            , {user?.firstName}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Proposals, engagement letters and onboarding for your practice today.
          </p>
        </div>
        <label className="sr-only" htmlFor="dash-range">
          Analytics date range
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <select
            id="dash-range"
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value)}
            className="input-field w-full sm:w-40 text-sm"
          >
            <option value="7days">Last 7 days</option>
            <option value="30days">Last 30 days</option>
            <option value="90days">Last 90 days</option>
            <option value="year">This year</option>
          </select>
          <Link to="/clients/new" className="btn-secondary text-sm">
            New client
          </Link>
          <Link to="/proposals/new" className="btn-primary text-sm">
            Create proposal
          </Link>
        </div>
      </div>

      <PendingClientEmailsFlag summary={emailApprovalSummary} />

      <PracticeDayRail
        overdueJobs={jobsPipeline?.overdueCount ?? 0}
        openJobs={jobsPipeline?.openCount ?? 0}
      />

      <ClaraMorningBrief />

      <MoneyLoopStrip />

      {/* New tenants get the guided win-work card first */}
      {!hasProposals && <QuickStart />}
      {hasProposals && kpiRow}

      {/* Practice delivery + cash (Capstone Engage) */}
      {jobsPipeline && jobsPipeline.openCount > 0 && (
        <div className="card space-y-4 overflow-hidden border-emerald-100 p-5 dark:border-emerald-900/40">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <div className="rounded-lg bg-gradient-to-br from-emerald-500 to-teal-500 p-2 shadow-sm">
                <BriefcaseIcon className="h-5 w-5 text-white" />
              </div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Delivery pipeline
              </h2>
            </div>
            <div className="flex items-center gap-3">
              <Link
                to="/jobs/workload"
                className="text-sm font-medium text-slate-500 hover:text-emerald-600"
              >
                Workload
              </Link>
              <Link to="/jobs" className="text-sm font-medium text-emerald-600 hover:underline">
                Open jobs board →
              </Link>
            </div>
          </div>
          {/* Visual load: overdue share of open */}
          {jobsPipeline.openCount > 0 && (
            <div>
              <div className="mb-1 flex justify-between text-2xs font-medium text-slate-500">
                <span>Overdue share of open work</span>
                <span className="tabular-nums">
                  {Math.round((jobsPipeline.overdueCount / jobsPipeline.openCount) * 100)}%
                </span>
              </div>
              <div className="flex h-3 overflow-hidden rounded-full bg-emerald-100 shadow-inner dark:bg-emerald-950/40">
                <div
                  className="h-full bg-gradient-to-r from-rose-500 to-orange-400 transition-all"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((jobsPipeline.overdueCount / jobsPipeline.openCount) * 100)
                    )}%`,
                  }}
                />
                <div
                  className="h-full bg-gradient-to-r from-emerald-400 to-teal-500"
                  style={{
                    width: `${Math.max(
                      0,
                      100 - Math.round((jobsPipeline.overdueCount / jobsPipeline.openCount) * 100)
                    )}%`,
                  }}
                />
              </div>
              <div className="mt-1 flex gap-3 text-2xs text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-rose-500" /> Overdue
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" /> On track
                </span>
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
            <div className="metal-tile metal-tile--sky px-3 py-2.5">
              <p className="metal-kicker text-sky-700/80 dark:text-sky-300">Open jobs</p>
              <p className="text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                {jobsPipeline.openCount}
              </p>
              <p className="text-xs text-slate-500">
                {formatCurrency(jobsPipeline.openFeePence / 100)} fee
              </p>
            </div>
            <div className="metal-tile metal-tile--rose px-3 py-2.5">
              <p className="metal-kicker text-rose-700/80 dark:text-rose-300">Overdue</p>
              <p className="text-xl font-bold tabular-nums text-rose-600">
                {jobsPipeline.overdueCount}
              </p>
              <p className="text-xs text-slate-500">
                {formatCurrency(jobsPipeline.overdueFeePence / 100)} fee
              </p>
            </div>
            <div className="metal-tile metal-tile--mint px-3 py-2.5">
              <p className="metal-kicker text-emerald-700/80 dark:text-emerald-300">Est. monthly</p>
              <p className="text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                {formatCurrency(jobsPipeline.estimatedMonthlyRecurringPence / 100)}
              </p>
              <p className="text-xs text-slate-500">from linked services</p>
            </div>
            <div className="flex items-end">
              <Link
                to="/jobs?filter=overdue"
                className="btn-accent text-xs w-full justify-center shadow-md"
              >
                Focus overdue
              </Link>
            </div>
          </div>

          {atRiskJobs.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Needs attention
              </p>
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-700 dark:border-slate-700">
                {atRiskJobs.map((j) => {
                  const overdue = j.dueAt && new Date(j.dueAt).getTime() < Date.now();
                  return (
                    <li key={j.id}>
                      <Link
                        to={`/jobs/${j.id}`}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm hover:bg-slate-50 dark:hover:bg-slate-800/50"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900 dark:text-white truncate">
                            {j.client.name}
                          </p>
                          <p className="text-xs text-slate-500 truncate">{j.title}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {j.dueAt && (
                            <span
                              className={`rounded-full px-2 py-0.5 text-2xs font-semibold ${
                                overdue ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'
                              }`}
                            >
                              {overdue ? 'Overdue' : 'Due soon'} ·{' '}
                              {new Date(j.dueAt).toLocaleDateString('en-GB', {
                                day: '2-digit',
                                month: 'short',
                              })}
                            </span>
                          )}
                          {j.boardColumn === 'HELP_NEEDED' && (
                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-2xs font-semibold text-amber-800">
                              Help needed
                            </span>
                          )}
                          <span className="tabular-nums text-xs font-medium text-slate-600">
                            {formatCurrency((j.proposedFeePence || 0) / 100)}
                          </span>
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-1">
        <RecurringRevenueWidget />
        <DunningQueue />
      </div>

      {sentProposalCount === 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              Ready to send your first proposal?
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              The guided wizard walks you from client to sent email in five steps.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowFirstProposalWizard(true)}
            className="btn-primary text-sm shrink-0"
          >
            Open first proposal wizard
          </button>
        </div>
      )}

      <ClaraAttentionQueue />

      {/* New: Client Lifecycle / Automation Attention (makes the touchpoint system visible and useful) */}
      <div className="glass-tile p-5 border border-primary-100 dark:border-primary-900/60 bg-gradient-to-br from-white to-primary-50/40 dark:from-slate-900 dark:to-primary-950/20">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-2xl bg-primary-100 dark:bg-primary-900/40 text-primary-600 dark:text-primary-300">
              <SparklesIcon className="h-5 w-5" />
            </div>
            <div>
              <div className="font-semibold">Automated client journeys are running</div>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                Proposals that get signed now trigger a beautiful sequence of emails and reminders.
                Visit any client’s <span className="font-medium">Lifecycle</span> tab to see
                progress and take action.
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <Link to="/clients" className="btn-secondary text-sm">
              View clients
            </Link>
            <Link to="/settings?tab=automation" className="btn-primary text-sm">
              Manage automation
            </Link>
          </div>
        </div>
      </div>

      {/* Clients Needing Attention - directly surfaces the touchpoint automation */}
      {attentionClients.length > 0 && (
        <div className="glass-tile p-6 border border-amber-200 dark:border-amber-900/50">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <BellIcon className="h-5 w-5 text-amber-500" />
              <h2 className="font-semibold text-lg">Clients needing attention</h2>
              <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 dark:bg-amber-900/40">
                {attentionClients.length}
              </span>
            </div>
            <Link to="/clients" className="text-sm text-primary-600 hover:underline">
              View all clients
            </Link>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {attentionClients.map((client: any) => (
              <Link
                key={client.id}
                to={`/clients/${client.id}`}
                className="group flex items-center justify-between rounded-2xl border border-slate-200 dark:border-slate-700 p-4 hover:border-amber-300 hover:bg-amber-50/40 dark:hover:bg-amber-950/10 transition-all"
              >
                <div>
                  <div className="font-medium text-sm group-hover:text-primary-600">
                    {client.name}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {client.lifecycleStage?.replace(/_/g, ' ')}
                  </div>
                </div>
                <div className="text-amber-600 opacity-70 group-hover:opacity-100 transition">
                  →
                </div>
              </Link>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-500">
            These clients are in stages that usually require action or have pending automated
            touchpoints.
          </p>
        </div>
      )}

      {/* Renewal pipeline - proposals expiring soon */}
      {renewalProposals.length > 0 && (
        <div className="glass-tile p-6 border border-blue-200 dark:border-blue-900/50">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <CalendarIcon className="h-5 w-5 text-blue-500" />
              <h2 className="font-semibold text-lg">Renewals & expiring proposals</h2>
            </div>
            <Link to="/proposals" className="text-sm text-primary-600 hover:underline">
              View all proposals
            </Link>
          </div>
          <div className="space-y-2">
            {renewalProposals.map((p: any) => (
              <Link
                key={p.id}
                to={`/proposals/${p.id}`}
                className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3 hover:border-blue-300 hover:bg-blue-50/40 dark:hover:bg-blue-950/20 transition"
              >
                <div>
                  <div className="font-medium text-sm">{p.title || p.reference}</div>
                  <div className="text-xs text-slate-500">{p.client?.name}</div>
                </div>
                <div className="text-xs text-blue-600 dark:text-blue-300 font-medium">
                  {p.renewalDate
                    ? `Renewal ${new Date(p.renewalDate).toLocaleDateString('en-GB')}`
                    : `Expires ${new Date(p.validUntil).toLocaleDateString('en-GB')}`}
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* MTD ITSA Alert */}
      {stats.mtditsaClients > 0 && (
        <div className="relative overflow-hidden rounded-xl bg-ink-950 p-6 text-white shadow-lg">
          <div className="absolute top-0 right-0 -mt-4 -mr-4 w-24 h-24 bg-white/10 rounded-full blur-2xl"></div>
          <div className="absolute bottom-0 left-0 -mb-4 -ml-4 w-32 h-32 bg-white/10 rounded-full blur-2xl"></div>
          <div className="relative flex items-start">
            <div className="p-2 bg-white/20 rounded-lg backdrop-blur-sm">
              <ClockIcon className="h-6 w-6" />
            </div>
            <div className="ml-4">
              <h3 className="text-lg font-semibold">MTD ITSA Compliance</h3>
              <p className="mt-1 text-blue-100">
                You have <strong>{stats.mtditsaClients} clients</strong> who need to maintain Making
                Tax Digital compliance. Review your clients and ensure they're up to date.
              </p>
              <Link
                to="/clients"
                className="mt-3 inline-flex items-center text-sm font-medium text-white hover:text-blue-100"
              >
                Review clients
                <ArrowTrendingUpIcon className="ml-1 h-4 w-4" />
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Charts: Recharts loaded on demand (separate chunk) */}
      <Suspense fallback={<ChartsRowSkeleton />}>
        <RevenueAndPieCharts
          revenueData={chartData.revenueData}
          proposalStatusData={chartData.proposalStatusData}
        />
      </Suspense>

      {/* Activity & Recent Items - Glass Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Suspense fallback={<WeeklyChartSkeleton />}>
          <WeeklyActivityChart weeklyActivity={chartData.weeklyActivity} />
        </Suspense>

        {/* Recent Activity */}
        <div className="card p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="section-title">Recent Activity</h2>
            <button className="text-sm text-primary-600 hover:text-primary-700 font-medium">
              View all
            </button>
          </div>
          <div className="space-y-4">
            {chartData.recentActivity.length === 0 ? (
              <div className="text-center py-8">
                <ClockIcon className="mx-auto h-10 w-10 text-slate-300 dark:text-slate-600 mb-3" />
                <p className="text-sm text-slate-500 dark:text-slate-400">No recent activity</p>
              </div>
            ) : (
              chartData.recentActivity.map((activity: any) => (
                <div
                  key={activity.id}
                  className="flex items-start space-x-3 p-2 rounded-lg hover:bg-slate-50/50 dark:hover:bg-slate-800/50 transition-colors"
                >
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${
                      activity.color === 'blue'
                        ? 'bg-blue-100/80 text-blue-600 dark:bg-blue-900/30 dark:text-blue-300'
                        : activity.color === 'green'
                          ? 'bg-emerald-100/80 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-300'
                          : activity.color === 'purple'
                            ? 'bg-primary-100/80 text-primary-600 dark:bg-primary-900/30 dark:text-primary-300'
                            : activity.color === 'orange'
                              ? 'bg-amber-100/80 text-amber-600 dark:bg-amber-900/30 dark:text-amber-300'
                              : 'bg-slate-100/80 text-slate-600 dark:bg-slate-800/80 dark:text-slate-400'
                    }`}
                  >
                    <DocumentTextIcon className="h-4 w-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-slate-900 dark:text-slate-100">{activity.message}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {activity.time}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Two column layout - Glass Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Recent Proposals */}
        <div className="card overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between">
            <div>
              <h2 className="section-title">Recent Proposals</h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">Latest proposal activity</p>
            </div>
            <Link
              to="/proposals"
              className="text-sm text-primary-600 hover:text-primary-500 font-medium"
            >
              View all
            </Link>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {stats.recentProposals.length === 0 ? (
              <div className="p-6 text-center">
                <SparklesIcon className="mx-auto h-12 w-12 text-slate-300 dark:text-slate-600 mb-3" />
                <p className="text-slate-600 dark:text-slate-400">No proposals yet.</p>
                <Link
                  to="/proposals/new"
                  className="text-primary-600 font-medium hover:text-primary-700"
                >
                  Create your first proposal
                </Link>
              </div>
            ) : (
              stats.recentProposals.map((proposal: any) => (
                <Link
                  key={proposal.id}
                  to={`/proposals/${proposal.id}`}
                  className="block px-6 py-4 hover:bg-slate-50/50 dark:hover:bg-slate-800/50 transition-colors"
                >
                  <div className="flex items-center justify-between">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {proposal.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        {proposal.client?.name} • {proposal.reference}
                      </p>
                    </div>
                    <div className="text-right ml-4">
                      <span
                        className={`badge ${
                          proposal.status === 'ACCEPTED'
                            ? 'badge-green'
                            : proposal.status === 'SENT'
                              ? 'badge-blue'
                              : proposal.status === 'DRAFT'
                                ? 'badge-gray'
                                : 'badge-amber'
                        }`}
                      >
                        {proposal.status}
                      </span>
                      <p className="text-sm font-semibold text-ink-900 dark:text-slate-100 mt-1 tabular-nums">
                        {formatCurrency(proposal.total ?? 0)}
                      </p>
                    </div>
                  </div>
                </Link>
              ))
            )}
          </div>
        </div>

        {/* Recent Clients */}
        <div className="card overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between">
            <div>
              <h2 className="section-title">Recent Clients</h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">New and updated clients</p>
            </div>
            <Link
              to="/clients"
              className="text-sm text-primary-600 hover:text-primary-500 font-medium"
            >
              View all
            </Link>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {stats.recentClients.length === 0 ? (
              <div className="p-6 text-center">
                <UsersIcon className="mx-auto h-12 w-12 text-slate-300 dark:text-slate-600 mb-3" />
                <p className="text-slate-600 dark:text-slate-400">No clients yet.</p>
                <Link
                  to="/clients/new"
                  className="text-primary-600 font-medium hover:text-primary-700"
                >
                  Add your first client
                </Link>
              </div>
            ) : (
              stats.recentClients.map((client: any) => (
                <Link
                  key={client.id}
                  to={`/clients/${client.id}`}
                  className="block px-6 py-4 hover:bg-slate-50/50 dark:hover:bg-slate-800/50 transition-colors"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center min-w-0">
                      <div className="w-10 h-10 rounded-full bg-gradient-to-br from-primary-400 to-primary-600 flex items-center justify-center text-white font-medium text-sm">
                        {client.name?.charAt(0)}
                      </div>
                      <div className="ml-3 min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {client.name}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {client.companyType?.replace(/_/g, ' ')}
                          {client.companyNumber ? ` · No. ${client.companyNumber}` : ''} ·{' '}
                          {client.contactEmail}
                        </p>
                      </div>
                    </div>
                    <div className="text-right ml-4">
                      {client.mtditsaEligible && (
                        <span className="badge badge-amber">MTD ITSA</span>
                      )}
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        {client._count?.proposals || 0}{' '}
                        {(client._count?.proposals || 0) === 1 ? 'proposal' : 'proposals'}
                      </p>
                    </div>
                  </div>
                </Link>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Quick Actions - Glass Tiles */}
      <div className="card p-6">
        <h2 className="section-title mb-4">Quick Actions</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <Link
            to="/proposals/wizard"
            className="glass-tile group text-center hover:border-primary-300 dark:hover:border-primary-700"
          >
            <div className="w-14 h-14 mx-auto bg-gradient-to-br from-primary-500 to-primary-600 text-white rounded-xl shadow-lg mb-3 group-hover:scale-110 transition-transform flex items-center justify-center">
              <SparklesIcon className="h-7 w-7" />
            </div>
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">5-min wizard</p>
          </Link>
          <Link
            to="/clients/new"
            className="glass-tile group text-center hover:border-emerald-300 dark:hover:border-emerald-700"
          >
            <div className="w-14 h-14 mx-auto bg-gradient-to-br from-emerald-500 to-emerald-600 text-white rounded-xl shadow-lg mb-3 group-hover:scale-110 transition-transform flex items-center justify-center">
              <UsersIcon className="h-7 w-7" />
            </div>
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">Add Client</p>
          </Link>
          <Link
            to="/services"
            className="glass-tile group text-center hover:border-primary-300 dark:hover:border-primary-700"
          >
            <div className="w-14 h-14 mx-auto bg-gradient-to-br from-primary-500 to-primary-600 text-white rounded-xl shadow-lg mb-3 group-hover:scale-110 transition-transform flex items-center justify-center">
              <SparklesIcon className="h-7 w-7" />
            </div>
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">Services</p>
          </Link>
          <button className="glass-tile group text-center hover:border-amber-300 dark:hover:border-amber-700">
            <div className="w-14 h-14 mx-auto bg-gradient-to-br from-amber-500 to-orange-500 text-white rounded-xl shadow-lg mb-3 group-hover:scale-110 transition-transform flex items-center justify-center">
              <BellIcon className="h-7 w-7" />
            </div>
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">Reminders</p>
          </button>
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
