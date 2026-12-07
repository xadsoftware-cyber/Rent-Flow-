import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  BookOpen,
  CheckCircle2,
  Download,
  Lock,
  Printer,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { StatementStatusBadge } from '@/src/components/StatusBadge';
import type { LedgerEntry, StatementLine } from '@/src/domain/types';
import { useT } from '@/src/i18n/translations';
import { downloadCsv } from '@/src/lib/csv';
import { AuthorizationError } from '@/src/lib/errors';
import { formatMoney } from '@/src/lib/money';
import { ForbiddenPage } from '@/src/pages/ForbiddenPage';
import { narrativeService } from '@/src/services/narrativeService';
import { can } from '@/src/services/permissionService';
import { statementService } from '@/src/services/statementService';
import { useAppStore } from '@/src/store/useAppStore';

export function StatementDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const { t, language } = useT();
  const currentUser = useAppStore((s) => s.currentUser);
  const useArabicIndicDigits = useAppStore((s) => s.useArabicIndicDigits);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [voidModalOpen, setVoidModalOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [drawerLine, setDrawerLine] = useState<StatementLine | null>(null);
  const [drawerEntries, setDrawerEntries] = useState<LedgerEntry[]>([]);
  const [narrativeDraft, setNarrativeDraft] = useState('');
  const [narrativeBusy, setNarrativeBusy] = useState(false);

  const lookup = useMemo(() => {
    if (!currentUser) return { detail: null, forbidden: false };
    try {
      return { detail: statementService.getStatementDetail(currentUser, id), forbidden: false };
    } catch (err) {
      if (err instanceof AuthorizationError) {
        return { detail: null, forbidden: true, reason: err.message };
      }
      return { detail: null, forbidden: false };
    }
  }, [currentUser, id, dataVersion]);

  useEffect(() => {
    setNarrativeDraft(lookup.detail?.statement.narrative ?? '');
  }, [lookup.detail?.statement.id, lookup.detail?.statement.narrative]);

  if (!currentUser) return null;
  if (lookup.forbidden) return <ForbiddenPage reason={lookup.reason} />;

  if (!lookup.detail) {
    return (
      <div className="py-12 text-center space-y-3">
        <h1 className="text-xl font-display font-bold">Owner Statement Not Found</h1>
        <Link
          to={currentUser.role === 'OWNER' ? '/portal' : '/statements'}
          className="inline-flex px-4 py-2 text-sm font-medium rounded-lg brand-bg"
        >
          Back
        </Link>
      </div>
    );
  }

  const { statement, owner, organization, liveLedgerBalanceAtPeriodEndMinor, liveReconciled, reconciliationDiffMinor } =
    lookup.detail;
  const currency = organization.currency;
  const locale = organization.locale;
  const canManage = can(currentUser, 'update', 'statement');
  const backPath = currentUser.role === 'OWNER' ? '/portal' : '/statements';

  const openLineDrilldown = (line: StatementLine) => {
    try {
      const entries = statementService.getLineLedgerEntries(currentUser, statement.id, line.id);
      setDrawerLine(line);
      setDrawerEntries(entries);
    } catch (err) {
      addToast({
        title: 'Cannot load ledger entries',
        description: err instanceof Error ? err.message : 'Unable to inspect ledger entries.',
        variant: 'error',
      });
    }
  };

  const handleFinalize = () => {
    try {
      const finalized = statementService.finalizeStatement(currentUser, statement.id);
      bumpDataVersion();
      addToast({
        title: 'Statement finalized & snapshot locked',
        description: `SHA-256: ${finalized.snapshotHash?.slice(0, 16)}...`,
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Finalization failed',
        description: err instanceof Error ? err.message : 'Cannot finalize statement.',
        variant: 'error',
      });
    }
  };

  const handleRegenerateDraft = () => {
    try {
      statementService.generateDraftStatement(currentUser, statement.ownerId, statement.periodMonth);
      bumpDataVersion();
      addToast({ title: 'Draft statement refreshed from General Ledger', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Refresh failed',
        description: err instanceof Error ? err.message : 'Cannot regenerate draft.',
        variant: 'error',
      });
    }
  };

  const handleVoidAndRegenerate = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = statementService.voidAndRegenerateStatement(currentUser, statement.id, voidReason);
      setVoidModalOpen(false);
      bumpDataVersion();
      addToast({
        title: `Statement v${statement.version} voided`,
        description: `New draft v${res.regenerated.version} generated.`,
        variant: 'info',
      });
      navigate(`/statements/${res.regenerated.id}`);
    } catch (err) {
      addToast({
        title: 'Void & regenerate blocked',
        description: err instanceof Error ? err.message : 'Check period status and void reason.',
        variant: 'error',
      });
    }
  };

  const handleExportCsv = () => {
    try {
      const csv = statementService.exportStatementCsv(currentUser, statement.id);
      downloadCsv(
        `owner-statement-${owner.fullName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${statement.periodMonth}-v${statement.version}.csv`,
        csv
      );
    } catch (err) {
      addToast({
        title: 'Export failed',
        description: err instanceof Error ? err.message : 'Could not export CSV.',
        variant: 'error',
      });
    }
  };

  const handleGenerateNarrative = async () => {
    setNarrativeBusy(true);
    try {
      const updated = await narrativeService.generateNarrative(currentUser, statement.id, {
        language,
      });
      setNarrativeDraft(updated.narrative ?? '');
      bumpDataVersion();
      addToast({
        title:
          updated.narrativeGeneratedBy === 'AI'
            ? 'AI monthly summary generated'
            : 'Monthly summary generated using deterministic template',
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Summary generation failed',
        description: err instanceof Error ? err.message : 'Unable to generate summary.',
        variant: 'error',
      });
    } finally {
      setNarrativeBusy(false);
    }
  };

  const handleSaveNarrative = () => {
    try {
      narrativeService.updateDraftNarrative(currentUser, statement.id, narrativeDraft);
      bumpDataVersion();
      addToast({ title: 'Statement summary saved', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Cannot edit finalized statement.',
        variant: 'error',
      });
    }
  };

  const [periodYearNum, periodMonthNum] = statement.periodMonth.split('-').map(Number);
  const periodDays = new Date(Date.UTC(periodYearNum, periodMonthNum, 0)).getUTCDate();
  const periodStart = `${statement.periodMonth}-01`;
  const periodEnd = `${statement.periodMonth}-${String(periodDays).padStart(2, '0')}`;

  const summaryCards = [
    { label: 'Opening Balance', value: statement.openingBalanceMinor, tone: '' },
    { label: 'Gross Rent Collected', value: statement.grossRentMinor, tone: 'text-emerald-700 dark:text-emerald-400' },
    { label: 'Agency Commission', value: statement.commissionMinor, tone: 'text-slate-700 dark:text-slate-300' },
    { label: 'Maintenance Deductions', value: statement.maintenanceChargesMinor, tone: 'text-amber-700 dark:text-amber-400' },
    { label: 'Deposit Deductions', value: statement.depositDeductionsMinor, tone: 'text-emerald-700 dark:text-emerald-400' },
    { label: 'Refunds & Reversals', value: statement.reversalsMinor, tone: 'text-red-600 dark:text-red-400' },
    { label: 'Owner Adjustments', value: statement.adjustmentsMinor, tone: '' },
    {
      label: 'Closing Balance',
      value: statement.closingBalanceMinor,
      tone:
        statement.closingBalanceMinor < 0
          ? 'text-red-600 dark:text-red-400'
          : 'text-slate-900 dark:text-slate-100',
    },
  ];

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Top Action Bar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            to={backPath}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
            {currentUser.role === 'OWNER' ? 'Owner Portal' : 'Owner Statements'}
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-display font-bold tracking-tight">
              {owner.fullName} · {statement.periodMonth}
            </h1>
            <span className="text-xs font-mono text-slate-500">v{statement.version}</span>
            <StatementStatusBadge status={statement.status} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Printer className="w-3.5 h-3.5" />
            Print Statement
          </button>
          {canManage && statement.status === 'DRAFT' && (
            <>
              <button
                type="button"
                onClick={handleRegenerateDraft}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh from Ledger
              </button>
              <button
                type="button"
                onClick={handleFinalize}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg brand-bg"
              >
                <Lock className="w-3.5 h-3.5" />
                Finalize Snapshot
              </button>
            </>
          )}
          {canManage && statement.status === 'FINAL' && (
            <>
              <button
                type="button"
                onClick={() => {
                  setVoidReason('');
                  setVoidModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 bg-white dark:bg-slate-900"
              >
                <Ban className="w-3.5 h-3.5" />
                Void &amp; Regenerate
              </button>
              {can(currentUser, 'create', 'payout') && statement.closingBalanceMinor > 0 && (
                <Link
                  to={`/payouts?ownerId=${owner.id}&statementId=${statement.id}`}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  Pay Owner
                </Link>
              )}
            </>
          )}
        </div>
      </div>

      {/* Ledger Reconciliation Proof Banner */}
      {statement.status !== 'VOID' &&
        (liveReconciled ? (
          <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-sm text-emerald-900 dark:text-emerald-200">
              <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <div>
                <p className="font-semibold">Reconciled with General Ledger</p>
                <p className="text-xs text-emerald-800 dark:text-emerald-300 tabular-nums">
                  Statement Closing Balance ({formatMoney(statement.closingBalanceMinor, currency, locale)}) matches Owner Payable ledger as of {periodEnd} ({formatMoney(liveLedgerBalanceAtPeriodEndMinor, currency, locale)}).
                </p>
              </div>
            </div>
            {statement.snapshotHash && (
              <div className="text-end">
                <p className="text-[11px] uppercase tracking-wide text-emerald-700 dark:text-emerald-400 font-semibold">
                  SHA-256 Snapshot
                </p>
                <p className="text-xs font-mono text-emerald-900 dark:text-emerald-200">
                  <bdi dir="ltr">{statement.snapshotHash.slice(0, 20)}...</bdi>
                </p>
              </div>
            )}
          </div>
        ) : (
          <div className="bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 rounded-xl p-4 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <div className="text-sm text-red-900 dark:text-red-200">
              <p className="font-bold">DISCREPANCY DETECTED — LEDGER MISMATCH</p>
              <p className="text-xs mt-0.5 tabular-nums">
                Statement closing ({formatMoney(statement.closingBalanceMinor, currency, locale)}) differs from live Owner Payable ({formatMoney(liveLedgerBalanceAtPeriodEndMinor, currency, locale)}) by {formatMoney(reconciliationDiffMinor, currency, locale)}. Void and regenerate or run Integrity Check.
              </p>
            </div>
          </div>
        ))}

      {statement.status === 'VOID' && (
        <div className="bg-slate-100 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-700 rounded-xl p-4 text-sm">
          <p className="font-semibold">This statement version is VOID</p>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
            Reason: {statement.voidReason || 'Superseded'}
          </p>
        </div>
      )}

      {/* Printable Statement Sheet */}
      <div className="print-sheet space-y-6">
        {/* Print Statement Header */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div className="flex items-center gap-3">
              {organization.logo ? (
                <img
                  src={organization.logo}
                  alt={organization.name}
                  className="w-11 h-11 rounded-lg object-cover border border-slate-200 dark:border-slate-700"
                />
              ) : (
                <div className="w-11 h-11 rounded-lg brand-bg flex items-center justify-center font-display font-bold">
                  RF
                </div>
              )}
              <div>
                <h2 className="text-lg font-display font-bold">{organization.name}</h2>
                <p className="text-xs text-slate-500">Owner Financial Statement · {periodStart} → {periodEnd}</p>
              </div>
            </div>

            <div className="text-end text-xs space-y-0.5 tabular-nums">
              <p className="font-semibold text-sm">
                {owner.fullName}
              </p>
              <p className="text-slate-500">
                {owner.bankName} · <bdi dir="ltr" className="font-mono">{owner.ibanOrAccount}</bdi>
              </p>
              <p className="text-slate-500">
                Statement v{statement.version} · Status: <strong>{statement.status}</strong>
              </p>
            </div>
          </div>

          {/* 8 Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {summaryCards.map((c) => (
              <div
                key={c.label}
                className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800"
              >
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{c.label}</p>
                <p className={`text-base font-display font-bold tabular-nums mt-1 ${c.tone}`}>
                  {formatMoney(c.value, currency, locale, useArabicIndicDigits)}
                </p>
              </div>
            ))}
          </div>

          {statement.payoutsMinor !== 0 && (
            <p className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              Owner payouts settled during period: <strong>{formatMoney(Math.abs(statement.payoutsMinor), currency, locale)}</strong>
            </p>
          )}
        </section>

        {/* Per-Unit Breakdown */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-display font-semibold">Per-Unit Breakdown</h2>
          {statement.perUnitSummary.length === 0 ? (
            <p className="text-sm text-slate-500">No unit ownership activity during this period.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-2 pe-4">Unit</th>
                    <th className="py-2 pe-4 text-end">Share %</th>
                    <th className="py-2 pe-4 text-end">Occupancy</th>
                    <th className="py-2 pe-4">Tenant</th>
                    <th className="py-2 pe-4 text-end">Gross Rent</th>
                    <th className="py-2 pe-4 text-end">Commission</th>
                    <th className="py-2 pe-4 text-end">Maint.</th>
                    <th className="py-2 text-end">Net Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {statement.perUnitSummary.map((u) => (
                    <tr key={u.unitId}>
                      <td className="py-2.5 pe-4 font-medium">
                        {u.buildingName} · Unit <bdi dir="ltr">{u.unitNumber}</bdi>
                      </td>
                      <td className="py-2.5 pe-4 text-end tabular-nums text-xs">{u.sharePercent}%</td>
                      <td className="py-2.5 pe-4 text-end tabular-nums text-xs">
                        {u.occupancyDays}/{periodDays}d
                      </td>
                      <td className="py-2.5 pe-4 text-xs">{u.tenantNameMasked || 'Vacant'}</td>
                      <td className="py-2.5 pe-4 text-end tabular-nums text-xs">
                        {formatMoney(u.grossRentMinor, currency, locale, useArabicIndicDigits)}
                      </td>
                      <td className="py-2.5 pe-4 text-end tabular-nums text-xs">
                        -{formatMoney(u.commissionMinor, currency, locale, useArabicIndicDigits)}
                      </td>
                      <td className="py-2.5 pe-4 text-end tabular-nums text-xs">
                        -{formatMoney(u.maintenanceMinor, currency, locale, useArabicIndicDigits)}
                      </td>
                      <td className="py-2.5 text-end font-semibold tabular-nums">
                        {formatMoney(u.netMinor, currency, locale, useArabicIndicDigits)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Chronological Ledger-Backed Statement Lines */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-display font-semibold">
                Statement Activity Lines ({statement.lines.length})
              </h2>
              <p className="text-xs text-slate-500">
                Click any line to inspect underlying double-entry ledger postings.
              </p>
            </div>
          </div>

          {statement.lines.length === 0 ? (
            <p className="text-sm text-slate-500 py-4 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              No OWNER_PAYABLE ledger movements recorded in {statement.periodMonth}. Opening balance carried forward.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-2 pe-4">Date</th>
                    <th className="py-2 pe-4">Type</th>
                    <th className="py-2 pe-4">Unit</th>
                    <th className="py-2 pe-4">Description</th>
                    <th className="py-2 pe-4 text-end">Amount</th>
                    <th className="no-print py-2 text-end">Ledger</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {statement.lines.map((line) => (
                    <tr
                      key={line.id}
                      onClick={() => openLineDrilldown(line)}
                      className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <td className="py-2.5 pe-4 text-xs tabular-nums whitespace-nowrap">
                        <div>
                          <bdi dir="ltr">{line.date}</bdi>
                        </div>
                        {line.originalDate && (
                          <div className="text-[11px] text-amber-700 dark:text-amber-400">
                            Orig: <bdi dir="ltr">{line.originalDate}</bdi>
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pe-4 font-mono text-[11px]">{line.type}</td>
                      <td className="py-2.5 pe-4 text-xs">{line.unitNumber ?? '-'}</td>
                      <td className="py-2.5 pe-4 text-xs">{line.description}</td>
                      <td
                        className={`py-2.5 pe-4 text-end font-semibold tabular-nums ${
                          line.amountMinor < 0
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {line.amountMinor >= 0 ? '+' : ''}
                        {formatMoney(line.amountMinor, currency, locale, useArabicIndicDigits)}
                      </td>
                      <td className="no-print py-2.5 text-end">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openLineDrilldown(line);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium brand-text hover:underline"
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                          {line.ledgerEntryIds.length}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Step 6 Owner Monthly Narrative */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-display font-semibold flex items-center gap-2">
                <Sparkles className="w-4 h-4 brand-text" />
                {t('narrative.title', 'Owner Monthly Summary')}
              </h2>
              {statement.narrativeGeneratedBy === 'TEMPLATE' && (
                <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200 text-[11px] font-semibold">
                  {t('ai.offlineRulesBadge', 'AI offline, using rules')}
                </span>
              )}
              {statement.narrativeGeneratedBy === 'AI' && (
                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 text-[11px] font-semibold">
                  Gemini AI
                </span>
              )}
            </div>

            {canManage && statement.status === 'DRAFT' && (
              <div className="no-print flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={narrativeBusy}
                  onClick={() => void handleGenerateNarrative()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5 brand-text" />
                  {narrativeBusy ? 'Generating...' : t('narrative.generate', 'Generate Summary')}
                </button>
                <button
                  type="button"
                  onClick={handleSaveNarrative}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg brand-bg"
                >
                  <Save className="w-3.5 h-3.5" />
                  {t('narrative.save', 'Save Narrative')}
                </button>
              </div>
            )}
          </div>

          {canManage && statement.status === 'DRAFT' ? (
            <textarea
              rows={5}
              value={narrativeDraft}
              onChange={(e) => setNarrativeDraft(e.target.value)}
              placeholder={t(
                'narrative.emptyDraft',
                'Generate an automated monthly summary or write notes before finalizing this draft statement.'
              )}
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 leading-relaxed"
            />
          ) : statement.narrative ? (
            <p className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-line leading-relaxed">
              {statement.narrative}
            </p>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No narrative summary attached to this statement.
            </p>
          )}

          {statement.narrativeGeneratedBy === 'AI' && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {t(
                'narrative.disclaimer',
                'Prepared with AI assistance — verify figures against statement lines.'
              )}
            </p>
          )}
          {statement.status !== 'DRAFT' && statement.narrative && (
            <p className="text-[11px] text-slate-400">
              {t(
                'narrative.lockedHint',
                'Finalized statements lock the narrative inside the SHA-256 snapshot.'
              )}
            </p>
          )}
        </section>
      </div>

      {/* Ledger Drill-Down Drawer */}
      {drawerLine && (
        <div
          className="no-print fixed inset-0 z-50 flex justify-end bg-slate-950/60"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerLine(null);
          }}
        >
          <div className="w-full max-w-xl bg-white dark:bg-slate-900 h-full border-s border-slate-200 dark:border-slate-800 p-6 overflow-y-auto space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-display font-bold">Ledger Entry Drill-Down</h2>
                <p className="text-xs text-slate-500 mt-0.5">{drawerLine.description}</p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerLine(null)}
                aria-label="Close drill-down"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 text-xs space-y-1 tabular-nums">
              <p>
                <strong>Line Type:</strong> {drawerLine.type}
              </p>
              <p>
                <strong>Reference:</strong> {drawerLine.referenceType} ·{' '}
                <span className="font-mono">{drawerLine.referenceId}</span>
              </p>
              <p>
                <strong>Net Statement Effect:</strong>{' '}
                {formatMoney(drawerLine.amountMinor, currency, locale)}
              </p>
            </div>

            <div className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Linked Ledger Entries ({drawerEntries.length})
              </h3>
              {drawerEntries.map((e) => (
                <div
                  key={e.id}
                  className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold">{e.account}</span>
                    <span className="tabular-nums text-slate-500">{e.date}</span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">{e.memo}</p>
                  <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-800 tabular-nums">
                    <span>Tx: <span className="font-mono">{e.transactionId}</span></span>
                    <span className="font-semibold">
                      {e.debitMinor > 0
                        ? `Debit ${formatMoney(e.debitMinor, currency, locale)}`
                        : `Credit ${formatMoney(e.creditMinor, currency, locale)}`}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Void & Regenerate Modal */}
      {voidModalOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleVoidAndRegenerate}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">Void &amp; Regenerate Statement</h2>
              <button
                type="button"
                onClick={() => setVoidModalOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Voiding marks v{statement.version} as VOID (retained for audit) and creates a new DRAFT v{statement.version + 1} recomputed from the General Ledger. Only permitted while period {statement.periodMonth} is OPEN.
            </p>
            <div>
              <label htmlFor="void-reason" className="block text-xs font-medium mb-1">
                Void Reason *
              </label>
              <textarea
                id="void-reason"
                rows={3}
                required
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="Explain why this statement version is being superseded..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setVoidModalOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700"
              >
                Void &amp; Regenerate
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
