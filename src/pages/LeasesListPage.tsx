import { useMemo, useState } from 'react';
import { Download, FileText, Plus, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { LeaseStatusBadge } from '@/src/components/StatusBadge';
import type { LeaseStatus } from '@/src/domain/types';
import { downloadCsv } from '@/src/lib/csv';
import { formatMoney } from '@/src/lib/money';
import { buildingService } from '@/src/services/buildingService';
import { leaseService } from '@/src/services/leaseService';
import { can } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

const PAGE_SIZE = 10;

export function LeasesListPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | LeaseStatus>('ALL');
  const [buildingFilter, setBuildingFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState<'newest' | 'ending_soon' | 'rent_desc'>('newest');
  const [page, setPage] = useState(1);

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const buildings = useMemo(() => {
    if (!currentUser) return [];
    return buildingService.listBuildings(currentUser, true);
  }, [currentUser, dataVersion]);

  const rows = useMemo(() => {
    if (!currentUser) return [];
    return leaseService.listLeases(currentUser);
  }, [currentUser, dataVersion]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (statusFilter !== 'ALL' && r.lease.status !== statusFilter) return false;
      if (buildingFilter !== 'ALL' && r.building?.id !== buildingFilter) return false;
      if (!q) return true;
      return (
        (r.tenant?.fullName.toLowerCase().includes(q) ?? false) ||
        (r.unit?.unitNumber.toLowerCase().includes(q) ?? false) ||
        (r.building?.name.toLowerCase().includes(q) ?? false) ||
        r.lease.id.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'ending_soon') return a.lease.endDate.localeCompare(b.lease.endDate);
      if (sortBy === 'rent_desc') return b.lease.rentAmountMinor - a.lease.rentAmountMinor;
      return b.lease.createdAt.localeCompare(a.lease.createdAt);
    });
  }, [rows, search, statusFilter, buildingFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paginated = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  if (!currentUser) return null;

  const handleExport = () => {
    const csv = leaseService.exportLeasesCsv(currentUser, filtered, currency);
    downloadCsv(`rentflow-leases-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    addToast({ title: 'Leases CSV downloaded', variant: 'info' });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
            <FileText className="w-6 h-6 brand-text" />
            Leases &amp; Contracts
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
            {filtered.length} of {rows.length} lease contracts
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {can(currentUser, 'export', 'lease') && (
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="w-4 h-4" />
              Export CSV
            </button>
          )}
          {can(currentUser, 'create', 'lease_extraction') && (
            <Link
              to="/leases/extract"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <FileText className="w-4 h-4 brand-text" />
              Extract from Document
            </Link>
          )}
          {can(currentUser, 'create', 'lease') && (
            <Link
              to="/leases/new"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg brand-bg"
            >
              <Plus className="w-4 h-4" />
              New Lease
            </Link>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search tenant, unit, or building..."
            aria-label="Search leases"
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        <select
          aria-label="Filter by building"
          value={buildingFilter}
          onChange={(e) => {
            setBuildingFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">All Buildings</option>
          {buildings.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by lease status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as 'ALL' | LeaseStatus);
            setPage(1);
          }}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">All Statuses</option>
          <option value="DRAFT">Draft</option>
          <option value="ACTIVE">Active</option>
          <option value="EXPIRING">Expiring</option>
          <option value="EXPIRED">Expired</option>
          <option value="TERMINATED">Terminated</option>
        </select>

        <select
          aria-label="Sort leases"
          value={sortBy}
          onChange={(e) =>
            setSortBy(e.target.value as 'newest' | 'ending_soon' | 'rent_desc')
          }
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="newest">Newest Created</option>
          <option value="ending_soon">Ending Soonest</option>
          <option value="rent_desc">Highest Rent</option>
        </select>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/40">
                <th className="py-3 px-4">Unit &amp; Building</th>
                <th className="py-3 px-4">Tenant</th>
                <th className="py-3 px-4">Term</th>
                <th className="py-3 px-4">Rent</th>
                <th className="py-3 px-4">Invoices</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {paginated.map((row) => (
                <tr key={row.lease.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-4">
                    <Link
                      to={`/leases/${row.lease.id}`}
                      className="font-medium brand-text hover:underline"
                    >
                      Unit {row.unit?.unitNumber ?? row.lease.unitId}
                    </Link>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {row.building?.name ?? 'Building'}
                    </div>
                  </td>
                  <td className="py-3 px-4 font-medium">
                    {row.tenant ? (
                      <Link
                        to={`/tenants/${row.tenant.id}`}
                        className="hover:underline text-slate-800 dark:text-slate-200"
                      >
                        {row.tenant.fullName}
                      </Link>
                    ) : (
                      row.lease.tenantId
                    )}
                  </td>
                  <td className="py-3 px-4 text-xs tabular-nums">
                    <div>{row.lease.startDate}</div>
                    <div className="text-slate-500 dark:text-slate-400">to {row.lease.endDate}</div>
                  </td>
                  <td className="py-3 px-4 tabular-nums">
                    <div className="font-semibold">
                      {formatMoney(row.lease.rentAmountMinor, currency, locale)}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {row.lease.frequency} · Day {row.lease.dueDay}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-xs tabular-nums">
                    <div>{row.invoiceCount} issued</div>
                    {row.overdueCount > 0 && (
                      <div className="text-red-600 dark:text-red-400 font-semibold">
                        {row.overdueCount} overdue
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4">
                    <LeaseStatusBadge status={row.lease.status} />
                  </td>
                  <td className="py-3 px-4 text-right">
                    <Link
                      to={`/leases/${row.lease.id}`}
                      className="text-xs font-medium brand-text hover:underline"
                    >
                      Manage
                    </Link>
                  </td>
                </tr>
              ))}
              {paginated.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    No leases match your filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
            <span className="tabular-nums">
              Page {currentPage} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
