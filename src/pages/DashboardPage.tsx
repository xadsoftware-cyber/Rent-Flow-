import { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Building2,
  CalendarClock,
  CreditCard,
  DollarSign,
  DoorClosed,
  FileCheck,
  FileSpreadsheet,
  Lightbulb,
  Plus,
  Scale,
  ShieldCheck,
  Star,
  TrendingUp,
  Wrench,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  ChequeStatusBadge,
  IntegrityStatusBadge,
  LeaseStatusBadge,
  PaymentStatusBadge,
} from '@/src/components/StatusBadge';
import { useT } from '@/src/i18n/translations';
import { formatMoney } from '@/src/lib/money';
import { dashboardService } from '@/src/services/dashboardService';
import { insightService } from '@/src/services/insightService';
import { can } from '@/src/services/permissionService';
import { userService } from '@/src/services/userService';
import { useAppStore } from '@/src/store/useAppStore';

const STATUS_BAR_COLOR: Record<string, string> = {
  OCCUPIED: 'bg-emerald-600 dark:bg-emerald-500',
  VACANT: 'bg-blue-600 dark:bg-blue-500',
  MAINTENANCE: 'bg-amber-500 dark:bg-amber-400',
  RESERVED: 'bg-slate-400 dark:bg-slate-500',
};

const STATUS_LABEL: Record<string, string> = {
  OCCUPIED: 'Occupied',
  VACANT: 'Vacant',
  MAINTENANCE: 'Maintenance',
  RESERVED: 'Reserved',
};

