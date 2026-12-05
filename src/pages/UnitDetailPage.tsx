import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Copy,
  FileText,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ConfirmDialog } from '@/src/components/ConfirmDialog';
import {
  CustomFieldsDetailList,
  CustomFieldsFormSection,
} from '@/src/components/CustomFieldsRenderer';
import { DocumentManager } from '@/src/components/DocumentManager';
import { LeaseStatusBadge, UnitStatusBadge } from '@/src/components/StatusBadge';
import type { CustomFieldValues, Unit, UnitStatus, UnitType } from '@/src/domain/types';
import { AuthorizationError, TenantIsolationError } from '@/src/lib/errors';
import { compressImageToDataUrl } from '@/src/lib/imageCompression';
import { formatMoney, fromMinorUnits, toMinorUnits } from '@/src/lib/money';
import { ForbiddenPage } from '@/src/pages/ForbiddenPage';
import { buildingService } from '@/src/services/buildingService';
import { customFieldService } from '@/src/services/customFieldService';
import { documentService } from '@/src/services/documentService';
import { leaseService } from '@/src/services/leaseService';
import { ownershipService } from '@/src/services/ownershipService';
import { peopleService } from '@/src/services/peopleService';
import { can } from '@/src/services/permissionService';
import { unitService } from '@/src/services/unitService';
import { useAppStore } from '@/src/store/useAppStore';

