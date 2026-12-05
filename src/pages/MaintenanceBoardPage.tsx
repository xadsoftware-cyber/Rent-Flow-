import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Columns3,
  Download,
  List,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  SlaBadge,
  TicketStatusBadge,
  TicketUrgencyBadge,
} from '@/src/components/StatusBadge';
import type {
  CostResponsibility,
  TicketCategory,
  TicketLocation,
  TicketStatus,
  TicketUrgency,
} from '@/src/domain/types';
import { compressMaintenancePhoto } from '@/src/lib/imageCompression';
import { TICKET_TRANSITIONS } from '@/src/lib/maintenanceStateMachine';
import { formatMoney, fromMinorUnits, toMinorUnits } from '@/src/lib/money';
import { buildingService } from '@/src/services/buildingService';
import {
  maintenanceService,
  type EnrichedTicketRow,
  type MaintenanceFileInput,
  type RecommendedVendorOption,
} from '@/src/services/maintenanceService';
import { peopleService } from '@/src/services/peopleService';
import { can } from '@/src/services/permissionService';
import type { TriageResult } from '@/src/services/triageProvider';
import { unitService } from '@/src/services/unitService';
import { useAppStore } from '@/src/store/useAppStore';

const CATEGORIES: TicketCategory[] = [
  'PLUMBING',
  'ELECTRICAL',
  'HVAC',
  'APPLIANCE',
  'STRUCTURAL',
  'PEST',
  'CLEANING',
  'OTHER',
];

const URGENCIES: TicketUrgency[] = ['LOW', 'MEDIUM', 'HIGH', 'EMERGENCY'];

const BOARD_COLUMNS: Array<{ status: TicketStatus; label: string }> = [
  { status: 'NEW', label: 'New' },
  { status: 'TRIAGED', label: 'Triaged' },
  { status: 'AWAITING_APPROVAL', label: 'Awaiting Approval' },
  { status: 'ASSIGNED', label: 'Assigned' },
  { status: 'IN_PROGRESS', label: 'In Progress' },
  { status: 'COMPLETED', label: 'Completed' },
  { status: 'CLOSED', label: 'Closed' },
];

