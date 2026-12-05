import React, { useMemo, useState } from 'react';
import { BarChart3, Download } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { CostResponsibility } from '@/src/domain/types';
import { formatMoney } from '@/src/lib/money';
import { buildingService } from '@/src/services/buildingService';
import { maintenanceService } from '@/src/services/maintenanceService';
import { can } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

function downloadCsv(filename: string, csvText: string): void {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function MaintenanceCostsReportPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [buildingId, setBuildingId] = useState('ALL');
  const [responsibility, setResponsibility] = useState<CostResponsibility | 'ALL'>('ALL');

  const buildings = useMemo(() => {
    if (!currentUser) return [];
    return buildingService.listBuildings(currentUser, true);
  }, [currentUser, dataVersion]);

  const report = useMemo(() => {
    if (!currentUser) return null;
    return maintenanceService.getMaintenanceCostsReport(currentUser, {
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      buildingId,
      responsibility,
    });
  }, [currentUser, dateFrom, dateTo, buildingId, responsibility, dataVersion]);

  if (!currentUser || !report) return null;

  const canExport = can(currentUser, 'export', 'maintenance_report');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
            <BarChart3 className="w-6 h-6 brand-text" />
            Maintenance Costs Report
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            Completed work order expenditure, cost responsibility split, and vendor payables.
          </p>
        </div>

        {canExport && (
          <button
            type="button"
            onClick={() => {
              const csv = maintenanceService.exportMaintenanceCostsCsv(
                currentUser,
                report,
                currency
              );
              downloadCsv('rentflow-maintenance-costs.csv', csv);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        )}
      </div>

      {/* Filters */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-3">
        <div>
          <label htmlFor="mcr-from" className="block text-xs font-medium text-slate-500 mb-1">
            Completed From
          </label>
          <input
            id="mcr-from"
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
        <div>
          <label htmlFor="mcr-to" className="block text-xs font-medium text-slate-500 mb-1">
            Completed To
          </label>
          <input
            id="mcr-to"
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
        <div>
          <label htmlFor="mcr-bld" className="block text-xs font-medium text-slate-500 mb-1">
            Building
          </label>
          <select
            id="mcr-bld"
            value={buildingId}
            onChange={(e) => setBuildingId(e.target.value)}
            className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="ALL">All buildings</option>
            {buildings.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="mcr-resp" className="block text-xs font-medium text-slate-500 mb-1">
            Responsibility
          </label>
          <select
            id="mcr-resp"
            value={responsibility}
            onChange={(e) => setResponsibility(e.target.value as CostResponsibility | 'ALL')}
            className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="ALL">All responsibilities</option>
            <option value="OWNER">Owner</option>
            <option value="TENANT">Tenant</option>
            <option value="AGENCY">Agency</option>
            <option value="UNDETERMINED">Undetermined</option>
          </select>
        </div>
      </section>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Total Spend</p>
          <p className="text-2xl font-display font-bold tabular-nums mt-1">
            {formatMoney(report.totalSpendMinor, currency, locale)}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">{report.rows.length} jobs</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Owner Charged</p>
          <p className="text-xl font-display font-bold tabular-nums mt-1">
            {formatMoney(report.byResponsibility.OWNER, currency, locale)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Tenant Charged</p>
          <p className="text-xl font-display font-bold tabular-nums mt-1">
            {formatMoney(report.byResponsibility.TENANT, currency, locale)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Agency Absorbed</p>
          <p className="text-xl font-display font-bold tabular-nums mt-1">
            {formatMoney(report.byResponsibility.AGENCY, currency, locale)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Undetermined</p>
          <p className="text-xl font-display font-bold tabular-nums mt-1 text-amber-700 dark:text-amber-400">
            {formatMoney(report.byResponsibility.UNDETERMINED, currency, locale)}
          </p>
        </div>
      </div>

      {/* Breakdown Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-display font-semibold">By Category</h2>
          {report.byCategory.length === 0 ? (
            <p className="text-xs text-slate-500">No data</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {report.byCategory.map((c) => (
                <li key={c.category} className="py-2 flex items-center justify-between">
                  <span className="font-medium">
                    {c.category} ({c.count})
                  </span>
                  <span className="font-semibold tabular-nums">
                    {formatMoney(c.totalMinor, currency, locale)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-display font-semibold">By Vendor &amp; Unpaid Payable</h2>
          {report.byVendor.length === 0 ? (
            <p className="text-xs text-slate-500">No data</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {report.byVendor.map((v) => (
                <li key={v.vendorId} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium">{v.vendorName}</div>
                    <div className="text-slate-500">{v.count} job(s)</div>
                  </div>
                  <div className="text-right tabular-nums">
                    <div className="font-semibold">
                      {formatMoney(v.totalMinor, currency, locale)}
                    </div>
                    {v.unpaidMinor > 0 && (
                      <div className="text-amber-700 dark:text-amber-400">
                        Unpaid: {formatMoney(v.unpaidMinor, currency, locale)}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-display font-semibold">Top Units by Cost</h2>
          {report.topUnits.length === 0 ? (
            <p className="text-xs text-slate-500">No unit-specific spend</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {report.topUnits.map((u) => (
                <li key={u.unitId} className="py-2 flex items-center justify-between gap-2">
                  <Link to={`/units/${u.unitId}`} className="font-medium hover:underline">
                    {u.unitLabel} ({u.count})
                  </Link>
                  <span className="font-semibold tabular-nums">
                    {formatMoney(u.totalMinor, currency, locale)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Itemized Table */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-xs font-semibold text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4">Ticket</th>
                <th className="py-3 px-4">Property · Unit</th>
                <th className="py-3 px-4">Vendor</th>
                <th className="py-3 px-4">Resp.</th>
                <th className="py-3 px-4 text-right">Labour</th>
                <th className="py-3 px-4 text-right">Materials</th>
                <th className="py-3 px-4 text-right">Total</th>
                <th className="py-3 px-4">Payout</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {report.rows.map((r) => (
                <tr key={r.ticketId}>
                  <td className="py-3 px-4">
                    <Link
                      to={`/maintenance/${r.ticketId}`}
                      className="font-mono text-xs font-semibold brand-text hover:underline"
                    >
                      {r.ticketNumber}
                    </Link>
                    <div className="text-xs text-slate-600 dark:text-slate-300">{r.title}</div>
                  </td>
                  <td className="py-3 px-4 text-xs">
                    {r.buildingName} · {r.unitNumber}
                  </td>
                  <td className="py-3 px-4 text-xs">{r.vendorName}</td>
                  <td className="py-3 px-4 text-xs font-medium">{r.costResponsibility}</td>
                  <td className="py-3 px-4 text-right text-xs tabular-nums">
                    {formatMoney(r.labourMinor, currency, locale)}
                  </td>
                  <td className="py-3 px-4 text-right text-xs tabular-nums">
                    {formatMoney(r.materialsMinor, currency, locale)}
                  </td>
                  <td className="py-3 px-4 text-right text-xs font-bold tabular-nums">
                    {formatMoney(r.finalCostMinor, currency, locale)}
                  </td>
                  <td className="py-3 px-4 text-xs">
                    {r.vendorPaid ? (
                      <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                        Paid
                      </span>
                    ) : (
                      <span className="text-amber-700 dark:text-amber-400 font-medium">
                        Unpaid
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {report.rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-sm text-slate-500">
                    No completed maintenance expenses match these filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
