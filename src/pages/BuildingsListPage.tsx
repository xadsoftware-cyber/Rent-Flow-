import React, { useMemo, useState } from 'react';
import {
  Archive,
  Building2,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { BuildingVisual } from '@/src/components/BuildingVisual';
import { ConfirmDialog } from '@/src/components/ConfirmDialog';
import { CustomFieldsFormSection } from '@/src/components/CustomFieldsRenderer';
import { BuildingStatusBadge } from '@/src/components/StatusBadge';
import type { Building, CustomFieldValues } from '@/src/domain/types';
import { compressImageToDataUrl } from '@/src/lib/imageCompression';
import { buildingService } from '@/src/services/buildingService';
import { customFieldService } from '@/src/services/customFieldService';
import { can } from '@/src/services/permissionService';
import { unitService } from '@/src/services/unitService';
import { userService } from '@/src/services/userService';
import { useAppStore } from '@/src/store/useAppStore';

const PAGE_SIZE = 6;

export function BuildingsListPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'ARCHIVED' | 'ALL'>('ACTIVE');
  const [sortBy, setSortBy] = useState<'name' | 'city' | 'units'>('name');
  const [page, setPage] = useState(1);

  // Create/Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingBuilding, setEditingBuilding] = useState<Building | null>(null);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [amenitiesText, setAmenitiesText] = useState('');
  const [selectedManagers, setSelectedManagers] = useState<string[]>([]);
  const [photos, setPhotos] = useState<string[]>([]);
  const [customFields, setCustomFields] = useState<CustomFieldValues>({});

  // Archive/Restore confirm
  const [archiveTarget, setArchiveTarget] = useState<Building | null>(null);

  const buildings = useMemo(() => {
    if (!currentUser) return [];
    return buildingService.listBuildings(currentUser, true);
  }, [currentUser, dataVersion]);

  const units = useMemo(() => {
    if (!currentUser) return [];
    return unitService.listUnits(currentUser).filter((u) => !u.archived);
  }, [currentUser, dataVersion]);

  const unitCountByBuilding = useMemo(() => {
    const map = new Map<string, number>();
    for (const u of units) {
      map.set(u.buildingId, (map.get(u.buildingId) ?? 0) + 1);
    }
    return map;
  }, [units]);

  const managers = useMemo(() => {
    if (!currentUser) return [];
    return userService.listManagersForBuildingAssignment(currentUser);
  }, [currentUser, dataVersion]);

  const buildingCustomFieldDefs = useMemo(() => {
    if (!currentUser) return [];
    return customFieldService.listDefinitions(currentUser, 'BUILDING');
  }, [currentUser, dataVersion]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return buildings
      .filter((b) => {
        if (statusFilter !== 'ALL' && b.status !== statusFilter) return false;
        if (
          q &&
          !b.name.toLowerCase().includes(q) &&
          !b.city.toLowerCase().includes(q) &&
          !b.address.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'city') return a.city.localeCompare(b.city);
        if (sortBy === 'units') {
          return (unitCountByBuilding.get(b.id) ?? 0) - (unitCountByBuilding.get(a.id) ?? 0);
        }
        return a.name.localeCompare(b.name);
      });
  }, [buildings, search, statusFilter, sortBy, unitCountByBuilding]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  if (!currentUser) return null;

  const openCreateModal = () => {
    setEditingBuilding(null);
    setName('');
    setAddress('');
    setCity('');
    setAmenitiesText('');
    setSelectedManagers([]);
    setPhotos([]);
    setCustomFields({});
    setModalOpen(true);
  };

  const openEditModal = (b: Building) => {
    setEditingBuilding(b);
    setName(b.name);
    setAddress(b.address);
    setCity(b.city);
    setAmenitiesText(b.amenities.join(', '));
    setSelectedManagers(b.managerIds);
    setPhotos(b.photos);
    setCustomFields(b.customFields);
    setModalOpen(true);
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
        description: err instanceof Error ? err.message : 'Invalid image file.',
        variant: 'error',
      });
    }
    e.target.value = '';
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const input = {
        name,
        address,
        city,
        managerIds: selectedManagers,
        amenities: amenitiesText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        photos,
        customFields,
      };
      if (editingBuilding) {
        buildingService.updateBuilding(currentUser, editingBuilding.id, input);
        addToast({ title: 'Building updated', description: name, variant: 'success' });
      } else {
        buildingService.createBuilding(currentUser, input);
        addToast({ title: 'Building created', description: name, variant: 'success' });
      }
      bumpDataVersion();
      setModalOpen(false);
    } catch (err) {
      addToast({
        title: 'Unable to save building',
        description: err instanceof Error ? err.message : 'Please check all required fields.',
        variant: 'error',
      });
    }
  };

  const handleArchiveConfirm = () => {
    if (!archiveTarget) return;
    try {
      if (archiveTarget.status === 'ACTIVE') {
        buildingService.archiveBuilding(currentUser, archiveTarget.id);
        addToast({ title: 'Building archived', description: archiveTarget.name, variant: 'info' });
      } else {
        buildingService.restoreBuilding(currentUser, archiveTarget.id);
        addToast({ title: 'Building restored', description: archiveTarget.name, variant: 'success' });
      }
      bumpDataVersion();
      setArchiveTarget(null);
    } catch (err) {
      addToast({
        title: 'Action failed',
        description: err instanceof Error ? err.message : 'Error updating building.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight">Buildings</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            {currentUser.role === 'BUILDING_MANAGER'
              ? 'Showing buildings assigned to your manager profile.'
              : 'Manage portfolio properties, floors, photos, and assigned managers.'}
          </p>
        </div>

        {can(currentUser, 'create', 'building') && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg brand-bg whitespace-nowrap self-start"
          >
            <Plus className="w-4 h-4" />
            Add Building
          </button>
        )}
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-col md:flex-row gap-3 md:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search by building name, city, or address..."
            aria-label="Search buildings"
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 brand-ring"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
            {(['ACTIVE', 'ARCHIVED', 'ALL'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => {
                  setStatusFilter(st);
                  setPage(1);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {st === 'ACTIVE' ? 'Active' : st === 'ARCHIVED' ? 'Archived' : 'All'}
              </button>
            ))}
          </div>

          <select
            aria-label="Sort buildings"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'name' | 'city' | 'units')}
            className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="name">Sort: Name</option>
            <option value="city">Sort: City</option>
            <option value="units">Sort: Unit Count</option>
          </select>
        </div>
      </div>

      {/* Building Cards Grid */}
      {paged.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
          <Building2 className="w-8 h-8 mx-auto text-slate-400" />
          <h2 className="text-base font-semibold">No buildings found</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {search || statusFilter !== 'ACTIVE'
              ? 'Try adjusting your search or status filter.'
              : 'Create your first building to start configuring floors and units.'}
          </p>
          {can(currentUser, 'create', 'building') && !search && statusFilter === 'ACTIVE' && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg brand-bg"
            >
              <Plus className="w-4 h-4" />
              Add First Building
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {paged.map((b) => {
            const count = unitCountByBuilding.get(b.id) ?? 0;
            return (
              <article
                key={b.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col"
              >
                <Link to={`/buildings/${b.id}`} className="block">
                  <BuildingVisual src={b.photos[0]} name={b.name} city={b.city} className="h-44 w-full" />
                </Link>

                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        to={`/buildings/${b.id}`}
                        className="text-base font-display font-semibold hover:underline truncate"
                      >
                        {b.name}
                      </Link>
                      <BuildingStatusBadge status={b.status} />
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">
                        {b.address} · {b.city}
                      </span>
                    </p>

                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>{count} active units</span>
                      <span aria-hidden="true">·</span>
                      <span>{b.managerIds.length} manager(s)</span>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                    <Link
                      to={`/buildings/${b.id}`}
                      className="text-xs font-semibold brand-text hover:underline"
                    >
                      Open Building
                    </Link>

                    <div className="flex items-center gap-2">
                      {can(currentUser, 'update', 'building', b.id) && (
                        <button
                          type="button"
                          onClick={() => openEditModal(b)}
                          className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          Edit
                        </button>
                      )}
                      {can(currentUser, 'archive', 'building', b.id) && (
                        <button
                          type="button"
                          onClick={() => setArchiveTarget(b)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {b.status === 'ACTIVE' ? (
                            <>
                              <Archive className="w-3 h-3" />
                              Archive
                            </>
                          ) : (
                            <>
                              <RotateCcw className="w-3 h-3" />
                              Restore
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Page {safePage} of {totalPages} · {filtered.length} buildings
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

      {/* Create / Edit Building Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSave}
            className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">
                {editingBuilding ? `Edit ${editingBuilding.name}` : 'Add Building'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="bld-name" className="block text-sm font-medium mb-1">
                  Building Name *
                </label>
                <input
                  id="bld-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 brand-ring"
                />
              </div>
              <div>
                <label htmlFor="bld-city" className="block text-sm font-medium mb-1">
                  City *
                </label>
                <input
                  id="bld-city"
                  required
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 brand-ring"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="bld-address" className="block text-sm font-medium mb-1">
                  Street Address *
                </label>
                <input
                  id="bld-address"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 brand-ring"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="bld-amenities" className="block text-sm font-medium mb-1">
                  Amenities (comma-separated)
                </label>
                <input
                  id="bld-amenities"
                  value={amenitiesText}
                  onChange={(e) => setAmenitiesText(e.target.value)}
                  placeholder="Covered Parking, Swimming Pool, 24/7 Security"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 brand-ring"
                />
              </div>
            </div>

            {currentUser.role === 'AGENCY_ADMIN' && managers.length > 0 && (
              <div>
                <p className="text-sm font-medium mb-2">Assign Building Managers</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {managers.map((mgr) => {
                    const checked = selectedManagers.includes(mgr.id);
                    return (
                      <label
                        key={mgr.id}
                        className="flex items-center gap-2.5 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer text-sm"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedManagers((prev) => [...prev, mgr.id]);
                            } else {
                              setSelectedManagers((prev) => prev.filter((id) => id !== mgr.id));
                            }
                          }}
                          className="h-4 w-4 accent-[var(--brand-primary)]"
                        />
                        <span className="truncate">{mgr.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Photos Upload */}
            <div>
              <p className="text-sm font-medium mb-2">Photos (compressed locally)</p>
              <div className="flex flex-wrap items-center gap-3">
                {photos.map((src, idx) => (
                  <div key={idx} className="relative w-20 h-16 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700">
                    <img src={src} alt={`Building ${idx + 1}`} className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setPhotos((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label="Remove photo"
                      className="absolute top-1 right-1 p-0.5 rounded bg-slate-950/75 text-white"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
                <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-dashed border-slate-300 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                  <Upload className="w-4 h-4" />
                  Upload Photo
                  <input type="file" accept="image/*" onChange={handlePhotoUpload} className="sr-only" />
                </label>
              </div>
            </div>

            {buildingCustomFieldDefs.length > 0 && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                <p className="text-sm font-semibold mb-3">Custom Building Fields</p>
                <CustomFieldsFormSection
                  definitions={buildingCustomFieldDefs}
                  values={customFields}
                  onChange={setCustomFields}
                  idPrefix="bld_cf"
                />
              </div>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-medium rounded-lg brand-bg">
                {editingBuilding ? 'Save Building' : 'Create Building'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title={
          archiveTarget?.status === 'ACTIVE'
            ? `Archive ${archiveTarget?.name}?`
            : `Restore ${archiveTarget?.name}?`
        }
        description={
          archiveTarget?.status === 'ACTIVE'
            ? 'The building will be marked as archived. All historical records and audit logs remain intact.'
            : 'The building will be restored to active status.'
        }
        confirmLabel={archiveTarget?.status === 'ACTIVE' ? 'Archive Building' : 'Restore Building'}
        destructive={archiveTarget?.status === 'ACTIVE'}
        onCancel={() => setArchiveTarget(null)}
        onConfirm={handleArchiveConfirm}
      />
    </div>
  );
}
