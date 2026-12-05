import React, { useMemo, useState } from 'react';
import { Briefcase, Download, Plus, Search, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { PersonStatusBadge } from '@/src/components/StatusBadge';
import type { OwnerStatus } from '@/src/domain/types';
import { downloadCsv } from '@/src/lib/csv';
import { formatMoney, toMinorUnits } from '@/src/lib/money';
import { ownershipRepository } from '@/src/repositories';
import { peopleService } from '@/src/services/peopleService';
import { can } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

const PAGE_SIZE = 10;

export function OwnersListPage() {
  const navigate = useNavigate();
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | OwnerStatus>('ALL');
  const [sortBy, setSortBy] = useState<'name_asc' | 'name_desc' | 'newest'>('name_asc');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [nationalId, setNationalId] = useState('');
  const [bankName, setBankName] = useState('');
  const [ibanOrAccount, setIbanOrAccount] = useState('');
  const [approvalLimitMajor, setApprovalLimitMajor] = useState('5000');
  const [notes, setNotes] = useState('');

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const owners = useMemo(() => {
    if (!currentUser) return [];
    return peopleService.listOwners(currentUser);
  }, [currentUser, dataVersion]);

  const ownedCountMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!currentUser) return map;
    const allShares = ownershipRepository
      .findAll(currentUser.organizationId)
      .filter((o) => !o.endDate);
    for (const sh of allShares) {
      map.set(sh.ownerId, (map.get(sh.ownerId) ?? 0) + 1);
    }
    return map;
  }, [currentUser, dataVersion]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = owners.filter((o) => {
      if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
      if (!q) return true;
      return (
        o.fullName.toLowerCase().includes(q) ||
        o.email.toLowerCase().includes(q) ||
        o.bankName.toLowerCase().includes(q) ||
        o.ibanOrAccount.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'name_desc') return b.fullName.localeCompare(a.fullName);
      if (sortBy === 'newest') return b.createdAt.localeCompare(a.createdAt);
      return a.fullName.localeCompare(b.fullName);
    });
  }, [owners, search, statusFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paginated = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  if (!currentUser) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = peopleService.createOwner(currentUser, {
        fullName,
        email,
        phone,
        nationalId,
        bankName,
        ibanOrAccount,
        maintenanceApprovalLimitMinor: toMinorUnits(approvalLimitMajor, currency),
        notes,
      });
      setModalOpen(false);
      setFullName('');
      setEmail('');
      setPhone('');
      setNationalId('');
      setBankName('');
      setIbanOrAccount('');
      setApprovalLimitMajor('5000');
      setNotes('');
      bumpDataVersion();
      addToast({ title: `Owner "${created.fullName}" added`, variant: 'success' });
      navigate(`/owners/${created.id}`);
    } catch (err) {
      addToast({
        title: 'Could not create owner',
        description: err instanceof Error ? err.message : 'Check input values.',
        variant: 'error',
      });
    }
  };

  const handleExport = () => {
    const csv = peopleService.exportOwnersCsv(currentUser, filtered, currency);
    downloadCsv(`rentflow-owners-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    addToast({ title: 'Owners CSV downloaded', variant: 'info' });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
            <Briefcase className="w-6 h-6 brand-text" />
            Property Owners
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
            {filtered.length} of {owners.length} owner profiles
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {can(currentUser, 'export', 'owner') && (
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="w-4 h-4" />
              Export CSV
            </button>
          )}
          {can(currentUser, 'create', 'owner') && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg brand-bg"
            >
              <Plus className="w-4 h-4" />
              Add Owner
            </button>
          )}
        </div>
      </div>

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
            placeholder="Search name, email, bank, or IBAN..."
            aria-label="Search owners"
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        <select
          aria-label="Filter by owner status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as 'ALL' | OwnerStatus);
            setPage(1);
          }}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">All Statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="INACTIVE">Inactive</option>
        </select>

        <select
          aria-label="Sort owners"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as 'name_asc' | 'name_desc' | 'newest')}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="name_asc">Name (A–Z)</option>
          <option value="name_desc">Name (Z–A)</option>
          <option value="newest">Newest Added</option>
        </select>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/40">
                <th className="py-3 px-4">Full Name</th>
                <th className="py-3 px-4">Contact</th>
                <th className="py-3 px-4">Banking</th>
                <th className="py-3 px-4">Owned Units</th>
                <th className="py-3 px-4">Approval Limit</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {paginated.map((o) => (
                <tr key={o.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-4 font-medium">
                    <Link to={`/owners/${o.id}`} className="brand-text hover:underline">
                      {o.fullName}
                    </Link>
                  </td>
                  <td className="py-3 px-4">
                    <div className="text-xs text-slate-800 dark:text-slate-200">{o.email}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {o.phone}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-xs">
                    <div>{o.bankName}</div>
                    <div className="font-mono text-slate-500 dark:text-slate-400">
                      {o.ibanOrAccount}
                    </div>
                  </td>
                  <td className="py-3 px-4 tabular-nums font-medium">
                    {ownedCountMap.get(o.id) ?? 0}
                  </td>
                  <td className="py-3 px-4 tabular-nums">
                    {formatMoney(o.maintenanceApprovalLimitMinor, currency, locale)}
                  </td>
                  <td className="py-3 px-4">
                    <PersonStatusBadge status={o.status} />
                  </td>
                  <td className="py-3 px-4 text-right">
                    <Link
                      to={`/owners/${o.id}`}
                      className="text-xs font-medium brand-text hover:underline"
                    >
                      View Portfolio
                    </Link>
                  </td>
                </tr>
              ))}
              {paginated.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    No owners match your current filters.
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
              <h2 className="text-lg font-display font-bold">Add Owner Profile</h2>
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
                <label htmlFor="own-name" className="block text-xs font-medium mb-1">
                  Full Name *
                </label>
                <input
                  id="own-name"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="own-email" className="block text-xs font-medium mb-1">
                  Email *
                </label>
                <input
                  id="own-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="own-phone" className="block text-xs font-medium mb-1">
                  Phone *
                </label>
                <input
                  id="own-phone"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="own-nid" className="block text-xs font-medium mb-1">
                  National ID / Passport *
                </label>
                <input
                  id="own-nid"
                  required
                  value={nationalId}
                  onChange={(e) => setNationalId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="own-bank" className="block text-xs font-medium mb-1">
                  Bank Name *
                </label>
                <input
                  id="own-bank"
                  required
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="Emirates NBD"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="own-iban" className="block text-xs font-medium mb-1">
                  IBAN *
                </label>
                <input
                  id="own-iban"
                  required
                  value={ibanOrAccount}
                  onChange={(e) => setIbanOrAccount(e.target.value)}
                  placeholder="AE070331234567890123456"
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="own-limit" className="block text-xs font-medium mb-1">
                  Maintenance Approval Limit ({currency})
                </label>
                <input
                  id="own-limit"
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={approvalLimitMajor}
                  onChange={(e) => setApprovalLimitMajor(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="own-notes" className="block text-xs font-medium mb-1">
                  Notes
                </label>
                <textarea
                  id="own-notes"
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
                Create Owner
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
