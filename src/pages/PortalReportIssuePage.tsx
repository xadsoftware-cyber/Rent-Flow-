import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  PhoneCall,
  ShieldAlert,
  Sparkles,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import type { TicketCategory, TicketLocation, TicketUrgency } from '@/src/domain/types';
import { compressMaintenancePhoto } from '@/src/lib/imageCompression';
import {
  maintenanceService,
  type MaintenanceFileInput,
} from '@/src/services/maintenanceService';
import { portalService } from '@/src/services/portalService';
import type { TriageResult } from '@/src/services/triageProvider';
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

const TIME_SLOTS = [
  'Morning (09:00–12:00)',
  'Afternoon (12:00–16:00)',
  'Evening (16:00–20:00)',
];

export function PortalReportIssuePage() {
  const navigate = useNavigate();
  const routerLocation = useLocation();
  const prefillDraft = (
    routerLocation.state as {
      prefillDraft?: { title?: string; description?: string; category?: TicketCategory };
    } | null
  )?.prefillDraft;
  const currentUser = useAppStore((s) => s.currentUser);
  const language = useAppStore((s) => s.language);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const tenantData = useMemo(() => {
    if (!currentUser || currentUser.role !== 'TENANT') return null;
    try {
      return portalService.getTenantPortalData(currentUser);
    } catch {
      return null;
    }
  }, [currentUser, dataVersion]);

  const leaseUnits = tenantData?.leaseUnits ?? [];
  const [unitId, setUnitId] = useState(leaseUnits[0]?.unitId ?? '');
  const [location, setLocation] = useState<TicketLocation>('inside unit');
  const [title, setTitle] = useState(prefillDraft?.title ?? '');
  const [description, setDescription] = useState(prefillDraft?.description ?? '');
  const [category, setCategory] = useState<TicketCategory>(prefillDraft?.category ?? 'PLUMBING');
  const [urgency, setUrgency] = useState<TicketUrgency>('MEDIUM');
  const [preferredTimeSlots, setPreferredTimeSlots] = useState<string[]>([TIME_SLOTS[0]]);
  const [permissionToEnter, setPermissionToEnter] = useState(true);
  const [accessInstructions, setAccessInstructions] = useState('');
  const [photos, setPhotos] = useState<MaintenanceFileInput[]>([]);
  const [suggestion, setSuggestion] = useState<TriageResult | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (leaseUnits.length > 0 && !unitId) {
    setUnitId(leaseUnits[0].unitId);
  }

  useEffect(() => {
    const combinedLen = (title + description).trim().length;
    if (!currentUser || (combinedLen < 20 && photos.length === 0)) {
      if (!title.trim() && !description.trim() && photos.length === 0) {
        setSuggestion(null);
      }
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await maintenanceService.suggestTriage(currentUser, {
          title,
          description,
          photos: photos.slice(0, 3).map((p) => p.dataUrl),
          language,
        });
        setSuggestion(res);
      } catch {
        // Ignore transient errors
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [currentUser, title, description, photos, language]);

  const recentDuplicates = useMemo(() => {
    if (!currentUser || location !== 'inside unit' || !unitId) return [];
    return maintenanceService.findRecentDuplicates(currentUser, unitId, category);
  }, [currentUser, location, unitId, category, dataVersion]);

  if (!currentUser || currentUser.role !== 'TENANT' || !tenantData) {
    return (
      <div className="max-w-xl mx-auto py-12 text-center space-y-3">
        <h1 className="text-xl font-display font-bold">Tenant Access Required</h1>
        <Link to="/portal" className="inline-block px-4 py-2 text-sm rounded-lg brand-bg">
          Return to Portal
        </Link>
      </div>
    );
  }

  if (leaseUnits.length === 0) {
    return (
      <div className="max-w-xl mx-auto py-12 text-center space-y-3">
        <h1 className="text-xl font-display font-bold">No Active Lease Found</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          You must have an active or expiring lease to submit a maintenance request.
        </p>
        <Link to="/portal" className="inline-block px-4 py-2 text-sm rounded-lg brand-bg">
          Back to Portal
        </Link>
      </div>
    );
  }

  const selectedLeaseUnit =
    leaseUnits.find((u) => u.unitId === unitId) ?? leaseUnits[0];

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    if (photos.length + files.length > 5) {
      addToast({
        title: 'Maximum 5 photos allowed',
        variant: 'error',
      });
      return;
    }

    try {
      const processed: MaintenanceFileInput[] = [];
      for (const file of files) {
        processed.push(await compressMaintenancePhoto(file));
      }
      setPhotos((prev) => [...prev, ...processed]);
    } catch (err) {
      addToast({
        title: 'Photo upload failed',
        description: err instanceof Error ? err.message : 'Unable to compress image.',
        variant: 'error',
      });
    }
  };

  const toggleSlot = (slot: string) => {
    setPreferredTimeSlots((prev) =>
      prev.includes(slot) ? prev.filter((s) => s !== slot) : [...prev, slot]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const created = await maintenanceService.createTicket(currentUser, {
        buildingId: selectedLeaseUnit.buildingId,
        unitId: location === 'inside unit' ? selectedLeaseUnit.unitId : undefined,
        location,
        title,
        description,
        category,
        urgency,
        preferredTimeSlots,
        permissionToEnter,
        accessInstructions,
        photos,
      });
      bumpDataVersion();
      addToast({
        title: `Request ${created.number} submitted`,
        variant: 'success',
      });
      navigate(`/portal/requests/${created.id}`);
    } catch (err) {
      addToast({
        title: 'Unable to submit request',
        description: err instanceof Error ? err.message : 'Check required fields.',
        variant: 'error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <Link
          to="/portal"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white"
        >
          <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
          Back to Tenant Portal
        </Link>
        <h1 className="text-2xl font-display font-bold tracking-tight mt-2 flex items-center gap-2">
          <Wrench className="w-6 h-6 brand-text" />
          Report a Maintenance Issue
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
          Submit photos and access preferences so our maintenance team can dispatch quickly.
        </p>
      </div>

      {/* Emergency Safety Risk Alert */}
      {suggestion?.safetyRisk && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-300 dark:border-red-800 text-red-900 dark:text-red-100 space-y-2">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div className="space-y-1 text-sm">
              <p className="font-bold">Potential Safety Hazard Detected</p>
              {suggestion.safetyReason && (
                <p className="text-xs font-medium">{suggestion.safetyReason}</p>
              )}
              <p className="text-xs leading-relaxed">
                If you smell gas, see sparks/smoke, or face active flooding, evacuate to safety and
                call 24/7 Emergency Dispatch immediately at{' '}
                <a href={`tel:${tenantData.emergencyPhone}`} className="underline font-bold">
                  <PhoneCall className="w-3.5 h-3.5 inline me-1" />
                  <bdi dir="ltr">{tenantData.emergencyPhone}</bdi>
                </a>
                .
              </p>
            </div>
          </div>
          {urgency !== 'EMERGENCY' && (
            <button
              type="button"
              onClick={() => {
                setUrgency('EMERGENCY');
                setCategory(suggestion.suggestedCategory);
              }}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700"
            >
              Set Urgency = EMERGENCY
            </button>
          )}
        </div>
      )}

      {/* Duplicate 7-day Warning */}
      {recentDuplicates.length > 0 && (
        <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">
              Similar open {category.toLowerCase()} request found in the last 7 days:
            </p>
            <ul className="mt-1 space-y-0.5">
              {recentDuplicates.map((d) => (
                <li key={d.id}>
                  <Link to={`/portal/requests/${d.id}`} className="underline font-medium">
                    {d.number}: {d.title} ({d.status})
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="ri-unit" className="block text-xs font-medium mb-1">
              Property &amp; Unit *
            </label>
            <select
              id="ri-unit"
              value={unitId}
              onChange={(e) => setUnitId(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {leaseUnits.map((lu) => (
                <option key={lu.unitId} value={lu.unitId}>
                  {lu.buildingName} · Unit {lu.unitNumber}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ri-loc" className="block text-xs font-medium mb-1">
              Issue Location *
            </label>
            <select
              id="ri-loc"
              value={location}
              onChange={(e) => setLocation(e.target.value as TicketLocation)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="inside unit">Inside my unit</option>
              <option value="common area">Building common area</option>
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="ri-title" className="block text-xs font-medium mb-1">
            Short Summary *
          </label>
          <input
            id="ri-title"
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Water dripping under kitchen sink"
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        <div>
          <label htmlFor="ri-desc" className="block text-xs font-medium mb-1">
            Detailed Description *
          </label>
          <textarea
            id="ri-desc"
            rows={4}
            required
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Explain what happened, when it started, and any visible leaks or hazards..."
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        {suggestion && (
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <Sparkles className="w-4 h-4 brand-text shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold">
                      Suggested: {suggestion.suggestedCategory} · {suggestion.suggestedUrgency} · Trade:{' '}
                      {suggestion.suggestedTrade}
                    </p>
                    {suggestion.source === 'RULES' ? (
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 text-[10px] font-semibold">
                        AI offline, using rules
                      </span>
                    ) : (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-200 text-[10px] font-semibold">
                        Gemini AI ({Math.round(suggestion.confidence * 100)}%)
                      </span>
                    )}
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">{suggestion.summary}</p>
                  {suggestion.reasoning && (
                    <p className="text-slate-500 dark:text-slate-400">
                      <strong>Why?</strong> {suggestion.reasoning}
                    </p>
                  )}
                  {suggestion.clarifyingQuestion && (
                    <p className="text-amber-700 dark:text-amber-300 font-medium">
                      Tip: {suggestion.clarifyingQuestion}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCategory(suggestion.suggestedCategory);
                  setUrgency(suggestion.suggestedUrgency);
                }}
                className="px-2.5 py-1 font-semibold rounded border border-slate-300 dark:border-slate-600 hover:bg-white dark:hover:bg-slate-900 shrink-0"
              >
                Use Suggestion
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="ri-cat" className="block text-xs font-medium mb-1">
              Category *
            </label>
            <select
              id="ri-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value as TicketCategory)}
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
            <label htmlFor="ri-urg" className="block text-xs font-medium mb-1">
              Urgency *
            </label>
            <select
              id="ri-urg"
              value={urgency}
              onChange={(e) => setUrgency(e.target.value as TicketUrgency)}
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

        <div className="space-y-2">
          <p className="text-xs font-medium">Preferred Technician Time Slots</p>
          <div className="flex flex-wrap gap-2">
            {TIME_SLOTS.map((slot) => (
              <button
                key={slot}
                type="button"
                onClick={() => toggleSlot(slot)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border ${
                  preferredTimeSlots.includes(slot)
                    ? 'brand-soft-bg brand-text brand-border'
                    : 'border-slate-300 dark:border-slate-700'
                }`}
              >
                {slot}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={permissionToEnter}
              onChange={(e) => setPermissionToEnter(e.target.checked)}
              className="rounded border-slate-300"
            />
            Technician has permission to enter with building security if I am not home
          </label>
          <div>
            <label htmlFor="ri-access" className="block text-xs font-medium mb-1">
              Access Instructions (Optional)
            </label>
            <input
              id="ri-access"
              type="text"
              value={accessInstructions}
              onChange={(e) => setAccessInstructions(e.target.value)}
              placeholder="e.g. Call 30 mins ahead; spare key with lobby concierge"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium mb-1">
            Photos ({photos.length}/5 · max 5 MB each, auto-compressed)
          </label>
          <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-dashed border-slate-300 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
            <Upload className="w-3.5 h-3.5" />
            Upload Photos
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              onChange={(e) => void handlePhotoSelect(e)}
              className="hidden"
            />
          </label>
          {photos.length > 0 && (
            <div className="flex flex-wrap gap-2.5 mt-3">
              {photos.map((p, idx) => (
                <div
                  key={`${p.name}-${idx}`}
                  className="relative w-20 h-20 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700"
                >
                  <img src={p.dataUrl} alt={p.name} className="w-full h-full object-cover" />
                  <button
                    type="button"
                    onClick={() => setPhotos((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label={`Remove ${p.name}`}
                    className="absolute top-1 end-1 bg-slate-900/80 text-white rounded p-0.5"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
          <Link
            to="/portal"
            className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 text-sm font-semibold rounded-lg brand-bg disabled:opacity-50"
          >
            {submitting ? 'Submitting...' : 'Submit Maintenance Request'}
          </button>
        </div>
      </form>
    </div>
  );
}
