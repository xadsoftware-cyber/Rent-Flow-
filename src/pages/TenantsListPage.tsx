import React, { useMemo, useState } from 'react';
import { Download, Plus, Search, UserCheck, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { PersonStatusBadge } from '@/src/components/StatusBadge';
import type { TenantStatus } from '@/src/domain/types';
import { downloadCsv } from '@/src/lib/csv';
import { leaseService } from '@/src/services/leaseService';
import { peopleService } from '@/src/services/peopleService';
import { can } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

const PAGE_SIZE = 10;

export function TenantsListPage() {
  const navigate = useNavigate();
  const currentUser = useAppStore((s) => s.currentUser);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TenantStatus>('ALL');
  const [sortBy, setSortBy] = useState<'name_asc' | 'name_desc' | 'newest'>('name_asc');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [nationalId, setNationalId] = useState('');
  const [nationality, setNationality] = useState('');
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState('');
  const [notes, setNotes] = useState('');

  const tenants = useMemo(() => {
    if (!currentUser) return [];
    return peopleService.listTenants(currentUser);
  }, [currentUser, dataVersion]);

  const activeLeaseCountByTenant = useMemo(() => {
    const map = new Map<string, number>();
    if (!currentUser || !can(currentUser, 'view', 'lease')) return map;
    for (const row of leaseService.listLeases(currentUser)) {
      if (row.lease.status === 'ACTIVE' || row.lease.status === 'EXPIRING') {
        map.set(row.lease.tenantId, (map.get(row.lease.tenantId) ?? 0) + 1);
      }
    }
    return map;
  }, [currentUser, dataVersion]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = tenants.filter((t) => {
      if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.fullName.toLowerCase().includes(q) ||
        t.email.toLowerCase().includes(q) ||
        t.phone.toLowerCase().includes(q) ||
        t.nationalId.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'name_desc') return b.fullName.localeCompare(a.fullName);
      if (sortBy === 'newest') return b.createdAt.localeCompare(a.createdAt);
      return a.fullName.localeCompare(b.fullName);
    });
  }, [tenants, search, statusFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paginated = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  if (!currentUser) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = peopleService.createTenant(currentUser, {
        fullName,
        email,
        phone,
        nationalId,
        nationality,
        emergencyContactName,
        emergencyContactPhone,
        notes,
      });
      setModalOpen(false);
      setFullName('');
      setEmail('');
      setPhone('');
      setNationalId('');
      setNationality('');
      setEmergencyContactName('');
      setEmergencyContactPhone('');
      setNotes('');
      bumpDataVersion();
      addToast({ title: `Tenant "${created.fullName}" added`, variant: 'success' });
      navigate(`/tenants/${created.id}`);
    } catch (err) {
      addToast({
        title: 'Could not create tenant',
        description: err instanceof Error ? err.message : 'Check input values.',
        variant: 'error',
      });
    }
  };

  const handleExport = () => {
    const csv = peopleService.exportTenantsCsv(currentUser, filtered);
    downloadCsv(`rentflow-tenants-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    addToast({ title: 'Tenants CSV downloaded', variant: 'info' });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
            <UserCheck className="w-6 h-6 brand-text" />
            Tenants
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
            {filtered.length} of {tenants.length} tenant profiles
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {can(currentUser, 'export', 'tenant') && (
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="w-4 h-4" />
              Export CSV
            </button>
          )}
          {can(currentUser, 'create', 'tenant') && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg brand-bg"
            >
              <Plus className="w-4 h-4" />
              Add Tenant
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-3">
        <div className="relative sm:col-span-2">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search name, email, phone, or national ID..."
            aria-label="Search tenants"
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        <select
          aria-label="Filter by tenant status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as 'ALL' | TenantStatus);
            setPage(1);
          }}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">All Statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="FORMER">Former</option>
        </select>

        <select
          aria-label="Sort tenants"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as 'name_asc' | 'name_desc' | 'newest')}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="name_asc">Name (A–Z)</option>
          <option value="name_desc">Name (Z–A)</option>
          <option value="newest">Newest Added</option>
        </select>
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/40">
                <th className="py-3 px-4">Full Name</th>
                <th className="py-3 px-4">Contact</th>
                <th className="py-3 px-4">ID / Nationality</th>
                <th className="py-3 px-4">Active Leases</th>
                <th className="py-3 px-4">Portal</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {paginated.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-4 font-medium">
                    <Link to={`/tenants/${t.id}`} className="brand-text hover:underline">
                      {t.fullName}
                    </Link>
                  </td>
                  <td className="py-3 px-4">
                    <div className="text-xs text-slate-800 dark:text-slate-200">{t.email}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {t.phone}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-xs">
                    <div className="font-mono text-slate-700 dark:text-slate-300">{t.nationalId}</div>
                    <div className="text-slate-500 dark:text-slate-400">{t.nationality}</div>
                  </td>
                  <td className="py-3 px-4 tabular-nums font-medium">
                    {activeLeaseCountByTenant.get(t.id) ?? 0}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                    {t.userId ? 'Linked' : 'Not invited'}
                  </td>
                  <td className="py-3 px-4">
                    <PersonStatusBadge status={t.status} />
                  </td>
                  <td className="py-3 px-4 text-right">
                    <Link
                      to={`/tenants/${t.id}`}
                      className="text-xs font-medium brand-text hover:underline"
                    >
                      View Profile
                    </Link>
                  </td>
                </tr>
              ))}
              {paginated.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    No tenants match your current filters.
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

      {/* Create Tenant Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleCreate}
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4 my-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">Add Tenant Profile</h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <label htmlFor="ten-name" className="block text-xs font-medium mb-1">
                  Full Name *
                </label>
                <input
                  id="ten-name"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Layla Hassan"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="ten-email" className="block text-xs font-medium mb-1">
                  Email *
                </label>
                <input
                  id="ten-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="ten-phone" className="block text-xs font-medium mb-1">
                  Phone *
                </label>
                <input
                  id="ten-phone"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+971 50 123 4567"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="ten-nid" className="block text-xs font-medium mb-1">
                  National ID / Passport *
                </label>
                <input
                  id="ten-nid"
                  required
                  value={nationalId}
                  onChange={(e) => setNationalId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="ten-nat" className="block text-xs font-medium mb-1">
                  Nationality *
                </label>
                <input
                  id="ten-nat"
                  required
                  value={nationality}
                  onChange={(e) => setNationality(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="ten-ec-name" className="block text-xs font-medium mb-1">
                  Emergency Contact Name *
                </label>
                <input
                  id="ten-ec-name"
                  required
                  value={emergencyContactName}
                  onChange={(e) => setEmergencyContactName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="ten-ec-phone" className="block text-xs font-medium mb-1">
                  Emergency Contact Phone *
                </label>
                <input
                  id="ten-ec-phone"
                  required
                  value={emergencyContactPhone}
                  onChange={(e) => setEmergencyContactPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="ten-notes" className="block text-xs font-medium mb-1">
                  Notes
                </label>
                <textarea
                  id="ten-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-medium rounded-lg brand-bg">
                Create Tenant
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
