import React, { useMemo, useState } from 'react';
import { Hammer, Plus, Search, Star, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { PersonStatusBadge } from '@/src/components/StatusBadge';
import type { VendorStatus, VendorTrade } from '@/src/domain/types';
import { formatMoney, toMinorUnits } from '@/src/lib/money';
import { buildingService } from '@/src/services/buildingService';
import { peopleService } from '@/src/services/peopleService';
import { can } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

const ALL_TRADES: VendorTrade[] = [
  'PLUMBING',
  'ELECTRICAL',
  'HVAC',
  'APPLIANCE',
  'STRUCTURAL',
  'PEST',
  'CLEANING',
  'OTHER',
];

const PAGE_SIZE = 10;

export function VendorsListPage() {
  const navigate = useNavigate();
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | VendorStatus>('ALL');
  const [tradeFilter, setTradeFilter] = useState<'ALL' | VendorTrade>('ALL');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [companyName, setCompanyName] = useState('');
  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [trades, setTrades] = useState<VendorTrade[]>(['PLUMBING']);
  const [serviceAreaBuildingIds, setServiceAreaBuildingIds] = useState<string[]>([]);
  const [hourlyRateMajor, setHourlyRateMajor] = useState('150');
  const [rating, setRating] = useState('4.5');

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const vendors = useMemo(() => {
    if (!currentUser) return [];
    return peopleService.listVendors(currentUser);
  }, [currentUser, dataVersion]);

  const buildings = useMemo(() => {
    if (!currentUser) return [];
    return buildingService.listBuildings(currentUser, true);
  }, [currentUser, dataVersion]);

  const buildingMap = useMemo(
    () => new Map(buildings.map((b) => [b.id, b.name])),
    [buildings]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vendors.filter((v) => {
      if (statusFilter !== 'ALL' && v.status !== statusFilter) return false;
      if (tradeFilter !== 'ALL' && !v.trades.includes(tradeFilter)) return false;
      if (!q) return true;
      return (
        v.companyName.toLowerCase().includes(q) ||
        v.contactName.toLowerCase().includes(q) ||
        v.email.toLowerCase().includes(q)
      );
    });
  }, [vendors, search, statusFilter, tradeFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paginated = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  if (!currentUser) return null;

  const toggleTrade = (trade: VendorTrade) => {
    setTrades((prev) =>
      prev.includes(trade) ? prev.filter((t) => t !== trade) : [...prev, trade]
    );
  };

  const toggleBuilding = (bldId: string) => {
    setServiceAreaBuildingIds((prev) =>
      prev.includes(bldId) ? prev.filter((id) => id !== bldId) : [...prev, bldId]
    );
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = peopleService.createVendor(currentUser, {
        companyName,
        contactName,
        email,
        phone,
        trades,
        hourlyRateMinor: toMinorUnits(hourlyRateMajor, currency),
        rating: Number(rating),
        serviceAreaBuildingIds,
      });
      setModalOpen(false);
      setCompanyName('');
      setContactName('');
      setEmail('');
      setPhone('');
      setTrades(['PLUMBING']);
      setServiceAreaBuildingIds([]);
      setHourlyRateMajor('150');
      setRating('4.5');
      bumpDataVersion();
      addToast({ title: `Vendor "${created.companyName}" added`, variant: 'success' });
      navigate(`/vendors/${created.id}`);
    } catch (err) {
      addToast({
        title: 'Could not create vendor',
        description: err instanceof Error ? err.message : 'Check input values.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
            <Hammer className="w-6 h-6 brand-text" />
            Vendors &amp; Contractors
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
            {filtered.length} of {vendors.length} service contractors
          </p>
        </div>

        {can(currentUser, 'create', 'vendor') && (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg brand-bg"
          >
            <Plus className="w-4 h-4" />
            Add Vendor
          </button>
        )}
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
            placeholder="Search company, contact, or email..."
            aria-label="Search vendors"
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        <select
          aria-label="Filter by vendor trade"
          value={tradeFilter}
          onChange={(e) => {
            setTradeFilter(e.target.value as 'ALL' | VendorTrade);
            setPage(1);
          }}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">All Trades</option>
          {ALL_TRADES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by vendor status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as 'ALL' | VendorStatus);
            setPage(1);
          }}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">All Statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="INACTIVE">Inactive</option>
        </select>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/40">
                <th className="py-3 px-4">Company</th>
                <th className="py-3 px-4">Primary Contact</th>
                <th className="py-3 px-4">Trades &amp; Buildings</th>
                <th className="py-3 px-4">Hourly Rate</th>
                <th className="py-3 px-4">Rating</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {paginated.map((v) => {
                const areaNames = (v.serviceAreaBuildingIds ?? [])
                  .map((id) => buildingMap.get(id))
                  .filter(Boolean);
                return (
                  <tr key={v.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-medium">
                      <Link to={`/vendors/${v.id}`} className="brand-text hover:underline">
                        {v.companyName}
                      </Link>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div className="font-medium text-slate-800 dark:text-slate-200">
                        {v.contactName}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">{v.phone}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300">
                      <div>{v.trades.join(' · ')}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {areaNames.length > 0 ? areaNames.join(', ') : 'All buildings'}
                      </div>
                    </td>
                    <td className="py-3 px-4 tabular-nums">
                      {formatMoney(v.hourlyRateMinor, currency, locale)}/hr
                    </td>
                    <td className="py-3 px-4 tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                        {(v.ratingAvg ?? v.rating).toFixed(1)}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <PersonStatusBadge status={v.status} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <Link
                        to={`/vendors/${v.id}`}
                        className="text-xs font-medium brand-text hover:underline"
                      >
                        View Profile
                      </Link>
                    </td>
                  </tr>
                );
              })}
              {paginated.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    No vendors match your filters.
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
              <h2 className="text-lg font-display font-bold">Add Vendor Profile</h2>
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
              <div>
                <label htmlFor="vnd-comp" className="block text-xs font-medium mb-1">
                  Company Name *
                </label>
                <input
                  id="vnd-comp"
                  required
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="vnd-contact" className="block text-xs font-medium mb-1">
                  Primary Contact *
                </label>
                <input
                  id="vnd-contact"
                  required
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="vnd-email" className="block text-xs font-medium mb-1">
                  Email *
                </label>
                <input
                  id="vnd-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="vnd-phone" className="block text-xs font-medium mb-1">
                  Phone *
                </label>
                <input
                  id="vnd-phone"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="vnd-rate" className="block text-xs font-medium mb-1">
                  Hourly Rate ({currency})
                </label>
                <input
                  id="vnd-rate"
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={hourlyRateMajor}
                  onChange={(e) => setHourlyRateMajor(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="vnd-rating" className="block text-xs font-medium mb-1">
                  Rating (0–5)
                </label>
                <input
                  id="vnd-rating"
                  type="number"
                  min={0}
                  max={5}
                  step="0.1"
                  required
                  value={rating}
                  onChange={(e) => setRating(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div className="sm:col-span-2">
                <p className="text-xs font-medium mb-1.5">Trades *</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {ALL_TRADES.map((t) => (
                    <label
                      key={t}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={trades.includes(t)}
                        onChange={() => toggleTrade(t)}
                        className="h-3.5 w-3.5 accent-[var(--brand-primary)]"
                      />
                      <span>{t}</span>
                    </label>
                  ))}
                </div>
              </div>
              {buildings.length > 0 && (
                <div className="sm:col-span-2">
                  <p className="text-xs font-medium mb-1.5">
                    Service Area Buildings <span className="text-slate-400 font-normal">(empty = all buildings)</span>
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-32 overflow-y-auto">
                    {buildings.map((b) => (
                      <label
                        key={b.id}
                        className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={serviceAreaBuildingIds.includes(b.id)}
                          onChange={() => toggleBuilding(b.id)}
                          className="h-3.5 w-3.5 accent-[var(--brand-primary)]"
                        />
                        <span className="truncate">{b.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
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
                Create Vendor
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
