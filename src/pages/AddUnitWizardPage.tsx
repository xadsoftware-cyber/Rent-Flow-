import React, { useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Upload, X } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CustomFieldsFormSection } from '@/src/components/CustomFieldsRenderer';
import type { CustomFieldValues, UnitStatus, UnitType } from '@/src/domain/types';
import { compressImageToDataUrl } from '@/src/lib/imageCompression';
import { formatMoney, toMinorUnits } from '@/src/lib/money';
import { buildingService } from '@/src/services/buildingService';
import { customFieldService } from '@/src/services/customFieldService';
import { unitService } from '@/src/services/unitService';
import { useAppStore } from '@/src/store/useAppStore';

export function AddUnitWizardPage() {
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

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [buildingId, setBuildingId] = useState(preselectedBuilding || (buildings[0]?.id ?? ''));
  const [floorId, setFloorId] = useState('');
  const [unitNumber, setUnitNumber] = useState('');

  const [type, setType] = useState<UnitType>('APARTMENT');
  const [bedrooms, setBedrooms] = useState('1');
  const [bathrooms, setBathrooms] = useState('1');
  const [areaSqft, setAreaSqft] = useState('850');
  const [furnished, setFurnished] = useState(false);
  const [baseRentMajor, setBaseRentMajor] = useState('8500');
  const [status, setStatus] = useState<UnitStatus>('VACANT');
  const [customFields, setCustomFields] = useState<CustomFieldValues>({});
  const [photos, setPhotos] = useState<string[]>([]);
  const [stepError, setStepError] = useState<string | null>(null);

  const floorsForBuilding = useMemo(
    () => allFloors.filter((f) => f.buildingId === buildingId),
    [allFloors, buildingId]
  );

  const effectiveFloorId =
    floorId && floorsForBuilding.some((f) => f.id === floorId)
      ? floorId
      : floorsForBuilding[0]?.id ?? '';

  if (!currentUser) return null;

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';
  const limitBlocked = quota.remaining <= 0;

  const validateStep1 = (): boolean => {
    setStepError(null);
    if (!buildingId) {
      setStepError('Please select a building.');
      return false;
    }
    if (!effectiveFloorId) {
      setStepError('Selected building has no floors. Add a floor first.');
      return false;
    }
    if (!unitNumber.trim()) {
      setStepError('Unit number is required.');
      return false;
    }
    try {
      unitService.assertUniqueUnitNumber(currentUser.organizationId, buildingId, unitNumber);
    } catch (err) {
      setStepError(err instanceof Error ? err.message : 'Duplicate unit number.');
      return false;
    }
    return true;
  };

  const validateStep2 = (): boolean => {
    setStepError(null);
    if (Number(areaSqft) <= 0 || Number.isNaN(Number(areaSqft))) {
      setStepError('Area (sq ft) must be greater than zero.');
      return false;
    }
    if (Number(baseRentMajor) < 0 || Number.isNaN(Number(baseRentMajor))) {
      setStepError('Base rent must be zero or positive.');
      return false;
    }
    try {
      customFieldService.validateAndNormalizeValues(
        currentUser.organizationId,
        'UNIT',
        customFields
      );
    } catch (err) {
      setStepError(err instanceof Error ? err.message : 'Invalid custom field value.');
      return false;
    }
    return true;
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file);
      setPhotos((prev) => [...prev, dataUrl]);
    } catch (err) {
      addToast({
        title: 'Photo error',
        description: err instanceof Error ? err.message : 'Invalid image.',
        variant: 'error',
      });
    }
    e.target.value = '';
  };

  const handleCreate = () => {
    setStepError(null);
    try {
      const created = unitService.createUnit(currentUser, {
        buildingId,
        floorId: effectiveFloorId,
        unitNumber,
        type,
        bedrooms: Number(bedrooms),
        bathrooms: Number(bathrooms),
        areaSqft: Number(areaSqft),
        furnished,
        baseRentMinor: toMinorUnits(baseRentMajor, currency),
        status,
        customFields,
        photos,
      });
      bumpDataVersion();
      addToast({
        title: `Unit ${created.unitNumber} created`,
        variant: 'success',
      });
      navigate(`/units/${created.id}`);
    } catch (err) {
      setStepError(err instanceof Error ? err.message : 'Unable to create unit.');
    }
  };

  const selectedBuilding = buildings.find((b) => b.id === buildingId);
  const selectedFloor = floorsForBuilding.find((f) => f.id === effectiveFloorId);

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <Link
          to="/units"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 mb-2"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Units
        </Link>
        <h1 className="text-2xl font-display font-bold tracking-tight">Add Flat Wizard</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
          Quota: {quota.current} / {quota.limit} units used ({quota.plan} plan)
        </p>
      </div>

      {limitBlocked && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 flex items-start gap-3 text-sm text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <div>
            <p className="font-semibold">Unit limit reached</p>
            <p className="mt-0.5">
              Your {quota.plan} plan allows up to {quota.limit} active units (currently{' '}
              {quota.current}). Upgrade your plan via your platform administrator or archive unused
              units to add more.
            </p>
          </div>
        </div>
      )}

      {/* Stepper */}
      <ol className="grid grid-cols-3 gap-2">
        {[
          { num: 1, label: '1. Location' },
          { num: 2, label: '2. Details & Fields' },
          { num: 3, label: '3. Review' },
        ].map((item) => (
          <li
            key={item.num}
            className={`p-3 rounded-lg border text-xs sm:text-sm font-medium flex items-center gap-2 ${
              step === item.num
                ? 'brand-border brand-soft-bg brand-text'
                : step > item.num
                  ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-500'
            }`}
          >
            {step > item.num && <Check className="w-4 h-4 shrink-0" />}
            <span className="truncate">{item.label}</span>
          </li>
        ))}
      </ol>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        {stepError && (
          <div
            role="alert"
            className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-800 dark:text-red-200"
          >
            {stepError}
          </div>
        )}

        {step === 1 && (
          <div className="space-y-4">
            <div>
              <label htmlFor="wiz-building" className="block text-sm font-medium mb-1.5">
                Building *
              </label>
              <select
                id="wiz-building"
                value={buildingId}
                onChange={(e) => {
                  setBuildingId(e.target.value);
                  setFloorId('');
                }}
                className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 brand-ring"
              >
                {buildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.city})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="wiz-floor" className="block text-sm font-medium mb-1.5">
                Floor *
              </label>
              <select
                id="wiz-floor"
                value={effectiveFloorId}
                onChange={(e) => setFloorId(e.target.value)}
                className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 brand-ring"
              >
                {floorsForBuilding.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="wiz-unit-number" className="block text-sm font-medium mb-1.5">
                Unit / Flat Number *
              </label>
              <input
                id="wiz-unit-number"
                type="text"
                required
                value={unitNumber}
                onChange={(e) => setUnitNumber(e.target.value)}
                placeholder="e.g. 501"
                className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 brand-ring"
              />
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Must be unique within {selectedBuilding?.name ?? 'the building'}.
              </p>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => {
                  if (validateStep1()) setStep(2);
                }}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg brand-bg"
              >
                Continue to Details
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="wiz-type" className="block text-sm font-medium mb-1.5">
                  Unit Type *
                </label>
                <select
                  id="wiz-type"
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
                <label htmlFor="wiz-status" className="block text-sm font-medium mb-1.5">
                  Initial Status *
                </label>
                <select
                  id="wiz-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as UnitStatus)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="VACANT">Vacant</option>
                  <option value="OCCUPIED">Occupied</option>
                  <option value="MAINTENANCE">Maintenance</option>
                  <option value="RESERVED">Reserved</option>
                </select>
              </div>

              <div>
                <label htmlFor="wiz-bedrooms" className="block text-sm font-medium mb-1.5">
                  Bedrooms
                </label>
                <input
                  id="wiz-bedrooms"
                  type="number"
                  min={0}
                  value={bedrooms}
                  onChange={(e) => setBedrooms(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>

              <div>
                <label htmlFor="wiz-bathrooms" className="block text-sm font-medium mb-1.5">
                  Bathrooms
                </label>
                <input
                  id="wiz-bathrooms"
                  type="number"
                  min={1}
                  value={bathrooms}
                  onChange={(e) => setBathrooms(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>

              <div>
                <label htmlFor="wiz-area" className="block text-sm font-medium mb-1.5">
                  Area (sq ft) *
                </label>
                <input
                  id="wiz-area"
                  type="number"
                  min={1}
                  required
                  value={areaSqft}
                  onChange={(e) => setAreaSqft(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>

              <div>
                <label htmlFor="wiz-rent" className="block text-sm font-medium mb-1.5">
                  Base Monthly Rent ({currency}) *
                </label>
                <input
                  id="wiz-rent"
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={baseRentMajor}
                  onChange={(e) => setBaseRentMajor(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>

              <div className="sm:col-span-2 flex items-center gap-2.5 pt-1">
                <input
                  id="wiz-furnished"
                  type="checkbox"
                  checked={furnished}
                  onChange={(e) => setFurnished(e.target.checked)}
                  className="h-4 w-4 accent-[var(--brand-primary)]"
                />
                <label htmlFor="wiz-furnished" className="text-sm font-medium">
                  Unit is furnished
                </label>
              </div>
            </div>

            {customFieldDefs.length > 0 && (
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <p className="text-sm font-semibold">Custom Unit Fields</p>
                <CustomFieldsFormSection
                  definitions={customFieldDefs}
                  values={customFields}
                  onChange={setCustomFields}
                  idPrefix="wiz_cf"
                />
              </div>
            )}

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
              <p className="text-sm font-medium mb-2">Photos (optional)</p>
              <div className="flex flex-wrap items-center gap-3">
                {photos.map((src, idx) => (
                  <div key={idx} className="relative w-20 h-16 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700">
                    <img src={src} alt={`Unit ${idx + 1}`} className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setPhotos((prev) => prev.filter((_, i) => i !== idx))}
                      className="absolute top-1 right-1 p-0.5 rounded bg-slate-950/75 text-white"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
                <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-dashed border-slate-300 dark:border-slate-700 cursor-pointer">
                  <Upload className="w-4 h-4" />
                  Upload Photo
                  <input type="file" accept="image/*" onChange={handlePhotoUpload} className="sr-only" />
                </label>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => {
                  setStepError(null);
                  setStep(1);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                <ArrowLeft className="w-4 h-4" />
                Back
              </button>
              <button
                type="button"
                onClick={() => {
                  if (validateStep2()) setStep(3);
                }}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg brand-bg"
              >
                Review Unit
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-5">
            <h2 className="text-base font-display font-semibold">Review Unit Configuration</h2>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50">
                <dt className="text-xs text-slate-500 dark:text-slate-400">Building &amp; Floor</dt>
                <dd className="font-medium mt-0.5">
                  {selectedBuilding?.name} · {selectedFloor?.label}
                </dd>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50">
                <dt className="text-xs text-slate-500 dark:text-slate-400">Unit Number</dt>
                <dd className="font-semibold tabular-nums mt-0.5">{unitNumber}</dd>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50">
                <dt className="text-xs text-slate-500 dark:text-slate-400">Type &amp; Layout</dt>
                <dd className="font-medium mt-0.5 tabular-nums">
                  {type} · {bedrooms} bd / {bathrooms} ba · {areaSqft} sqft
                </dd>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50">
                <dt className="text-xs text-slate-500 dark:text-slate-400">Base Rent &amp; Status</dt>
                <dd className="font-semibold tabular-nums mt-0.5">
                  {formatMoney(toMinorUnits(baseRentMajor, currency), currency, locale)} · {status}
                </dd>
              </div>
              {customFieldDefs.map((def) => (
                <div key={def.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50">
                  <dt className="text-xs text-slate-500 dark:text-slate-400">{def.label}</dt>
                  <dd className="font-medium mt-0.5">
                    {def.type === 'boolean'
                      ? customFields[def.key]
                        ? 'Yes'
                        : 'No'
                      : String(customFields[def.key] ?? '—')}
                  </dd>
                </div>
              ))}
            </dl>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => {
                  setStepError(null);
                  setStep(2);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                <ArrowLeft className="w-4 h-4" />
                Back
              </button>
              <button
                type="button"
                disabled={limitBlocked}
                onClick={handleCreate}
                className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold rounded-lg brand-bg disabled:opacity-45"
              >
                <Check className="w-4 h-4" />
                Create Unit
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