export function UnitDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [editing, setEditing] = useState(false);
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const [duplicateNumber, setDuplicateNumber] = useState('');

  const lookup = useMemo((): {
    unit: Unit | null;
    errorType: 'none' | 'forbidden' | 'not_found';
    errorMsg?: string;
  } => {
    if (!currentUser) return { unit: null, errorType: 'not_found' };
    try {
      const unit = unitService.getUnitById(currentUser, id);
      return { unit, errorType: 'none' };
    } catch (err) {
      if (err instanceof AuthorizationError) {
        return { unit: null, errorType: 'forbidden', errorMsg: err.message };
      }
      if (err instanceof TenantIsolationError) {
        return { unit: null, errorType: 'not_found', errorMsg: err.message };
      }
      return { unit: null, errorType: 'not_found' };
    }
  }, [currentUser, id, dataVersion]);

  const buildings = useMemo(() => {
    if (!currentUser) return [];
    return buildingService.listBuildings(currentUser, true);
  }, [currentUser, dataVersion]);

  const allFloors = useMemo(() => {
    if (!currentUser) return [];
    return buildingService.listAllAccessibleFloors(currentUser);
  }, [currentUser, dataVersion]);

  const customFieldDefs = useMemo(() => {
    if (!currentUser) return [];
    return customFieldService.listDefinitions(currentUser, 'UNIT');
  }, [currentUser, dataVersion]);

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  // Form states initialized when entering edit mode
  const [buildingId, setBuildingId] = useState('');
  const [floorId, setFloorId] = useState('');
  const [unitNumber, setUnitNumber] = useState('');
  const [type, setType] = useState<UnitType>('APARTMENT');
  const [bedrooms, setBedrooms] = useState('1');
  const [bathrooms, setBathrooms] = useState('1');
  const [areaSqft, setAreaSqft] = useState('800');
  const [furnished, setFurnished] = useState(false);
  const [baseRentMajor, setBaseRentMajor] = useState('0');
  const [status, setStatus] = useState<UnitStatus>('VACANT');
  const [customFields, setCustomFields] = useState<CustomFieldValues>({});
  const [photos, setPhotos] = useState<string[]>([]);

  // Ownership editor state
  const [editingOwnership, setEditingOwnership] = useState(false);
  const [ownershipDraft, setOwnershipDraft] = useState<
    Array<{ ownerId: string; sharePercent: string }>
  >([]);

  const activeOwners = useMemo(() => {
    if (!currentUser || !can(currentUser, 'view', 'owner')) return [];
    return peopleService.listOwners(currentUser).filter((o) => o.status === 'ACTIVE');
  }, [currentUser, dataVersion]);

  const unitOwnerships = useMemo(() => {
    if (!currentUser || !lookup.unit || !can(currentUser, 'view', 'ownership', lookup.unit.buildingId)) {
      return [];
    }
    return ownershipService.getUnitOwnerships(currentUser, lookup.unit.id, false);
  }, [currentUser, lookup.unit, dataVersion]);

  const unitLeases = useMemo(() => {
    if (!currentUser || !lookup.unit || !can(currentUser, 'view', 'lease', lookup.unit.buildingId)) {
      return [];
    }
    return leaseService
      .listLeases(currentUser)
      .filter((row) => row.lease.unitId === lookup.unit?.id);
  }, [currentUser, lookup.unit, dataVersion]);

  const unitDocuments = useMemo(() => {
    if (!currentUser || !lookup.unit || !can(currentUser, 'view', 'document')) return [];
    return documentService.listByEntity(currentUser, 'UNIT', lookup.unit.id);
  }, [currentUser, lookup.unit, dataVersion]);

  if (!currentUser) return null;

  if (lookup.errorType === 'forbidden') {
    return <ForbiddenPage reason={lookup.errorMsg} />;
  }

  if (lookup.errorType === 'not_found' || !lookup.unit) {
    return (
      <div className="py-12 text-center space-y-3">
        <h1 className="text-xl font-display font-bold">Unit not found</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          This unit does not exist in your organization or you do not have access to it.
        </p>
        <Link to="/units" className="inline-flex px-4 py-2 text-sm font-medium rounded-lg brand-bg">
          Back to Units
        </Link>
      </div>
    );
  }

  const unit = lookup.unit;
  const building = buildings.find((b) => b.id === unit.buildingId);
  const floor = allFloors.find((f) => f.id === unit.floorId);

  const startEdit = () => {
    setBuildingId(unit.buildingId);
    setFloorId(unit.floorId);
    setUnitNumber(unit.unitNumber);
    setType(unit.type);
    setBedrooms(String(unit.bedrooms));
    setBathrooms(String(unit.bathrooms));
    setAreaSqft(String(unit.areaSqft));
    setFurnished(unit.furnished);
    setBaseRentMajor(String(fromMinorUnits(unit.baseRentMinor, currency)));
    setStatus(unit.status);
    setCustomFields({ ...unit.customFields });
    setPhotos([...unit.photos]);
    setEditing(true);
  };

  const editFloors = allFloors.filter((f) => f.buildingId === buildingId);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      unitService.updateUnit(currentUser, unit.id, {
        buildingId,
        floorId: editFloors.some((f) => f.id === floorId) ? floorId : editFloors[0]?.id ?? '',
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
      setEditing(false);
      bumpDataVersion();
      addToast({ title: `Unit ${unitNumber} updated`, variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Please check unit inputs.',
        variant: 'error',
      });
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file);
      setPhotos((prev) => [...prev, dataUrl]);
    } catch (err) {
      addToast({
        title: 'Photo upload failed',
        description: err instanceof Error ? err.message : 'Invalid image.',
        variant: 'error',
      });
    }
    e.target.value = '';
  };

  const handleDuplicate = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = unitService.duplicateUnit(currentUser, unit.id, duplicateNumber);
      setDuplicateOpen(false);
      bumpDataVersion();
      addToast({ title: `Created Unit ${created.unitNumber}`, variant: 'success' });
      navigate(`/units/${created.id}`);
    } catch (err) {
      addToast({
        title: 'Duplicate failed',
        description: err instanceof Error ? err.message : 'Error.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            to="/units"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Units Directory
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-display font-bold tracking-tight tabular-nums">
              Unit {unit.unitNumber}
            </h1>
            <UnitStatusBadge status={unit.status} />
            {unit.archived && (
              <span className="text-xs font-medium text-slate-500 border border-slate-300 dark:border-slate-700 rounded-md px-2 py-0.5">
                Archived
              </span>
            )}
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            <Link to={`/buildings/${unit.buildingId}`} className="brand-text hover:underline">
              {building?.name ?? 'Building'}
            </Link>{' '}
            · {floor?.label ?? 'Floor'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {!editing && can(currentUser, 'update', 'unit', unit.buildingId) && (
            <button
              type="button"
              onClick={startEdit}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg brand-bg"
            >
              <Pencil className="w-4 h-4" />
              Edit Unit
            </button>
          )}
          {can(currentUser, 'create', 'unit', unit.buildingId) && (
            <button
              type="button"
              onClick={() => {
                setDuplicateNumber(`${unit.unitNumber}-COPY`);
                setDuplicateOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <Copy className="w-4 h-4" />
              Duplicate
            </button>
          )}
          {can(currentUser, 'archive', 'unit', unit.buildingId) && (
            <button
              type="button"
              onClick={() => setArchiveConfirmOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {unit.archived ? (
                <>
                  <RotateCcw className="w-4 h-4" />
                  Restore
                </>
              ) : (
                <>
                  <Archive className="w-4 h-4" />
                  Archive
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {editing ? (
        <form
          onSubmit={handleSave}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <h2 className="text-base font-display font-semibold">Edit Unit Details</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="edit-unit-bld" className="block text-sm font-medium mb-1">
                Building
              </label>
              <select
                id="edit-unit-bld"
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
              <label htmlFor="edit-unit-flr" className="block text-sm font-medium mb-1">
                Floor
              </label>
              <select
                id="edit-unit-flr"
                value={floorId}
                onChange={(e) => setFloorId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {editFloors.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="edit-unit-num" className="block text-sm font-medium mb-1">
                Unit Number *
              </label>
              <input
                id="edit-unit-num"
                required
                value={unitNumber}
                onChange={(e) => setUnitNumber(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label htmlFor="edit-unit-status" className="block text-sm font-medium mb-1">
                Status
              </label>
              <select
                id="edit-unit-status"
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
              <label htmlFor="edit-unit-type" className="block text-sm font-medium mb-1">
                Type
              </label>
              <select
                id="edit-unit-type"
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
              <label htmlFor="edit-unit-rent" className="block text-sm font-medium mb-1">
                Base Rent ({currency})
              </label>
              <input
                id="edit-unit-rent"
                type="number"
                min={0}
                step="0.01"
                required
                value={baseRentMajor}
                onChange={(e) => setBaseRentMajor(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="edit-unit-beds" className="block text-sm font-medium mb-1">
                Bedrooms
              </label>
              <input
                id="edit-unit-beds"
                type="number"
                min={0}
                value={bedrooms}
                onChange={(e) => setBedrooms(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="edit-unit-baths" className="block text-sm font-medium mb-1">
                Bathrooms
              </label>
              <input
                id="edit-unit-baths"
                type="number"
                min={1}
                value={bathrooms}
                onChange={(e) => setBathrooms(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="edit-unit-area" className="block text-sm font-medium mb-1">
                Area (sq ft)
              </label>
              <input
                id="edit-unit-area"
                type="number"
                min={1}
                required
                value={areaSqft}
                onChange={(e) => setAreaSqft(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>

            <div className="flex items-center gap-2.5 pt-6">
              <input
                id="edit-unit-furnished"
                type="checkbox"
                checked={furnished}
                onChange={(e) => setFurnished(e.target.checked)}
                className="h-4 w-4 accent-[var(--brand-primary)]"
              />
              <label htmlFor="edit-unit-furnished" className="text-sm font-medium">
                Furnished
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
                idPrefix="edit_unit_cf"
              />
            </div>
          )}

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
            <p className="text-sm font-medium mb-2">Unit Photos</p>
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

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Cancel
            </button>
            <button type="submit" className="px-5 py-2 text-sm font-medium rounded-lg brand-bg">
              Save Changes
            </button>
          </div>
        </form>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
              <dt className="text-xs text-slate-500 dark:text-slate-400">Base Rent</dt>
              <dd className="text-lg font-display font-bold tabular-nums mt-0.5">
                {formatMoney(unit.baseRentMinor, currency, locale)}
              </dd>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
              <dt className="text-xs text-slate-500 dark:text-slate-400">Type</dt>
              <dd className="text-base font-semibold mt-0.5">{unit.type}</dd>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
              <dt className="text-xs text-slate-500 dark:text-slate-400">Layout</dt>
              <dd className="text-base font-semibold tabular-nums mt-0.5">
                {unit.bedrooms} bd / {unit.bathrooms} ba
              </dd>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
              <dt className="text-xs text-slate-500 dark:text-slate-400">Area &amp; Furnishing</dt>
              <dd className="text-base font-semibold tabular-nums mt-0.5">
                {unit.areaSqft} sqft · {unit.furnished ? 'Furnished' : 'Unfurnished'}
              </dd>
            </div>
          </dl>

          {customFieldDefs.length > 0 && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                Custom Fields
              </h2>
              <CustomFieldsDetailList definitions={customFieldDefs} values={unit.customFields} />
            </div>
          )}

          {unit.photos.length > 0 && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-200">Photos</h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {unit.photos.map((src, idx) => (
                  <img
                    key={idx}
                    src={src}
                    alt={`Unit ${unit.unitNumber} view ${idx + 1}`}
                    className="h-32 w-full object-cover rounded-lg border border-slate-200 dark:border-slate-700"
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Unit Lease Summary */}
      {can(currentUser, 'view', 'lease', unit.buildingId) && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-slate-500" />
              <h2 className="text-base font-display font-semibold">Leases on This Unit</h2>
            </div>
            {can(currentUser, 'create', 'lease', unit.buildingId) &&
              (unit.status === 'VACANT' || unit.status === 'RESERVED') && (
                <Link
                  to={`/leases/new?unitId=${unit.id}`}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg brand-bg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create Lease
                </Link>
              )}
          </div>

          {unitLeases.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No leases recorded for this unit yet.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {unitLeases.map((row) => (
                <li key={row.lease.id}>
                  <Link
                    to={`/leases/${row.lease.id}`}
                    className="py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 -mx-2 px-2 rounded-lg transition-colors"
                  >
                    <div>
                      <p className="text-sm font-medium">{row.tenant?.fullName ?? 'Tenant'}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {row.lease.startDate} to {row.lease.endDate} ·{' '}
                        {formatMoney(row.lease.rentAmountMinor, currency, locale)} /{' '}
                        {row.lease.frequency.toLowerCase()}
                      </p>
                    </div>
                    <LeaseStatusBadge status={row.lease.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Co-Ownership Allocation Panel */}
      {can(currentUser, 'view', 'ownership', unit.buildingId) && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-slate-500" />
              <div>
                <h2 className="text-base font-display font-semibold">Unit Ownership</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Single or co-ownership shares totaling exactly 100%
                </p>
              </div>
            </div>
            {!editingOwnership && can(currentUser, 'update', 'ownership', unit.buildingId) && (
              <button
                type="button"
                onClick={() => {
                  if (unitOwnerships.length > 0) {
                    setOwnershipDraft(
                      unitOwnerships.map((item) => ({
                        ownerId: item.ownership.ownerId,
                        sharePercent: String(item.ownership.sharePercent),
                      }))
                    );
                  } else {
                    setOwnershipDraft([
                      { ownerId: activeOwners[0]?.id ?? '', sharePercent: '100' },
                    ]);
                  }
                  setEditingOwnership(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Pencil className="w-3.5 h-3.5" />
                Edit Ownership
              </button>
            )}
          </div>

          {editingOwnership ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                try {
                  ownershipService.setUnitOwnerships(
                    currentUser,
                    unit.id,
                    ownershipDraft.map((row) => ({
                      ownerId: row.ownerId,
                      sharePercent: Number(row.sharePercent),
                    }))
                  );
                  setEditingOwnership(false);
                  bumpDataVersion();
                  addToast({ title: 'Unit ownership updated (100%)', variant: 'success' });
                } catch (err) {
                  addToast({
                    title: 'Ownership validation failed',
                    description: err instanceof Error ? err.message : 'Check share totals.',
                    variant: 'error',
                  });
                }
              }}
              className="space-y-4"
            >
              <div className="space-y-2.5">
                {ownershipDraft.map((row, idx) => (
                  <div key={idx} className="flex flex-wrap sm:flex-nowrap items-center gap-2.5">
                    <select
                      value={row.ownerId}
                      onChange={(e) => {
                        const val = e.target.value;
                        setOwnershipDraft((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, ownerId: val } : r))
                        );
                      }}
                      className="flex-1 min-w-[200px] px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      aria-label={`Owner ${idx + 1}`}
                    >
                      <option value="">Select owner...</option>
                      {activeOwners.map((owner) => (
                        <option key={owner.id} value={owner.id}>
                          {owner.fullName} ({owner.email})
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center gap-1.5 w-32">
                      <input
                        type="number"
                        min={0.01}
                        max={100}
                        step="0.01"
                        required
                        value={row.sharePercent}
                        onChange={(e) => {
                          const val = e.target.value;
                          setOwnershipDraft((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, sharePercent: val } : r))
                          );
                        }}
                        aria-label={`Share percent ${idx + 1}`}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                      <span className="text-sm text-slate-500">%</span>
                    </div>
                    {ownershipDraft.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setOwnershipDraft((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label="Remove owner row"
                        className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 text-red-600 dark:text-red-400"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {(() => {
                const total = ownershipDraft.reduce(
                  (acc, r) => acc + (Number(r.sharePercent) || 0),
                  0
                );
                const valid = Math.abs(total - 100) < 0.001;
                return (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          setOwnershipDraft((prev) => [
                            ...prev,
                            { ownerId: '', sharePercent: '0' },
                          ])
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Co-Owner
                      </button>
                      <span
                        className={`text-xs font-semibold tabular-nums ${
                          valid
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        Total: {total.toFixed(2).replace(/\.00$/, '')}%{' '}
                        {valid ? '(Valid 100%)' : '(Must equal 100%)'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingOwnership(false)}
                        className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={!valid}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg brand-bg disabled:opacity-50"
                      >
                        <Save className="w-3.5 h-3.5" />
                        Save Ownership
                      </button>
                    </div>
                  </div>
                );
              })()}
            </form>
          ) : unitOwnerships.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No active owner assigned to this unit yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {unitOwnerships.map((item) => (
                <div
                  key={item.ownership.id}
                  className="py-3 flex items-center justify-between gap-4"
                >
                  <div>
                    {item.owner ? (
                      <Link
                        to={`/owners/${item.owner.id}`}
                        className="text-sm font-medium brand-text hover:underline"
                      >
                        {item.owner.fullName}
                      </Link>
                    ) : (
                      <span className="text-sm font-medium">{item.ownership.ownerId}</span>
                    )}
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      Since {item.ownership.startDate}
                    </p>
                  </div>
                  <span className="text-sm font-semibold tabular-nums">
                    {item.ownership.sharePercent}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Unit Documents */}
      {can(currentUser, 'view', 'document') && (
        <DocumentManager
          entityType="UNIT"
          entityId={unit.id}
          documents={unitDocuments}
          title="Unit Documents"
        />
      )}

      {duplicateOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleDuplicate}
            className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <h2 className="text-base font-display font-bold">Duplicate Unit {unit.unitNumber}</h2>
            <div>
              <label htmlFor="detail-dup-num" className="block text-sm font-medium mb-1">
                New Unit Number
              </label>
              <input
                id="detail-dup-num"
                required
                value={duplicateNumber}
                onChange={(e) => setDuplicateNumber(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDuplicateOpen(false)}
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
        open={archiveConfirmOpen}
        title={
          unit.archived
            ? `Restore Unit ${unit.unitNumber}?`
            : `Archive Unit ${unit.unitNumber}?`
        }
        description={
          unit.archived
            ? 'Restoring this unit requires an available unit slot under your organization plan.'
            : 'The unit will be archived while keeping its history in the audit log.'
        }
        confirmLabel={unit.archived ? 'Restore Unit' : 'Archive Unit'}
        destructive={!unit.archived}
        onCancel={() => setArchiveConfirmOpen(false)}
        onConfirm={() => {
          setArchiveConfirmOpen(false);
          try {
            if (unit.archived) {
              unitService.restoreUnit(currentUser, unit.id);
              addToast({ title: `Unit ${unit.unitNumber} restored`, variant: 'success' });
            } else {
              unitService.archiveUnit(currentUser, unit.id);
              addToast({ title: `Unit ${unit.unitNumber} archived`, variant: 'info' });
            }
            bumpDataVersion();
          } catch (err) {
            addToast({
              title: 'Action blocked',
              description: err instanceof Error ? err.message : 'Unable to update unit.',
              variant: 'error',
            });
          }
        }}
      />
    </div>
  );
}
