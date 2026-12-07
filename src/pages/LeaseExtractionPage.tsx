import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileText,
  Sparkles,
  Upload,
  UserPlus,
  Wand2,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useT } from '@/src/i18n/translations';
import type { ExtractedLeaseField, ExtractionJob, LeaseFrequency } from '@/src/domain/types';
import { extractionService, MAX_EXTRACTION_FILE_BYTES } from '@/src/services/extractionService';
import { useAppStore } from '@/src/store/useAppStore';

const FIELD_LABELS: Array<{ key: string; label: string; type?: 'text' | 'number' | 'date' }> = [
  { key: 'tenantFullName', label: 'Tenant Full Name' },
  { key: 'tenantEmail', label: 'Tenant Email' },
  { key: 'tenantPhone', label: 'Tenant Phone' },
  { key: 'tenantNationalId', label: 'National ID / Emirates ID' },
  { key: 'unitReference', label: 'Unit Reference' },
  { key: 'buildingName', label: 'Building Name' },
  { key: 'startDate', label: 'Start Date', type: 'date' },
  { key: 'endDate', label: 'End Date', type: 'date' },
  { key: 'monthlyRent', label: 'Monthly Rent (Major)', type: 'number' },
  { key: 'currency', label: 'Currency' },
  { key: 'billingCycle', label: 'Billing Cycle' },
  { key: 'securityDeposit', label: 'Security Deposit (Major)', type: 'number' },
  { key: 'noticeDays', label: 'Notice Days', type: 'number' },
  { key: 'autoRenew', label: 'Auto-Renew' },
  { key: 'paymentTermsText', label: 'Payment Terms' },
  { key: 'specialClauses', label: 'Special Clauses' },
];

function confidenceBadge(confidence: number): { label: string; classes: string } {
  const pct = Math.round(confidence * 100);
  if (confidence >= 0.85) {
    return {
      label: `${pct}%`,
      classes: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300',
    };
  }
  if (confidence >= 0.75) {
    return {
      label: `${pct}%`,
      classes: 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300',
    };
  }
  return {
    label: `${pct}% Review`,
    classes: 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300',
  };
}

