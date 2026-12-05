import React, { useMemo, useState } from 'react';
import { Banknote, CheckCircle2, Download, Send, X, XCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ChequeStatusBadge } from '@/src/components/StatusBadge';
import type { Cheque, ChequeStatus } from '@/src/domain/types';
import { downloadTextFile } from '@/src/lib/csv';
import { formatMoney } from '@/src/lib/money';
import { billingService } from '@/src/services/billingService';
import { can } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

export function ChequesRegisterPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [statusFilter, setStatusFilter] = useState<ChequeStatus | 'ALL'>('ALL');
  const [bounceTarget, setBounceTarget] = useState<Cheque | null>(null);
  const [bounceReason, setBounceReason] = useState('');

  const rows = useMemo(() => {
    if (!currentUser) return [];
    return billingService.listCheques(currentUser, statusFilter);
  }, [currentUser, statusFilter, dataVersion]);

  if (!currentUser) return null;

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';
  const settings = billingService.getBillingSettings(currentUser);

  const handleDeposit = (chequeId: string) => {
    try {
      billingService.depositCheque(currentUser, chequeId);
      bumpDataVersion();
      addToast({ title: 'Cheque marked as DEPOSITED', variant: 'info' });
    } catch (err) {
      addToast({
        title: 'Action failed',
        description: err instanceof Error ? err.message : 'Unable to update cheque.',
        variant: 'error',
      });
    }
  };

  const handleClear = (chequeId: string) => {
    try {
      const res = billingService.clearCheque(currentUser, chequeId);
      bumpDataVersion();
      addToast({
        title: 'Cheque cleared',
        description: `Receipt ${res.receipt.number} issued and ledger updated.`,
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Clear failed',
        description: err instanceof Error ? err.message : 'Unable to clear cheque.',
        variant: 'error',
      });
    }
  };

  const handleBounceSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!bounceTarget) return;
    try {
      const res = billingService.bounceCheque(currentUser, bounceTarget.id, bounceReason);
      setBounceTarget(null);
      bumpDataVersion();
      addToast({
        title: 'Cheque marked as BOUNCED',
        description: res.bounceFeeInvoice
          ? `Bounce fee invoice ${res.bounceFeeInvoice.number} generated.`
          : 'Reversal and notifications dispatched.',
        variant: 'info',
      });
    } catch (err) {
      addToast({
        title: 'Bounce failed',
        description: err instanceof Error ? err.message : 'Unable to bounce cheque.',
        variant: 'error',
      });
    }
  };

  const handleExport = () => {
    const csv = billingService.exportChequesCsv(currentUser, rows, currency);
    downloadTextFile(`rentflow-cheques-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
            <Banknote className="w-6 h-6 brand-text" />
            Cheques Register
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            Track post-dated rent cheques from receipt through deposit, clearing, or bounce
            handling.
          </p>
        </div>

        {can(currentUser, 'export', 'cheque') && (
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </button>
        )}
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {(['ALL', 'RECEIVED', 'DEPOSITED', 'CLEARED', 'BOUNCED'] as const).map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => setStatusFilter(status)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border ${
              statusFilter === status
                ? 'brand-soft-bg brand-text brand-border'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
            }`}
          >
            {status === 'ALL' ? 'All Cheques' : status}
          </button>
        ))}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/40">
                <th className="py-3 px-4">Cheque #</th>
                <th className="py-3 px-4">Bank</th>
                <th className="py-3 px-4">Cheque Date</th>
                <th className="py-3 px-4">Tenant · Unit</th>
                <th className="py-3 px-4">Invoice</th>
                <th className="py-3 px-4 text-right">Amount</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map(({ cheque, payment, invoice, unit, tenant }) => {
                const canUpdate = can(currentUser, 'update', 'cheque', unit?.buildingId);
                return (
                  <tr key={cheque.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-mono text-xs font-semibold">
                      {cheque.chequeNumber}
                    </td>
                    <td className="py-3 px-4 text-xs">{cheque.bankName}</td>
                    <td className="py-3 px-4 text-xs tabular-nums">{cheque.chequeDate}</td>
                    <td className="py-3 px-4 text-xs">
                      <div className="font-medium">{tenant?.fullName ?? '-'}</div>
                      <div className="text-slate-500">Unit {unit?.unitNumber ?? '-'}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs">
                      {invoice ? (
                        <Link
                          to={`/billing/invoices/${invoice.id}`}
                          className="brand-text hover:underline"
                        >
                          {invoice.number}
                        </Link>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-semibold tabular-nums">
                      {payment ? formatMoney(payment.amountMinor, currency, locale) : '-'}
                    </td>
                    <td className="py-3 px-4">
                      <ChequeStatusBadge status={cheque.status} />
                      {cheque.bounceReason && (
                        <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                          {cheque.bounceReason}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                      {canUpdate && cheque.status === 'RECEIVED' && (
                        <button
                          type="button"
                          onClick={() => handleDeposit(cheque.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Send className="w-3 h-3" />
                          Deposit
                        </button>
                      )}
                      {canUpdate &&
                        (cheque.status === 'RECEIVED' || cheque.status === 'DEPOSITED') && (
                          <button
                            type="button"
                            onClick={() => handleClear(cheque.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded bg-emerald-600 text-white hover:bg-emerald-700"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Clear
                          </button>
                        )}
                      {canUpdate && cheque.status !== 'BOUNCED' && (
                        <button
                          type="button"
                          onClick={() => {
                            setBounceTarget(cheque);
                            setBounceReason('');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400"
                        >
                          <XCircle className="w-3 h-3" />
                          Bounce
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-sm text-slate-500">
                    No cheques found for this filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bounce Modal */}
      {bounceTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleBounceSubmit}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold text-red-600 dark:text-red-400">
                Mark Cheque #{bounceTarget.chequeNumber} Bounced
              </h2>
              <button
                type="button"
                onClick={() => setBounceTarget(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {bounceTarget.status === 'CLEARED'
                ? 'This cleared cheque payment will be reversed in the general ledger and the invoice balance restored.'
                : 'The pending cheque payment will be marked FAILED.'}
              {settings.chequeBounceFeeMinor > 0
                ? ` A ${formatMoney(settings.chequeBounceFeeMinor, currency, locale)} bounce fee invoice will also be issued.`
                : ''}
            </p>
            <div>
              <label htmlFor="bnc-reason" className="block text-xs font-medium mb-1">
                Bounce Reason *
              </label>
              <input
                id="bnc-reason"
                required
                value={bounceReason}
                onChange={(e) => setBounceReason(e.target.value)}
                placeholder="e.g. Insufficient funds / Signature mismatch"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBounceTarget(null)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium rounded-lg bg-red-600 text-white hover:bg-red-700"
              >
                Confirm Bounce
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
