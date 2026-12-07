import React, { useMemo, useState } from 'react';
import { CalendarClock, Lock, RefreshCw, Unlock, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PeriodStatusBadge } from '@/src/components/StatusBadge';
import { accountingPeriodService } from '@/src/services/accountingPeriodService';
import { useAppStore } from '@/src/store/useAppStore';

export function AccountingPeriodsPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [reopenTargetMonth, setReopenTargetMonth] = useState<string | null>(null);
  const [reopenReason, setReopenReason] = useState('');

  const periods = useMemo(() => {
    if (!currentUser) return [];
    return accountingPeriodService.listPeriods(currentUser);
  }, [currentUser, dataVersion]);

  if (!currentUser) return null;

  const isAdmin = currentUser.role === 'AGENCY_ADMIN' || currentUser.role === 'SUPER_ADMIN';

  const handleClosePeriod = (periodMonth: string) => {
    try {
      accountingPeriodService.closePeriod(currentUser, periodMonth);
      bumpDataVersion();
      addToast({
        title: `Accounting period ${periodMonth} closed`,
        description: 'Integrity checks passed. Future entries dated in this month will reroute to the earliest OPEN period.',
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: `Cannot close ${periodMonth}`,
        description: err instanceof Error ? err.message : 'Check prerequisites and integrity checks.',
        variant: 'error',
      });
    }
  };

  const handleReopenSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reopenTargetMonth) return;
    try {
      accountingPeriodService.reopenPeriod(currentUser, reopenTargetMonth, reopenReason);
      setReopenTargetMonth(null);
      bumpDataVersion();
      addToast({
        title: `Period ${reopenTargetMonth} reopened`,
        description: 'Logged to audit trail and owners notified.',
        variant: 'info',
      });
    } catch (err) {
      addToast({
        title: 'Reopen failed',
        description: err instanceof Error ? err.message : 'Reason required.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight">Accounting Periods</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            Lock completed monthly periods after all owner statements are finalized and integrity checks pass.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/accounting/integrity"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Integrity Checks
          </Link>
          <button
            type="button"
            onClick={() => {
              accountingPeriodService.ensurePeriodsForOrganization(currentUser.organizationId);
              bumpDataVersion();
              addToast({ title: 'Periods refreshed', variant: 'info' });
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg brand-bg"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Sync Periods
          </button>
        </div>
      </div>

      <div className="bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-4 text-xs text-slate-700 dark:text-slate-300 space-y-1">
        <p className="font-semibold">Period-Locking Rules</p>
        <p>
          Closing a period requires zero DRAFT statements, balanced transactions, and a passing 10-check Integrity run. Once closed, any backdated payment, refund, adjustment, or payout dated in that month automatically posts to the 1st day of the earliest OPEN period with its original date preserved in <code className="font-mono">originalDate</code>.
        </p>
      </div>

      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {periods.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <CalendarClock className="w-8 h-8 mx-auto text-slate-400" />
            <p className="text-sm font-medium">No accounting periods created yet</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Period</th>
                  <th className="py-3 px-4">Date Range</th>
                  <th className="py-3 px-4 text-right">Ledger Entries</th>
                  <th className="py-3 px-4 text-right">Statements (D / F / P)</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Notes</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {periods.map((row) => (
                  <tr key={row.period.id}>
                    <td className="py-3 px-4 font-mono text-xs font-bold tabular-nums">
                      {row.period.periodMonth}
                    </td>
                    <td className="py-3 px-4 text-xs tabular-nums">
                      {row.period.startDate} → {row.period.endDate}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-xs">
                      {row.ledgerEntryCount}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-xs">
                      <span className={row.draftStatementCount > 0 ? 'text-amber-600 dark:text-amber-400 font-semibold' : ''}>
                        {row.draftStatementCount}
                      </span>{' '}
                      / {row.finalStatementCount} / {row.paidStatementCount}
                    </td>
                    <td className="py-3 px-4">
                      <PeriodStatusBadge status={row.period.status} />
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 max-w-xs">
                      {row.period.status === 'CLOSED' ? (
                        <span>
                          Closed {row.period.closedAt?.slice(0, 10)}
                        </span>
                      ) : row.closeBlockerReason ? (
                        <span className="text-amber-700 dark:text-amber-400">
                          {row.closeBlockerReason}
                        </span>
                      ) : row.period.reopenReason ? (
                        <span>Reopened: {row.period.reopenReason}</span>
                      ) : (
                        <span>Ready to close</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {isAdmin && row.period.status === 'OPEN' && (
                        <button
                          type="button"
                          disabled={!row.canClose}
                          onClick={() => handleClosePeriod(row.period.periodMonth)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg brand-bg disabled:opacity-40"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          Close Period
                        </button>
                      )}
                      {isAdmin && row.period.status === 'CLOSED' && (
                        <button
                          type="button"
                          onClick={() => {
                            setReopenTargetMonth(row.period.periodMonth);
                            setReopenReason('');
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Unlock className="w-3.5 h-3.5" />
                          Reopen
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

      {reopenTargetMonth && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleReopenSubmit}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">
                Reopen Period {reopenTargetMonth}
              </h2>
              <button
                type="button"
                onClick={() => setReopenTargetMonth(null)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Reopening a closed accounting period records an owner-visible audit log entry and notifies linked property owners.
            </p>
            <div>
              <label htmlFor="reopen-reason" className="block text-xs font-medium mb-1">
                Reason for Reopening *
              </label>
              <textarea
                id="reopen-reason"
                rows={3}
                required
                value={reopenReason}
                onChange={(e) => setReopenReason(e.target.value)}
                placeholder="Explain the accounting correction requiring this period to reopen..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReopenTargetMonth(null)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg brand-bg">
                Reopen Period
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
