import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Download,
  Layers,
  Plus,
  RotateCcw,
  X,
  XCircle,
} from 'lucide-react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { PayoutStatusBadge } from '@/src/components/StatusBadge';
import type { PayoutMethod, PayoutStatus } from '@/src/domain/types';
import { downloadCsv } from '@/src/lib/csv';
import { todayIsoDate } from '@/src/lib/date';
import { formatMoney, fromMinorUnits, toMinorUnits } from '@/src/lib/money';
import { payoutService, type PayoutOwnerSummary } from '@/src/services/payoutService';
import { can } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

export function PayoutsPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const isBatchRoute = location.pathname === '/payouts/batch';
  const [activeTab, setActiveTab] = useState<'BALANCES' | 'BATCH' | 'REGISTER'>(
    isBatchRoute ? 'BATCH' : 'BALANCES'
  );

  useEffect(() => {
    if (location.pathname === '/payouts/batch') {
      setActiveTab('BATCH');
    }
  }, [location.pathname]);

  const [statusFilter, setStatusFilter] = useState<PayoutStatus | 'ALL'>('ALL');
  const [rerouteNotice, setRerouteNotice] = useState<string | null>(null);

  // Single Payout Modal
  const [singleTarget, setSingleTarget] = useState<PayoutOwnerSummary | null>(null);
  const [singleStatementId, setSingleStatementId] = useState<string | undefined>(undefined);
  const [singleAmountMajor, setSingleAmountMajor] = useState('');
  const [singleMethod, setSingleMethod] = useState<PayoutMethod>('BANK_TRANSFER');
  const [singleRef, setSingleRef] = useState('');
  const [singleDate, setSingleDate] = useState(todayIsoDate());
  const [singlePayNow, setSinglePayNow] = useState(true);

  // Batch Payout State
  const [batchSelected, setBatchSelected] = useState<Record<string, boolean>>({});
  const [batchAmountsMajor, setBatchAmountsMajor] = useState<Record<string, string>>({});
  const [batchMethods, setBatchMethods] = useState<Record<string, PayoutMethod>>({});
  const [batchDate, setBatchDate] = useState(todayIsoDate());
  const [batchPayNow, setBatchPayNow] = useState(true);

  // Fail / Reverse modals
  const [failPayoutId, setFailPayoutId] = useState<string | null>(null);
  const [failReason, setFailReason] = useState('');
  const [reversePayoutId, setReversePayoutId] = useState<string | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reverseDate, setReverseDate] = useState(todayIsoDate());

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const ownerBalances = useMemo(() => {
    if (!currentUser) return [];
    return payoutService.listOwnerPayableBalances(currentUser);
  }, [currentUser, dataVersion]);

  const payouts = useMemo(() => {
    if (!currentUser) return [];
    return payoutService.listPayouts(currentUser, statusFilter);
  }, [currentUser, statusFilter, dataVersion]);

  // Open single modal from query string (?ownerId=...&statementId=...)
  useEffect(() => {
    const qOwnerId = searchParams.get('ownerId');
    const qStmtId = searchParams.get('statementId') ?? undefined;
    if (qOwnerId && ownerBalances.length > 0) {
      const match = ownerBalances.find((b) => b.owner.id === qOwnerId);
      if (match && match.currentPayableMinor > 0) {
        setSingleTarget(match);
        setSingleStatementId(qStmtId ?? match.latestStatement?.id);
        setSingleAmountMajor(String(fromMinorUnits(match.currentPayableMinor, currency)));
        setSingleMethod('BANK_TRANSFER');
        setSingleRef('');
        setSingleDate(todayIsoDate());
        setSinglePayNow(true);
      }
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, ownerBalances, currency, setSearchParams]);

  // Initialize batch selection defaults
  useEffect(() => {
    const nextSel: Record<string, boolean> = {};
    const nextAmt: Record<string, string> = {};
    const nextMeth: Record<string, PayoutMethod> = {};
    for (const row of ownerBalances) {
      if (row.eligibleForPayout && row.currentPayableMinor > 0) {
        nextSel[row.owner.id] = batchSelected[row.owner.id] ?? true;
        nextAmt[row.owner.id] =
          batchAmountsMajor[row.owner.id] ??
          String(fromMinorUnits(row.currentPayableMinor, currency));
        nextMeth[row.owner.id] = batchMethods[row.owner.id] ?? 'BANK_TRANSFER';
      }
    }
    setBatchSelected(nextSel);
    setBatchAmountsMajor(nextAmt);
    setBatchMethods(nextMeth);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerBalances.length, currency, dataVersion]);

  if (!currentUser) return null;

  const canCreate = can(currentUser, 'create', 'payout');
  const canUpdate = can(currentUser, 'update', 'payout');
  const canExport = can(currentUser, 'export', 'payout');

  const openSinglePayout = (row: PayoutOwnerSummary) => {
    setSingleTarget(row);
    setSingleStatementId(row.latestStatement?.id);
    setSingleAmountMajor(String(fromMinorUnits(row.currentPayableMinor, currency)));
    setSingleMethod('BANK_TRANSFER');
    setSingleRef('');
    setSingleDate(todayIsoDate());
    setSinglePayNow(true);
  };

  const handleSingleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!singleTarget) return;
    try {
      const amountMinor = toMinorUnits(singleAmountMajor, currency);
      const res = payoutService.createPayout(currentUser, {
        ownerId: singleTarget.owner.id,
        statementId: singleStatementId,
        amountMinor,
        method: singleMethod,
        reference: singleRef || undefined,
        scheduledDate: singleDate,
        payImmediately: singlePayNow,
      });
      setSingleTarget(null);
      bumpDataVersion();
      if (res.rerouted) {
        setRerouteNotice(
          `Requested payout date (${singleDate}) fell in a CLOSED period and was posted to ${res.ledgerEntries[0]?.date} (earliest OPEN period) with originalDate preserved.`
        );
      }
      addToast({
        title: res.payout.status === 'PAID' ? 'Payout paid & posted to ledger' : 'Payout scheduled',
        description: `Ref: ${res.payout.reference}`,
        variant: res.rerouted ? 'warning' : 'success',
      });
      setActiveTab('REGISTER');
    } catch (err) {
      addToast({
        title: 'Payout failed',
        description: err instanceof Error ? err.message : 'Check payout rules and balance.',
        variant: 'error',
      });
    }
  };

  const eligibleBatchRows = ownerBalances.filter(
    (b) => b.eligibleForPayout && b.currentPayableMinor > 0
  );

  const selectedBatchTotalMinor = eligibleBatchRows
    .filter((r) => batchSelected[r.owner.id])
    .reduce(
      (s, r) => s + toMinorUnits(batchAmountsMajor[r.owner.id] ?? '0', currency),
      0
    );

  const handleExecuteBatch = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const items = eligibleBatchRows
        .filter((r) => batchSelected[r.owner.id])
        .map((r) => ({
          ownerId: r.owner.id,
          statementId: r.latestStatement?.id,
          amountMinor: toMinorUnits(batchAmountsMajor[r.owner.id] ?? '0', currency),
          method: batchMethods[r.owner.id] ?? 'BANK_TRANSFER',
        }));

      const res = payoutService.createBatchPayouts(
        currentUser,
        items,
        batchPayNow,
        batchDate
      );
      bumpDataVersion();
      if (res.rerouted) {
        setRerouteNotice(
          `Batch payout date (${batchDate}) fell in a CLOSED period; entries were automatically rerouted to the earliest OPEN period.`
        );
      }
      addToast({
        title: `Batch payout executed (${res.payouts.length} owner(s))`,
        description: `Batch ID: ${res.batchId}`,
        variant: res.rerouted ? 'warning' : 'success',
      });
      setActiveTab('REGISTER');
      navigate('/payouts');
    } catch (err) {
      addToast({
        title: 'Batch payout failed (rolled back atomically)',
        description: err instanceof Error ? err.message : 'Check selected owners and amounts.',
        variant: 'error',
      });
    }
  };

  const handleMarkPaid = (payoutId: string) => {
    try {
      const res = payoutService.markPayoutPaid(currentUser, payoutId, todayIsoDate());
      bumpDataVersion();
      if (res.rerouted) {
        setRerouteNotice(
          `Payout ledger entry was rerouted to ${res.ledgerEntries[0]?.date} because the current date is in a CLOSED period.`
        );
      }
      addToast({
        title: `Payout ${res.payout.reference} marked PAID`,
        variant: res.rerouted ? 'warning' : 'success',
      });
    } catch (err) {
      addToast({
        title: 'Cannot mark paid',
        description: err instanceof Error ? err.message : 'Insufficient payable balance.',
        variant: 'error',
      });
    }
  };

  const handleMarkFailed = (e: React.FormEvent) => {
    e.preventDefault();
    if (!failPayoutId) return;
    try {
      payoutService.markPayoutFailed(currentUser, failPayoutId, failReason);
      setFailPayoutId(null);
      bumpDataVersion();
      addToast({ title: 'Payout marked FAILED', variant: 'info' });
    } catch (err) {
      addToast({
        title: 'Cannot update payout',
        description: err instanceof Error ? err.message : 'Reason required.',
        variant: 'error',
      });
    }
  };

  const handleReverse = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reversePayoutId) return;
    try {
      const res = payoutService.reversePayout(currentUser, reversePayoutId, reverseReason, reverseDate);
      setReversePayoutId(null);
      bumpDataVersion();
      if (res.rerouted) {
        setRerouteNotice(
          `Reversal date (${reverseDate}) was in a CLOSED period and posted to ${res.ledgerEntries[0]?.date}.`
        );
      }
      addToast({ title: 'Paid payout reversed & ledger updated', variant: 'info' });
    } catch (err) {
      addToast({
        title: 'Reversal failed',
        description: err instanceof Error ? err.message : 'Check reason and permissions.',
        variant: 'error',
      });
    }
  };

  const handleExportBankCsv = () => {
    try {
      const csv = payoutService.exportPayoutsBankCsv(currentUser);
      downloadCsv(`owner-payouts-bank-${todayIsoDate()}.csv`, csv);
    } catch (err) {
      addToast({
        title: 'CSV export failed',
        description: err instanceof Error ? err.message : 'Unable to export bank CSV.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight">Owner Payouts</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            Settle Owner Payable balances individually or via atomic batch bank runs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canExport && (
            <button
              type="button"
              onClick={handleExportBankCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              Export Bank CSV
            </button>
          )}

          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
            {(
              [
                ['BALANCES', 'Payable Balances'],
                ['BATCH', 'Batch Payout'],
                ['REGISTER', `Payout Register (${payouts.length})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setActiveTab(key);
                  if (key === 'BATCH') {
                    navigate('/payouts/batch');
                  } else if (location.pathname === '/payouts/batch') {
                    navigate('/payouts');
                  }
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                  activeTab === key
                    ? 'brand-bg'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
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
            className="text-amber-700 dark:text-amber-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TAB 1: OWNER PAYABLE BALANCES */}
      {activeTab === 'BALANCES' && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Owner</th>
                  <th className="py-3 px-4">Bank &amp; IBAN</th>
                  <th className="py-3 px-4">Latest Statement</th>
                  <th className="py-3 px-4 text-right">Owner Payable</th>
                  <th className="py-3 px-4">Eligibility</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {ownerBalances.map((row) => (
                  <tr key={row.owner.id}>
                    <td className="py-3 px-4 font-medium">
                      <Link to={`/owners/${row.owner.id}`} className="brand-text hover:underline">
                        {row.owner.fullName}
                      </Link>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div>{row.owner.bankName}</div>
                      <div className="font-mono text-slate-500">{row.owner.ibanOrAccount}</div>
                    </td>
                    <td className="py-3 px-4 text-xs tabular-nums">
                      {row.latestStatement ? (
                        <Link
                          to={`/statements/${row.latestStatement.id}`}
                          className="brand-text hover:underline"
                        >
                          {row.latestStatement.periodMonth} ({row.latestStatement.status})
                        </Link>
                      ) : (
                        <span className="text-slate-400">No finalized statement</span>
                      )}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-semibold tabular-nums ${
                        row.currentPayableMinor < 0
                          ? 'text-red-600 dark:text-red-400'
                          : row.currentPayableMinor > 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : ''
                      }`}
                    >
                      {formatMoney(row.currentPayableMinor, currency, locale)}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {row.eligibleForPayout ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Ready for payout
                        </span>
                      ) : (
                        <span className="text-slate-500">{row.ineligibleReason}</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {canCreate && row.eligibleForPayout && row.currentPayableMinor > 0 && (
                        <button
                          type="button"
                          onClick={() => openSinglePayout(row)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg brand-bg"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Create Payout
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 2: ATOMIC BATCH PAYOUT */}
      {activeTab === 'BATCH' && (
        <form
          onSubmit={handleExecuteBatch}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Layers className="w-5 h-5 brand-text" />
              <div>
                <h2 className="text-base font-display font-semibold">Batch Owner Payout Run</h2>
                <p className="text-xs text-slate-500">
                  All selected owner payouts execute atomically — if any owner fails validation, zero ledger entries are posted.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <div>
                <label htmlFor="batch-date" className="block text-[11px] font-medium text-slate-500 mb-0.5">
                  Scheduled / Paid Date
                </label>
                <input
                  id="batch-date"
                  type="date"
                  required
                  value={batchDate}
                  onChange={(e) => setBatchDate(e.target.value)}
                  className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer pt-4">
                <input
                  type="checkbox"
                  checked={batchPayNow}
                  onChange={(e) => setBatchPayNow(e.target.checked)}
                />
                Mark Paid &amp; Post to Ledger Immediately
              </label>
            </div>
          </div>

          {eligibleBatchRows.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              No active owners currently hold positive eligible Owner Payable balances.
            </p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      <th className="py-2 pr-3">Pay</th>
                      <th className="py-2 pr-4">Owner</th>
                      <th className="py-2 pr-4">Bank / IBAN</th>
                      <th className="py-2 pr-4 text-right">Available Payable</th>
                      <th className="py-2 pr-4">Method</th>
                      <th className="py-2 text-right">Payout Amount ({currency})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {eligibleBatchRows.map((row) => (
                      <tr key={row.owner.id}>
                        <td className="py-2.5 pr-3">
                          <input
                            type="checkbox"
                            aria-label={`Include ${row.owner.fullName}`}
                            checked={Boolean(batchSelected[row.owner.id])}
                            onChange={(e) =>
                              setBatchSelected((prev) => ({
                                ...prev,
                                [row.owner.id]: e.target.checked,
                              }))
                            }
                          />
                        </td>
                        <td className="py-2.5 pr-4 font-medium">{row.owner.fullName}</td>
                        <td className="py-2.5 pr-4 text-xs">
                          {row.owner.bankName} · <span className="font-mono">{row.owner.ibanOrAccount}</span>
                        </td>
                        <td className="py-2.5 pr-4 text-right tabular-nums text-xs">
                          {formatMoney(row.currentPayableMinor, currency, locale)}
                        </td>
                        <td className="py-2.5 pr-4">
                          <select
                            aria-label={`Method for ${row.owner.fullName}`}
                            value={batchMethods[row.owner.id] ?? 'BANK_TRANSFER'}
                            onChange={(e) =>
                              setBatchMethods((prev) => ({
                                ...prev,
                                [row.owner.id]: e.target.value as PayoutMethod,
                              }))
                            }
                            className="px-2.5 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value="BANK_TRANSFER">Bank Transfer</option>
                            <option value="CHEQUE">Cheque</option>
                          </select>
                        </td>
                        <td className="py-2.5 text-right">
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            max={fromMinorUnits(row.currentPayableMinor, currency)}
                            disabled={!batchSelected[row.owner.id]}
                            aria-label={`Amount for ${row.owner.fullName}`}
                            value={batchAmountsMajor[row.owner.id] ?? ''}
                            onChange={(e) =>
                              setBatchAmountsMajor((prev) => ({
                                ...prev,
                                [row.owner.id]: e.target.value,
                              }))
                            }
                            className="w-32 px-2.5 py-1 text-sm text-right rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums disabled:opacity-50"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-slate-200 dark:border-slate-800">
                <p className="text-sm font-semibold tabular-nums">
                  Selected Batch Total: {formatMoney(selectedBatchTotalMinor, currency, locale)}
                </p>
                {canCreate && (
                  <button
                    type="submit"
                    disabled={selectedBatchTotalMinor <= 0}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg brand-bg disabled:opacity-50"
                  >
                    <Banknote className="w-4 h-4" />
                    Execute Batch Payout
                  </button>
                )}
              </div>
            </>
          )}
        </form>
      )}

      {/* TAB 3: PAYOUT REGISTER */}
      {activeTab === 'REGISTER' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(['ALL', 'PENDING', 'PAID', 'FAILED', 'REVERSED'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border ${
                  statusFilter === st
                    ? 'brand-soft-bg brand-text brand-border'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            {payouts.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No payouts match this filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4">Reference</th>
                      <th className="py-3 px-4">Owner</th>
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Method</th>
                      <th className="py-3 px-4 text-right">Amount</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {payouts.map(({ payout, owner, statement }) => (
                      <tr key={payout.id}>
                        <td className="py-3 px-4">
                          <div className="font-mono text-xs font-semibold">{payout.reference}</div>
                          {payout.batchId && (
                            <div className="text-[11px] font-mono text-slate-400">
                              Batch: {payout.batchId}
                            </div>
                          )}
                          {statement && (
                            <Link
                              to={`/statements/${statement.id}`}
                              className="text-[11px] brand-text hover:underline"
                            >
                              Stmt {statement.periodMonth}
                            </Link>
                          )}
                        </td>
                        <td className="py-3 px-4 font-medium">
                          {owner?.fullName ?? payout.ownerId}
                        </td>
                        <td className="py-3 px-4 text-xs tabular-nums">
                          {payout.paidAt ? payout.paidAt.slice(0, 10) : payout.scheduledDate}
                        </td>
                        <td className="py-3 px-4 text-xs">{payout.method}</td>
                        <td className="py-3 px-4 text-right font-semibold tabular-nums">
                          {formatMoney(payout.amountMinor, currency, locale)}
                        </td>
                        <td className="py-3 px-4">
                          <PayoutStatusBadge status={payout.status} />
                          {(payout.failureReason || payout.reversalReason) && (
                            <p className="text-[11px] text-slate-500 mt-0.5 max-w-xs truncate">
                              {payout.failureReason || payout.reversalReason}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                          {canUpdate && payout.status === 'PENDING' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleMarkPaid(payout.id)}
                                className="inline-flex px-2.5 py-1 text-xs font-semibold rounded brand-bg"
                              >
                                Mark Paid
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setFailPayoutId(payout.id);
                                  setFailReason('');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400"
                              >
                                <XCircle className="w-3 h-3" />
                                Fail
                              </button>
                            </>
                          )}
                          {canUpdate &&
                            currentUser.role === 'AGENCY_ADMIN' &&
                            payout.status === 'PAID' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setReversePayoutId(payout.id);
                                  setReverseReason('');
                                  setReverseDate(todayIsoDate());
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                              >
                                <RotateCcw className="w-3 h-3" />
                                Reverse
                              </button>
                            )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Create Single Payout Modal */}
      {singleTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSingleSubmit}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">
                Pay Owner · {singleTarget.owner.fullName}
              </h2>
              <button
                type="button"
                onClick={() => setSingleTarget(null)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 text-xs space-y-1 tabular-nums">
              <p>
                Available Owner Payable:{' '}
                <strong>{formatMoney(singleTarget.currentPayableMinor, currency, locale)}</strong>
              </p>
              <p>
                Bank: {singleTarget.owner.bankName} ·{' '}
                <span className="font-mono">{singleTarget.owner.ibanOrAccount}</span>
              </p>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="po-amt" className="block text-xs font-medium mb-1">
                    Amount ({currency}) *
                  </label>
                  <input
                    id="po-amt"
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={fromMinorUnits(singleTarget.currentPayableMinor, currency)}
                    required
                    value={singleAmountMajor}
                    onChange={(e) => setSingleAmountMajor(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="po-method" className="block text-xs font-medium mb-1">
                    Method *
                  </label>
                  <select
                    id="po-method"
                    value={singleMethod}
                    onChange={(e) => setSingleMethod(e.target.value as PayoutMethod)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="BANK_TRANSFER">Bank Transfer</option>
                    <option value="CHEQUE">Cheque</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="po-date" className="block text-xs font-medium mb-1">
                    Date *
                  </label>
                  <input
                    id="po-date"
                    type="date"
                    required
                    value={singleDate}
                    onChange={(e) => setSingleDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="po-ref" className="block text-xs font-medium mb-1">
                    Reference (Optional)
                  </label>
                  <input
                    id="po-ref"
                    value={singleRef}
                    onChange={(e) => setSingleRef(e.target.value)}
                    placeholder="Auto-generated if empty"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={singlePayNow}
                  onChange={(e) => setSinglePayNow(e.target.checked)}
                />
                Mark PAID &amp; post ledger entry immediately
              </label>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSingleTarget(null)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg brand-bg">
                {singlePayNow ? 'Record & Pay' : 'Schedule Payout'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mark Failed Modal */}
      {failPayoutId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleMarkFailed}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <h2 className="text-lg font-display font-bold">Mark Payout Failed</h2>
            <textarea
              rows={3}
              required
              value={failReason}
              onChange={(e) => setFailReason(e.target.value)}
              placeholder="e.g. Invalid IBAN / Bank rejection"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFailPayoutId(null)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-red-600 text-white">
                Mark Failed
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reverse Paid Payout Modal */}
      {reversePayoutId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleReverse}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <h2 className="text-lg font-display font-bold">Reverse Paid Payout</h2>
            <p className="text-xs text-slate-500">
              Reversing posts a Dr CASH / Cr OWNER_PAYABLE entry and reverts any linked PAID statement back to FINAL.
            </p>
            <div>
              <label htmlFor="rev-date" className="block text-xs font-medium mb-1">
                Reversal Date *
              </label>
              <input
                id="rev-date"
                type="date"
                required
                value={reverseDate}
                onChange={(e) => setReverseDate(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="rev-reason" className="block text-xs font-medium mb-1">
                Reversal Reason *
              </label>
              <textarea
                id="rev-reason"
                rows={3}
                required
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="Reason for bank recall or transfer reversal..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReversePayoutId(null)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-red-600 text-white">
                Post Reversal
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
