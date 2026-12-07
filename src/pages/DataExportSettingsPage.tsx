import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Upload,
} from 'lucide-react';
import { downloadTextFile } from '@/src/lib/csv';
import { todayIsoDate } from '@/src/lib/date';
import {
  exportService,
  type OrganizationImportPreview,
} from '@/src/services/exportService';
import { useAppStore } from '@/src/store/useAppStore';

export function DataExportSettingsPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [rawJson, setRawJson] = useState('');
  const [preview, setPreview] = useState<OrganizationImportPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const emptyStatus = useMemo(() => {
    if (!currentUser) return null;
    return exportService.getTargetEmptyStatus(currentUser.organizationId);
  }, [currentUser, dataVersion]);

  if (!currentUser || !currentOrganization) return null;

  const handleExportJson = () => {
    try {
      const payload = exportService.exportOrganizationJson(currentUser);
      const slug = currentOrganization.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      downloadTextFile(
        `rentflow-backup-${slug}-${todayIsoDate()}.json`,
        JSON.stringify(payload, null, 2),
        'application/json;charset=utf-8;'
      );
      bumpDataVersion();
      addToast({
        title: 'Organization JSON backup exported',
        description: 'Password hashes omitted for security.',
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Export failed',
        description: err instanceof Error ? err.message : 'Unable to export JSON.',
        variant: 'error',
      });
    }
  };

  const runPreview = (jsonText: string) => {
    setRawJson(jsonText);
    setPreviewError(null);
    if (!jsonText.trim()) {
      setPreview(null);
      return;
    }
    try {
      const p = exportService.previewOrganizationImport(currentUser, jsonText);
      setPreview(p);
    } catch (err) {
      setPreview(null);
      setPreviewError(err instanceof Error ? err.message : 'Invalid backup JSON.');
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    runPreview(text);
  };

  const handleConfirmImport = () => {
    try {
      const res = exportService.importIntoEmptyOrganization(currentUser, rawJson);
      bumpDataVersion();
      setRawJson('');
      setPreview(null);
      addToast({
        title: `Imported data from ${res.sourceOrgName}`,
        description: `${res.counts.buildings} buildings, ${res.counts.units} units, ${res.counts.ledgerEntries} ledger entries restored.`,
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Import blocked',
        description: err instanceof Error ? err.message : 'Target organization must be empty.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold tracking-tight">Data Backup &amp; Portability</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
          Export your entire organization dataset as versioned JSON (excluding password hashes) or restore into a clean empty organization.
        </p>
      </div>

      {/* Export Card */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 max-w-xl">
          <h2 className="text-base font-display font-semibold flex items-center gap-2">
            <Database className="w-4 h-4 brand-text" />
            Export Full Organization JSON
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Includes buildings, units, leases, people, maintenance work orders, invoices, payments, ledger entries, owner statements, payouts, settlements, and audit logs for <strong>{currentOrganization.name}</strong>. User <code className="font-mono">passwordHash</code> fields are stripped.
          </p>
        </div>

        <button
          type="button"
          onClick={handleExportJson}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg brand-bg shrink-0"
        >
          <Download className="w-4 h-4" />
          Download JSON Backup
        </button>
      </section>

      {/* Import into Empty Organization Card */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-display font-semibold flex items-center gap-2">
              <Upload className="w-4 h-4 brand-text" />
              Import Into Empty Organization
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Imports are strictly allowed only when the target organization has zero buildings, units, leases, invoices, and ledger entries.
            </p>
          </div>

          {emptyStatus && (
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border ${
                emptyStatus.empty
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                  : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800'
              }`}
            >
              {emptyStatus.empty ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Target Organization Empty (Ready)
                </>
              ) : (
                <>
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Target Has Existing Data ({emptyStatus.existingCounts.buildings} bldgs, {emptyStatus.existingCounts.ledgerEntries} ledger)
                </>
              )}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
            <Upload className="w-3.5 h-3.5" />
            Select JSON Backup File
            <input
              type="file"
              accept="application/json,.json"
              onChange={(e) => void handleFileUpload(e)}
              className="sr-only"
            />
          </label>
        </div>

        <div>
          <label htmlFor="imp-json" className="block text-xs font-medium mb-1">
            Or Paste Export JSON Payload
          </label>
          <textarea
            id="imp-json"
            rows={5}
            value={rawJson}
            onChange={(e) => runPreview(e.target.value)}
            placeholder='{"schemaVersion": "rentflow-org-export-v5", ...}'
            className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        {previewError && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
            {previewError}
          </div>
        )}

        {preview && (
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold">
                Dry-Run Preview: {preview.sourceOrgName} ({preview.sourceCurrency})
              </p>
              <span className="text-xs font-mono text-slate-500">
                Exported {new Date(preview.exportedAt).toLocaleString()}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
              {Object.entries(preview.counts).map(([k, count]) => (
                <div key={k} className="px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex justify-between">
                  <span className="text-slate-500">{k}</span>
                  <strong>{count}</strong>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between pt-2">
              {!preview.targetOrgEmpty && (
                <p className="text-xs text-red-600 dark:text-red-400 font-medium">
                  Cannot import into a non-empty organization. Provision an empty organization via Platform Admin first.
                </p>
              )}
              <button
                type="button"
                disabled={!preview.targetOrgEmpty}
                onClick={handleConfirmImport}
                className="ml-auto px-4 py-2 text-xs font-semibold rounded-lg brand-bg disabled:opacity-40"
              >
                Confirm Atomic Import
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
