import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Download,
  Printer,
  ShieldCheck,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { downloadCsv } from '@/src/lib/csv';
import { todayIsoDate } from '@/src/lib/date';
import { AuthorizationError } from '@/src/lib/errors';
import { formatMoney } from '@/src/lib/money';
import { ForbiddenPage } from '@/src/pages/ForbiddenPage';
import { buildingService } from '@/src/services/buildingService';
import { peopleService } from '@/src/services/peopleService';
import { can } from '@/src/services/permissionService';
import { reportService, type ReportColumn } from '@/src/services/reportService';
import { useAppStore } from '@/src/store/useAppStore';

export function ReportsPage() {
  const { reportId } = useParams<{ reportId?: string }>();
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [buildingId, setBuildingId] = useState('ALL');
  const [ownerId, setOwnerId] = useState('ALL');
  const [tenantId, setTenantId] = useState('ALL');

  const availableReports = useMemo(() => {
    if (!currentUser) return [];
    return reportService.listAvailableReports(currentUser);
  }, [currentUser, dataVersion]);

  const buildings = useMemo(() => {
    if (!currentUser) return [];
    return buildingService.listBuildings(currentUser, true);
  }, [currentUser, dataVersion]);

  const owners = useMemo(() => {
    if (!currentUser || !can(currentUser, 'view', 'owner')) return [];
    return peopleService.listOwners(currentUser);
  }, [currentUser, dataVersion]);

  const tenants = useMemo(() => {
    if (!currentUser || !can(currentUser, 'view', 'tenant')) return [];
    return peopleService.listTenants(currentUser);
  }, [currentUser, dataVersion]);

  const reportLookup = useMemo(() => {
    if (!currentUser || !reportId) return { result: null, forbidden: false, notFound: false };
    try {
      const result = reportService.runReport(currentUser, reportId, {
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        buildingId,
        ownerId,
        tenantId,
      });
      return { result, forbidden: false, notFound: false };
    } catch (err) {
      if (err instanceof AuthorizationError) {
        return { result: null, forbidden: true, notFound: false, reason: err.message };
      }
      return { result: null, forbidden: false, notFound: true };
    }
  }, [currentUser, reportId, dateFrom, dateTo, buildingId, ownerId, tenantId, dataVersion]);

  if (!currentUser) return null;
  if (reportLookup.forbidden) return <ForbiddenPage reason={reportLookup.reason} />;

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const formatCell = (col: ReportColumn, raw: string | number | undefined): string => {
    if (raw === undefined || raw === null || raw === '') return '-';
    if (col.format === 'money' && typeof raw === 'number') {
      return formatMoney(raw, currency, locale);
    }
    if (col.format === 'percent' && typeof raw === 'number') {
      return `${raw}%`;
    }
    return String(raw);
  };

  // Catalog view when no :reportId param
  if (!reportId) {
    const operational = availableReports.filter((r) => r.category === 'OPERATIONAL');
    const financial = availableReports.filter((r) => r.category === 'FINANCIAL');

    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight">Reports &amp; Analytics</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            {currentUser.role === 'BUILDING_MANAGER'
              ? 'Operational reports scoped strictly to your assigned buildings.'
              : 'Operational and ledger-reconciled financial reports with CSV export and print formatting.'}
          </p>
        </div>

        <section className="space-y-3">
          <h2 className="text-sm font-display font-semibold uppercase tracking-wide text-slate-500">
            Operational Reports
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {operational.map((rep) => (
              <Link
                key={rep.id}
                to={`/reports/${rep.id}`}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-center justify-between text-xs text-slate-400 font-mono mb-1.5">
                    <span>REPORT #{rep.number}</span>
                    <BarChart3 className="w-4 h-4 brand-text" />
                  </div>
                  <h3 className="text-base font-display font-semibold">{rep.title}</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{rep.description}</p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold brand-text">
                  Open Report <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </Link>
            ))}
          </div>
        </section>

        {financial.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-sm font-display font-semibold uppercase tracking-wide text-slate-500">
              Financial &amp; Ledger Reports
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {financial.map((rep) => (
                <Link
                  key={rep.id}
                  to={`/reports/${rep.id}`}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center justify-between text-xs text-slate-400 font-mono mb-1.5">
                      <span>REPORT #{rep.number}</span>
                      <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    </div>
                    <h3 className="text-base font-display font-semibold">{rep.title}</h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{rep.description}</p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold brand-text">
                    Open Report <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  }

  if (reportLookup.notFound || !reportLookup.result) {
    return (
      <div className="py-12 text-center space-y-3">
        <h1 className="text-xl font-display font-bold">Report Not Found</h1>
        <Link to="/reports" className="inline-flex px-4 py-2 text-sm font-medium rounded-lg brand-bg">
          All Reports
        </Link>
      </div>
    );
  }

  const result = reportLookup.result;
  const def = result.definition;

  const handleExportCsv = () => {
    try {
      const csv = reportService.exportReportCsv(currentUser, def.id, {
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        buildingId,
        ownerId,
        tenantId,
      });
      downloadCsv(`rentflow-report-${def.id}-${todayIsoDate()}.csv`, csv);
      addToast({ title: `${def.title} exported as CSV`, variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Export failed',
        description: err instanceof Error ? err.message : 'Unable to export report.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="no-print flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            to="/reports"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            All Reports
          </Link>
          <h1 className="text-2xl font-display font-bold tracking-tight">
            #{def.number} {def.title}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">{def.description}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg brand-bg"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
        </div>
      </div>

      {/* Filters */}
      {(def.supportsDateRange ||
        def.supportsBuildingFilter ||
        def.supportsOwnerFilter ||
        def.supportsTenantFilter) && (
        <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-end gap-4">
          {def.supportsDateRange && (
            <>
              <div>
                <label htmlFor="rep-from" className="block text-[11px] font-medium text-slate-500 mb-1">
                  From Date
                </label>
                <input
                  id="rep-from"
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="rep-to" className="block text-[11px] font-medium text-slate-500 mb-1">
                  To Date
                </label>
                <input
                  id="rep-to"
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
            </>
          )}

          {def.supportsBuildingFilter && (
            <div>
              <label htmlFor="rep-bld" className="block text-[11px] font-medium text-slate-500 mb-1">
                Building
              </label>
              <select
                id="rep-bld"
                value={buildingId}
                onChange={(e) => setBuildingId(e.target.value)}
                className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="ALL">All Accessible Buildings</option>
                {buildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {def.supportsOwnerFilter && (
            <div>
              <label htmlFor="rep-own" className="block text-[11px] font-medium text-slate-500 mb-1">
                Owner
              </label>
              <select
                id="rep-own"
                value={ownerId}
                onChange={(e) => setOwnerId(e.target.value)}
                className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="ALL">All Owners</option>
                {owners.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.fullName}
                  </option>
                ))}
              </select>
            </div>
          )}

          {def.supportsTenantFilter && (
            <div>
              <label htmlFor="rep-ten" className="block text-[11px] font-medium text-slate-500 mb-1">
                Tenant
              </label>
              <select
                id="rep-ten"
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="ALL">All Tenants</option>
                {tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.fullName}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      <div className="print-sheet space-y-5">
        {/* Reconciliation Note */}
        {result.reconciliationNote && (
          <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl px-4 py-3 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{result.reconciliationNote}</span>
          </div>
        )}

        {/* KPIs */}
        {result.kpis.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {result.kpis.map((kpi) => {
              const maybeNum = Number(kpi.value);
              const isMoneyKpi =
                Number.isInteger(maybeNum) &&
                !kpi.label.toLowerCase().includes('count') &&
                !kpi.label.toLowerCase().includes('units') &&
                !kpi.label.toLowerCase().includes('leases') &&
                !kpi.label.toLowerCase().includes('%') &&
                !kpi.label.toLowerCase().includes('occupancy') &&
                !kpi.label.toLowerCase().includes('expiring');
              return (
                <div
                  key={kpi.label}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4"
                >
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{kpi.label}</p>
                  <p className="text-xl font-display font-bold tabular-nums mt-1">
                    {isMoneyKpi ? formatMoney(maybeNum, currency, locale) : kpi.value}
                  </p>
                </div>
              );
            })}
          </div>
        )}

        {/* Aging Breakdown Chart for Report #2 */}
        {result.agingBreakdown && result.agingBreakdown.length > 0 && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-display font-semibold">Aging Bucket Distribution</h2>
            <div className="space-y-2.5">
              {result.agingBreakdown.map((b) => (
                <div key={b.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs tabular-nums">
                    <span className="font-medium">
                      {b.label} ({b.count})
                    </span>
                    <span className="font-semibold">
                      {formatMoney(b.amountMinor, currency, locale)} ({b.percent}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-sm bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full brand-bg"
                      style={{ width: `${b.amountMinor > 0 ? Math.max(3, b.percent) : 0}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Data Table */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {result.rows.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No records match the current report filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    {result.columns.map((col) => (
                      <th
                        key={col.key}
                        className={`py-3 px-4 ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                      >
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {result.rows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      {result.columns.map((col, idx) => (
                        <td
                          key={col.key}
                          className={`py-2.5 px-4 text-xs tabular-nums ${
                            col.align === 'right' ? 'text-right' : 'text-left'
                          }`}
                        >
                          {idx === 0 && row.drilldownTo ? (
                            <Link to={row.drilldownTo} className="font-medium brand-text hover:underline">
                              {formatCell(col, row.cells[col.key])}
                            </Link>
                          ) : (
                            formatCell(col, row.cells[col.key])
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                {result.totals && (
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 font-semibold text-xs">
                      {result.columns.map((col) => (
                        <td
                          key={col.key}
                          className={`py-3 px-4 tabular-nums ${
                            col.align === 'right' ? 'text-right' : 'text-left'
                          }`}
                        >
                          {formatCell(col, result.totals![col.key])}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
