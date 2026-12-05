import React, { useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, Layers } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CustomFieldsFormSection } from '@/src/components/CustomFieldsRenderer';
import type { CustomFieldValues, UnitStatus, UnitType } from '@/src/domain/types';
import { toMinorUnits } from '@/src/lib/money';
import { buildingService } from '@/src/services/buildingService';
import { customFieldService } from '@/src/services/customFieldService';
import { unitService } from '@/src/services/unitService';
import { useAppStore } from '@/src/store/useAppStore';

export function BulkAddUnitsPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const preselectedBuilding = searchParams.get('buildingId') ?? '';

  const buildings = useMemo(() => {
    if (!currentUser) return [];
    return buildingService.listBuildings(currentUser, false);
  }, [currentUser, dataVersion]);

  const allFloors = useMemo(() => {
    if (!currentUser) return [];
    return buildingService.listAllAccessibleFloors(currentUser);
  }, [currentUser, dataVersion]);

  const customFieldDefs = useMemo(() => {
    if (!currentUser) return [];
    return customFieldService.listDefinitions(currentUser, 'UNIT');
  }, [currentUser, dataVersion]);

  const quota = useMemo(() => {
    if (!currentUser) return { current: 0, limit: 0, plan: 'STARTER', remaining: 0 };
    return unitService.getQuotaStatus(currentUser);
  }, [currentUser, dataVersion]);

  const [buildingId, setBuildingId] = useState(preselectedBuilding || (buildings[0]?.id ?? ''));
  const [floorId, setFloorId] = useState('');
  const [prefix, setPrefix] = useState('');
  const [startNumber, setStartNumber] = useState('301');
  const [endNumber, setEndNumber] = useState('312');

  const [type, setType] = useState<UnitType>('APARTMENT');
  const [bedrooms, setBedrooms] = useState('1');
  const [bathrooms, setBathrooms] = useState('1');
  const [areaSqft, setAreaSqft] = useState('820');
  const [furnished, setFurnished] = useState(false);
  const [baseRentMajor, setBaseRentMajor] = useState('9000');
  const [status, setStatus] = useState<UnitStatus>('VACANT');
  const [skipDuplicates, setSkipDuplicates] = useState(false);
  const [customFields, setCustomFields] = useState<CustomFieldValues>(() => {
    const initial: CustomFieldValues = {};
    for (const def of customFieldDefs) {
      if (def.required && def.type === 'text') {
        initial[def.key] = 'TBD';
      }
    }
    return initial;
  });

  const [error, setError] = useState<string | null>(null);

  const floorsForBuilding = useMemo(
    () => allFloors.filter((f) => f.buildingId === buildingId),
    [allFloors, buildingId]
  );

  const effectiveFloorId =
    floorId && floorsForBuilding.some((f) => f.id === floorId)
      ? floorId
      : floorsForBuilding[0]?.id ?? '';

  const previewItems = useMemo(() => {
    if (!currentUser || !buildingId) return [];
    const start = Number(startNumber);
    const end = Number(endNumber);
    if (!Number.isInteger(start) || !Number.isInteger(end)) return [];
    return unitService.previewBulkUnits(currentUser, buildingId, prefix, start, end);
  }, [currentUser, buildingId, prefix, startNumber, endNumber, dataVersion]);

  if (!currentUser) return null;

  const currency = currentOrganization?.currency ?? 'AED';
  const duplicateCount = previewItems.filter((i) => i.isDuplicate).length;
  const readyCount = previewItems.filter((i) => !i.isDuplicate).length;
  const projectedTotal = quota.current + readyCount;
  const exceedsQuota = projectedTotal > quota.limit;

  const handleBulkSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const created = unitService.bulkCreateUnits(currentUser, {
        buildingId,
        floorId: effectiveFloorId,
        prefix,
        startNumber: Number(startNumber),
        endNumber: Number(endNumber),
        type,
        bedrooms: Number(bedrooms),
        bathrooms: Number(bathrooms),
        areaSqft: Number(areaSqft),
        furnished,
        baseRentMinor: toMinorUnits(baseRentMajor, currency),
        status,
        customFields,
        skipDuplicates,
      });
      bumpDataVersion();
      addToast({
        title: `${created.length} units created`,
        description: `Added units ${created[0]?.unitNumber}–${created[created.length - 1]?.unitNumber}.`,
        variant: 'success',
      });
      navigate('/units');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk creation failed.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/units"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 mb-2"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Units
        </Link>
        <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
          <Layers className="w-6 h-6 brand-text" />
          Bulk Add Units
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
          Generate a numbered range of flats from a shared template. Quota: {quota.current} /{' '}
          {quota.limit} ({quota.plan} plan)
        </p>
      </div>

      {exceedsQuota && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 flex items-start gap-3 text-sm text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <div>
            <p className="font-semibold">Batch exceeds organization unit limit</p>
            <p className="mt-0.5">
              Creating {readyCount} unit(s) brings your total to {projectedTotal}, exceeding your{' '}
              <span className="font-semibold">{quota.plan}</span> plan limit of {quota.limit}.
              Upgrade your plan or reduce the range to {quota.remaining} or fewer units.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-800 dark:text-red-200"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleBulkSubmit}
          className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <h2 className="text-base font-display font-semibold">1. Location &amp; Number Range</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="bulk-building" className="block text-sm font-medium mb-1">
                Building *
              </label>
              <select
                id="bulk-building"
                value={buildingId}
                onChange={(e) => {
                  setBuildingId(e.target.value);
                  setFloorId('');
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {buildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="bulk-floor" className="block text-sm font-medium mb-1">
                Floor *
              </label>
              <select
                id="bulk-floor"
                value={effectiveFloorId}
                onChange={(e) => setFloorId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {floorsForBuilding.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="bulk-prefix" className="block text-sm font-medium mb-1">
                Prefix (optional)
              </label>
              <input
                id="bulk-prefix"
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                placeholder="e.g. A-"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="bulk-start" className="block text-sm font-medium mb-1">
                  Start #
                </label>
                <input
                  id="bulk-start"
                  type="number"
                  required
                  value={startNumber}
                  onChange={(e) => setStartNumber(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="bulk-end" className="block text-sm font-medium mb-1">
                  End #
                </label>
                <input
                  id="bulk-end"
                  type="number"
                  required
                  value={endNumber}
                  onChange={(e) => setEndNumber(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
            </div>
          </div>

          <h2 className="text-base font-display font-semibold pt-2 border-t border-slate-200 dark:border-slate-800">
            2. Unit Template
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="bulk-type" className="block text-sm font-medium mb-1">
                Type
              </label>
              <select
                id="bulk-type"
                value={type}
                onChange={(e) => setType(e.target.value as UnitType)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="STUDIO">Studio</option>
                <option value="APARTMENT">Apartment</option>
                <option value="PENTHOUSE">Penthouse</option>
                <option value="SHOP">Shop</option>
                <option value="OFFICE">Office</option>
              </select>
            </div>

            <div>
              <label htmlFor="bulk-status" className="block text-sm font-medium mb-1">
                Initial Status
              </label>
              <select
                id="bulk-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as UnitStatus)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="VACANT">Vacant</option>
                <option value="RESERVED">Reserved</option>
                <option value="MAINTENANCE">Maintenance</option>
                <option value="OCCUPIED">Occupied</option>
              </select>
            </div>

            <div>
              <label htmlFor="bulk-beds" className="block text-sm font-medium mb-1">
                Bedrooms
              </label>
              <input
                id="bulk-beds"
                type="number"
                min={0}
                value={bedrooms}
                onChange={(e) => setBedrooms(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="bulk-baths" className="block text-sm font-medium mb-1">
                Bathrooms
              </label>
              <input
                id="bulk-baths"
                type="number"
                min={1}
                value={bathrooms}
                onChange={(e) => setBathrooms(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="bulk-area" className="block text-sm font-medium mb-1">
                Area (sq ft)
              </label>
              <input
                id="bulk-area"
                type="number"
                min={1}
                required
                value={areaSqft}
                onChange={(e) => setAreaSqft(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="bulk-rent" className="block text-sm font-medium mb-1">
                Base Rent ({currency})
              </label>
              <input
                id="bulk-rent"
                type="number"
                min={0}
                step="0.01"
                required
                value={baseRentMajor}
                onChange={(e) => setBaseRentMajor(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>

            <div className="sm:col-span-2 flex items-center gap-2.5">
              <input
                id="bulk-furnished"
                type="checkbox"
                checked={furnished}
                onChange={(e) => setFurnished(e.target.checked)}
                className="h-4 w-4 accent-[var(--brand-primary)]"
              />
              <label htmlFor="bulk-furnished" className="text-sm font-medium">
                Furnished
              </label>
            </div>
          </div>

          {customFieldDefs.length > 0 && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <p className="text-sm font-semibold">Template Custom Fields</p>
              <CustomFieldsFormSection
                definitions={customFieldDefs}
                values={customFields}
                onChange={setCustomFields}
                idPrefix="bulk_cf"
              />
            </div>
          )}

          {duplicateCount > 0 && (
            <label className="flex items-center gap-2.5 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={skipDuplicates}
                onChange={(e) => setSkipDuplicates(e.target.checked)}
                className="h-4 w-4 accent-[var(--brand-primary)]"
              />
              <span>
                Skip {duplicateCount} duplicate unit number(s) and create the remaining {readyCount}
              </span>
            </label>
          )}

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={
                readyCount === 0 ||
                exceedsQuota ||
                (duplicateCount > 0 && !skipDuplicates)
              }
              className="px-5 py-2.5 text-sm font-semibold rounded-lg brand-bg disabled:opacity-45"
            >
              Create {readyCount} Unit(s)
            </button>
          </div>
        </form>

        {/* Live Preview Panel */}
        <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-display font-semibold">Live Preview</h2>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {previewItems.length} generated · {duplicateCount} duplicate(s)
            </span>
          </div>

          {previewItems.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              Enter a valid start and end number (max 200 previewed) to preview generated units.
            </p>
          ) : (
            <div className="max-h-[460px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
              {previewItems.map((item) => (
                <div
                  key={item.unitNumber}
                  className="px-3.5 py-2.5 flex items-center justify-between text-sm"
                >
                  <span className="font-semibold tabular-nums">Unit {item.unitNumber}</span>
                  {item.isDuplicate ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-red-600 dark:text-red-400">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Duplicate
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Ready
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
