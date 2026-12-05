import React, { useMemo, useState } from 'react';
import {
  CreditCard,
  Download,
  Paperclip,
  Printer,
  RotateCcw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  PrintInvoiceReceiptModal,
  type PrintModalPayload,
} from '@/src/components/PrintInvoiceReceiptModal';
import { PaymentStatusBadge } from '@/src/components/StatusBadge';
import type { Payment, PaymentMethod, PaymentStatus } from '@/src/domain/types';
import { downloadTextFile } from '@/src/lib/csv';
import { formatMoney, fromMinorUnits, toMinorUnits } from '@/src/lib/money';
import { billingService } from '@/src/services/billingService';
import { can } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

export function PaymentsListPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [statusFilter, setStatusFilter] = useState<PaymentStatus | 'ALL'>('ALL');
  const [methodFilter, setMethodFilter] = useState<PaymentMethod | 'ALL'>('ALL');
  const [search, setSearch] = useState('');
  const [printPayload, setPrintPayload] = useState<PrintModalPayload | null>(null);

  // Refund modal
  const [refundTarget, setRefundTarget] = useState<Payment | null>(null);
  const [refundAmountMajor, setRefundAmountMajor] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundBusy, setRefundBusy] = useState(false);

  const rows = useMemo(() => {
    if (!currentUser) return [];
    return billingService.listPayments(currentUser, {
      status: statusFilter,
      method: methodFilter,
      search,
    });
  }, [currentUser, statusFilter, methodFilter, search, dataVersion]);

  if (!currentUser) return null;

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';
  const billingSettings = billingService.getBillingSettings(currentUser);

  const handleExport = () => {
    const csv = billingService.exportPaymentsCsv(currentUser, rows, currency);
    downloadTextFile(`rentflow-payments-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  };

  const openRefundModal = (payment: Payment) => {
    const refundable = payment.amountMinor - payment.refundedMinor;
    setRefundTarget(payment);
    setRefundAmountMajor(String(fromMinorUnits(refundable, currency)));
    setRefundReason('');
  };

  const handleRefundSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundTarget) return;
    setRefundBusy(true);
    try {
      await billingService.refundPayment(
        currentUser,
        refundTarget.id,
        toMinorUnits(refundAmountMajor, currency),
        refundReason
      );
      setRefundTarget(null);
      bumpDataVersion();
      addToast({ title: 'Refund processed and ledger reversed', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Refund failed',
        description: err instanceof Error ? err.message : 'Unable to issue refund.',
        variant: 'error',
      });
    } finally {
      setRefundBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
            <CreditCard className="w-6 h-6 brand-text" />
            Payments &amp; Receipts
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            Gateway settlements, manual collections, receipts, proof files, and refunds.
          </p>
        </div>

        {can(currentUser, 'export', 'payment') && (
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

      {/* Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search receipt #, invoice #, ref, tenant..."
            aria-label="Search payments"
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        <select
          aria-label="Filter by payment status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as PaymentStatus | 'ALL')}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">All Statuses</option>
          <option value="SUCCEEDED">Succeeded</option>
          <option value="PENDING">Pending</option>
          <option value="PARTIALLY_REFUNDED">Partially Refunded</option>
          <option value="REFUNDED">Refunded</option>
          <option value="FAILED">Failed</option>
        </select>

        <select
          aria-label="Filter by payment method"
          value={methodFilter}
          onChange={(e) => setMethodFilter(e.target.value as PaymentMethod | 'ALL')}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">All Methods</option>
          <option value="CARD">Card</option>
          <option value="BANK_TRANSFER">Bank Transfer</option>
          <option value="CASH">Cash</option>
          <option value="CHEQUE">Cheque</option>
        </select>
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/40">
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Receipt #</th>
                <th className="py-3 px-4">Invoice</th>
                <th className="py-3 px-4">Tenant · Unit</th>
                <th className="py-3 px-4">Method / Ref</th>
                <th className="py-3 px-4 text-right">Amount</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map(({ payment, invoice, unit, tenant, receipt, proofDocument }) => {
                const canRefund =
                  can(currentUser, 'update', 'payment', unit?.buildingId) &&
                  (payment.status === 'SUCCEEDED' || payment.status === 'PARTIALLY_REFUNDED') &&
                  payment.amountMinor - payment.refundedMinor > 0;
                return (
                  <tr key={payment.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 text-xs tabular-nums whitespace-nowrap">
                      {payment.receivedAt.slice(0, 10)}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs font-semibold whitespace-nowrap">
                      {receipt ? receipt.number : '-'}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs whitespace-nowrap">
                      {invoice ? (
                        <Link
                          to={`/billing/invoices/${invoice.id}`}
                          className="brand-text hover:underline"
                        >
                          {invoice.number}
                        </Link>
                      ) : (
                        payment.invoiceId
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div className="font-medium">{tenant?.fullName ?? payment.tenantId}</div>
                      <div className="text-slate-500">Unit {unit?.unitNumber ?? '-'}</div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div className="font-medium">
                        {payment.method} ({payment.source})
                      </div>
                      <div className="font-mono text-slate-500 truncate max-w-[180px]">
                        {payment.reference}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums whitespace-nowrap">
                      <div className="font-semibold">
                        {formatMoney(payment.amountMinor, currency, locale)}
                      </div>
                      {payment.refundedMinor > 0 && (
                        <div className="text-[11px] text-amber-600 dark:text-amber-400">
                          -{formatMoney(payment.refundedMinor, currency, locale)} ref.
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <PaymentStatusBadge status={payment.status} />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                      {proofDocument && (
                        <a
                          href={proofDocument.dataUrl}
                          download={proofDocument.name}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700"
                        >
                          <Paperclip className="w-3 h-3" />
                          Proof
                        </a>
                      )}
                      {receipt && (
                        <button
                          type="button"
                          onClick={() =>
                            setPrintPayload({
                              mode: 'receipt',
                              bundle: billingService.getPrintableReceiptBundle(
                                currentUser,
                                receipt.id
                              ),
                            })
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700"
                        >
                          <Printer className="w-3 h-3" />
                          Receipt
                        </button>
                      )}
                      {canRefund && (
                        <button
                          type="button"
                          onClick={() => openRefundModal(payment)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Refund
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-sm text-slate-500">
                    No payments match your filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Refund Modal */}
      {refundTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleRefundSubmit(e)}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">Issue Payment Refund</h2>
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 text-xs flex justify-between">
              <span>Max Refundable Balance</span>
              <strong className="tabular-nums">
                {formatMoney(
                  refundTarget.amountMinor - refundTarget.refundedMinor,
                  currency,
                  locale
                )}
              </strong>
            </div>

            {toMinorUnits(refundAmountMajor, currency) >
              billingSettings.refundWaiveAdminThresholdMinor &&
              currentUser.role !== 'AGENCY_ADMIN' && (
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Exceeds{' '}
                    {formatMoney(
                      billingSettings.refundWaiveAdminThresholdMinor,
                      currency,
                      locale
                    )}{' '}
                    threshold — requires Agency Admin approval.
                  </span>
                </div>
              )}

            <div>
              <label htmlFor="ref-amt" className="block text-xs font-medium mb-1">
                Refund Amount ({currency}) *
              </label>
              <input
                id="ref-amt"
                type="number"
                step="0.01"
                min="0.01"
                max={fromMinorUnits(
                  refundTarget.amountMinor - refundTarget.refundedMinor,
                  currency
                )}
                required
                value={refundAmountMajor}
                onChange={(e) => setRefundAmountMajor(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="ref-reason" className="block text-xs font-medium mb-1">
                Reason *
              </label>
              <input
                id="ref-reason"
                required
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="e.g. Overpayment or lease deposit adjustment"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={refundBusy}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {refundBusy ? 'Processing...' : 'Confirm Refund'}
              </button>
            </div>
          </form>
        </div>
      )}

      <PrintInvoiceReceiptModal
        payload={printPayload}
        onClose={() => setPrintPayload(null)}
      />
    </div>
  );
}
