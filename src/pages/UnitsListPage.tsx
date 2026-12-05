import React, { useMemo, useState } from 'react';
import {
  Archive,
  Copy,
  Download,
  Filter,
  Layers,
  Plus,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { ConfirmDialog } from '@/src/components/ConfirmDialog';
import { UnitStatusBadge } from '@/src/components/StatusBadge';
import type { Unit, UnitStatus, UnitType } from '@/src/domain/types';
import { downloadCsv } from '@/src/lib/csv';
import { formatMoney, fromMinorUnits } from '@/src/lib/money';
import { buildingService } from '@/src/services/buildingService';
import { customFieldService } from '@/src/services/customFieldService';
import { can } from '@/src/services/permissionService';
import { unitService } from '@/src/services/unitService';
import { useAppStore } from '@/src/store/useAppStore';

const PAGE_SIZE = 10;

export function UnitsListPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [searchParams] = useSearchParams();
  const initialStatus = (searchParams.get('status') as UnitStatus | null) ?? 'ALL';
  const initialBuildingId = searchParams.get('buildingId') ?? 'ALL';

  const [search, setSearch] = useState('');
  const [buildingFilter, setBuildingFilter] = useState<string>(initialBuildingId);
  const [floorFilter, setFloorFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | UnitStatus>(initialStatus);
  const [typeFilter, setTypeFilter] = useState<'ALL' | UnitType>('ALL');
  const [bedroomsFilter, setBedroomsFilter] = useState<string>('ALL');
  const [minRent, setMinRent] = useState('');
  const [maxRent, setMaxRent] = useState('');
  const [archivedMode, setArchivedMode] = useState<'ACTIVE' | 'ARCHIVED' | 'ALL'>('ACTIVE');
  const [customFilters, setCustomFilters] = useState<Record<string, string>>({});
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  const [sortBy, setSortBy] = useState<'unitNumber' | 'rent' | 'area' | 'bedrooms'>('unitNumber');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);

  const [archiveTarget, setArchiveTarget] = useState<Unit | null>(null);
  const [duplicateTarget, setDuplicateTarget] = useState<Unit | null>(null);
  const [duplicateNumber, setDuplicateNumber] = useState('');

  const buildings = useMemo(() => {
    if (!currentUser) return [];
    return buildingService.listBuildings(currentUser, true);
  }, [currentUser, dataVersion]);

  const floors = useMemo(() => {
    if (!currentUser) return [];
    return buildingService.listAllAccessibleFloors(currentUser);
  }, [currentUser, dataVersion]);

  const units = useMemo(() => {
    if (!currentUser) return [];
    return unitService.listUnits(currentUser);
  }, [currentUser, dataVersion]);

  const unitCustomFields = useMemo(() => {
    if (!currentUser) return [];
    return customFieldService.listDefinitions(currentUser, 'UNIT');
  }, [currentUser, dataVersion]);

  const quota = useMemo(() => {
    if (!currentUser) return { current: 0, limit: 0, plan: 'STARTER', remaining: 0 };
    return unitService.getQuotaStatus(currentUser);
  }, [currentUser, dataVersion]);

  const buildingMap = useMemo(() => new Map(buildings.map((b) => [b.id, b])), [buildings]);
  const floorMap = useMemo(() => new Map(floors.map((f) => [f.id, f])), [floors]);

  const availableFloors = useMemo(() => {
    if (buildingFilter === 'ALL') return floors;
    return floors.filter((f) => f.buildingId === buildingFilter);
  }, [floors, buildingFilter]);

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const minRentNum = minRent.trim() !== '' ? Number(minRent) : null;
    const maxRentNum = maxRent.trim() !== '' ? Number(maxRent) : null;

    return units
      .filter((u) => {
        if (archivedMode === 'ACTIVE' && u.archived) return false;
        if (archivedMode === 'ARCHIVED' && !u.archived) return false;
        if (buildingFilter !== 'ALL' && u.buildingId !== buildingFilter) return false;
        if (floorFilter !== 'ALL' && u.floorId !== floorFilter) return false;
        if (statusFilter !== 'ALL' && u.status !== statusFilter) return false;
        if (typeFilter !== 'ALL' && u.type !== typeFilter) return false;

        if (bedroomsFilter !== 'ALL') {
          if (bedroomsFilter === '4+' ? u.bedrooms < 4 : u.bedrooms !== Number(bedroomsFilter)) {
            return false;
          }
        }

        const rentMajor = fromMinorUnits(u.baseRentMinor, currency);
        if (minRentNum !== null && Number.isFinite(minRentNum) && rentMajor < minRentNum) {
          return false;
        }
        if (maxRentNum !== null && Number.isFinite(maxRentNum) && rentMajor > maxRentNum) {
          return false;
        }

        // Dynamic custom field filters
        for (const def of unitCustomFields) {
          const filterVal = customFilters[def.key];
          if (!filterVal || filterVal === 'ALL') continue;
          const unitVal = u.customFields[def.key];

          if (def.type === 'boolean') {
            if (Boolean(unitVal) !== (filterVal === 'true')) return false;
          } else if (def.type === 'select') {
            if (String(unitVal ?? '') !== filterVal) return false;
          } else {
            if (
              !String(unitVal ?? '')
                .toLowerCase()
                .includes(filterVal.trim().toLowerCase())
            ) {
              return false;
            }
          }
        }

        if (q) {
          const bName = buildingMap.get(u.buildingId)?.name.toLowerCase() ?? '';
          const cfMatch = Object.values(u.customFields).some((v) =>
            String(v ?? '')
              .toLowerCase()
              .includes(q)
          );
          if (
            !u.unitNumber.toLowerCase().includes(q) &&
            !u.type.toLowerCase().includes(q) &&
            !bName.includes(q) &&
            !cfMatch
          ) {
            return false;
          }
        }

        return true;
      })
      .sort((a, b) => {
        let cmp = 0;
        if (sortBy === 'rent') cmp = a.baseRentMinor - b.baseRentMinor;
        else if (sortBy === 'area') cmp = a.areaSqft - b.areaSqft;
        else if (sortBy === 'bedrooms') cmp = a.bedrooms - b.bedrooms;
        else cmp = a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true });
        return sortDir === 'asc' ? cmp : -cmp;
      });
  }, [
    units,
    archivedMode,
    buildingFilter,
    floorFilter,
    statusFilter,
    typeFilter,
    bedroomsFilter,
    minRent,
    maxRent,
    customFilters,
    unitCustomFields,
    search,
    sortBy,
    sortDir,
    buildingMap,
    currency,
  ]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  if (!currentUser) return null;

  const handleExportCsv = () => {
    try {
      const csv = unitService.exportUnitsCsv(
        currentUser,
        filtered,
        buildings,
        floors,
        unitCustomFields,
        currency
      );
      downloadCsv(`rentflow-units-${new Date().toISOString().slice(0, 10)}.csv`, csv);
      addToast({
        title: 'CSV exported',
        description: `Downloaded ${filtered.length} unit(s) with ${unitCustomFields.length} custom field column(s).`,
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Export failed',
        description: err instanceof Error ? err.message : 'Unable to export CSV.',
        variant: 'error',
      });
    }
  };

  const handleDuplicateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!duplicateTarget) return;
    try {
      const created = unitService.duplicateUnit(currentUser, duplicateTarget.id, duplicateNumber);
      bumpDataVersion();
      setDuplicateTarget(null);
      addToast({
        title: 'Unit duplicated',
        description: `Created Unit ${created.unitNumber}.`,
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Duplicate failed',
        description: err instanceof Error ? err.message : 'Could not duplicate unit.',
        variant: 'error',
      });
    }
  };

  const handleArchiveConfirm = () => {
    if (!archiveTarget) return;
    try {
      if (!archiveTarget.archived) {
        unitService.archiveUnit(currentUser, archiveTarget.id);
        addToast({ title: `Unit ${archiveTarget.unitNumber} archived`, variant: 'info' });
      } else {
        unitService.restoreUnit(currentUser, archiveTarget.id);
        addToast({ title: `Unit ${archiveTarget.unitNumber} restored`, variant: 'success' });
      }
      bumpDataVersion();
      setArchiveTarget(null);
    } catch (err) {
      setArchiveTarget(null);
      addToast({
        title: 'Action blocked',
        description: err instanceof Error ? err.message : 'Unable to update unit.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight">Units Directory</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
            Organization quota: {quota.current} / {quota.limit} active units ({quota.plan} plan)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {can(currentUser, 'export', 'unit') && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              Export CSV
            </button>
          )}
          {can(currentUser, 'create', 'unit') && (
            <>
              <Link
                to="/units/bulk"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Layers className="w-4 h-4" />
                Bulk Add
              </Link>
              <Link
                to="/units/new"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg brand-bg whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Add Flat
              </Link>
            </>
          )}
        </div>
      </div>

      {/* Quota Warning Banner when full */}
      {quota.remaining === 0 && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-sm text-amber-900 dark:text-amber-200">
          Your <span className="font-semibold">{quota.plan}</span> plan limit of{' '}
          <span className="font-semibold tabular-nums">{quota.limit}</span> active units is reached.
          Upgrade your plan or archive unused units before adding new flats.
        </div>
      )}

      {/* Search & Primary Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search unit #, building, or custom field..."
              aria-label="Search units"
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 brand-ring"
            />
          </div>

          <select
            aria-label="Filter by building"
            value={buildingFilter}
            onChange={(e) => {
              setBuildingFilter(e.target.value);
              setFloorFilter('ALL');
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
            aria-label="Filter by floor"
            value={floorFilter}
            onChange={(e) => {
              setFloorFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="ALL">All Floors</option>
            {availableFloors.map((f) => (
              <option key={f.id} value={f.id}>
                {buildingFilter === 'ALL'
                  ? `${buildingMap.get(f.buildingId)?.name ?? ''} · ${f.label}`
                  : f.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'ALL' | UnitStatus);
              setPage(1);
            }}
            className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="ALL">All Statuses</option>
            <option value="OCCUPIED">Occupied</option>
            <option value="VACANT">Vacant</option>
            <option value="MAINTENANCE">Maintenance</option>
            <option value="RESERVED">Reserved</option>
          </select>

          <button
            type="button"
            onClick={() => setShowAdvancedFilters((v) => !v)}
            className="inline-flex items-center justify-center gap-2 px-3 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Filter className="w-4 h-4" />
            {showAdvancedFilters ? 'Hide Filters' : 'More Filters'}
          </button>
        </div>

        {showAdvancedFilters && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Unit Type
              </label>
              <select
                value={typeFilter}
                onChange={(e) => {
                  setTypeFilter(e.target.value as 'ALL' | UnitType);
                  setPage(1);
                }}
                className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="ALL">All Types</option>
                <option value="STUDIO">Studio</option>
                <option value="APARTMENT">Apartment</option>
                <option value="PENTHOUSE">Penthouse</option>
                <option value="SHOP">Shop</option>
                <option value="OFFICE">Office</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Bedrooms
              </label>
              <select
                value={bedroomsFilter}
                onChange={(e) => {
                  setBedroomsFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="ALL">Any</option>
                <option value="0">Studio (0)</option>
                <option value="1">1 Bedroom</option>
                <option value="2">2 Bedrooms</option>
                <option value="3">3 Bedrooms</option>
                <option value="4+">4+ Bedrooms</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Min Rent ({currency})
              </label>
              <input
                type="number"
                min={0}
                value={minRent}
                onChange={(e) => {
                  setMinRent(e.target.value);
                  setPage(1);
                }}
                placeholder="0"
                className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Max Rent ({currency})
              </label>
              <input
                type="number"
                min={0}
                value={maxRent}
                onChange={(e) => {
                  setMaxRent(e.target.value);
                  setPage(1);
                }}
                placeholder="Any"
                className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Archive State
              </label>
              <select
                value={archivedMode}
                onChange={(e) => {
                  setArchivedMode(e.target.value as 'ACTIVE' | 'ARCHIVED' | 'ALL');
                  setPage(1);
                }}
                className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="ACTIVE">Active Units Only</option>
                <option value="ARCHIVED">Archived Only</option>
                <option value="ALL">All Units</option>
              </select>
            </div>

            {/* Dynamic Custom Field Filters */}
            {unitCustomFields.map((def) => (
              <div key={def.id}>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  {def.label}
                </label>
                {def.type === 'select' ? (
                  <select
                    value={customFilters[def.key] ?? 'ALL'}
                    onChange={(e) => {
                      setCustomFilters((prev) => ({ ...prev, [def.key]: e.target.value }));
                      setPage(1);
                    }}
                    className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="ALL">All</option>
                    {def.options.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : def.type === 'boolean' ? (
                  <select
                    value={customFilters[def.key] ?? 'ALL'}
                    onChange={(e) => {
                      setCustomFilters((prev) => ({ ...prev, [def.key]: e.target.value }));
                      setPage(1);
                    }}
                    className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="ALL">All</option>
                    <option value="true">Yes</option>
                    <option value="false">No</option>
                  </select>
                ) : (
                  <input
                    type={def.type === 'date' ? 'date' : 'text'}
                    value={customFilters[def.key] ?? ''}
                    onChange={(e) => {
                      setCustomFilters((prev) => ({ ...prev, [def.key]: e.target.value }));
                      setPage(1);
                    }}
                    placeholder={`Filter ${def.label}...`}
                    className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                )}
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-slate-500 dark:text-slate-400">
          <span className="tabular-nums">
            Showing {filtered.length} matching unit(s)
          </span>
          <div className="flex items-center gap-2">
            <label htmlFor="units-sort">Sort:</label>
            <select
              id="units-sort"
              value={`${sortBy}:${sortDir}`}
              onChange={(e) => {
                const [field, dir] = e.target.value.split(':') as [
                  'unitNumber' | 'rent' | 'area' | 'bedrooms',
                  'asc' | 'desc',
                ];
                setSortBy(field);
                setSortDir(dir);
              }}
              className="px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
            >
              <option value="unitNumber:asc">Unit # (A-Z)</option>
              <option value="unitNumber:desc">Unit # (Z-A)</option>
              <option value="rent:desc">Rent (High to Low)</option>
              <option value="rent:asc">Rent (Low to High)</option>
              <option value="area:desc">Area (Largest)</option>
              <option value="bedrooms:desc">Bedrooms (Most)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Units Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/40">
                <th className="py-3 px-4">Unit</th>
                <th className="py-3 px-4">Building / Floor</th>
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4 text-right">Beds / Baths</th>
                <th className="py-3 px-4 text-right">Area</th>
                <th className="py-3 px-4 text-right">Base Rent</th>
                <th className="py-3 px-4">Status</th>
                {unitCustomFields.slice(0, 2).map((cf) => (
                  <th key={cf.id} className="py-3 px-4">
                    {cf.label}
                  </th>
                ))}
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {paged.map((unit) => {
                const building = buildingMap.get(unit.buildingId);
                const floor = floorMap.get(unit.floorId);

                return (
                  <tr
                    key={unit.id}
                    className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/40 ${
                      unit.archived ? 'opacity-65' : ''
                    }`}
                  >
                    <td className="py-3 px-4 font-semibold tabular-nums">
                      <Link to={`/units/${unit.id}`} className="brand-text hover:underline">
                        {unit.unitNumber}
                      </Link>
                      {unit.archived && (
                        <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                          (Archived)
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-800 dark:text-slate-200 truncate max-w-[180px]">
                        {building?.name ?? '—'}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {floor?.label ?? '—'}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs font-medium">{unit.type}</td>
                    <td className="py-3 px-4 text-right tabular-nums text-xs">
                      {unit.bedrooms} bd / {unit.bathrooms} ba
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums">{unit.areaSqft} sqft</td>
                    <td className="py-3 px-4 text-right tabular-nums font-medium">
                      {formatMoney(unit.baseRentMinor, currency, locale)}
                    </td>
                    <td className="py-3 px-4">
                      <UnitStatusBadge status={unit.status} />
                    </td>
                    {unitCustomFields.slice(0, 2).map((cf) => {
                      const val = unit.customFields[cf.key];
                      const display =
                        val === undefined || val === null || val === ''
                          ? '—'
                          : typeof val === 'boolean'
                            ? val
                              ? 'Yes'
                              : 'No'
                            : String(val);
                      return (
                        <td
                          key={cf.id}
                          className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300 tabular-nums"
                        >
                          {display}
                        </td>
                      );
                    })}
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Link
                          to={`/units/${unit.id}`}
                          className="px-2 py-1 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          View
                        </Link>
                        {can(currentUser, 'create', 'unit', unit.buildingId) && (
                          <button
                            type="button"
                            onClick={() => {
                              setDuplicateTarget(unit);
                              setDuplicateNumber(`${unit.unitNumber}-COPY`);
                            }}
                            title="Duplicate unit"
                            aria-label={`Duplicate unit ${unit.unitNumber}`}
                            className="p-1.5 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {can(currentUser, 'archive', 'unit', unit.buildingId) && (
                          <button
                            type="button"
                            onClick={() => setArchiveTarget(unit)}
                            title={unit.archived ? 'Restore unit' : 'Archive unit'}
                            aria-label={
                              unit.archived
                                ? `Restore unit ${unit.unitNumber}`
                                : `Archive unit ${unit.unitNumber}`
                            }
                            className="p-1.5 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            {unit.archived ? (
                              <RotateCcw className="w-3.5 h-3.5" />
                            ) : (
                              <Archive className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {paged.length === 0 && (
                <tr>
                  <td
                    colSpan={8 + Math.min(2, unitCustomFields.length)}
                    className="py-10 text-center text-sm text-slate-500 dark:text-slate-400"
                  >
                    No units match your active filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Page {safePage} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Duplicate Unit Modal */}
      {duplicateTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleDuplicateSubmit}
            className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-display font-bold">
                Duplicate Unit {duplicateTarget.unitNumber}
              </h2>
              <button
                type="button"
                onClick={() => setDuplicateTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label htmlFor="dup-unit-num" className="block text-sm font-medium mb-1">
                New Unit Number
              </label>
              <input
                id="dup-unit-num"
                required
                value={duplicateNumber}
                onChange={(e) => setDuplicateNumber(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 brand-ring"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDuplicateTarget(null)}
                className="px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-medium rounded-lg brand-bg">
                Create Duplicate
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title={
          archiveTarget?.archived
            ? `Restore Unit ${archiveTarget.unitNumber}?`
            : `Archive Unit ${archiveTarget?.unitNumber}?`
        }
        description={
          archiveTarget?.archived
            ? 'Restoring this unit counts toward your organization active unit quota.'
            : 'Archived units are hidden from active listings while retaining full audit history.'
        }
        confirmLabel={archiveTarget?.archived ? 'Restore Unit' : 'Archive Unit'}
        destructive={!archiveTarget?.archived}
        onCancel={() => setArchiveTarget(null)}
        onConfirm={handleArchiveConfirm}
      />
    </div>
  );
}
