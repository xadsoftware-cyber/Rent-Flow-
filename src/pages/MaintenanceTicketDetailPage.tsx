import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  FileText,
  MessageSquare,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Star,
  Upload,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import {
  ApprovalStatusBadge,
  InvoiceStatusBadge,
  SlaBadge,
  TicketStatusBadge,
  TicketUrgencyBadge,
  VendorJobStatusBadge,
} from '@/src/components/StatusBadge';
import type {
  CostResponsibility,
  Document,
  TicketCategory,
  TicketCommentVisibility,
  TicketUrgency,
} from '@/src/domain/types';
import { compressMaintenancePhoto } from '@/src/lib/imageCompression';
import { formatMoney, fromMinorUnits, toMinorUnits } from '@/src/lib/money';
import {
  maintenanceService,
  type MaintenanceFileInput,
} from '@/src/services/maintenanceService';
import { can } from '@/src/services/permissionService';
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

async function readPdfOrImageFile(file: File): Promise<MaintenanceFileInput> {
  if (file.type === 'application/pdf') {
    if (file.size > 5 * 1024 * 1024) {
      throw new Error(`File "${file.name}" exceeds the 5 MB size limit.`);
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () =>
        typeof reader.result === 'string'
          ? resolve(reader.result)
          : reject(new Error('Failed to read file.'));
      reader.onerror = () => reject(new Error('Failed to read file.'));
      reader.readAsDataURL(file);
    });
    return {
      name: file.name,
      mimeType: 'application/pdf',
      sizeBytes: file.size,
      dataUrl,
    };
  }
  return compressMaintenancePhoto(file);
}

