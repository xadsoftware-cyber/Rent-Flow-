import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Plus,
  RefreshCw,
  Scale,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { StatementStatusBadge } from '@/src/components/StatusBadge';
import type { OwnerAdjustmentType, StatementStatus } from '@/src/domain/types';
import { currentYearMonth, todayIsoDate } from '@/src/lib/date';
import { formatMoney, toMinorUnits } from '@/src/lib/money';
import { peopleService } from '@/src/services/peopleService';
import { can } from '@/src/services/permissionService';
import { statementService } from '@/src/services/statementService';
import { useAppStore } from '@/src/store/useAppStore';

export function StatementsListPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [monthFilter, setMonthFilter] = useState<string>('ALL');
  const [ownerFilter, setOwnerFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatementStatus | 'ALL'>('ALL');
  const [generateMonth, setGenerateMonth] = useState<string>(currentYearMonth());
  const [rerouteNotice, setRerouteNotice] = useState<string | null>(null);

  // Adjustment Modal
  const [adjOpen, setAdjOpen] = useState(false);
  const [adjOwnerId, setAdjOwnerId] = useState('');
  const [adjType, setAdjType] = useState<OwnerAdjustmentType>('CREDIT_OWNER');
  const [adjDate, setAdjDate] = useState(todayIsoDate());
  const [adjAmountMajor, setAdjAmountMajor] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjReference, setAdjReference] = useState('');

  const rows = useMemo(() => {
    if (!currentUser) return [];
    return statementService.listStatements(currentUser, {
      periodMonth: monthFilter,
      ownerId: ownerFilter,
      status: statusFilter,
    });
  }, [currentUser, monthFilter, ownerFilter, statusFilter, dataVersion]);

  const allStatementsForMonths = useMemo(() => {
    if (!currentUser) return [];
    return statementService.listStatements(currentUser);
  }, [currentUser, dataVersion]);

  const owners = useMemo(() => {
    if (!currentUser) return [];
    return peopleService.listOwners(currentUser).filter((o) => o.status === 'ACTIVE');
  }, [currentUser, dataVersion]);

  const monthOptions = useMemo(() => {
    const set = new Set<string>([currentYearMonth()]);
    for (const r of allStatementsForMonths) {
      set.add(r.statement.periodMonth);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [allStatementsForMonths]);

  if (!currentUser) return null;

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';
  const canCreateOrEdit = can(currentUser, 'create', 'statement');

  const handleGenerateMonth = () => {
    try {
      const created = statementService.generateStatementsForMonth(currentUser, generateMonth);
      bumpDataVersion();
      setMonthFilter(generateMonth);
      addToast({
        title: `Statements updated for ${generateMonth}`,
        description: `${created.length} owner draft statement(s) generated or refreshed from ledger.`,
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Cannot generate statements',
        description: err instanceof Error ? err.message : 'Check period status.',
        variant: 'error',
      });
    }
  };

  const handleFinalize = (statementId: string) => {
    try {
      const finalized = statementService.finalizeStatement(currentUser, statementId);
      bumpDataVersion();
      addToast({
        title: `Statement ${finalized.periodMonth} (v${finalized.version}) finalized`,
        description: `SHA-256 snapshot locked (${finalized.snapshotHash?.slice(0, 12)}...).`,
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Finalization failed',
        description: err instanceof Error ? err.message : 'Unable to finalize.',
        variant: 'error',
      });
    }
  };

  const handleRecordAdjustment = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const minor = toMinorUnits(adjAmountMajor, currency);
      const res = statementService.recordAdjustment(currentUser, {
        ownerId: adjOwnerId,
        type: adjType,
        date: adjDate,
        amountMinor: minor,
        reason: adjReason,
        reference: adjReference || undefined,
      });
      setAdjOpen(false);
      bumpDataVersion();
      if (res.rerouted) {
        const postedDate = res.ledgerEntries[0]?.date ?? res.adjustment.date;
        setRerouteNotice(
          `Requested date (${adjDate}) is in a CLOSED accounting period. The ledger entry was automatically posted to ${postedDate} (earliest OPEN period) with originalDate preserved.`
        );
      }
      addToast({
        title: 'Owner adjustment posted to ledger',
        description: res.rerouted
          ? `Posted on ${res.adjustment.date} due to closed period lock.`
          : `Adjustment ${res.adjustment.reference} recorded.`,
        variant: res.rerouted ? 'warning' : 'success',
      });
    } catch (err) {
      addToast({
        title: 'Adjustment failed',
        description: err instanceof Error ? err.message : 'Check fields.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight">Owner Statements</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            Ledger-reconciled monthly owner statements, immutable snapshots, and adjustments.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {canCreateOrEdit && (
            <>
              <button
                type="button"
                onClick={() => {
                  setAdjOwnerId(owners[0]?.id ?? '');
                  setAdjType('CREDIT_OWNER');
                  setAdjDate(todayIsoDate());
                  setAdjAmountMajor('');
                  setAdjReason('');
                  setAdjReference('');
                  setAdjOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Plus className="w-4 h-4" />
                Owner Adjustment
              </button>

              <div className="flex items-center gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-1">
                <input
                  type="month"
                  aria-label="Statement period month"
                  value={generateMonth}
                  onChange={(e) => setGenerateMonth(e.target.value)}
                  className="px-2 py-1 text-xs font-mono rounded bg-transparent tabular-nums"
                />
                <button
                  type="button"
                  onClick={handleGenerateMonth}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md brand-bg"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Generate Drafts
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {rerouteNotice && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl p-4 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{rerouteNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setRerouteNotice(null)}
            aria-label="Dismiss notice"
            className="text-amber-700 dark:text-amber-300 hover:opacity-75"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div>
          <label htmlFor="st-month-filter" className="block text-[11px] font-medium text-slate-500 mb-1">
            Period Month
          </label>
          <select
            id="st-month-filter"
            value={monthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
            className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
          >
            <option value="ALL">All Months</option>
            {monthOptions.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="st-owner-filter" className="block text-[11px] font-medium text-slate-500 mb-1">
            Owner
          </label>
          <select
            id="st-owner-filter"
            value={ownerFilter}
            onChange={(e) => setOwnerFilter(e.target.value)}
            className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="ALL">All Owners</option>
            {owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.fullName}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="st-status-filter" className="block text-[11px] font-medium text-slate-500 mb-1">
            Status
          </label>
          <select
            id="st-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatementStatus | 'ALL')}
            className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="ALL">All Statuses</option>
            <option value="DRAFT">Draft</option>
            <option value="FINAL">Final</option>
            <option value="PAID">Paid</option>
            <option value="VOID">Void</option>
          </select>
        </div>
      </div>

      {/* Table */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {rows.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <FileSpreadsheet className="w-8 h-8 mx-auto text-slate-400" />
            <p className="text-sm font-medium">No owner statements match your filters</p>
            <p className="text-xs text-slate-500">
              Select a period month above and click Generate Drafts to derive statements directly from the General Ledger.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Period</th>
                  <th className="py-3 px-4">Owner</th>
                  <th className="py-3 px-4 text-right">Opening</th>
                  <th className="py-3 px-4 text-right">Gross Rent</th>
                  <th className="py-3 px-4 text-right">Comm. + Maint.</th>
                  <th className="py-3 px-4 text-right">Closing Balance</th>
                  <th className="py-3 px-4">Ledger Check</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map(({ statement: st, owner, liveReconciled }) => (
                  <tr key={st.id} className={st.status === 'VOID' ? 'opacity-60' : ''}>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums">
                      <Link to={`/statements/${st.id}`} className="font-semibold brand-text hover:underline">
                        {st.periodMonth}
                      </Link>
                      <span className="ml-1.5 text-slate-400">v{st.version}</span>
                    </td>
                    <td className="py-3 px-4 font-medium">
                      {owner ? (
                        <Link to={`/owners/${owner.id}`} className="hover:underline">
                          {owner.fullName}
                        </Link>
                      ) : (
                        st.ownerId
                      )}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-xs">
                      {formatMoney(st.openingBalanceMinor, currency, locale)}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-xs">
                      {formatMoney(st.grossRentMinor, currency, locale)}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-xs text-slate-600 dark:text-slate-300">
                      {formatMoney(st.commissionMinor + st.maintenanceChargesMinor, currency, locale)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-semibold tabular-nums ${
                        st.closingBalanceMinor < 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {formatMoney(st.closingBalanceMinor, currency, locale)}
                    </td>
                    <td className="py-3 px-4">
                      {st.status === 'VOID' ? (
                        <span className="text-xs text-slate-400">Superseded</span>
                      ) : liveReconciled ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Reconciled
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 dark:text-red-400">
                          <Scale className="w-3.5 h-3.5" />
                          Discrepancy
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <StatementStatusBadge status={st.status} />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      <Link
                        to={`/statements/${st.id}`}
                        className="inline-flex px-2.5 py-1 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        View
                      </Link>
                      {canCreateOrEdit && st.status === 'DRAFT' && (
                        <button
                          type="button"
                          onClick={() => handleFinalize(st.id)}
                          className="inline-flex px-2.5 py-1 text-xs font-semibold rounded brand-bg"
                        >
                          Finalize
                        </button>
                      )}
                      {can(currentUser, 'create', 'payout') &&
                        st.status === 'FINAL' &&
                        st.closingBalanceMinor > 0 && (
                          <Link
                            to={`/payouts?ownerId=${st.ownerId}&statementId=${st.id}`}
                            className="inline-flex px-2.5 py-1 text-xs font-semibold rounded bg-emerald-600 text-white hover:bg-emerald-700"
                          >
                            Pay
                          </Link>
                        )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Owner Adjustment Modal */}
      {adjOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleRecordAdjustment}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">Record Owner Adjustment</h2>
              <button
                type="button"
                onClick={() => setAdjOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="adj-owner" className="block text-xs font-medium mb-1">
                  Owner *
                </label>
                <select
                  id="adj-owner"
                  required
                  value={adjOwnerId}
                  onChange={(e) => setAdjOwnerId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {owners.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.fullName}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="adj-type" className="block text-xs font-medium mb-1">
                  Adjustment Type *
                </label>
                <select
                  id="adj-type"
                  value={adjType}
                  onChange={(e) => setAdjType(e.target.value as OwnerAdjustmentType)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="CREDIT_OWNER">Credit Owner (Dr Rent Clearing / Cr Owner Payable)</option>
                  <option value="CHARGE_OWNER">Charge Owner (Dr Owner Payable / Cr Agency Commission)</option>
                  <option value="OWNER_CONTRIBUTION">Owner Contribution (Dr Cash / Cr Owner Payable)</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="adj-date" className="block text-xs font-medium mb-1">
                    Date *
                  </label>
                  <input
                    id="adj-date"
                    type="date"
                    required
                    value={adjDate}
                    onChange={(e) => setAdjDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="adj-amt" className="block text-xs font-medium mb-1">
                    Amount ({currency}) *
                  </label>
                  <input
                    id="adj-amt"
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={adjAmountMajor}
                    onChange={(e) => setAdjAmountMajor(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="adj-reason" className="block text-xs font-medium mb-1">
                  Reason *
                </label>
                <input
                  id="adj-reason"
                  required
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="e.g. Owner capital top-up or fee rebate"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <div>
                <label htmlFor="adj-ref" className="block text-xs font-medium mb-1">
                  Reference (Optional)
                </label>
                <input
                  id="adj-ref"
                  value={adjReference}
                  onChange={(e) => setAdjReference(e.target.value)}
                  placeholder="e.g. WIRE-4490"
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAdjOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg brand-bg">
                Post Adjustment
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