function triggerCsvDownload(filename: string, csvText: string): void {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function MaintenanceBoardPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const [viewMode, setViewMode] = useState<'BOARD' | 'TABLE'>('BOARD');
  const [search, setSearch] = useState('');
  const [buildingId, setBuildingId] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<TicketStatus | 'ALL'>('ALL');
  const [urgencyFilter, setUrgencyFilter] = useState<TicketUrgency | 'ALL'>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<TicketCategory | 'ALL'>('ALL');
  const [vendorFilter, setVendorFilter] = useState<string>('ALL');
  const [slaBreachedOnly, setSlaBreachedOnly] = useState(false);

  // Drag & Drop state
  const [draggingTicketId, setDraggingTicketId] = useState<string | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<TicketStatus | null>(null);

  // Create Ticket modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [cBuildingId, setCBuildingId] = useState('');
  const [cLocation, setCLocation] = useState<TicketLocation>('inside unit');
  const [cUnitId, setCUnitId] = useState('');
  const [cTitle, setCTitle] = useState('');
  const [cDesc, setCDesc] = useState('');
  const [cCategory, setCCategory] = useState<TicketCategory>('PLUMBING');
  const [cUrgency, setCUrgency] = useState<TicketUrgency>('MEDIUM');
  const [cResponsibility, setCResponsibility] = useState<CostResponsibility>('UNDETERMINED');
  const [cEstimateMajor, setCEstimateMajor] = useState('');
  const [cUninhabitable, setCUninhabitable] = useState(false);
  const [cPermissionToEnter, setCPermissionToEnter] = useState(true);
  const [cAccessInstructions, setCAccessInstructions] = useState('');
  const [cPhotos, setCPhotos] = useState<MaintenanceFileInput[]>([]);
  const [cSuggestion, setCSuggestion] = useState<TriageResult | null>(null);
  const [createBusy, setCreateBusy] = useState(false);

  // Quick Action Modals triggered from Drag & Drop
  const [triageTarget, setTriageTarget] = useState<EnrichedTicketRow | null>(null);
  const [tCategory, setTCategory] = useState<TicketCategory>('PLUMBING');
  const [tUrgency, setTUrgency] = useState<TicketUrgency>('MEDIUM');
  const [tEstimateMajor, setTEstimateMajor] = useState('');
  const [tResponsibility, setTResponsibility] = useState<CostResponsibility>('OWNER');
  const [tUninhabitable, setTUninhabitable] = useState(false);

  const [assignTarget, setAssignTarget] = useState<EnrichedTicketRow | null>(null);
  const [assignVendorId, setAssignVendorId] = useState('');
  const [recommendedVendors, setRecommendedVendors] = useState<RecommendedVendorOption[]>([]);

  const [closeTarget, setCloseTarget] = useState<EnrichedTicketRow | null>(null);
  const [closeStars, setCloseStars] = useState<number>(5);
  const [closeComment, setCloseComment] = useState('');

  const buildings = useMemo(() => {
    if (!currentUser) return [];
    return buildingService.listBuildings(currentUser, false);
  }, [currentUser, dataVersion]);

  const units = useMemo(() => {
    if (!currentUser) return [];
    return unitService.listUnits(currentUser).filter((u) => !u.archived);
  }, [currentUser, dataVersion]);

  const vendors = useMemo(() => {
    if (!currentUser) return [];
    return peopleService.listVendors(currentUser);
  }, [currentUser, dataVersion]);

  const rows = useMemo(() => {
    if (!currentUser) return [];
    return maintenanceService.listTickets(currentUser, {
      buildingId,
      status: statusFilter,
      urgency: urgencyFilter,
      category: categoryFilter,
      vendorId: vendorFilter,
      slaBreachedOnly,
      search,
    });
  }, [
    currentUser,
    buildingId,
    statusFilter,
    urgencyFilter,
    categoryFilter,
    vendorFilter,
    slaBreachedOnly,
    search,
    dataVersion,
  ]);

  // Live debounced triage hint inside Create modal
  useEffect(() => {
    if (!createOpen || !currentUser) return;
    if (!cTitle.trim() && !cDesc.trim()) {
      setCSuggestion(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await maintenanceService.suggestTriage(currentUser, {
          title: cTitle,
          description: cDesc,
        });
        setCSuggestion(res);
      } catch {
        // Ignore transient hint errors
      }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [createOpen, currentUser, cTitle, cDesc]);

  if (!currentUser) return null;

  const canCreate = can(currentUser, 'create', 'maintenance_ticket');
  const canExport = can(currentUser, 'export', 'maintenance_ticket');
  const canUpdate = can(currentUser, 'update', 'maintenance_ticket');

  const buildingUnits = units.filter((u) => u.buildingId === cBuildingId);

  const openCreateModal = () => {
    const firstBld = buildings[0]?.id ?? '';
    setCBuildingId(firstBld);
    const firstUnit = units.find((u) => u.buildingId === firstBld)?.id ?? '';
    setCUnitId(firstUnit);
    setCLocation('inside unit');
    setCTitle('');
    setCDesc('');
    setCCategory('PLUMBING');
    setCUrgency('MEDIUM');
    setCResponsibility('UNDETERMINED');
    setCEstimateMajor('');
    setCUninhabitable(false);
    setCPermissionToEnter(true);
    setCAccessInstructions('');
    setCPhotos([]);
    setCSuggestion(null);
    setCreateOpen(true);
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    const remaining = 5 - cPhotos.length;
    if (files.length > remaining) {
      addToast({
        title: 'Photo limit reached',
        description: 'Maximum 5 photos per ticket.',
        variant: 'error',
      });
      return;
    }

    try {
      const compressed: MaintenanceFileInput[] = [];
      for (const file of files) {
        compressed.push(await compressMaintenancePhoto(file));
      }
      setCPhotos((prev) => [...prev, ...compressed]);
    } catch (err) {
      addToast({
        title: 'Photo upload failed',
        description: err instanceof Error ? err.message : 'Unable to process image.',
        variant: 'error',
      });
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateBusy(true);
    try {
      const estimatedCostMinor = cEstimateMajor.trim()
        ? toMinorUnits(cEstimateMajor, currency)
        : undefined;
      const created = await maintenanceService.createTicket(currentUser, {
        buildingId: cBuildingId,
        unitId: cLocation === 'inside unit' ? cUnitId : undefined,
        location: cLocation,
        title: cTitle,
        description: cDesc,
        category: cCategory,
        urgency: cUrgency,
        permissionToEnter: cPermissionToEnter,
        accessInstructions: cAccessInstructions,
        photos: cPhotos,
        estimatedCostMinor,
        costResponsibility: cResponsibility,
        unitUninhabitable: cUninhabitable,
      });
      setCreateOpen(false);
      bumpDataVersion();
      addToast({
        title: `Created ${created.number}`,
        description: `${created.title}`,
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Could not create ticket',
        description: err instanceof Error ? err.message : 'Check required fields.',
        variant: 'error',
      });
    } finally {
      setCreateBusy(false);
    }
  };

  const openTriageDialog = (row: EnrichedTicketRow) => {
    setTriageTarget(row);
    setTCategory(row.ticket.category);
    setTUrgency(row.ticket.urgency);
    setTEstimateMajor(
      row.ticket.estimatedCostMinor !== undefined
        ? String(fromMinorUnits(row.ticket.estimatedCostMinor, currency))
        : ''
    );
    setTResponsibility(row.ticket.costResponsibility);
    setTUninhabitable(row.ticket.unitUninhabitable);
  };

  const handleDropOnColumn = (targetStatus: TicketStatus) => {
    setDragOverColumn(null);
    if (!draggingTicketId || !canUpdate) return;
    const row = rows.find((r) => r.ticket.id === draggingTicketId);
    setDraggingTicketId(null);
    if (!row || row.ticket.status === targetStatus) return;

    const allowed = TICKET_TRANSITIONS[row.ticket.status];
    if (!allowed.includes(targetStatus)) {
      addToast({
        title: 'Transition not allowed',
        description: `Tickets in ${row.ticket.status} cannot move directly to ${targetStatus}.`,
        variant: 'error',
      });
      return;
    }

    if (targetStatus === 'TRIAGED' || targetStatus === 'AWAITING_APPROVAL') {
      openTriageDialog(row);
      return;
    }

    if (targetStatus === 'ASSIGNED') {
      try {
        const recs = maintenanceService.getRecommendedVendors(currentUser, row.ticket.id);
        setRecommendedVendors(recs);
        setAssignVendorId(recs[0]?.vendor.id ?? '');
        setAssignTarget(row);
      } catch (err) {
        addToast({
          title: 'Cannot load vendors',
          description: err instanceof Error ? err.message : 'Failed to load recommendations.',
          variant: 'error',
        });
      }
      return;
    }

    if (targetStatus === 'CLOSED') {
      setCloseTarget(row);
      setCloseStars(5);
      setCloseComment('');
      return;
    }

    addToast({
      title: 'Action required inside ticket',
      description: `Open ${row.ticket.number} to attach required photos/notes for ${targetStatus}.`,
      variant: 'info',
    });
  };

  const handleTriageSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!triageTarget) return;
    try {
      const updated = maintenanceService.triageTicket(currentUser, triageTarget.ticket.id, {
        category: tCategory,
        urgency: tUrgency,
        estimatedCostMinor: tEstimateMajor.trim()
          ? toMinorUnits(tEstimateMajor, currency)
          : undefined,
        costResponsibility: tResponsibility,
        unitUninhabitable: tUninhabitable,
      });
      setTriageTarget(null);
      bumpDataVersion();
      addToast({
        title: `Triaged ${updated.number}`,
        description: `Status is now ${updated.status}.`,
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Triage failed',
        description: err instanceof Error ? err.message : 'Check fields.',
        variant: 'error',
      });
    }
  };

  const handleAssignSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignTarget || !assignVendorId) return;
    try {
      const res = maintenanceService.assignVendor(
        currentUser,
        assignTarget.ticket.id,
        assignVendorId
      );
      setAssignTarget(null);
      bumpDataVersion();
      addToast({
        title: `Offer sent for ${res.ticket.number}`,
        description: 'Vendor offer created with expiry timer.',
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Assignment blocked',
        description: err instanceof Error ? err.message : 'Could not assign vendor.',
        variant: 'error',
      });
    }
  };

  const handleCloseSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!closeTarget) return;
    try {
      const closed = maintenanceService.confirmAndCloseTicket(currentUser, closeTarget.ticket.id, {
        stars: closeStars,
        comment: closeComment,
      });
      setCloseTarget(null);
      bumpDataVersion();
      addToast({
        title: `Closed ${closed.number}`,
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Cannot close ticket',
        description: err instanceof Error ? err.message : 'Close validation failed.',
        variant: 'error',
      });
    }
  };

  const openBreachedCount = rows.filter(
    (r) =>
      (r.ticket.slaResponseBreached ||
        r.ticket.slaResolutionBreached ||
        new Date(r.ticket.slaResolutionDeadline).getTime() < Date.now()) &&
      r.ticket.status !== 'CLOSED' &&
      r.ticket.status !== 'CANCELLED' &&
      r.ticket.status !== 'REJECTED'
  ).length;

  const rejectedOrCancelledRows = rows.filter(
    (r) => r.ticket.status === 'REJECTED' || r.ticket.status === 'CANCELLED'
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
            <Wrench className="w-6 h-6 brand-text" />
            Maintenance Operations
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
            {rows.length} ticket(s) matching filters
            {openBreachedCount > 0 ? ` · ${openBreachedCount} SLA breached` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('BOARD')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md ${
                viewMode === 'BOARD'
                  ? 'brand-bg'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" />
              Board
            </button>
            <button
              type="button"
              onClick={() => setViewMode('TABLE')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md ${
                viewMode === 'TABLE'
                  ? 'brand-bg'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              Table
            </button>
          </div>

          {canExport && (
            <button
              type="button"
              onClick={() => {
                const csv = maintenanceService.exportTicketsCsv(currentUser, rows, currency);
                triggerCsvDownload('rentflow-maintenance-tickets.csv', csv);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          )}

          {canCreate && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg brand-bg"
            >
              <Plus className="w-4 h-4" />
              New Ticket
            </button>
          )}
        </div>
      </div>

      {/* Filters Bar */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end">
        <div className="lg:col-span-2">
          <label htmlFor="mnt-search" className="block text-xs font-medium text-slate-500 mb-1">
            Search
          </label>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              id="mnt-search"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Ticket #, title, unit, vendor..."
              className="w-full pl-9 pr-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
        </div>

        <div>
          <label htmlFor="mnt-bld" className="block text-xs font-medium text-slate-500 mb-1">
            Building
          </label>
          <select
            id="mnt-bld"
            value={buildingId}
            onChange={(e) => setBuildingId(e.target.value)}
            className="w-full px-2.5 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="ALL">All buildings</option>
            {buildings.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="mnt-urg" className="block text-xs font-medium text-slate-500 mb-1">
            Urgency
          </label>
          <select
            id="mnt-urg"
            value={urgencyFilter}
            onChange={(e) => setUrgencyFilter(e.target.value as TicketUrgency | 'ALL')}
            className="w-full px-2.5 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="ALL">All urgencies</option>
            {URGENCIES.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="mnt-cat" className="block text-xs font-medium text-slate-500 mb-1">
            Category
          </label>
          <select
            id="mnt-cat"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as TicketCategory | 'ALL')}
            className="w-full px-2.5 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="ALL">All categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="mnt-vnd" className="block text-xs font-medium text-slate-500 mb-1">
            Vendor
          </label>
          <select
            id="mnt-vnd"
            value={vendorFilter}
            onChange={(e) => setVendorFilter(e.target.value)}
            className="w-full px-2.5 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="ALL">All vendors</option>
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.companyName}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <select
            aria-label="Status filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as TicketStatus | 'ALL')}
            className="w-full px-2.5 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="ALL">All statuses</option>
            {[...BOARD_COLUMNS.map((c) => c.status), 'REJECTED', 'CANCELLED'].map((st) => (
              <option key={st} value={st}>
                {st.replace('_', ' ')}
              </option>
            ))}
          </select>
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={slaBreachedOnly}
              onChange={(e) => setSlaBreachedOnly(e.target.checked)}
              className="rounded border-slate-300"
            />
            SLA Breached only
          </label>
        </div>
      </section>

      {/* Kanban Board View */}
      {viewMode === 'BOARD' ? (
        <div className="space-y-4">
          <div className="overflow-x-auto pb-2">
            <div className="grid grid-cols-7 gap-3 min-w-[1260px]">
              {BOARD_COLUMNS.map((col) => {
                const colRows = rows.filter((r) => r.ticket.status === col.status);
                const isOver = dragOverColumn === col.status;
                return (
                  <div
                    key={col.status}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (dragOverColumn !== col.status) setDragOverColumn(col.status);
                    }}
                    onDragLeave={() => setDragOverColumn(null)}
                    onDrop={() => handleDropOnColumn(col.status)}
                    className={`rounded-xl border p-3 flex flex-col gap-2.5 min-h-[420px] transition-colors ${
                      isOver
                        ? 'brand-border brand-soft-bg'
                        : 'bg-slate-50/70 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between px-1">
                      <span className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                        {col.label}
                      </span>
                      <span className="text-xs font-mono font-semibold text-slate-500 tabular-nums">
                        {colRows.length}
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      {colRows.map((row) => {
                        const costMinor =
                          row.ticket.finalCostMinor ?? row.ticket.estimatedCostMinor;
                        return (
                          <div
                            key={row.ticket.id}
                            draggable={canUpdate}
                            onDragStart={() => setDraggingTicketId(row.ticket.id)}
                            onDragEnd={() => {
                              setDraggingTicketId(null);
                              setDragOverColumn(null);
                            }}
                            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3 shadow-xs space-y-2 hover:border-slate-300 dark:hover:border-slate-700 cursor-grab active:cursor-grabbing"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <Link
                                to={`/maintenance/${row.ticket.id}`}
                                className="font-mono text-xs font-semibold brand-text hover:underline"
                              >
                                {row.ticket.number}
                              </Link>
                              <TicketUrgencyBadge urgency={row.ticket.urgency} />
                            </div>

                            <Link
                              to={`/maintenance/${row.ticket.id}`}
                              className="block text-sm font-semibold leading-snug hover:underline line-clamp-2"
                            >
                              {row.ticket.title}
                            </Link>

                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {row.building?.name ?? 'Building'} ·{' '}
                              {row.unit ? `Unit ${row.unit.unitNumber}` : 'Common Area'}
                            </p>

                            <div className="flex flex-wrap items-center justify-between gap-1 text-xs pt-1 border-t border-slate-100 dark:border-slate-800">
                              <span className="font-medium text-slate-600 dark:text-slate-300">
                                {row.ticket.category}
                              </span>
                              {costMinor !== undefined && (
                                <span className="font-semibold tabular-nums">
                                  {formatMoney(costMinor, currency, locale)}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <SlaBadge
                                breachedResponse={row.ticket.slaResponseBreached}
                                breachedResolution={row.ticket.slaResolutionBreached}
                                resolutionDeadline={row.ticket.slaResolutionDeadline}
                                status={row.ticket.status}
                              />
                              {row.vendor && (
                                <span className="text-[11px] text-slate-500 truncate max-w-[110px]">
                                  {row.vendor.companyName}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {colRows.length === 0 && (
                        <p className="text-xs text-slate-400 text-center py-8">No tickets</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {rejectedOrCancelledRows.length > 0 && (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Rejected &amp; Cancelled ({rejectedOrCancelledRows.length})
              </h2>
              <div className="flex flex-wrap gap-2">
                {rejectedOrCancelledRows.map((row) => (
                  <Link
                    key={row.ticket.id}
                    to={`/maintenance/${row.ticket.id}`}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <span className="font-mono font-semibold">{row.ticket.number}</span>
                    <span className="truncate max-w-[200px]">{row.ticket.title}</span>
                    <TicketStatusBadge status={row.ticket.status} />
                  </Link>
                ))}
              </div>
            </section>
          )}
        </div>
      ) : (
        /* Dense Table View */
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Ticket</th>
                  <th className="py-3 px-4">Property / Unit</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Urgency</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Vendor</th>
                  <th className="py-3 px-4 text-right">Est / Final</th>
                  <th className="py-3 px-4">SLA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((row) => (
                  <tr key={row.ticket.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                    <td className="py-3 px-4">
                      <Link
                        to={`/maintenance/${row.ticket.id}`}
                        className="font-mono text-xs font-semibold brand-text hover:underline"
                      >
                        {row.ticket.number}
                      </Link>
                      <div className="font-medium text-sm">{row.ticket.title}</div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div className="font-medium">{row.building?.name ?? '-'}</div>
                      <div className="text-slate-500">
                        {row.unit ? `Unit ${row.unit.unitNumber}` : 'Common Area'}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs font-medium">{row.ticket.category}</td>
                    <td className="py-3 px-4">
                      <TicketUrgencyBadge urgency={row.ticket.urgency} />
                    </td>
                    <td className="py-3 px-4">
                      <TicketStatusBadge status={row.ticket.status} />
                    </td>
                    <td className="py-3 px-4 text-xs">{row.vendor?.companyName ?? '-'}</td>
                    <td className="py-3 px-4 text-right tabular-nums text-xs">
                      {row.ticket.finalCostMinor !== undefined ? (
                        <span className="font-semibold">
                          {formatMoney(row.ticket.finalCostMinor, currency, locale)}
                        </span>
                      ) : row.ticket.estimatedCostMinor !== undefined ? (
                        <span className="text-slate-500">
                          Est. {formatMoney(row.ticket.estimatedCostMinor, currency, locale)}
                        </span>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <SlaBadge
                        breachedResponse={row.ticket.slaResponseBreached}
                        breachedResolution={row.ticket.slaResolutionBreached}
                        resolutionDeadline={row.ticket.slaResolutionDeadline}
                        status={row.ticket.status}
                      />
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-sm text-slate-500">
                      No maintenance tickets match the current filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Create Ticket Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleCreateTicket(e)}
            className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">New Maintenance Ticket</h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label="Close new ticket modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="nt-bld" className="block text-xs font-medium mb-1">
                  Building *
                </label>
                <select
                  id="nt-bld"
                  required
                  value={cBuildingId}
                  onChange={(e) => {
                    const nextBld = e.target.value;
                    setCBuildingId(nextBld);
                    const nextUnit = units.find((u) => u.buildingId === nextBld)?.id ?? '';
                    setCUnitId(nextUnit);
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
                <label htmlFor="nt-loc" className="block text-xs font-medium mb-1">
                  Location *
                </label>
                <select
                  id="nt-loc"
                  value={cLocation}
                  onChange={(e) => setCLocation(e.target.value as TicketLocation)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="inside unit">Inside Unit</option>
                  <option value="common area">Common Area</option>
                </select>
              </div>

              <div>
                <label htmlFor="nt-unit" className="block text-xs font-medium mb-1">
                  Unit {cLocation === 'inside unit' ? '*' : '(Optional)'}
                </label>
                <select
                  id="nt-unit"
                  required={cLocation === 'inside unit'}
                  disabled={cLocation === 'common area'}
                  value={cLocation === 'common area' ? '' : cUnitId}
                  onChange={(e) => setCUnitId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-50"
                >
                  <option value="">Common area / Building wide</option>
                  {buildingUnits.map((u) => (
                    <option key={u.id} value={u.id}>
                      Unit {u.unitNumber}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="nt-title" className="block text-xs font-medium mb-1">
                Issue Title *
              </label>
              <input
                id="nt-title"
                type="text"
                required
                value={cTitle}
                onChange={(e) => setCTitle(e.target.value)}
                placeholder="e.g. AC water leak in master bedroom"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label htmlFor="nt-desc" className="block text-xs font-medium mb-1">
                Description *
              </label>
              <textarea
                id="nt-desc"
                rows={3}
                required
                value={cDesc}
                onChange={(e) => setCDesc(e.target.value)}
                placeholder="Describe symptoms, exact area, and urgency..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            {cSuggestion && (
              <div
                className={`p-3 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
                  cSuggestion.safetyRisk
                    ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200'
                    : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
                }`}
              >
                <div className="flex items-start gap-2">
                  {cSuggestion.safetyRisk ? (
                    <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  ) : (
                    <Sparkles className="w-4 h-4 brand-text shrink-0 mt-0.5" />
                  )}
                  <div>
                    <p className="font-semibold">
                      Suggested: {cSuggestion.suggestedCategory} · {cSuggestion.suggestedUrgency}{' '}
                      ({Math.round(cSuggestion.confidence * 100)}% confidence)
                    </p>
                    <p className="opacity-85">{cSuggestion.summary}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCCategory(cSuggestion.suggestedCategory);
                    setCUrgency(cSuggestion.suggestedUrgency);
                  }}
                  className="px-2.5 py-1 font-semibold rounded border border-current"
                >
                  Apply suggestion
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label htmlFor="nt-cat" className="block text-xs font-medium mb-1">
                  Category *
                </label>
                <select
                  id="nt-cat"
                  value={cCategory}
                  onChange={(e) => setCCategory(e.target.value as TicketCategory)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="nt-urg" className="block text-xs font-medium mb-1">
                  Urgency *
                </label>
                <select
                  id="nt-urg"
                  value={cUrgency}
                  onChange={(e) => setCUrgency(e.target.value as TicketUrgency)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {URGENCIES.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="nt-est" className="block text-xs font-medium mb-1">
                  Estimate ({currency})
                </label>
                <input
                  id="nt-est"
                  type="number"
                  step="0.01"
                  min="0"
                  value={cEstimateMajor}
                  onChange={(e) => setCEstimateMajor(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="nt-resp" className="block text-xs font-medium mb-1">
                  Cost Responsibility
                </label>
                <select
                  id="nt-resp"
                  value={cResponsibility}
                  onChange={(e) => setCResponsibility(e.target.value as CostResponsibility)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="UNDETERMINED">Undetermined</option>
                  <option value="OWNER">Owner</option>
                  <option value="TENANT">Tenant</option>
                  <option value="AGENCY">Agency</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="nt-access" className="block text-xs font-medium mb-1">
                  Access Instructions
                </label>
                <input
                  id="nt-access"
                  type="text"
                  value={cAccessInstructions}
                  onChange={(e) => setCAccessInstructions(e.target.value)}
                  placeholder="Concierge key, gate code..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="flex flex-col justify-end gap-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cPermissionToEnter}
                    onChange={(e) => setCPermissionToEnter(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Permission to enter unit when tenant is away
                </label>
                {cLocation === 'inside unit' && (
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cUninhabitable}
                      onChange={(e) => setCUninhabitable(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Mark unit uninhabitable (sets Unit status to MAINTENANCE)
                  </label>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">
                Photos ({cPhotos.length}/5 · max 5 MB each, auto-compressed)
              </label>
              <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-dashed border-slate-300 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                <Upload className="w-3.5 h-3.5" />
                Attach Photos
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  onChange={(e) => void handlePhotoUpload(e)}
                  className="hidden"
                />
              </label>
              {cPhotos.length > 0 && (
                <div className="flex flex-wrap gap-2 mt-2">
                  {cPhotos.map((p, idx) => (
                    <div
                      key={`${p.name}-${idx}`}
                      className="relative w-16 h-16 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700"
                    >
                      <img src={p.dataUrl} alt={p.name} className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => setCPhotos((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label={`Remove ${p.name}`}
                        className="absolute top-0.5 right-0.5 bg-slate-900/80 text-white rounded p-0.5"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={createBusy}
                className="px-4 py-2 text-sm font-medium rounded-lg brand-bg disabled:opacity-50"
              >
                {createBusy ? 'Creating...' : 'Create Ticket'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Drag & Drop Quick Triage Modal */}
      {triageTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleTriageSubmit}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">
                Triage {triageTarget.ticket.number}
              </h2>
              <button
                type="button"
                onClick={() => setTriageTarget(null)}
                aria-label="Close triage modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="qt-cat" className="block text-xs font-medium mb-1">
                  Category
                </label>
                <select
                  id="qt-cat"
                  value={tCategory}
                  onChange={(e) => setTCategory(e.target.value as TicketCategory)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="qt-urg" className="block text-xs font-medium mb-1">
                  Urgency
                </label>
                <select
                  id="qt-urg"
                  value={tUrgency}
                  onChange={(e) => setTUrgency(e.target.value as TicketUrgency)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {URGENCIES.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="qt-est" className="block text-xs font-medium mb-1">
                  Estimated Cost ({currency})
                </label>
                <input
                  id="qt-est"
                  type="number"
                  step="0.01"
                  min="0"
                  value={tEstimateMajor}
                  onChange={(e) => setTEstimateMajor(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="qt-resp" className="block text-xs font-medium mb-1">
                  Responsibility
                </label>
                <select
                  id="qt-resp"
                  value={tResponsibility}
                  onChange={(e) => setTResponsibility(e.target.value as CostResponsibility)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="UNDETERMINED">Undetermined</option>
                  <option value="OWNER">Owner</option>
                  <option value="TENANT">Tenant</option>
                  <option value="AGENCY">Agency</option>
                </select>
              </div>
            </div>

            {triageTarget.ticket.unitId && (
              <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={tUninhabitable}
                  onChange={(e) => setTUninhabitable(e.target.checked)}
                />
                Unit uninhabitable (sets unit status to MAINTENANCE)
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTriageTarget(null)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-medium rounded-lg brand-bg">
                Save Triage
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Drag & Drop Quick Assign Vendor Modal */}
      {assignTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleAssignSubmit}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">
                Assign Vendor · {assignTarget.ticket.number}
              </h2>
              <button
                type="button"
                onClick={() => setAssignTarget(null)}
                aria-label="Close assign vendor modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label htmlFor="qa-vnd" className="block text-xs font-medium mb-1">
                Select Recommended Vendor
              </label>
              <select
                id="qa-vnd"
                required
                value={assignVendorId}
                onChange={(e) => setAssignVendorId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {recommendedVendors.map((opt) => (
                  <option key={opt.vendor.id} value={opt.vendor.id}>
                    {opt.recommended ? '★ ' : ''}
                    {opt.vendor.companyName} ({opt.ratingAvg.toFixed(1)}★ · {opt.activeJobsCount}{' '}
                    active)
                  </option>
                ))}
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAssignTarget(null)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-medium rounded-lg brand-bg">
                Send Offer
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Drag & Drop Quick Confirm & Close Modal */}
      {closeTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleCloseSubmit}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">
                Close {closeTarget.ticket.number}
              </h2>
              <button
                type="button"
                onClick={() => setCloseTarget(null)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {closeTarget.ticket.costResponsibility === 'UNDETERMINED' &&
              (closeTarget.ticket.finalCostMinor ?? 0) > 0 && (
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  Cost responsibility is still UNDETERMINED. Assign Owner, Tenant, or Agency inside
                  the ticket first.
                </div>
              )}

            <div>
              <label htmlFor="qc-stars" className="block text-xs font-medium mb-1">
                Vendor Rating (1–5)
              </label>
              <select
                id="qc-stars"
                value={closeStars}
                onChange={(e) => setCloseStars(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value={5}>5 Stars — Excellent</option>
                <option value={4}>4 Stars — Good</option>
                <option value={3}>3 Stars — Acceptable</option>
                <option value={2}>2 Stars — Subpar</option>
                <option value={1}>1 Star — Poor</option>
              </select>
            </div>

            <div>
              <label htmlFor="qc-comment" className="block text-xs font-medium mb-1">
                Closure Comment (Optional)
              </label>
              <input
                id="qc-comment"
                type="text"
                value={closeComment}
                onChange={(e) => setCloseComment(e.target.value)}
                placeholder="Verified resolved cleanly"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCloseTarget(null)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-medium rounded-lg brand-bg">
                Confirm &amp; Close
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
