import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Layers,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { BuildingVisual } from '@/src/components/BuildingVisual';
import { ConfirmDialog } from '@/src/components/ConfirmDialog';
import { CustomFieldsDetailList } from '@/src/components/CustomFieldsRenderer';
import { BuildingStatusBadge, UnitStatusBadge } from '@/src/components/StatusBadge';
import type { Building, Floor } from '@/src/domain/types';
import { AuthorizationError, TenantIsolationError } from '@/src/lib/errors';
import { compressImageToDataUrl } from '@/src/lib/imageCompression';
import { formatMoney } from '@/src/lib/money';
import { ForbiddenPage } from '@/src/pages/ForbiddenPage';
import { buildingService } from '@/src/services/buildingService';
import { customFieldService } from '@/src/services/customFieldService';
import { can } from '@/src/services/permissionService';
import { unitService } from '@/src/services/unitService';
import { userService } from '@/src/services/userService';
import { useAppStore } from '@/src/store/useAppStore';

export function BuildingDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [newFloorLabel, setNewFloorLabel] = useState('');
  const [renamingFloorId, setRenamingFloorId] = useState<string | null>(null);
  const [renameFloorValue, setRenameFloorValue] = useState('');
  const [floorToDelete, setFloorToDelete] = useState<Floor | null>(null);
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);

  const lookup = useMemo((): {
    building: Building | null;
    errorType: 'none' | 'forbidden' | 'not_found';
    errorMsg?: string;
  } => {
    if (!currentUser) return { building: null, errorType: 'not_found' };
    try {
      const building = buildingService.getBuildingById(currentUser, id);
      return { building, errorType: 'none' };
    } catch (err) {
      if (err instanceof AuthorizationError) {
        return { building: null, errorType: 'forbidden', errorMsg: err.message };
      }
      if (err instanceof TenantIsolationError) {
        return { building: null, errorType: 'not_found', errorMsg: err.message };
      }
      return { building: null, errorType: 'not_found' };
    }
  }, [currentUser, id, dataVersion]);

  const floors = useMemo(() => {
    if (!currentUser || !lookup.building) return [];
    return buildingService.listFloors(currentUser, lookup.building.id);
  }, [currentUser, lookup.building, dataVersion]);

  const buildingUnits = useMemo(() => {
    if (!currentUser || !lookup.building) return [];
    return unitService
      .listUnits(currentUser)
      .filter((u) => u.buildingId === lookup.building?.id && !u.archived);
  }, [currentUser, lookup.building, dataVersion]);

  const userMap = useMemo(() => {
    if (!currentUser) return new Map();
    return userService.getUserMapForOrganization(currentUser);
  }, [currentUser, dataVersion]);

  const customFieldDefs = useMemo(() => {
    if (!currentUser) return [];
    return customFieldService.listDefinitions(currentUser, 'BUILDING');
  }, [currentUser, dataVersion]);

  if (!currentUser) return null;

  if (lookup.errorType === 'forbidden') {
    return <ForbiddenPage reason={lookup.errorMsg} />;
  }

  if (lookup.errorType === 'not_found' || !lookup.building) {
    return (
      <div className="py-12 text-center space-y-3">
        <h1 className="text-xl font-display font-bold">Building not found</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          This building does not exist in your organization or you do not have access to it.
        </p>
        <Link to="/buildings" className="inline-flex px-4 py-2 text-sm font-medium rounded-lg brand-bg">
          Back to Buildings
        </Link>
      </div>
    );
  }

  const building = lookup.building;
  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';
  const floorMap = new Map(floors.map((f) => [f.id, f.label]));

  const handleAddFloor = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      buildingService.addFloor(currentUser, building.id, newFloorLabel);
      setNewFloorLabel('');
      bumpDataVersion();
      addToast({ title: 'Floor added', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Could not add floor',
        description: err instanceof Error ? err.message : 'Invalid label.',
        variant: 'error',
      });
    }
  };

  const handleRenameFloor = (floorId: string) => {
    try {
      buildingService.renameFloor(currentUser, floorId, renameFloorValue);
      setRenamingFloorId(null);
      bumpDataVersion();
      addToast({ title: 'Floor renamed', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Rename failed',
        description: err instanceof Error ? err.message : 'Error.',
        variant: 'error',
      });
    }
  };

  const handleMoveFloor = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= floors.length) return;
    const ordered = [...floors];
    const [moved] = ordered.splice(index, 1);
    ordered.splice(targetIndex, 0, moved);
    buildingService.reorderFloors(
      currentUser,
      building.id,
      ordered.map((f) => f.id)
    );
    bumpDataVersion();
  };

  const handleDeleteFloor = () => {
    if (!floorToDelete) return;
    try {
      buildingService.deleteFloor(currentUser, floorToDelete.id);
      setFloorToDelete(null);
      bumpDataVersion();
      addToast({ title: 'Floor removed', variant: 'info' });
    } catch (err) {
      setFloorToDelete(null);
      addToast({
        title: 'Cannot remove floor',
        description: err instanceof Error ? err.message : 'Floor is not empty.',
        variant: 'error',
      });
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file);
      buildingService.updateBuilding(currentUser, building.id, {
        name: building.name,
        address: building.address,
        city: building.city,
        managerIds: building.managerIds,
        amenities: building.amenities,
        photos: [...building.photos, dataUrl],
        customFields: building.customFields,
      });
      bumpDataVersion();
      addToast({ title: 'Photo added', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Upload failed',
        description: err instanceof Error ? err.message : 'Invalid image.',
        variant: 'error',
      });
    }
    e.target.value = '';
  };

  const handleRemovePhoto = (index: number) => {
    buildingService.updateBuilding(currentUser, building.id, {
      name: building.name,
      address: building.address,
      city: building.city,
      managerIds: building.managerIds,
      amenities: building.amenities,
      photos: building.photos.filter((_, i) => i !== index),
      customFields: building.customFields,
    });
    bumpDataVersion();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            to="/buildings"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            All Buildings
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-display font-bold tracking-tight">{building.name}</h1>
            <BuildingStatusBadge status={building.status} />
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
            <MapPin className="w-4 h-4 text-slate-400 shrink-0" />
            {building.address}, {building.city}
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {can(currentUser, 'create', 'unit', building.id) && (
            <>
              <Link
                to={`/units/new?buildingId=${building.id}`}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg brand-bg whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Add Flat
              </Link>
              <Link
                to={`/units/bulk?buildingId=${building.id}`}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 whitespace-nowrap"
              >
                Bulk Add
              </Link>
            </>
          )}
          {can(currentUser, 'archive', 'building', building.id) && (
            <button
              type="button"
              onClick={() => setArchiveConfirmOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {building.status === 'ACTIVE' ? (
                <>
                  <Archive className="w-4 h-4" />
                  Archive
                </>
              ) : (
                <>
                  <RotateCcw className="w-4 h-4" />
                  Restore
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Building Overview + Gallery */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
          <BuildingVisual src={building.photos[0]} name={building.name} city={building.city} className="h-56 w-full" />
          <div className="p-4 flex flex-wrap items-center gap-2.5 border-t border-slate-200 dark:border-slate-800">
            {building.photos.map((photo, idx) => (
              <div key={idx} className="relative w-16 h-12 rounded-md overflow-hidden border border-slate-200 dark:border-slate-700">
                <img src={photo} alt={`${building.name} ${idx + 1}`} className="w-full h-full object-cover" />
                {can(currentUser, 'update', 'building', building.id) && (
                  <button
                    type="button"
                    onClick={() => handleRemovePhoto(idx)}
                    aria-label="Remove photo"
                    className="absolute top-0.5 right-0.5 p-0.5 rounded bg-slate-950/75 text-white"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
            {can(currentUser, 'update', 'building', building.id) && (
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-dashed border-slate-300 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                <Upload className="w-3.5 h-3.5" />
                Upload Photo
                <input type="file" accept="image/*" onChange={handlePhotoUpload} className="sr-only" />
              </label>
            )}
          </div>
        </div>

        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Floors</p>
              <p className="text-xl font-display font-bold tabular-nums mt-0.5">{floors.length}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Active Units</p>
              <p className="text-xl font-display font-bold tabular-nums mt-0.5">
                {buildingUnits.length}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Assigned Managers</p>
              <p className="text-sm font-medium mt-1">
                {building.managerIds.length > 0
                  ? building.managerIds.map((mId) => userMap.get(mId)?.name ?? mId).join(', ')
                  : 'Agency Admins only'}
              </p>
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
              Amenities
            </p>
            <p className="text-sm text-slate-700 dark:text-slate-200">
              {building.amenities.length > 0 ? building.amenities.join(' · ') : 'None listed'}
            </p>
          </div>

          {customFieldDefs.length > 0 && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Custom Building Fields
              </p>
              <CustomFieldsDetailList definitions={customFieldDefs} values={building.customFields} />
            </div>
          )}
        </div>
      </div>

      {/* Floors Manager */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-display font-semibold flex items-center gap-2">
              <Layers className="w-4 h-4 brand-text" />
              Floors ({floors.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Add, rename, reorder floors, or remove empty floors.
            </p>
          </div>

          {can(currentUser, 'create', 'floor', building.id) && (
            <form onSubmit={handleAddFloor} className="flex items-center gap-2">
              <input
                type="text"
                required
                value={newFloorLabel}
                onChange={(e) => setNewFloorLabel(e.target.value)}
                placeholder="e.g. Floor 5"
                aria-label="New floor label"
                className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-1.5 text-sm font-medium rounded-lg brand-bg whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Add Floor
              </button>
            </form>
          )}
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {floors.map((floor, idx) => {
            const countOnFloor = buildingUnits.filter((u) => u.floorId === floor.id).length;
            return (
              <div
                key={floor.id}
                className="py-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-7 h-7 rounded-md bg-slate-100 dark:bg-slate-800 text-xs font-mono font-semibold flex items-center justify-center tabular-nums">
                    {floor.number}
                  </span>
                  {renamingFloorId === floor.id ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={renameFloorValue}
                        onChange={(e) => setRenameFloorValue(e.target.value)}
                        className="px-2.5 py-1 text-sm rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                      <button
                        type="button"
                        onClick={() => handleRenameFloor(floor.id)}
                        className="px-2.5 py-1 text-xs font-medium rounded brand-bg"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenamingFloorId(null)}
                        className="px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div>
                      <p className="text-sm font-medium">{floor.label}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {countOnFloor} active unit(s)
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {can(currentUser, 'update', 'floor', building.id) && (
                    <>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveFloor(idx, -1)}
                        aria-label={`Move ${floor.label} up`}
                        className="p-1.5 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-30 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === floors.length - 1}
                        onClick={() => handleMoveFloor(idx, 1)}
                        aria-label={`Move ${floor.label} down`}
                        className="p-1.5 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-30 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingFloorId(floor.id);
                          setRenameFloorValue(floor.label);
                        }}
                        aria-label={`Rename ${floor.label}`}
                        className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                  {can(currentUser, 'delete', 'floor', building.id) && (
                    <button
                      type="button"
                      disabled={countOnFloor > 0}
                      title={
                        countOnFloor > 0
                          ? 'Floor cannot be removed while it has units'
                          : 'Remove empty floor'
                      }
                      onClick={() => setFloorToDelete(floor)}
                      aria-label={`Remove ${floor.label}`}
                      className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 disabled:opacity-30 hover:bg-red-50 dark:hover:bg-red-950/30"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Units in this Building */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <h2 className="text-base font-display font-semibold">
            Units in {building.name} ({buildingUnits.length})
          </h2>
          <Link
            to={`/units?buildingId=${building.id}`}
            className="text-xs font-medium brand-text hover:underline"
          >
            Filter in Units Directory
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/40">
                <th className="py-3 px-4">Unit #</th>
                <th className="py-3 px-4">Floor</th>
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4 text-right">Beds</th>
                <th className="py-3 px-4 text-right">Area</th>
                <th className="py-3 px-4 text-right">Base Rent</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Open</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {buildingUnits.map((unit) => (
                <tr key={unit.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-4 font-semibold tabular-nums">{unit.unitNumber}</td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                    {floorMap.get(unit.floorId) ?? '—'}
                  </td>
                  <td className="py-3 px-4 text-xs font-medium">{unit.type}</td>
                  <td className="py-3 px-4 text-right tabular-nums">{unit.bedrooms}</td>
                  <td className="py-3 px-4 text-right tabular-nums">{unit.areaSqft} sqft</td>
                  <td className="py-3 px-4 text-right tabular-nums font-medium">
                    {formatMoney(unit.baseRentMinor, currency, locale)}
                  </td>
                  <td className="py-3 px-4">
                    <UnitStatusBadge status={unit.status} />
                  </td>
                  <td className="py-3 px-4 text-right">
                    <Link to={`/units/${unit.id}`} className="text-xs font-medium brand-text hover:underline">
                      Details
                    </Link>
                  </td>
                </tr>
              ))}
              {buildingUnits.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-sm text-slate-500">
                    No active units in this building yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(floorToDelete)}
        title={`Remove "${floorToDelete?.label}"?`}
        description="This floor has no units and will be permanently removed from the building."
        confirmLabel="Remove Floor"
        destructive
        onCancel={() => setFloorToDelete(null)}
        onConfirm={handleDeleteFloor}
      />

      <ConfirmDialog
        open={archiveConfirmOpen}
        title={
          building.status === 'ACTIVE'
            ? `Archive ${building.name}?`
            : `Restore ${building.name}?`
        }
        description={
          building.status === 'ACTIVE'
            ? 'The building will move to archived status. Audit history is preserved.'
            : 'The building will be restored to active status.'
        }
        confirmLabel={building.status === 'ACTIVE' ? 'Archive Building' : 'Restore Building'}
        destructive={building.status === 'ACTIVE'}
        onCancel={() => setArchiveConfirmOpen(false)}
        onConfirm={() => {
          setArchiveConfirmOpen(false);
          if (building.status === 'ACTIVE') {
            buildingService.archiveBuilding(currentUser, building.id);
            addToast({ title: 'Building archived', variant: 'info' });
          } else {
            buildingService.restoreBuilding(currentUser, building.id);
            addToast({ title: 'Building restored', variant: 'success' });
          }
          bumpDataVersion();
        }}
      />
    </div>
  );
}