export function LeaseExtractionPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);
  const navigate = useNavigate();
  const { t } = useT();

  const jobs = useMemo(
    () => (currentUser ? extractionService.listJobs(currentUser) : []),
    [currentUser, dataVersion]
  );

  const [selectedJobId, setSelectedJobId] = useState<string | null>(jobs[0]?.id ?? null);
  const activeJob: ExtractionJob | null =
    jobs.find((j) => j.id === selectedJobId) ?? jobs[0] ?? null;

  const [processing, setProcessing] = useState(false);
  const [editedFields, setEditedFields] = useState<Record<string, ExtractedLeaseField> | null>(
    null
  );
  const [selectedUnitId, setSelectedUnitId] = useState<string>('');
  const [selectedTenantId, setSelectedTenantId] = useState<string>('');
  const [createNewTenant, setCreateNewTenant] = useState(false);
  const [newTenantName, setNewTenantName] = useState('');
  const [newTenantEmail, setNewTenantEmail] = useState('');
  const [newTenantPhone, setNewTenantPhone] = useState('');
  const [newTenantNatId, setNewTenantNatId] = useState('');
  const [verifiedKeys, setVerifiedKeys] = useState<string[]>([]);
  const [manualEdits, setManualEdits] = useState(0);

  const workingFields = editedFields ?? activeJob?.fields ?? {};

  const scopedData = useMemo(
    () =>
      currentUser
        ? extractionService.getScopedUnitsAndTenants(currentUser)
        : { units: [], buildings: [], tenants: [] },
    [currentUser, dataVersion]
  );

  const matchResult = useMemo(
    () =>
      currentUser && activeJob
        ? extractionService.matchEntitiesForJob(currentUser, workingFields)
        : null,
    [currentUser, activeJob, workingFields]
  );

  if (!currentUser) return null;

  const currency = currentOrganization?.currency ?? 'AED';

  const hydrateEditorFromJob = (job: ExtractionJob) => {
    setSelectedJobId(job.id);
    setEditedFields(job.fields);
    const match = extractionService.matchEntitiesForJob(currentUser, job.fields);
    setSelectedUnitId(job.matchedUnitId ?? match.matchedUnit?.id ?? '');
    setSelectedTenantId(job.matchedTenantId ?? match.matchedTenant?.id ?? '');
    setCreateNewTenant(!job.matchedTenantId && !match.matchedTenant);
    setNewTenantName(String(job.fields.tenantFullName?.value ?? ''));
    setNewTenantEmail(String(job.fields.tenantEmail?.value ?? ''));
    setNewTenantPhone(String(job.fields.tenantPhone?.value ?? ''));
    setNewTenantNatId(String(job.fields.tenantNationalId?.value ?? ''));
    setVerifiedKeys([]);
    setManualEdits(job.manualCorrectionCount ?? 0);
  };

  const runUploadExtraction = async (payload: {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    dataUrl: string;
    ocrOrTextHint?: string;
  }) => {
    setProcessing(true);
    try {
      const created = await extractionService.runExtraction(currentUser, payload);
      bumpDataVersion();
      hydrateEditorFromJob(created);
      addToast({
        title:
          created.source === 'AI'
            ? 'Lease extracted via Gemini'
            : 'AI offline — heuristic extraction ready for review',
        variant: created.source === 'AI' ? 'success' : 'warning',
      });
    } catch (err) {
      addToast({
        title: 'Extraction failed',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setProcessing(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_EXTRACTION_FILE_BYTES) {
      addToast({
        title: 'File exceeds 10 MB limit',
        variant: 'error',
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      void runUploadExtraction({
        fileName: file.name,
        mimeType: file.type || 'image/png',
        sizeBytes: file.size,
        dataUrl,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleSample = (lang: 'en' | 'ar', variant: 'standard' | 'ambiguous') => {
    const sample = extractionService.generateSampleLeaseDocument(lang, variant, currency);
    void runUploadExtraction({
      fileName: sample.fileName,
      mimeType: sample.mimeType,
      sizeBytes: sample.sizeBytes,
      dataUrl: sample.dataUrl,
      ocrOrTextHint: sample.textSummary,
    });
  };

  const handleFieldChange = (key: string, nextRaw: string) => {
    if (!activeJob) return;
    const prevField = workingFields[key] ?? { value: null, confidence: 0.7, sourceSnippet: 'Manual' };
    const updated = {
      ...workingFields,
      [key]: {
        ...prevField,
        value: nextRaw,
        confidence: Math.max(prevField.confidence, 0.9),
      },
    };
    const nextEdits = manualEdits + 1;
    setEditedFields(updated);
    setManualEdits(nextEdits);
    if (!verifiedKeys.includes(key)) {
      setVerifiedKeys((prev) => [...prev, key]);
    }
    extractionService.updateJobReview(currentUser, activeJob.id, {
      fields: updated,
      manualCorrectionCount: nextEdits,
    });
  };

  const handleConfirmDraft = () => {
    if (!activeJob) return;
    try {
      const rentMajor = Number(workingFields.monthlyRent?.value ?? 0);
      const depMajor = Number(workingFields.securityDeposit?.value ?? 0);
      const cycleRaw = String(workingFields.billingCycle?.value ?? 'MONTHLY').toUpperCase();
      const frequency: LeaseFrequency =
        cycleRaw === 'QUARTERLY'
          ? 'QUARTERLY'
          : cycleRaw === 'YEARLY' || cycleRaw === 'ANNUAL'
            ? 'YEARLY'
            : 'MONTHLY';
      const autoRenewVal =
        workingFields.autoRenew?.value === true ||
        String(workingFields.autoRenew?.value ?? '').toUpperCase() === 'YES' ||
        String(workingFields.autoRenew?.value ?? '').toLowerCase() === 'true';

      const res = extractionService.confirmToDraftLease(currentUser, activeJob.id, {
        unitId: selectedUnitId,
        tenantId: createNewTenant ? undefined : selectedTenantId || undefined,
        createTenantIfMissing: createNewTenant
          ? {
              fullName: newTenantName || String(workingFields.tenantFullName?.value ?? 'Extracted Tenant'),
              email: newTenantEmail || String(workingFields.tenantEmail?.value ?? 'tenant@example.ae'),
              phone: newTenantPhone || String(workingFields.tenantPhone?.value ?? '+971500000000'),
              nationalId: newTenantNatId || String(workingFields.tenantNationalId?.value ?? ''),
            }
          : undefined,
        startDate: String(workingFields.startDate?.value ?? ''),
        endDate: String(workingFields.endDate?.value ?? ''),
        rentAmountMinor: extractionService.parseMajorToMinor(rentMajor, currency),
        frequency,
        dueDay: 1,
        securityDepositMinor: extractionService.parseMajorToMinor(depMajor, currency),
        gracePeriodDays: 5,
        autoRenew: autoRenewVal,
        notes: [
          `Extracted from ${activeJob.fileName}.`,
          workingFields.paymentTermsText?.value ? `Payment: ${workingFields.paymentTermsText.value}` : '',
          workingFields.specialClauses?.value ? `Clauses: ${workingFields.specialClauses.value}` : '',
        ]
          .filter(Boolean)
          .join(' '),
        verifiedKeys,
      });

      bumpDataVersion();
      addToast({
        title: 'DRAFT lease created from document',
        description: 'Review terms and activate the lease when ready.',
        variant: 'success',
      });
      navigate(`/leases/${res.lease.id}`);
    } catch (err) {
      addToast({
        title: 'Verification incomplete',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    }
  };

  const handleOpenManualWizard = () => {
    navigate('/leases/new', {
      state: {
        extractedPrefill: {
          unitId: selectedUnitId,
          tenantId: selectedTenantId,
          startDate: String(workingFields.startDate?.value ?? ''),
          endDate: String(workingFields.endDate?.value ?? ''),
          rentMajor: String(workingFields.monthlyRent?.value ?? ''),
          depositMajor: String(workingFields.securityDeposit?.value ?? ''),
          fileName: activeJob?.fileName,
          previewDataUrl: activeJob?.previewDataUrl,
        },
      },
    });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link
            to="/leases"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
            {t('leases.backToList', 'Back to Leases')}
          </Link>
          <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
            <Sparkles className="w-6 h-6 brand-text" />
            {t('ai.leaseExtractionTitle', 'Extract Lease from Document')}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            Upload a PDF (up to 5 pages) or JPG/PNG contract. Extraction always produces a{' '}
            <strong>DRAFT</strong> lease requiring human verification.
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenManualWizard}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <Wand2 className="w-3.5 h-3.5" />
          Open Manual Wizard with File
        </button>
      </div>

      {/* Upload & Sample Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <label className="inline-flex items-center gap-2.5 px-4 py-2.5 rounded-lg brand-bg text-sm font-semibold cursor-pointer">
          <Upload className="w-4 h-4" />
          {processing ? 'Extracting...' : 'Upload PDF / JPG / PNG (max 10 MB)'}
          <input
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            onChange={handleFileChange}
            disabled={processing}
            className="sr-only"
          />
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500">Try sample contracts:</span>
          <button
            type="button"
            disabled={processing}
            onClick={() => handleSample('en', 'standard')}
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Sample EN Lease
          </button>
          <button
            type="button"
            disabled={processing}
            onClick={() => handleSample('ar', 'standard')}
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Sample AR Lease
          </button>
          <button
            type="button"
            disabled={processing}
            onClick={() => handleSample('en', 'ambiguous')}
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-200 hover:bg-amber-50 dark:hover:bg-amber-950/30"
          >
            Ambiguous Dates &amp; High Deposit
          </button>
        </div>
      </div>

      {/* Job Selector */}
      {jobs.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {jobs.slice(0, 6).map((j) => (
            <button
              key={j.id}
              type="button"
              onClick={() => hydrateEditorFromJob(j)}
              className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                activeJob?.id === j.id
                  ? 'brand-soft-bg brand-text brand-border'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {j.fileName} · {j.status}
            </button>
          ))}
        </div>
      )}

      {/* Main Split Workspace */}
      {activeJob ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Document Preview & Warnings */}
          <div className="lg:col-span-5 space-y-4">
            {activeJob.source === 'FALLBACK' && (
              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">AI offline, using rules</p>
                  <p className="mt-0.5">{activeJob.errorMessage}</p>
                </div>
              </div>
            )}

            {activeJob.warnings.length > 0 && (
              <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 space-y-1.5 text-xs text-red-900 dark:text-red-200">
                <p className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  Verification Warnings ({activeJob.warnings.length})
                </p>
                <ul className="list-disc ps-5 space-y-1">
                  {activeJob.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold flex items-center gap-1.5">
                  <FileText className="w-4 h-4 brand-text" />
                  {activeJob.fileName}
                </span>
                <span className="text-slate-500 tabular-nums">
                  {Math.round(activeJob.sizeBytes / 1024)} KB · {activeJob.source}
                </span>
              </div>
              {activeJob.previewDataUrl ? (
                <img
                  src={activeJob.previewDataUrl}
                  alt={activeJob.fileName}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 object-contain max-h-[540px] bg-white"
                />
              ) : (
                <div className="p-10 text-center text-xs text-slate-500 border border-dashed border-slate-300 dark:border-slate-700 rounded-lg">
                  Document preview unavailable for this PDF in headless mode — review extracted
                  fields on the right.
                </div>
              )}
            </div>
          </div>

          {/* Right: Matched Entities + 16 Extracted Fields */}
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
            {activeJob.status === 'CONFIRMED' && activeJob.createdLeaseId && (
              <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between gap-3 text-xs text-emerald-900 dark:text-emerald-200">
                <span className="flex items-center gap-2 font-semibold">
                  <CheckCircle2 className="w-4 h-4" />
                  Confirmed into Draft Lease
                </span>
                <Link
                  to={`/leases/${activeJob.createdLeaseId}`}
                  className="font-semibold underline"
                >
                  Open Draft Lease →
                </Link>
              </div>
            )}

            {/* Scoped Unit & Tenant Match */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <label htmlFor="ext-unit" className="block text-xs font-semibold mb-1">
                  Matched Unit *
                </label>
                <select
                  id="ext-unit"
                  disabled={activeJob.status === 'CONFIRMED'}
                  value={selectedUnitId}
                  onChange={(e) => setSelectedUnitId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">Select unit...</option>
                  {scopedData.units.map((u) => {
                    const bld = scopedData.buildings.find((b) => b.id === u.buildingId);
                    return (
                      <option key={u.id} value={u.id}>
                        {bld?.name ?? ''} — Unit {u.unitNumber} ({u.status})
                      </option>
                    );
                  })}
                </select>
                {matchResult?.unitMatchReason && (
                  <p className="text-[11px] text-emerald-600 mt-1">{matchResult.unitMatchReason}</p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="ext-tenant" className="text-xs font-semibold">
                    Matched Tenant *
                  </label>
                  <button
                    type="button"
                    disabled={activeJob.status === 'CONFIRMED'}
                    onClick={() => setCreateNewTenant((p) => !p)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium brand-text hover:underline"
                  >
                    <UserPlus className="w-3 h-3" />
                    {createNewTenant ? 'Pick Existing' : 'Create New Tenant'}
                  </button>
                </div>

                {!createNewTenant ? (
                  <>
                    <select
                      id="ext-tenant"
                      disabled={activeJob.status === 'CONFIRMED'}
                      value={selectedTenantId}
                      onChange={(e) => setSelectedTenantId(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="">Select tenant...</option>
                      {scopedData.tenants.map((ten) => (
                        <option key={ten.id} value={ten.id}>
                          {ten.fullName} ({ten.email})
                        </option>
                      ))}
                    </select>
                    {matchResult?.tenantMatchReason && (
                      <p className="text-[11px] text-emerald-600 mt-1">
                        {matchResult.tenantMatchReason}
                      </p>
                    )}
                  </>
                ) : (
                  <div className="space-y-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <input
                      type="text"
                      placeholder="Full Name"
                      value={newTenantName}
                      onChange={(e) => setNewTenantName(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <input
                      type="email"
                      placeholder="Email"
                      value={newTenantEmail}
                      onChange={(e) => setNewTenantEmail(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        placeholder="Phone"
                        value={newTenantPhone}
                        onChange={(e) => setNewTenantPhone(e.target.value)}
                        className="w-full px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                      <input
                        type="text"
                        placeholder="National ID"
                        value={newTenantNatId}
                        onChange={(e) => setNewTenantNatId(e.target.value)}
                        className="w-full px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 16 Fields Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {FIELD_LABELS.map(({ key, label, type }) => {
                const f = workingFields[key];
                const conf = f?.confidence ?? 0;
                const badge = confidenceBadge(conf);
                const isAmbiguousDate =
                  (key === 'startDate' || key === 'endDate') &&
                  activeJob.ambiguousDates.length > 0;
                const needsVerify =
                  (f?.value !== null && f?.value !== undefined && f?.value !== '' && conf < 0.75) ||
                  isAmbiguousDate;
                const isVerified = verifiedKeys.includes(key);

                return (
                  <div
                    key={key}
                    className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                      needsVerify && !isVerified
                        ? 'border-red-300 dark:border-red-800 bg-red-50/40 dark:bg-red-950/20'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor={`fld-${key}`} className="font-semibold">
                        {label}
                      </label>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${badge.classes}`}>
                        {badge.label}
                      </span>
                    </div>
                    <input
                      id={`fld-${key}`}
                      type={type ?? 'text'}
                      disabled={activeJob.status === 'CONFIRMED'}
                      value={f?.value === null || f?.value === undefined ? '' : String(f.value)}
                      onChange={(e) => handleFieldChange(key, e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {f?.sourceSnippet && (
                      <p className="text-[11px] text-slate-500 truncate" title={f.sourceSnippet}>
                        Source: <bdi dir="auto">{f.sourceSnippet}</bdi>
                      </p>
                    )}
                    {needsVerify && activeJob.status !== 'CONFIRMED' && (
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-red-700 dark:text-red-300 cursor-pointer pt-0.5">
                        <input
                          type="checkbox"
                          checked={isVerified}
                          onChange={(e) => {
                            setVerifiedKeys((prev) =>
                              e.target.checked
                                ? [...prev, key]
                                : prev.filter((k) => k !== key)
                            );
                          }}
                          className="accent-teal-600"
                        />
                        Verified
                      </label>
                    )}
                  </div>
                );
              })}
            </div>

            {activeJob.status !== 'CONFIRMED' && (
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500">
                  Creates a <strong>DRAFT</strong> lease only — never activates or issues invoices
                  automatically.
                </p>
                <button
                  type="button"
                  onClick={handleConfirmDraft}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg brand-bg"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Create Draft Lease
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-12 text-center space-y-2">
          <p className="text-sm font-semibold">No extraction job selected</p>
          <p className="text-xs text-slate-500">
            Upload a lease PDF/image or click one of the EN/AR sample contracts above.
          </p>
        </div>
      )}
    </div>
  );
}
