import { useMemo, useState } from 'react';
import { Download, Eye, Receipt, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { InvoiceStatusBadge } from '@/src/components/StatusBadge';
import type { InvoiceStatus, InvoiceType } from '@/src/domain/types';
import { downloadTextFile } from '@/src/lib/csv';
import { formatMoney } from '@/src/lib/money';
import { billingService } from '@/src/services/billingService';
import { can } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

export function InvoicesListPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);

  const [statusFilter, setStatusFilter] = useState<InvoiceStatus | 'ALL'>('ALL');
  const [typeFilter, setTypeFilter] = useState<InvoiceType | 'ALL'>('ALL');
  const [search, setSearch] = useState('');

  const rows = useMemo(() => {
    if (!currentUser) return [];
    return billingService.listInvoices(currentUser, {
      status: statusFilter,
      type: typeFilter,
      search,
    });
  }, [currentUser, statusFilter, typeFilter, search, dataVersion]);

  if (!currentUser) return null;

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const summary = useMemo(() => {
    const active = rows.filter((r) => r.invoice.status !== 'VOID' && r.invoice.status !== 'DRAFT');
    return {
      totalBilledMinor: active.reduce((s, r) => s + r.invoice.amountMinor, 0),
      totalPaidMinor: active.reduce((s, r) => s + r.invoice.paidMinor, 0),
      totalBalanceMinor: active.reduce((s, r) => s + r.invoice.balanceMinor, 0),
      overdueCount: active.filter((r) => r.invoice.status === 'OVERDUE').length,
    };
  }, [rows]);

  const handleExport = () => {
    const csv = billingService.exportInvoicesCsv(currentUser, rows, currency);
    downloadTextFile(`rentflow-invoices-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
            <Receipt className="w-6 h-6 brand-text" />
            Invoices &amp; Receivables
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            Track rent, deposits, late fees, bounce fees, partial payments, and collections.
          </p>
        </div>

        {can(currentUser, 'export', 'invoice') && (
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </button>
        )}
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500">Filtered Total Billed</p>
          <p className="text-xl font-display font-bold tabular-nums mt-1">
            {formatMoney(summary.totalBilledMinor, currency, locale)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500">Collected</p>
          <p className="text-xl font-display font-bold tabular-nums mt-1 text-emerald-700 dark:text-emerald-400">
            {formatMoney(summary.totalPaidMinor, currency, locale)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500">Outstanding Balance</p>
          <p className="text-xl font-display font-bold tabular-nums mt-1">
            {formatMoney(summary.totalBalanceMinor, currency, locale)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500">Overdue Invoices</p>
          <p
            className={`text-xl font-display font-bold tabular-nums mt-1 ${
              summary.overdueCount > 0 ? 'text-red-600 dark:text-red-400' : ''
            }`}
          >
            {summary.overdueCount}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search invoice #, tenant, unit..."
            aria-label="Search invoices"
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        <select
          aria-label="Filter by invoice status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as InvoiceStatus | 'ALL')}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">All Statuses</option>
          <option value="ISSUED">Issued</option>
          <option value="PARTIALLY_PAID">Partially Paid</option>
          <option value="PAID">Paid</option>
          <option value="OVERDUE">Overdue</option>
          <option value="VOID">Void</option>
        </select>

        <select
          aria-label="Filter by invoice type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as InvoiceType | 'ALL')}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">All Types</option>
          <option value="RENT">Rent</option>
          <option value="DEPOSIT">Security Deposit</option>
          <option value="LATE_FEE">Late Fee</option>
          <option value="BOUNCE_FEE">Bounce Fee</option>
          <option value="MAINTENANCE_CHARGE">Maintenance Charge</option>
          <option value="OTHER">Other</option>
        </select>
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/40">
                <th className="py-3 px-4">Invoice #</th>
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4">Property · Unit</th>
                <th className="py-3 px-4">Tenant</th>
                <th className="py-3 px-4">Due Date</th>
                <th className="py-3 px-4 text-right">Amount</th>
                <th className="py-3 px-4 text-right">Paid</th>
                <th className="py-3 px-4 text-right">Balance</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((r) => (
                <tr
                  key={r.invoice.id}
                  className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/40 ${
                    r.invoice.status === 'VOID' ? 'opacity-60' : ''
                  }`}
                >
                  <td className="py-3 px-4 font-mono text-xs font-semibold whitespace-nowrap">
                    <Link
                      to={`/billing/invoices/${r.invoice.id}`}
                      className="brand-text hover:underline"
                    >
                      {r.invoice.number}
                    </Link>
                  </td>
                  <td className="py-3 px-4 text-xs whitespace-nowrap">{r.invoice.type}</td>
                  <td className="py-3 px-4 text-xs">
                    <div className="font-medium">{r.building?.name ?? 'Building'}</div>
                    <div className="text-slate-500">Unit {r.unit?.unitNumber ?? '-'}</div>
                  </td>
                  <td className="py-3 px-4 text-xs font-medium">
                    {r.tenant?.fullName ?? r.invoice.tenantId}
                  </td>
                  <td className="py-3 px-4 text-xs tabular-nums whitespace-nowrap">
                    {r.invoice.dueDate}
                  </td>
                  <td className="py-3 px-4 text-right tabular-nums whitespace-nowrap">
                    {formatMoney(r.invoice.amountMinor, currency, locale)}
                  </td>
                  <td className="py-3 px-4 text-right tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                    {formatMoney(r.invoice.paidMinor, currency, locale)}
                  </td>
                  <td className="py-3 px-4 text-right font-semibold tabular-nums whitespace-nowrap">
                    {formatMoney(r.invoice.balanceMinor, currency, locale)}
                  </td>
                  <td className="py-3 px-4">
                    <InvoiceStatusBadge status={r.invoice.status} />
                  </td>
                  <td className="py-3 px-4 text-right">
                    <Link
                      to={`/billing/invoices/${r.invoice.id}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Manage
                    </Link>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-sm text-slate-500">
                    No invoices match your filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