export function DashboardPage() {
  const { t } = useT();
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const useArabicIndicDigits = useAppStore((s) => s.useArabicIndicDigits);
  const dataVersion = useAppStore((s) => s.dataVersion);

  const metrics = useMemo(() => {
    if (!currentUser) return null;
    return dashboardService.getMetrics(currentUser);
  }, [currentUser, dataVersion]);

  const userMap = useMemo(() => {
    if (!currentUser) return new Map();
    return userService.getUserMapForOrganization(currentUser);
  }, [currentUser, dataVersion]);

  const topInsights = useMemo(() => {
    if (!currentUser || !can(currentUser, 'view', 'insight')) return [];
    return insightService.listInsights(currentUser).slice(0, 3);
  }, [currentUser, dataVersion]);

  if (!currentUser || !metrics) {
    return null;
  }

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';
  const quotaPct =
    metrics.quota.limit > 0
      ? Math.min(100, Math.round((metrics.quota.current / metrics.quota.limit) * 100))
      : 0;

  const totalArrearsMinor =
    metrics.arrearsAging.bucket0to30Minor +
    metrics.arrearsAging.bucket31to60Minor +
    metrics.arrearsAging.bucket61to90Minor +
    metrics.arrearsAging.bucket90PlusMinor;

  const agingBuckets = [
    {
      label: '0 – 30 days',
      minor: metrics.arrearsAging.bucket0to30Minor,
      count: metrics.arrearsAging.bucket0to30Count,
      barClass: 'bg-amber-500 dark:bg-amber-400',
    },
    {
      label: '31 – 60 days',
      minor: metrics.arrearsAging.bucket31to60Minor,
      count: metrics.arrearsAging.bucket31to60Count,
      barClass: 'bg-orange-500 dark:bg-orange-400',
    },
    {
      label: '61 – 90 days',
      minor: metrics.arrearsAging.bucket61to90Minor,
      count: metrics.arrearsAging.bucket61to90Count,
      barClass: 'bg-rose-500 dark:bg-rose-400',
    },
    {
      label: '90+ days',
      minor: metrics.arrearsAging.bucket90PlusMinor,
      count: metrics.arrearsAging.bucket90PlusCount,
      barClass: 'bg-red-700 dark:bg-red-500',
    },
  ];

  const maxTrendMinor = Math.max(
    1,
    ...metrics.revenueTrend6Months.flatMap((p) => [p.billedMinor, p.collectedMinor])
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight">
            {t('dashboard.title', 'Portfolio Overview')}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            {currentUser.role === 'BUILDING_MANAGER'
              ? 'Scoped to your assigned buildings, units, and collections.'
              : `${currentOrganization?.name ?? 'Agency'} portfolio & collections summary · ${metrics.quota.plan} plan`}
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {can(currentUser, 'view', 'maintenance_ticket') && (
            <Link
              to="/maintenance"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Wrench className="w-4 h-4" />
              Maintenance ({metrics.maintenance.openTicketsCount})
            </Link>
          )}
          {can(currentUser, 'view', 'invoice') && (
            <Link
              to="/billing/invoices"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <CreditCard className="w-4 h-4" />
              Invoices &amp; Billing
            </Link>
          )}
          {can(currentUser, 'create', 'lease') && (
            <Link
              to="/leases/new"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg brand-bg whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              New Lease
            </Link>
          )}
          {can(currentUser, 'create', 'unit') && (
            <>
              <Link
                to="/units/new"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Add Flat
              </Link>
              <Link
                to="/units/bulk"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Bulk Add
              </Link>
            </>
          )}
        </div>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Collected This Month</span>
            <Banknote className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-display font-bold tabular-nums truncate text-emerald-700 dark:text-emerald-400">
            {formatMoney(metrics.collectedThisMonthMinor, currency, locale, useArabicIndicDigits)}
          </p>
          <div className="mt-2 space-y-1">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span>
                Of {formatMoney(metrics.expectedThisMonthMinor, currency, locale, useArabicIndicDigits)} due
              </span>
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {metrics.collectionRatePercent}%
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-emerald-600 dark:bg-emerald-500 rounded-full transition-all"
                style={{ width: `${Math.min(100, metrics.collectionRatePercent)}%` }}
              />
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Total Outstanding</span>
            <AlertTriangle
              className={`w-4 h-4 ${
                metrics.overdueInvoicesCount > 0 ? 'text-red-500' : 'text-slate-400'
              }`}
            />
          </div>
          <p
            className={`mt-2 text-2xl sm:text-3xl font-display font-bold tabular-nums truncate ${
              metrics.overdueInvoicesCount > 0 ? 'text-red-600 dark:text-red-400' : ''
            }`}
          >
            {formatMoney(metrics.totalOutstandingMinor, currency, locale)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {metrics.overdueInvoicesCount} overdue · {metrics.upcomingDueInvoices.length} due in 14d
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Occupancy Rate</span>
            <TrendingUp className="w-4 h-4 text-slate-400" />
          </div>
          <p className="mt-2 text-3xl font-display font-bold tabular-nums">
            {metrics.occupancyRate}%
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {metrics.occupiedUnits} of {metrics.totalUnits} units · {metrics.activeBuildings} buildings
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Expected Monthly Rent</span>
            <DollarSign className="w-4 h-4 text-slate-400" />
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-display font-bold tabular-nums truncate">
            {formatMoney(metrics.expectedMonthlyRentMinor, currency, locale)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {metrics.activeLeasesCount} active leases · {metrics.expiringLeasesIn60Days.length} expiring in 60d
          </p>
        </div>
      </div>

      {/* Actionable Insights Card */}
      {can(currentUser, 'view', 'insight') && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-display font-semibold flex items-center gap-2">
              <Lightbulb className="w-4 h-4 brand-text" />
              {t('dashboard.insightsTitle', 'Actionable Insights')}
            </h2>
            <Link
              to="/insights"
              className="text-xs font-medium brand-text inline-flex items-center gap-1 hover:underline"
            >
              {t('dashboard.viewAllInsights', 'View All Insights')}
              <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
            </Link>
          </div>

          {topInsights.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('dashboard.noInsights', 'No active operational anomalies detected.')}
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {topInsights.map((ins) => (
                <div
                  key={ins.id}
                  className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-2 flex flex-col justify-between"
                >
                  <div className="space-y-1">
                    <span
                      className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                        ins.severity === 'ALERT'
                          ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                          : ins.severity === 'WARN'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200'
                            : 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                      }`}
                    >
                      {ins.severity}
                    </span>
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {ins.headline}
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2">
                      {ins.summary}
                    </p>
                  </div>
                  {ins.evidenceLinks[0] && (
                    <Link
                      to={ins.evidenceLinks[0].to}
                      className="text-[11px] font-medium brand-text hover:underline inline-flex items-center gap-1"
                    >
                      {ins.evidenceLinks[0].label}
                      <ArrowRight className="w-3 h-3 rtl:rotate-180" />
                    </Link>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Step 5 Executive Financial Overview (Agency Admin & Super Admin only) */}
      {metrics.step5.adminFinancials && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-display font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Financial Controls &amp; Owner Settlement
            </h2>
            <Link
              to="/reports"
              className="text-xs font-medium brand-text inline-flex items-center gap-1 hover:underline"
            >
              12 Financial &amp; Operational Reports
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Link
              to="/statements?status=DRAFT"
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Statements to Finalize</span>
                <FileSpreadsheet className="w-4 h-4 brand-text" />
              </div>
              <p className="mt-1.5 text-2xl font-display font-bold tabular-nums">
                {metrics.step5.adminFinancials.draftStatementsCount}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Draft owner statements awaiting review
              </p>
            </Link>

            <Link
              to="/payouts"
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Owner Payouts Due</span>
                <Banknote className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <p className="mt-1.5 text-2xl font-display font-bold tabular-nums truncate">
                {formatMoney(metrics.step5.adminFinancials.payoutsDueMinor, currency, locale)}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                Across {metrics.step5.adminFinancials.payoutsDueOwnerCount} owner(s) in Owner Payable
              </p>
            </Link>

            <Link
              to="/reports/deposits_held"
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Deposits Held Liability</span>
                <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              </div>
              <p className="mt-1.5 text-2xl font-display font-bold tabular-nums truncate">
                {formatMoney(metrics.step5.adminFinancials.depositsHeldMinor, currency, locale)}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Trust liability in General Ledger
              </p>
            </Link>

            <Link
              to="/accounting/integrity"
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Ledger Integrity Status</span>
                <Scale className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-2 flex items-center gap-2">
                {metrics.step5.adminFinancials.latestIntegrityRun ? (
                  <>
                    <IntegrityStatusBadge
                      status={metrics.step5.adminFinancials.latestIntegrityRun.overallStatus}
                    />
                    <span className="text-sm font-semibold tabular-nums">
                      {metrics.step5.adminFinancials.latestIntegrityRun.passedCount}/10 passed
                    </span>
                  </>
                ) : (
                  <span className="text-sm font-semibold text-slate-500">Not run yet</span>
                )}
              </div>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                Cross-ledger reconciliation checks
              </p>
            </Link>
          </div>
        </section>
      )}

      {/* Step 3 Charts Row: 6-Month Revenue Trend + Arrears Aging */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-display font-semibold">
                6-Month Collections vs Billed
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Invoices due vs net settled payments per calendar month
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-slate-300 dark:bg-slate-600" />
                Billed
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600 dark:bg-emerald-500" />
                Collected
              </span>
            </div>
          </div>

          <div
            className="grid grid-cols-6 gap-3 items-end h-44 pt-4 border-b border-slate-100 dark:border-slate-800"
            role="img"
            aria-label="6-month billed versus collected grouped bar chart"
          >
            {metrics.revenueTrend6Months.map((pt) => {
              const billedH =
                pt.billedMinor > 0 ? Math.max(8, Math.round((pt.billedMinor / maxTrendMinor) * 100)) : 2;
              const collectedH =
                pt.collectedMinor > 0
                  ? Math.max(8, Math.round((pt.collectedMinor / maxTrendMinor) * 100))
                  : 2;
              return (
                <div key={pt.monthKey} className="flex flex-col items-center h-full justify-end gap-2">
                  <div className="w-full flex items-end justify-center gap-1.5 h-32">
                    <div
                      className="w-4 sm:w-5 rounded-t bg-slate-300 dark:bg-slate-600 transition-all"
                      style={{ height: `${billedH}%` }}
                      title={`${pt.monthLabel} Billed: ${formatMoney(pt.billedMinor, currency, locale)}`}
                    />
                    <div
                      className="w-4 sm:w-5 rounded-t bg-emerald-600 dark:bg-emerald-500 transition-all"
                      style={{ height: `${collectedH}%` }}
                      title={`${pt.monthLabel} Collected: ${formatMoney(pt.collectedMinor, currency, locale)}`}
                    />
                  </div>
                  <div className="text-center pb-2">
                    <p className="text-xs font-medium text-slate-700 dark:text-slate-200 tabular-nums">
                      {pt.monthLabel}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {metrics.revenueTrend6Months.map((pt) => (
              <div key={pt.monthKey} className="text-center truncate">
                <span className="block font-medium text-slate-700 dark:text-slate-300">
                  {formatMoney(pt.collectedMinor, currency, locale)}
                </span>
                <span className="block">of {formatMoney(pt.billedMinor, currency, locale)}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-display font-semibold">Arrears Aging</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                Total overdue balance: {formatMoney(totalArrearsMinor, currency, locale)}
              </p>
            </div>
            {can(currentUser, 'view', 'invoice') && (
              <Link
                to="/billing/invoices?status=OVERDUE"
                className="text-xs font-medium brand-text inline-flex items-center gap-1 hover:underline"
              >
                Overdue list
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>

          <div className="space-y-3.5 pt-1">
            {agingBuckets.map((bucket) => {
              const pct =
                totalArrearsMinor > 0
                  ? Math.round((bucket.minor / totalArrearsMinor) * 100)
                  : 0;
              return (
                <div key={bucket.label} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs tabular-nums">
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {bucket.label}{' '}
                      <span className="text-slate-400 font-normal">({bucket.count})</span>
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {formatMoney(bucket.minor, currency, locale)}
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-md bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-md transition-all ${bucket.barClass}`}
                      style={{ width: `${bucket.minor > 0 ? Math.max(4, pct) : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Step 3 Actionable Collections Row: Top Overdue Tenants, Cheques Due, Recent Payments */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-display font-semibold">Top Overdue Tenants</h2>
            {can(currentUser, 'view', 'invoice') && (
              <Link
                to="/billing/invoices?status=OVERDUE"
                className="text-xs font-medium brand-text inline-flex items-center gap-1 hover:underline"
              >
                Follow up
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>

          {metrics.topOverdueTenants.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              No overdue tenant balances.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {metrics.topOverdueTenants.map((row) => (
                <li key={row.tenantId}>
                  <Link
                    to={`/tenants/${row.tenantId}`}
                    className="py-3 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 -mx-2 px-2 rounded-lg transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{row.tenantName}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        {row.unitLabel} · {row.overdueCount} invoice(s)
                      </p>
                    </div>
                    <span className="text-sm font-semibold text-red-600 dark:text-red-400 tabular-nums shrink-0">
                      {formatMoney(row.overdueMinor, currency, locale)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-display font-semibold flex items-center gap-2">
              <FileCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              Cheques Due This Week
            </h2>
            {can(currentUser, 'view', 'cheque') && (
              <Link
                to="/billing/cheques"
                className="text-xs font-medium brand-text inline-flex items-center gap-1 hover:underline"
              >
                Register
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>

          {metrics.chequesDueThisWeek.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              No pending cheques due within 7 days.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {metrics.chequesDueThisWeek.map((chq) => (
                <li key={chq.chequeId}>
                  <Link
                    to="/billing/cheques"
                    className="py-3 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 -mx-2 px-2 rounded-lg transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">
                        <span className="font-mono text-xs mr-1.5">#{chq.chequeNumber}</span>
                        {chq.tenantName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        {chq.bankName} · Due {chq.chequeDate} · Unit {chq.unitNumber}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span className="text-sm font-semibold tabular-nums">
                        {formatMoney(chq.amountMinor, currency, locale)}
                      </span>
                      <ChequeStatusBadge status={chq.status} />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-display font-semibold">Recent Payments</h2>
            {can(currentUser, 'view', 'payment') && (
              <Link
                to="/billing/payments"
                className="text-xs font-medium brand-text inline-flex items-center gap-1 hover:underline"
              >
                All payments
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>

          {metrics.recentPayments.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              No payments recorded yet.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {metrics.recentPayments.map((pay) => (
                <li key={pay.paymentId}>
                  <Link
                    to={`/billing/invoices/${pay.invoiceId}`}
                    className="py-3 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 -mx-2 px-2 rounded-lg transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">
                        {pay.tenantName} · Unit {pay.unitNumber}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        {pay.receiptNumber ?? pay.invoiceNumber} · {pay.method.replace('_', ' ')}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span className="text-sm font-semibold tabular-nums">
                        {formatMoney(pay.amountMinor, currency, locale)}
                      </span>
                      <PaymentStatusBadge status={pay.status} />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Expiring Leases (60d) & Upcoming Invoices (14d) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-display font-semibold flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-amber-500" />
                Leases Expiring in 60 Days
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Contracts requiring renewal outreach or turnover planning
              </p>
            </div>
            <Link
              to="/leases"
              className="text-xs font-medium brand-text inline-flex items-center gap-1 hover:underline"
            >
              All leases
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {metrics.expiringLeasesIn60Days.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              No active leases expire in the next 60 days.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {metrics.expiringLeasesIn60Days.map((item) => (
                <li key={item.leaseId}>
                  <Link
                    to={`/leases/${item.leaseId}`}
                    className="py-3 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 -mx-2 px-2 rounded-lg transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">
                        {item.buildingName} · Unit {item.unitNumber}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {item.tenantName} · Ends {item.endDate} ({item.daysRemaining}d left)
                      </p>
                    </div>
                    <LeaseStatusBadge status={item.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-display font-semibold">
                Upcoming Due Invoices (Next 14 Days)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Open rent and fee invoices approaching due date
              </p>
            </div>
            <Link
              to="/billing/invoices"
              className="text-xs font-medium brand-text inline-flex items-center gap-1 hover:underline"
            >
              All invoices
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {metrics.upcomingDueInvoices.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              No open invoices fall due in the next 14 days.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {metrics.upcomingDueInvoices.map((inv) => (
                <li key={inv.invoiceId}>
                  <Link
                    to={`/billing/invoices/${inv.invoiceId}`}
                    className="py-3 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 -mx-2 px-2 rounded-lg transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">
                        <span className="font-mono text-xs text-slate-500 dark:text-slate-400 mr-1.5">
                          {inv.number}
                        </span>
                        Unit {inv.unitNumber} · {inv.tenantName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        Due {inv.dueDate} · {inv.type}
                      </p>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <span className="text-sm font-semibold block">
                        {formatMoney(inv.balanceMinor, currency, locale)}
                      </span>
                      {inv.balanceMinor < inv.amountMinor && (
                        <span className="text-[11px] text-slate-400">
                          of {formatMoney(inv.amountMinor, currency, locale)}
                        </span>
                      )}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Step 4 Maintenance Operations, SLA & Vendor Leaderboard */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-display font-bold tracking-tight flex items-center gap-2">
              <Wrench className="w-5 h-5 brand-text" />
              Maintenance Operations &amp; SLAs
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Live work-order throughput, SLA compliance, unit hotspot frequency, and vendor scorecard
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs font-medium">
            {can(currentUser, 'view', 'maintenance_report') && (
              <Link to="/accounting/maintenance-costs" className="brand-text hover:underline">
                Cost Report
              </Link>
            )}
            {can(currentUser, 'view', 'maintenance_ticket') && (
              <Link
                to="/maintenance"
                className="brand-text inline-flex items-center gap-1 hover:underline"
              >
                Open Board
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Link
            to="/maintenance"
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
          >
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Open Tickets</p>
            <p className="mt-1.5 text-2xl font-display font-bold tabular-nums">
              {metrics.maintenance.openTicketsCount}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {metrics.maintenance.openByUrgency.EMERGENCY} emergency ·{' '}
              {metrics.maintenance.openByUrgency.HIGH} high
            </p>
          </Link>

          <Link
            to="/maintenance?slaBreached=true"
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>SLA Compliance</span>
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            </div>
            <p className="mt-1.5 text-2xl font-display font-bold tabular-nums">
              {metrics.maintenance.slaCompliancePercent}%
            </p>
            <p
              className={`mt-1 text-xs tabular-nums ${
                metrics.maintenance.overdueSlaCount > 0
                  ? 'text-red-600 dark:text-red-400 font-semibold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {metrics.maintenance.overdueSlaCount} overdue SLA · avg{' '}
              {metrics.maintenance.avgResolutionHours}h resolution
            </p>
          </Link>

          <Link
            to="/maintenance?status=AWAITING_APPROVAL"
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
          >
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Awaiting Owner Approval
            </p>
            <p
              className={`mt-1.5 text-2xl font-display font-bold tabular-nums ${
                metrics.maintenance.awaitingApprovalCount > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : ''
              }`}
            >
              {metrics.maintenance.awaitingApprovalCount}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Tickets blocked pending owner sign-off
            </p>
          </Link>

          <Link
            to="/accounting/maintenance-costs"
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
          >
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Maint. Spend (Month)
            </p>
            <p className="mt-1.5 text-2xl font-display font-bold tabular-nums truncate">
              {formatMoney(metrics.maintenance.spendThisMonthMinor, currency, locale)}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Across completed jobs this month
            </p>
          </Link>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
            <h3 className="text-sm font-display font-semibold">Spend by Category</h3>
            {metrics.maintenance.spendByCategory.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">No completed job costs yet.</p>
            ) : (
              <div className="space-y-3">
                {metrics.maintenance.spendByCategory.slice(0, 6).map((cat) => {
                  const maxCat = metrics.maintenance.spendByCategory[0]?.totalMinor || 1;
                  const pct = Math.max(8, Math.round((cat.totalMinor / maxCat) * 100));
                  return (
                    <div key={cat.category} className="space-y-1">
                      <div className="flex items-center justify-between text-xs tabular-nums">
                        <span className="font-medium">
                          {cat.category} <span className="text-slate-400">({cat.count})</span>
                        </span>
                        <span className="font-semibold">
                          {formatMoney(cat.totalMinor, currency, locale)}
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-sm bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div className="h-full brand-bg rounded-sm" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
            <h3 className="text-sm font-display font-semibold">Top Units by Tickets (30d)</h3>
            {metrics.maintenance.topProblemUnits30d.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                No unit-level tickets in the past 30 days.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {metrics.maintenance.topProblemUnits30d.map((u) => (
                  <li key={u.unitId} className="py-2.5 flex items-center justify-between gap-2">
                    <Link to={`/units/${u.unitId}`} className="font-medium truncate hover:underline">
                      {u.unitLabel}
                    </Link>
                    <span className="tabular-nums shrink-0 text-slate-600 dark:text-slate-300">
                      <strong>{u.ticketCount}</strong> ticket(s)
                      {u.spendMinor > 0
                        ? ` · ${formatMoney(u.spendMinor, currency, locale)}`
                        : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
            <h3 className="text-sm font-display font-semibold">Vendor Leaderboard</h3>
            {metrics.maintenance.vendorLeaderboard.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">No active vendors yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {metrics.maintenance.vendorLeaderboard.map((v) => (
                  <li key={v.vendorId} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        to={`/vendors/${v.vendorId}`}
                        className="font-medium truncate block hover:underline"
                      >
                        {v.companyName}
                      </Link>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {v.completedJobs} completed · {v.avgResolutionHours}h avg
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 font-semibold tabular-nums shrink-0">
                      <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                      {v.ratingAvg.toFixed(1)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* Step 5 Building Performance & Vacancy Loss */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section
          className={`${
            metrics.step5.adminFinancials ? 'lg:col-span-6' : 'lg:col-span-12'
          } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-display font-semibold flex items-center gap-2">
                <Building2 className="w-4 h-4 text-amber-500" />
                Vacancy Exposure &amp; Top Overdue Buildings
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                Estimated Monthly Vacancy Loss:{' '}
                <strong className="text-slate-800 dark:text-slate-100">
                  {formatMoney(metrics.step5.monthlyVacancyLossMinor, currency, locale)}
                </strong>
              </p>
            </div>
            <Link
              to="/reports/occupancy_vacancy"
              className="text-xs font-medium brand-text inline-flex items-center gap-1 hover:underline"
            >
              Vacancy report
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {metrics.step5.topOverdueBuildings.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-4 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              No buildings currently carry overdue tenant balances.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {metrics.step5.topOverdueBuildings.map((b) => (
                <li key={b.buildingId} className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <Link
                      to={`/buildings/${b.buildingId}`}
                      className="font-medium hover:underline"
                    >
                      {b.buildingName}
                    </Link>
                    <p className="text-xs text-slate-500 tabular-nums">
                      {b.overdueCount} overdue invoice(s)
                    </p>
                  </div>
                  <span className="font-semibold text-red-600 dark:text-red-400 tabular-nums">
                    {formatMoney(b.overdueMinor, currency, locale)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {metrics.step5.adminFinancials && (
          <section className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-display font-semibold">
                  Top Profitable Buildings
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Net settled collections minus recorded maintenance spend
                </p>
              </div>
              <Link
                to="/reports/income_vs_expense"
                className="text-xs font-medium brand-text inline-flex items-center gap-1 hover:underline"
              >
                Income vs Expense
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            {metrics.step5.adminFinancials.topProfitableBuildings.length === 0 ? (
              <p className="text-sm text-slate-500 py-4 text-center">No building activity yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {metrics.step5.adminFinancials.topProfitableBuildings.map((b) => (
                  <li key={b.buildingId} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <Link
                        to={`/buildings/${b.buildingId}`}
                        className="font-medium hover:underline truncate block"
                      >
                        {b.buildingName}
                      </Link>
                      <p className="text-xs text-slate-500 tabular-nums">
                        Collected {formatMoney(b.collectedMinor, currency, locale)} · Maint.{' '}
                        {formatMoney(b.maintenanceMinor, currency, locale)}
                      </p>
                    </div>
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums shrink-0">
                      {formatMoney(b.netOperatingMinor, currency, locale)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      {/* Main Split: Occupancy Chart + Recent Activity & Quota */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-display font-semibold">Occupancy by Status</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                Org unit quota: {metrics.quota.current} / {metrics.quota.limit} ({metrics.quota.plan})
              </p>
            </div>
            <Link
              to="/units"
              className="text-xs font-medium brand-text inline-flex items-center gap-1 hover:underline"
            >
              View all units
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span className="inline-flex items-center gap-1.5">
                <DoorClosed className="w-3.5 h-3.5" />
                Active units vs plan limit
              </span>
              <span>{quotaPct}% used</span>
            </div>
            <div
              className="h-4 w-full rounded-md overflow-hidden bg-slate-100 dark:bg-slate-800 flex"
              role="img"
              aria-label="Unit occupancy status bar chart"
            >
              {metrics.occupancyByStatus.map((item) =>
                item.count > 0 ? (
                  <div
                    key={item.status}
                    className={`${STATUS_BAR_COLOR[item.status]} h-full transition-all`}
                    style={{ width: `${item.percentage}%` }}
                    title={`${STATUS_LABEL[item.status]}: ${item.count} (${item.percentage}%)`}
                  />
                ) : null
              )}
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {metrics.occupancyByStatus.map((item) => (
              <Link
                key={item.status}
                to={`/units?status=${item.status}`}
                className="py-3 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 -mx-2 px-2 rounded-lg transition-colors"
              >
                <div className="flex items-center gap-3">
                  <span
                    className={`w-3 h-3 rounded-sm shrink-0 ${STATUS_BAR_COLOR[item.status]}`}
                    aria-hidden="true"
                  />
                  <span className="text-sm font-medium">{STATUS_LABEL[item.status]}</span>
                </div>
                <div className="flex items-center gap-4 tabular-nums text-sm">
                  <span className="font-semibold">{item.count}</span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 w-10 text-end">
                    {item.percentage}%
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </section>

        {/* Recent Activity */}
        <section className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-display font-semibold">Recent Audit Activity</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Latest recorded portfolio, billing, and lease changes
              </p>
            </div>
            {can(currentUser, 'view', 'audit_log') && (
              <Link
                to="/settings/audit"
                className="text-xs font-medium brand-text inline-flex items-center gap-1 hover:underline"
              >
                Full audit log
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>

          {metrics.recentActivity.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center">
              No recent activity recorded yet.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {metrics.recentActivity.map((log) => {
                const actorName = userMap.get(log.actorId)?.name ?? 'System';
                const summaryName =
                  (log.after?.name as string | undefined) ||
                  (log.after?.fullName as string | undefined) ||
                  (log.after?.receiptNumber as string | undefined) ||
                  (log.after?.invoiceNumber as string | undefined) ||
                  (log.after?.chequeNumber ? `Cheque #${String(log.after.chequeNumber)}` : undefined) ||
                  (log.after?.unitNumber ? `Unit ${String(log.after.unitNumber)}` : undefined) ||
                  (log.after?.bulkCount ? `${String(log.after.bulkCount)} units bulk-added` : undefined) ||
                  log.entityId;

                return (
                  <li key={log.id} className="py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {actorName}{' '}
                        <span className="font-normal text-slate-600 dark:text-slate-300">
                          {log.action.toLowerCase().replace('_', ' ')} {log.entity.toLowerCase()}
                        </span>{' '}
                        <span className="font-medium">{summaryName}</span>
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        {new Date(log.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400 shrink-0">
                      {log.action}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