export function MaintenanceTicketDetailPage() {
  const { id } = useParams<{ id: string }>();
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const bundle = useMemo(() => {
    if (!currentUser || !id) return null;
    try {
      return maintenanceService.getTicketDetailBundle(currentUser, id);
    } catch {
      return null;
    }
  }, [currentUser, id, dataVersion]);

  const [lightboxDoc, setLightboxDoc] = useState<Document | null>(null);
  const [commentTab, setCommentTab] = useState<TicketCommentVisibility>('PUBLIC');
  const [commentBody, setCommentBody] = useState('');

  // Triage form state synced lazily per ticket id
  const [triageInitId, setTriageInitId] = useState<string>('');
  const [tCategory, setTCategory] = useState<TicketCategory>('PLUMBING');
  const [tUrgency, setTUrgency] = useState<TicketUrgency>('MEDIUM');
  const [tEstimateMajor, setTEstimateMajor] = useState('');
  const [tResponsibility, setTResponsibility] = useState<CostResponsibility>('UNDETERMINED');
  const [tUninhabitable, setTUninhabitable] = useState(false);
  const [tNotes, setTNotes] = useState('');

  if (bundle && triageInitId !== `${bundle.ticket.id}_${dataVersion}`) {
    setTriageInitId(`${bundle.ticket.id}_${dataVersion}`);
    setTCategory(bundle.ticket.category);
    setTUrgency(bundle.ticket.urgency);
    setTEstimateMajor(
      bundle.ticket.estimatedCostMinor !== undefined
        ? String(fromMinorUnits(bundle.ticket.estimatedCostMinor, currency))
        : ''
    );
    setTResponsibility(bundle.ticket.costResponsibility);
    setTUninhabitable(bundle.ticket.unitUninhabitable);
  }

  // Vendor Assign
  const [selectedVendorId, setSelectedVendorId] = useState('');

  // Schedule / Start / Complete active job forms
  const [schedDate, setSchedDate] = useState('');
  const [schedStartTime, setSchedStartTime] = useState('09:00');
  const [schedEndTime, setSchedEndTime] = useState('12:00');
  const [beforePhotos, setBeforePhotos] = useState<MaintenanceFileInput[]>([]);
  const [afterPhotos, setAfterPhotos] = useState<MaintenanceFileInput[]>([]);
  const [labourMajor, setLabourMajor] = useState('0');
  const [materialsMajor, setMaterialsMajor] = useState('0');
  const [otherMajor, setOtherMajor] = useState('0');
  const [invoiceFile, setInvoiceFile] = useState<MaintenanceFileInput | null>(null);
  const [jobNotes, setJobNotes] = useState('');

  // Modals: Safety Override, Vendor Payment, Cost Correction, Close, Reopen, Cancel/Reject
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideSafetyChecked, setOverrideSafetyChecked] = useState(false);

  const [payVendorOpen, setPayVendorOpen] = useState(false);
  const [payRef, setPayRef] = useState('');
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));

  const [editCostOpen, setEditCostOpen] = useState(false);
  const [editResp, setEditResp] = useState<CostResponsibility>('OWNER');
  const [editCostMajor, setEditCostMajor] = useState('');
  const [editCostReason, setEditCostReason] = useState('');

  const [closeOpen, setCloseOpen] = useState(false);
  const [closeStars, setCloseStars] = useState(5);
  const [closeComment, setCloseComment] = useState('');

  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');

  const [terminateMode, setTerminateMode] = useState<'CANCELLED' | 'REJECTED' | null>(null);
  const [terminateReason, setTerminateReason] = useState('');

  if (!currentUser) return null;

  if (!bundle) {
    return (
      <div className="max-w-xl mx-auto py-16 text-center space-y-4">
        <h1 className="text-xl font-display font-bold">Maintenance Ticket Not Found</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          This ticket does not exist or is outside your organization or building scope.
        </p>
        <Link to="/maintenance" className="inline-block px-4 py-2 text-sm rounded-lg brand-bg">
          Back to Maintenance
        </Link>
      </div>
    );
  }

  const {
    ticket,
    building,
    unit,
    vendor,
    activeJob,
    approvals,
    latestApproval,
    events,
    comments,
    ticketPhotos,
    jobDocuments,
    primaryOwner,
    tenantContact,
    chargeInvoice,
    needsApprovalBeforeAssign,
    recommendedVendors,
  } = bundle;

  const isStaff = currentUser.role === 'AGENCY_ADMIN' || currentUser.role === 'BUILDING_MANAGER';
  const canUpdate = can(currentUser, 'update', 'maintenance_ticket', ticket.buildingId);
  const canOverride = currentUser.role === 'AGENCY_ADMIN';
  const activeJobDocs = activeJob ? jobDocuments[activeJob.id] ?? [] : [];
  const beforeDocs = activeJob
    ? activeJobDocs.filter((d) => activeJob.beforePhotoIds.includes(d.id))
    : [];
  const afterDocs = activeJob
    ? activeJobDocs.filter((d) => activeJob.afterPhotoIds.includes(d.id))
    : [];
  const vendorInvoiceDoc = activeJob?.invoiceDocumentId
    ? activeJobDocs.find((d) => d.id === activeJob.invoiceDocumentId) ?? null
    : null;

  const handleTriage = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const updated = maintenanceService.triageTicket(currentUser, ticket.id, {
        category: tCategory,
        urgency: tUrgency,
        estimatedCostMinor: tEstimateMajor.trim()
          ? toMinorUnits(tEstimateMajor, currency)
          : undefined,
        costResponsibility: tResponsibility,
        unitUninhabitable: tUninhabitable,
        notes: tNotes,
      });
      setTNotes('');
      bumpDataVersion();
      addToast({
        title: `Saved triage (${updated.status})`,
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

  const handleAssignVendor = (e: React.FormEvent) => {
    e.preventDefault();
    const targetVendor = selectedVendorId || recommendedVendors[0]?.vendor.id;
    if (!targetVendor) return;
    try {
      maintenanceService.assignVendor(currentUser, ticket.id, targetVendor);
      bumpDataVersion();
      addToast({ title: 'Vendor job offer sent', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Cannot assign vendor',
        description: err instanceof Error ? err.message : 'Assignment blocked.',
        variant: 'error',
      });
    }
  };

  const handleUploadBefore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    try {
      const items: MaintenanceFileInput[] = [];
      for (const f of files.slice(0, 5 - beforePhotos.length)) {
        items.push(await compressMaintenancePhoto(f));
      }
      setBeforePhotos((prev) => [...prev, ...items]);
    } catch (err) {
      addToast({
        title: 'Photo error',
        description: err instanceof Error ? err.message : 'Invalid photo.',
        variant: 'error',
      });
    }
  };

  const handleUploadAfter = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    try {
      const items: MaintenanceFileInput[] = [];
      for (const f of files.slice(0, 5 - afterPhotos.length)) {
        items.push(await compressMaintenancePhoto(f));
      }
      setAfterPhotos((prev) => [...prev, ...items]);
    } catch (err) {
      addToast({
        title: 'Photo error',
        description: err instanceof Error ? err.message : 'Invalid photo.',
        variant: 'error',
      });
    }
  };

  const handleUploadInvoice = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setInvoiceFile(await readPdfOrImageFile(file));
    } catch (err) {
      addToast({
        title: 'Invoice upload error',
        description: err instanceof Error ? err.message : 'Invalid file.',
        variant: 'error',
      });
    }
  };

  const handleScheduleJob = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeJob || !schedDate) return;
    try {
      maintenanceService.scheduleVendorJob(
        currentUser,
        activeJob.id,
        `${schedDate}T${schedStartTime}:00`,
        `${schedDate}T${schedEndTime}:00`
      );
      bumpDataVersion();
      addToast({ title: 'Visit window scheduled', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Schedule failed',
        description: err instanceof Error ? err.message : 'Invalid window.',
        variant: 'error',
      });
    }
  };

  const handleStartJob = () => {
    if (!activeJob) return;
    try {
      maintenanceService.startVendorJob(currentUser, activeJob.id, beforePhotos);
      setBeforePhotos([]);
      bumpDataVersion();
      addToast({ title: 'Work started & before photos saved', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Cannot start job',
        description: err instanceof Error ? err.message : 'Before photo required.',
        variant: 'error',
      });
    }
  };

  const handleCompleteJob = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeJob) return;
    try {
      const lMin = toMinorUnits(labourMajor || '0', currency);
      const mMin = toMinorUnits(materialsMajor || '0', currency);
      const oMin = toMinorUnits(otherMajor || '0', currency);
      const totalMin = lMin + mMin + oMin;

      const res = maintenanceService.completeVendorJob(currentUser, activeJob.id, {
        afterPhotos,
        costBreakdown: { labourMinor: lMin, materialsMinor: mMin, otherMinor: oMin },
        finalCostMinor: totalMin,
        invoiceFile: invoiceFile ?? undefined,
        notes: jobNotes,
      });
      setAfterPhotos([]);
      setInvoiceFile(null);
      setJobNotes('');
      bumpDataVersion();
      addToast(
        res.overrunApprovalRequired
          ? {
              title: 'Cost overrun — owner approval requested',
              description:
                'Final cost exceeds approved overrun limit. Re-submit completion once approved.',
              variant: 'warning',
            }
          : {
              title: 'Job completed & ledger posted',
              variant: 'success',
            }
      );
    } catch (err) {
      addToast({
        title: 'Completion failed',
        description: err instanceof Error ? err.message : 'Check after photos & costs.',
        variant: 'error',
      });
    }
  };

  const handleAddComment = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      maintenanceService.addComment(currentUser, ticket.id, {
        body: commentBody,
        visibility: isStaff ? commentTab : 'PUBLIC',
      });
      setCommentBody('');
      bumpDataVersion();
    } catch (err) {
      addToast({
        title: 'Comment failed',
        description: err instanceof Error ? err.message : 'Message cannot be empty.',
        variant: 'error',
      });
    }
  };

  const visibleComments = comments.filter((c) => c.visibility === commentTab);
  const completedBreakdownSumMinor =
    toMinorUnits(labourMajor || '0', currency) +
    toMinorUnits(materialsMajor || '0', currency) +
    toMinorUnits(otherMajor || '0', currency);

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <Link
            to="/maintenance"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Maintenance Board
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-display font-bold tracking-tight font-mono">
              {ticket.number}
            </h1>
            <TicketStatusBadge status={ticket.status} />
            <TicketUrgencyBadge urgency={ticket.urgency} />
            <SlaBadge
              breachedResponse={ticket.slaResponseBreached}
              breachedResolution={ticket.slaResolutionBreached}
              resolutionDeadline={ticket.slaResolutionDeadline}
              status={ticket.status}
            />
          </div>
          <p className="text-base font-semibold">{ticket.title}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {building?.name ?? 'Building'} ·{' '}
            {unit ? (
              <Link to={`/units/${unit.id}`} className="underline hover:brand-text">
                Unit {unit.unitNumber}
              </Link>
            ) : (
              'Common Area'
            )}{' '}
            · Source: {ticket.source} · Created {ticket.createdAt.slice(0, 16).replace('T', ' ')}
            {ticket.reopenCount > 0 ? ` · Reopened ${ticket.reopenCount}x` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {ticket.status === 'COMPLETED' && canUpdate && (
            <button
              type="button"
              onClick={() => setCloseOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg brand-bg"
            >
              <CheckCircle2 className="w-4 h-4" />
              Confirm &amp; Close
            </button>
          )}
          {(ticket.status === 'COMPLETED' || ticket.status === 'CLOSED') && canUpdate && (
            <button
              type="button"
              onClick={() => setReopenOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reopen
            </button>
          )}
          {ticket.status !== 'CLOSED' &&
            ticket.status !== 'REJECTED' &&
            ticket.status !== 'CANCELLED' &&
            canUpdate && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setTerminateMode('REJECTED');
                    setTerminateReason('');
                  }}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300"
                >
                  Reject
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTerminateMode('CANCELLED');
                    setTerminateReason('');
                  }}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Cancel
                </button>
              </>
            )}
        </div>
      </div>

      {/* Unit Uninhabitable Warning */}
      {ticket.unitUninhabitable && (
        <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          Unit {unit?.unitNumber} marked uninhabitable (previous status:{' '}
          <span className="font-semibold">{ticket.previousUnitStatus ?? 'OCCUPIED'}</span> —
          automatically restored on completion/closure).
        </div>
      )}

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          {/* Issue Details & Photo Evidence */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h2 className="text-base font-display font-semibold">Issue Details &amp; Photos</h2>
            <p className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-line">
              {ticket.description}
            </p>
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
              <div>
                <dt className="text-slate-500">Permission to Enter</dt>
                <dd className="font-semibold">{ticket.permissionToEnter ? 'Yes' : 'No'}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Access Notes</dt>
                <dd className="font-medium">{ticket.accessInstructions || '-'}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Preferred Slots</dt>
                <dd className="font-medium">
                  {ticket.preferredTimeSlots.length > 0
                    ? ticket.preferredTimeSlots.join(', ')
                    : 'Anytime'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Tenant Contact</dt>
                <dd className="font-medium">
                  {tenantContact.fullName ?? tenantContact.firstName ?? '-'}
                  {tenantContact.phone ? ` · ${tenantContact.phone}` : ''}
                </dd>
              </div>
            </dl>

            {(ticketPhotos.length > 0 || beforeDocs.length > 0 || afterDocs.length > 0) && (
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                  Photo Evidence (Click to zoom)
                </p>
                <div className="flex flex-wrap gap-2.5">
                  {[...ticketPhotos, ...beforeDocs, ...afterDocs].map((doc) => (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => setLightboxDoc(doc)}
                      className="group relative w-24 h-20 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 text-left"
                    >
                      <img
                        src={doc.dataUrl}
                        alt={doc.name}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                      />
                      <span className="absolute bottom-0 inset-x-0 bg-slate-950/70 text-[10px] text-white px-1.5 py-0.5 truncate">
                        {doc.name}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Triage & Cost Estimate Panel */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-display font-semibold flex items-center gap-2">
                <Sparkles className="w-4 h-4 brand-text" />
                Triage, Estimate &amp; Responsibility
              </h2>
              {ticket.triage && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span
                    className={`px-2 py-0.5 rounded font-semibold ${
                      ticket.triage.provider === 'GEMINI'
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200'
                    }`}
                  >
                    {ticket.triage.provider === 'GEMINI' ? 'Gemini AI' : 'AI offline, using rules'}
                  </span>
                  <span>
                    <strong className="text-slate-700 dark:text-slate-200">
                      {ticket.triage.suggestedCategory} / {ticket.triage.suggestedUrgency}
                    </strong>
                    {ticket.triage.suggestedTrade ? ` · Trade: ${ticket.triage.suggestedTrade}` : ''} ·{' '}
                    ({ticket.triage.accepted ? 'Accepted' : 'Overridden'})
                  </span>
                </div>
              )}
            </div>

            {ticket.triage && (ticket.triage.reasoning || ticket.triage.clarifyingQuestion) && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-xs space-y-1">
                {ticket.triage.reasoning && (
                  <p className="text-slate-600 dark:text-slate-300">
                    <strong>Why?</strong> {ticket.triage.reasoning}
                  </p>
                )}
                {ticket.triage.clarifyingQuestion && (
                  <p className="text-amber-700 dark:text-amber-300">
                    <strong>Clarifying Question:</strong> {ticket.triage.clarifyingQuestion}
                  </p>
                )}
              </div>
            )}

            {ticket.triage?.safetyRisk && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>
                  {ticket.triage.safetyReason || 'Safety keyword or hazard detected during intake triage.'}
                </span>
              </div>
            )}

            <form onSubmit={handleTriage} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="td-cat" className="block text-xs font-medium mb-1">
                    Category
                  </label>
                  <select
                    id="td-cat"
                    disabled={!canUpdate}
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
                  <label htmlFor="td-urg" className="block text-xs font-medium mb-1">
                    Urgency
                  </label>
                  <select
                    id="td-urg"
                    disabled={!canUpdate}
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
                <div>
                  <label htmlFor="td-est" className="block text-xs font-medium mb-1">
                    Estimated Cost ({currency})
                  </label>
                  <input
                    id="td-est"
                    type="number"
                    step="0.01"
                    min="0"
                    disabled={!canUpdate}
                    value={tEstimateMajor}
                    onChange={(e) => setTEstimateMajor(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="td-resp" className="block text-xs font-medium mb-1">
                    Responsibility
                  </label>
                  <select
                    id="td-resp"
                    disabled={!canUpdate}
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

              <div className="flex flex-wrap items-center justify-between gap-3">
                {ticket.unitId ? (
                  <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!canUpdate}
                      checked={tUninhabitable}
                      onChange={(e) => setTUninhabitable(e.target.checked)}
                    />
                    Unit uninhabitable (sets unit to MAINTENANCE)
                  </label>
                ) : (
                  <span />
                )}

                {(ticket.status === 'NEW' ||
                  ticket.status === 'TRIAGED' ||
                  ticket.status === 'AWAITING_APPROVAL' ||
                  ticket.status === 'ASSIGNED') &&
                  canUpdate && (
                    <button
                      type="submit"
                      className="px-4 py-2 text-xs font-semibold rounded-lg brand-bg"
                    >
                      {ticket.status === 'NEW' ? 'Save Triage' : 'Update Triage & Estimate'}
                    </button>
                  )}
              </div>
            </form>

            {(ticket.finalCostMinor !== undefined || chargeInvoice) && (
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div>
                  <span className="text-xs text-slate-500">Final Job Cost: </span>
                  <span className="font-bold tabular-nums">
                    {ticket.finalCostMinor !== undefined
                      ? formatMoney(ticket.finalCostMinor, currency, locale)
                      : '-'}
                  </span>
                  <span className="text-xs text-slate-500 ml-2">
                    ({ticket.costResponsibility})
                  </span>
                  {chargeInvoice && (
                    <Link
                      to={`/billing/invoices/${chargeInvoice.id}`}
                      className="ml-3 inline-flex items-center gap-1.5 text-xs font-mono brand-text underline"
                    >
                      Tenant Invoice {chargeInvoice.number}
                      <InvoiceStatusBadge status={chargeInvoice.status} />
                    </Link>
                  )}
                </div>

                {activeJob?.status === 'DONE' && canUpdate && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditResp(ticket.costResponsibility);
                      setEditCostMajor(
                        String(fromMinorUnits(ticket.finalCostMinor ?? 0, currency))
                      );
                      setEditCostReason('');
                      setEditCostOpen(true);
                    }}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
                  >
                    Adjust Cost / Responsibility
                  </button>
                )}
              </div>
            )}
          </section>

          {/* Owner Approval Section */}
          {(approvals.length > 0 || needsApprovalBeforeAssign || primaryOwner) && (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-display font-semibold flex items-center gap-2">
                  <UserCheck className="w-4 h-4 brand-text" />
                  Owner Approval
                </h2>
                {primaryOwner && (
                  <span className="text-xs text-slate-500 tabular-nums">
                    {primaryOwner.fullName} · Auto-approve limit:{' '}
                    {formatMoney(primaryOwner.maintenanceApprovalLimitMinor, currency, locale)}
                  </span>
                )}
              </div>

              {latestApproval && (
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3 text-sm">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <ApprovalStatusBadge status={latestApproval.status} />
                      <span className="font-semibold tabular-nums">
                        {formatMoney(latestApproval.estimatedCostMinor, currency, locale)}
                      </span>
                    </div>
                    {latestApproval.reason && (
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        Reason: {latestApproval.reason}
                      </p>
                    )}
                    {latestApproval.overrideReason && (
                      <p className="text-xs text-blue-700 dark:text-blue-300">
                        Safety Override: {latestApproval.overrideReason}
                      </p>
                    )}
                    {latestApproval.disputeFlagged && (
                      <p className="text-xs text-red-700 dark:text-red-300 font-semibold">
                        Owner Dispute Flagged: {latestApproval.disputeReason}
                      </p>
                    )}
                  </div>

                  {canOverride &&
                    (latestApproval.status === 'PENDING' || latestApproval.status === 'EXPIRED') && (
                      <button
                        type="button"
                        onClick={() => {
                          setOverrideReason('');
                          setOverrideSafetyChecked(false);
                          setOverrideOpen(true);
                        }}
                        className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30"
                      >
                        Safety Override (Admin Only)
                      </button>
                    )}
                </div>
              )}

              {!latestApproval && (
                <p className="text-xs text-slate-500">
                  {needsApprovalBeforeAssign
                    ? 'Estimate exceeds owner approval limit — save triage above to send approval request.'
                    : 'Estimate is within owner auto-approval limit or does not require owner approval.'}
                </p>
              )}
            </section>
          )}

          {/* Vendor Dispatch & Active Work Order */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-display font-semibold flex items-center gap-2">
                <Wrench className="w-4 h-4 brand-text" />
                Vendor Assignment &amp; Work Order
              </h2>
              {activeJob && <VendorJobStatusBadge status={activeJob.status} />}
            </div>

            {activeJob ? (
              <div className="space-y-4">
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 text-sm flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold">
                      {vendor?.companyName ?? 'Vendor'} ({vendor?.contactName})
                    </p>
                    <p className="text-xs text-slate-500 tabular-nums">
                      Offered {activeJob.offeredAt.slice(0, 16).replace('T', ' ')} · Offer expires{' '}
                      {activeJob.offerExpiresAt.slice(0, 16).replace('T', ' ')}
                    </p>
                    {activeJob.scheduledWindowStart && (
                      <p className="text-xs text-blue-700 dark:text-blue-300 mt-0.5 tabular-nums">
                        <CalendarClock className="w-3.5 h-3.5 inline mr-1" />
                        Scheduled: {activeJob.scheduledWindowStart.slice(0, 16).replace('T', ' ')}{' '}
                        – {activeJob.scheduledWindowEnd?.slice(11, 16)}
                      </p>
                    )}
                  </div>

                  {activeJob.status === 'DONE' && (
                    <div className="text-right">
                      <p className="font-bold tabular-nums">
                        {formatMoney(activeJob.finalCostMinor ?? 0, currency, locale)}
                      </p>
                      {activeJob.vendorPaidAt ? (
                        <p className="text-xs text-emerald-700 dark:text-emerald-400">
                          Paid ({activeJob.vendorPaymentRef})
                        </p>
                      ) : (
                        (activeJob.finalCostMinor ?? 0) > 0 &&
                        canUpdate && (
                          <button
                            type="button"
                            onClick={() => {
                              setPayRef('');
                              setPayVendorOpen(true);
                            }}
                            className="mt-1 inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold rounded-lg brand-bg"
                          >
                            <CreditCard className="w-3.5 h-3.5" />
                            Record Vendor Payment
                          </button>
                        )
                      )}
                    </div>
                  )}
                </div>

                {vendorInvoiceDoc && (
                  <div className="text-xs flex items-center gap-2">
                    <FileText className="w-4 h-4 text-slate-500" />
                    <a
                      href={vendorInvoiceDoc.dataUrl}
                      download={vendorInvoiceDoc.name}
                      className="brand-text underline font-medium"
                    >
                      Download Vendor Invoice ({vendorInvoiceDoc.name})
                    </a>
                  </div>
                )}

                {/* Staff Controls for ACCEPTED / SCHEDULED / IN_PROGRESS jobs */}
                {(activeJob.status === 'ACCEPTED' || activeJob.status === 'SCHEDULED') &&
                  canUpdate && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
                      {activeJob.status === 'ACCEPTED' && (
                        <form onSubmit={handleScheduleJob} className="space-y-2">
                          <p className="text-xs font-semibold">Schedule Visit Window</p>
                          <div className="grid grid-cols-3 gap-2">
                            <input
                              type="date"
                              required
                              value={schedDate}
                              onChange={(e) => setSchedDate(e.target.value)}
                              className="px-2 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                            <input
                              type="time"
                              required
                              value={schedStartTime}
                              onChange={(e) => setSchedStartTime(e.target.value)}
                              className="px-2 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                            <input
                              type="time"
                              required
                              value={schedEndTime}
                              onChange={(e) => setSchedEndTime(e.target.value)}
                              className="px-2 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </div>
                          <button
                            type="submit"
                            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
                          >
                            Set Schedule Window
                          </button>
                        </form>
                      )}

                      <div className="space-y-2">
                        <p className="text-xs font-semibold">
                          Start Work (Before Photo Required)
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg border border-dashed border-slate-300 dark:border-slate-700 cursor-pointer">
                            <Upload className="w-3.5 h-3.5" />
                            Before Photo ({beforePhotos.length})
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              multiple
                              onChange={(e) => void handleUploadBefore(e)}
                              className="hidden"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={handleStartJob}
                            disabled={beforePhotos.length === 0}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg brand-bg disabled:opacity-50"
                          >
                            Start Work
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                {activeJob.status === 'IN_PROGRESS' && canUpdate && (
                  <form
                    onSubmit={handleCompleteJob}
                    className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800"
                  >
                    <p className="text-xs font-semibold">
                      Complete Work Order (After Photo + Breakdown Required)
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-0.5">
                          Labour ({currency})
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={labourMajor}
                          onChange={(e) => setLabourMajor(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-0.5">
                          Materials ({currency})
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={materialsMajor}
                          onChange={(e) => setMaterialsMajor(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-0.5">
                          Other ({currency})
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={otherMajor}
                          onChange={(e) => setOtherMajor(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 cursor-pointer">
                          <Upload className="w-3.5 h-3.5" />
                          After Photos ({afterPhotos.length})
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            multiple
                            onChange={(e) => void handleUploadAfter(e)}
                            className="hidden"
                          />
                        </label>
                        <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 cursor-pointer">
                          <FileText className="w-3.5 h-3.5" />
                          {invoiceFile ? invoiceFile.name : 'Vendor Invoice (Opt)'}
                          <input
                            type="file"
                            accept="application/pdf,image/png,image/jpeg"
                            onChange={(e) => void handleUploadInvoice(e)}
                            className="hidden"
                          />
                        </label>
                      </div>
                      <span className="font-bold tabular-nums">
                        Total: {formatMoney(completedBreakdownSumMinor, currency, locale)}
                      </span>
                    </div>

                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={jobNotes}
                        onChange={(e) => setJobNotes(e.target.value)}
                        placeholder="Completion summary notes..."
                        className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                      <button
                        type="submit"
                        disabled={afterPhotos.length === 0}
                        className="px-4 py-1.5 text-xs font-semibold rounded-lg brand-bg disabled:opacity-50"
                      >
                        Complete Job
                      </button>
                    </div>
                  </form>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500">No active vendor work order yet.</p>
            )}

            {/* Assign / Reassign Vendor selector */}
            {(ticket.status === 'TRIAGED' ||
              (ticket.status === 'ASSIGNED' &&
                activeJob &&
                (activeJob.status === 'OFFERED' ||
                  activeJob.status === 'ACCEPTED' ||
                  activeJob.status === 'SCHEDULED'))) &&
              canUpdate && (
                <form
                  onSubmit={handleAssignVendor}
                  className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2"
                >
                  <label htmlFor="td-assign-vnd" className="block text-xs font-semibold">
                    {activeJob ? 'Reassign Vendor' : 'Assign Recommended Vendor'}
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <select
                      id="td-assign-vnd"
                      value={selectedVendorId || recommendedVendors[0]?.vendor.id || ''}
                      onChange={(e) => setSelectedVendorId(e.target.value)}
                      className="flex-1 min-w-[220px] px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {recommendedVendors.map((opt) => (
                        <option key={opt.vendor.id} value={opt.vendor.id}>
                          {opt.recommended ? '★ Recommended · ' : ''}
                          {opt.vendor.companyName} ({opt.ratingAvg.toFixed(1)}★ ·{' '}
                          {opt.activeJobsCount} active ·{' '}
                          {opt.matchesTrade ? 'Trade match' : 'Other trade'})
                        </option>
                      ))}
                    </select>
                    <button
                      type="submit"
                      disabled={needsApprovalBeforeAssign}
                      className="px-4 py-2 text-xs font-semibold rounded-lg brand-bg disabled:opacity-50"
                    >
                      Send Job Offer
                    </button>
                  </div>
                </form>
              )}
          </section>

          {/* Comments (Public vs Internal) */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-display font-semibold flex items-center gap-2">
                <MessageSquare className="w-4 h-4 brand-text" />
                Discussion &amp; Notes
              </h2>
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5">
                <button
                  type="button"
                  onClick={() => setCommentTab('PUBLIC')}
                  className={`px-3 py-1 text-xs font-medium rounded-md ${
                    commentTab === 'PUBLIC'
                      ? 'brand-bg'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Public ({comments.filter((c) => c.visibility === 'PUBLIC').length})
                </button>
                {isStaff && (
                  <button
                    type="button"
                    onClick={() => setCommentTab('INTERNAL')}
                    className={`px-3 py-1 text-xs font-medium rounded-md ${
                      commentTab === 'INTERNAL'
                        ? 'brand-bg'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Internal Staff ({comments.filter((c) => c.visibility === 'INTERNAL').length})
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-2.5 max-h-72 overflow-y-auto">
              {visibleComments.map((c) => (
                <div
                  key={c.id}
                  className={`p-3 rounded-lg border text-sm ${
                    c.visibility === 'INTERNAL'
                      ? 'bg-amber-50/60 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900'
                      : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      {c.authorRole}
                    </span>
                    <span className="tabular-nums">{c.createdAt.slice(0, 16).replace('T', ' ')}</span>
                  </div>
                  <p className="text-sm">{c.body}</p>
                </div>
              ))}
              {visibleComments.length === 0 && (
                <p className="text-xs text-slate-500 py-3 text-center">
                  No {commentTab.toLowerCase()} messages yet.
                </p>
              )}
            </div>

            <form onSubmit={handleAddComment} className="flex gap-2">
              <input
                type="text"
                value={commentBody}
                onChange={(e) => setCommentBody(e.target.value)}
                placeholder={
                  commentTab === 'INTERNAL'
                    ? 'Add internal staff-only note (hidden from tenant/owner/vendor)...'
                    : 'Add public message...'
                }
                className="flex-1 px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg brand-bg">
                Post
              </button>
            </form>
          </section>
        </div>

        {/* Right Column: Rating & Immutable Ticket Event Timeline */}
        <div className="space-y-6">
          {ticket.rating && (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2">
              <h2 className="text-sm font-display font-semibold">Tenant / Closure Rating</h2>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((n) => (
                  <Star
                    key={n}
                    className={`w-4 h-4 ${
                      n <= ticket.rating!.stars
                        ? 'text-amber-500 fill-amber-500'
                        : 'text-slate-300 dark:text-slate-700'
                    }`}
                  />
                ))}
                <span className="text-xs font-semibold ml-1 tabular-nums">
                  {ticket.rating.stars}/5
                </span>
              </div>
              {ticket.rating.comment && (
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  "{ticket.rating.comment}"
                </p>
              )}
            </section>
          )}

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-display font-semibold">Activity Timeline ({events.length})</h2>
            <ol className="space-y-3 max-h-[640px] overflow-y-auto pr-1">
              {events.map((ev) => (
                <li
                  key={ev.id}
                  className="text-xs border-b border-slate-100 dark:border-slate-800 pb-2.5 last:border-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {ev.type.replace(/_/g, ' ')}
                    </span>
                    <span className="text-slate-400 tabular-nums">
                      {ev.createdAt.slice(0, 16).replace('T', ' ')}
                    </span>
                  </div>
                  <p className="text-slate-500 mt-0.5">
                    By {ev.actorRole}
                    {Object.keys(ev.payload).length > 0
                      ? ` · ${Object.entries(ev.payload)
                          .filter(([, v]) => v !== undefined && v !== null)
                          .slice(0, 3)
                          .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
                          .join(', ')}`
                      : ''}
                  </p>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>

      {/* Lightbox Modal */}
      {lightboxDoc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setLightboxDoc(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="max-w-3xl max-h-[90vh] bg-white dark:bg-slate-900 rounded-xl p-4 space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium">{lightboxDoc.name}</span>
              <button
                type="button"
                onClick={() => setLightboxDoc(null)}
                aria-label="Close image preview"
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={lightboxDoc.dataUrl}
              alt={lightboxDoc.name}
              className="max-h-[75vh] w-auto mx-auto rounded-lg"
            />
          </div>
        </div>
      )}

      {/* Safety Override Modal */}
      {overrideOpen && latestApproval && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              try {
                maintenanceService.overrideApproval(
                  currentUser,
                  latestApproval.id,
                  overrideReason,
                  overrideSafetyChecked
                );
                setOverrideOpen(false);
                bumpDataVersion();
                addToast({ title: 'Approval overridden for safety emergency', variant: 'success' });
              } catch (err) {
                addToast({
                  title: 'Override failed',
                  description: err instanceof Error ? err.message : 'Check inputs.',
                  variant: 'error',
                });
              }
            }}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <h2 className="text-lg font-display font-bold text-red-700 dark:text-red-400">
              Safety Emergency Override
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Only use this if the owner has not responded and an immediate repair is required to
              protect resident safety or property integrity. The owner will be notified immediately.
            </p>
            <label className="flex items-start gap-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={overrideSafetyChecked}
                onChange={(e) => setOverrideSafetyChecked(e.target.checked)}
                className="mt-0.5"
              />
              I confirm this is a safety emergency requiring immediate dispatch.
            </label>
            <div>
              <label htmlFor="ovr-rsn" className="block text-xs font-medium mb-1">
                Mandatory Justification *
              </label>
              <textarea
                id="ovr-rsn"
                rows={3}
                required
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="Document the urgent safety hazard..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setOverrideOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700"
              >
                Override Approval
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Record Vendor Payment Modal */}
      {payVendorOpen && activeJob && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              try {
                maintenanceService.recordVendorPayment(currentUser, activeJob.id, {
                  reference: payRef,
                  paidDate: payDate,
                });
                setPayVendorOpen(false);
                bumpDataVersion();
                addToast({ title: 'Vendor payment recorded in ledger', variant: 'success' });
              } catch (err) {
                addToast({
                  title: 'Payment failed',
                  description: err instanceof Error ? err.message : 'Check reference.',
                  variant: 'error',
                });
              }
            }}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <h2 className="text-lg font-display font-bold">Record Vendor Payment</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 tabular-nums">
              Paying <strong>{vendor?.companyName}</strong>:{' '}
              <strong>{formatMoney(activeJob.finalCostMinor ?? 0, currency, locale)}</strong> (Dr
              VENDOR_PAYABLE / Cr CASH)
            </p>
            <div>
              <label htmlFor="vp-ref" className="block text-xs font-medium mb-1">
                Bank Transfer / Cheque Reference *
              </label>
              <input
                id="vp-ref"
                type="text"
                required
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                placeholder="e.g. FT-VND-908812"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="vp-date" className="block text-xs font-medium mb-1">
                Payment Date *
              </label>
              <input
                id="vp-date"
                type="date"
                required
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayVendorOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg brand-bg">
                Confirm Payout
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Cost Responsibility Correction Modal */}
      {editCostOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              try {
                maintenanceService.updateCompletedCostAndResponsibility(currentUser, ticket.id, {
                  costResponsibility: editResp,
                  finalCostMinor: toMinorUnits(editCostMajor || '0', currency),
                  reason: editCostReason,
                });
                setEditCostOpen(false);
                bumpDataVersion();
                addToast({ title: 'Cost allocation updated & ledger adjusted', variant: 'success' });
              } catch (err) {
                addToast({
                  title: 'Adjustment failed',
                  description: err instanceof Error ? err.message : 'Unable to adjust.',
                  variant: 'error',
                });
              }
            }}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <h2 className="text-lg font-display font-bold">Adjust Cost / Responsibility</h2>
            <div>
              <label htmlFor="ec-resp" className="block text-xs font-medium mb-1">
                Cost Responsibility
              </label>
              <select
                id="ec-resp"
                value={editResp}
                onChange={(e) => setEditResp(e.target.value as CostResponsibility)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="OWNER">Owner</option>
                <option value="TENANT">Tenant</option>
                <option value="AGENCY">Agency</option>
                <option value="UNDETERMINED">Undetermined</option>
              </select>
            </div>
            <div>
              <label htmlFor="ec-amt" className="block text-xs font-medium mb-1">
                Final Cost ({currency})
              </label>
              <input
                id="ec-amt"
                type="number"
                step="0.01"
                min="0"
                required
                value={editCostMajor}
                onChange={(e) => setEditCostMajor(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="ec-rsn" className="block text-xs font-medium mb-1">
                Adjustment Reason
              </label>
              <input
                id="ec-rsn"
                type="text"
                value={editCostReason}
                onChange={(e) => setEditCostReason(e.target.value)}
                placeholder="e.g. Verified tenant damage during inspection"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditCostOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg brand-bg">
                Save Adjustment
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm & Close Modal */}
      {closeOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              try {
                maintenanceService.confirmAndCloseTicket(currentUser, ticket.id, {
                  stars: closeStars,
                  comment: closeComment,
                });
                setCloseOpen(false);
                bumpDataVersion();
                addToast({ title: 'Ticket confirmed & closed', variant: 'success' });
              } catch (err) {
                addToast({
                  title: 'Cannot close ticket',
                  description: err instanceof Error ? err.message : 'Check validation.',
                  variant: 'error',
                });
              }
            }}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <h2 className="text-lg font-display font-bold">Confirm &amp; Close {ticket.number}</h2>
            <div>
              <label htmlFor="cls-stars" className="block text-xs font-medium mb-1">
                Vendor Rating (1–5)
              </label>
              <select
                id="cls-stars"
                value={closeStars}
                onChange={(e) => setCloseStars(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value={5}>5 Stars</option>
                <option value={4}>4 Stars</option>
                <option value={3}>3 Stars</option>
                <option value={2}>2 Stars</option>
                <option value={1}>1 Star</option>
              </select>
            </div>
            <div>
              <label htmlFor="cls-cm" className="block text-xs font-medium mb-1">
                Feedback Comment
              </label>
              <input
                id="cls-cm"
                type="text"
                value={closeComment}
                onChange={(e) => setCloseComment(e.target.value)}
                placeholder="Optional feedback"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCloseOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg brand-bg">
                Confirm &amp; Close
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reopen Modal */}
      {reopenOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              try {
                maintenanceService.reopenTicket(currentUser, ticket.id, reopenReason);
                setReopenOpen(false);
                setReopenReason('');
                bumpDataVersion();
                addToast({ title: 'Ticket reopened to Triaged', variant: 'info' });
              } catch (err) {
                addToast({
                  title: 'Reopen failed',
                  description: err instanceof Error ? err.message : 'Reason required.',
                  variant: 'error',
                });
              }
            }}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <h2 className="text-lg font-display font-bold">Reopen {ticket.number}</h2>
            <div>
              <label htmlFor="reo-rsn" className="block text-xs font-medium mb-1">
                Mandatory Reason *
              </label>
              <textarea
                id="reo-rsn"
                rows={3}
                required
                value={reopenReason}
                onChange={(e) => setReopenReason(e.target.value)}
                placeholder="Describe why the issue needs follow-up..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReopenOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg brand-bg">
                Reopen Ticket
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Cancel / Reject Modal */}
      {terminateMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              try {
                maintenanceService.cancelOrRejectTicket(
                  currentUser,
                  ticket.id,
                  terminateMode,
                  terminateReason
                );
                setTerminateMode(null);
                bumpDataVersion();
                addToast({
                  title: `Ticket ${terminateMode.toLowerCase()}`,
                  variant: 'info',
                });
              } catch (err) {
                addToast({
                  title: 'Action failed',
                  description: err instanceof Error ? err.message : 'Unable to update ticket.',
                  variant: 'error',
                });
              }
            }}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <h2 className="text-lg font-display font-bold">
              {terminateMode === 'REJECTED' ? 'Reject' : 'Cancel'} {ticket.number}
            </h2>
            <div>
              <label htmlFor="trm-rsn" className="block text-xs font-medium mb-1">
                Mandatory Reason *
              </label>
              <textarea
                id="trm-rsn"
                rows={3}
                required
                value={terminateReason}
                onChange={(e) => setTerminateReason(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTerminateMode(null)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Close
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700"
              >
                Confirm {terminateMode === 'REJECTED' ? 'Reject' : 'Cancel'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
