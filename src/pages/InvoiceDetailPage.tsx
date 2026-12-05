import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Bell,
  BookMarked,
  DollarSign,
  Paperclip,
  Plus,
  Printer,
  ShieldAlert,
  X,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import {
  PrintInvoiceReceiptModal,
  type PrintModalPayload,
} from '@/src/components/PrintInvoiceReceiptModal';
import {
  ChequeStatusBadge,
  InvoiceStatusBadge,
  PaymentStatusBadge,
} from '@/src/components/StatusBadge';
import { todayIsoDate } from '@/src/lib/date';
import { AuthorizationError } from '@/src/lib/errors';
import { formatMoney, fromMinorUnits, toMinorUnits } from '@/src/lib/money';
import { ForbiddenPage } from '@/src/pages/ForbiddenPage';
import {
  billingService,
  type ProofFileUploadInput,
} from '@/src/services/billingService';
import { LEDGER_ACCOUNT_LABELS } from '@/src/services/ledgerService';
import { can } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

export function InvoiceDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const lookup = useMemo(() => {
    if (!currentUser) return { bundle: null, forbidden: false };
    try {
      return {
        bundle: billingService.getInvoiceDetailBundle(currentUser, id),
        forbidden: false,
      };
    } catch (err) {
      if (err instanceof AuthorizationError) {
        return { bundle: null, forbidden: true, reason: err.message };
      }
      return { bundle: null, forbidden: false };
    }
  }, [currentUser, id, dataVersion]);

  const [printPayload, setPrintPayload] = useState<PrintModalPayload | null>(null);

  // Manual Payment Modal
  const [manualOpen, setManualOpen] = useState(false);
  const [payMethod, setPayMethod] = useState<'CASH' | 'BANK_TRANSFER' | 'CHEQUE'>('BANK_TRANSFER');
  const [payAmountMajor, setPayAmountMajor] = useState('');
  const [payRef, setPayRef] = useState('');
  const [payDate, setPayDate] = useState(todayIsoDate());
  const [chequeNumber, setChequeNumber] = useState('');
  const [bankName, setBankName] = useState('');
  const [chequeDate, setChequeDate] = useState(todayIsoDate());
  const [proofFile, setProofFile] = useState<ProofFileUploadInput | undefined>(undefined);

  // Void Modal
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');

  // Waive Late Fee Modal
  const [waiveOpen, setWaiveOpen] = useState(false);
  const [waiveReason, setWaiveReason] = useState('');

  if (!currentUser) return null;
  if (lookup.forbidden) return <ForbiddenPage reason={lookup.reason} />;

  if (!lookup.bundle) {
    return (
      <div className="py-12 text-center space-y-3">
        <h1 className="text-xl font-display font-bold">Invoice not found</h1>
        <Link
          to="/billing/invoices"
          className="inline-flex px-4 py-2 text-sm font-medium rounded-lg brand-bg"
        >
          Back to Invoices
        </Link>
      </div>
    );
  }

  const {
    invoice,
    unit,
    building,
    tenant,
    lease,
    payments,
    receipts,
    ledgerEntries,
    childInvoices,
    parentInvoice,
  } = lookup.bundle;

  const canUpdateInvoice = can(currentUser, 'update', 'invoice', unit?.buildingId);
  const canRecordPayment = can(currentUser, 'create', 'payment', unit?.buildingId);
  const billingSettings = billingService.getBillingSettings(currentUser);
  const manualMethods = billingSettings.enabledPaymentMethods.filter(
    (m): m is 'CASH' | 'BANK_TRANSFER' | 'CHEQUE' =>
      m === 'CASH' || m === 'BANK_TRANSFER' || m === 'CHEQUE'
  );

  const hasOpenPayable =
    invoice.status !== 'VOID' &&
    invoice.status !== 'PAID' &&
    invoice.status !== 'DRAFT' &&
    invoice.balanceMinor > 0;

  const hasActiveLateFeeChild = childInvoices.some(
    (c) => c.type === 'LATE_FEE' && c.status !== 'VOID'
  );

  const openManualModal = () => {
    setPayAmountMajor(String(fromMinorUnits(invoice.balanceMinor, currency)));
    setPayMethod(manualMethods[0] ?? 'CASH');
    setPayRef('');
    setPayDate(todayIsoDate());
    setChequeNumber('');
    setBankName('');
    setChequeDate(todayIsoDate());
    setProofFile(undefined);
    setManualOpen(true);
  };

  const handleProofSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setProofFile(undefined);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setProofFile({
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        dataUrl: String(reader.result ?? ''),
      });
    };
    reader.readAsDataURL(file);
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = billingService.recordManualPayment(currentUser, {
        invoiceId: invoice.id,
        amountMinor: toMinorUnits(payAmountMajor, currency),
        method: payMethod,
        reference: payRef,
        receivedDate: payDate,
        chequeNumber: payMethod === 'CHEQUE' ? chequeNumber : undefined,
        bankName: payMethod === 'CHEQUE' ? bankName : undefined,
        chequeDate: payMethod === 'CHEQUE' ? chequeDate : undefined,
        proofFile,
      });
      setManualOpen(false);
      bumpDataVersion();
      addToast({
        title:
          payMethod === 'CHEQUE'
            ? 'Cheque recorded as RECEIVED'
            : `Payment recorded · Receipt ${res.receipt?.number ?? ''}`,
        description:
          payMethod === 'CHEQUE'
            ? 'Balance updates once the cheque is cleared in Cheques Register.'
            : undefined,
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Payment failed',
        description: err instanceof Error ? err.message : 'Check payment inputs.',
        variant: 'error',
      });
    }
  };

  const handleVoid = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      billingService.voidInvoice(currentUser, invoice.id, voidReason);
      setVoidOpen(false);
      bumpDataVersion();
      addToast({ title: `Invoice ${invoice.number} voided`, variant: 'info' });
    } catch (err) {
      addToast({
        title: 'Void failed',
        description: err instanceof Error ? err.message : 'Cannot void invoice.',
        variant: 'error',
      });
    }
  };

  const handleApplyLateFee = () => {
    try {
      const feeInv = billingService.applyLateFee(currentUser, invoice.id);
      bumpDataVersion();
      addToast({
        title: `Late fee ${feeInv.number} applied`,
        description: formatMoney(feeInv.amountMinor, currency, locale),
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Cannot apply late fee',
        description: err instanceof Error ? err.message : 'Check late fee policy.',
        variant: 'error',
      });
    }
  };

  const handleWaiveLateFee = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      billingService.waiveLateFee(currentUser, invoice.id, waiveReason);
      setWaiveOpen(false);
      bumpDataVersion();
      addToast({ title: `Late fee ${invoice.number} waived`, variant: 'info' });
    } catch (err) {
      addToast({
        title: 'Waive failed',
        description: err instanceof Error ? err.message : 'Cannot waive late fee.',
        variant: 'error',
      });
    }
  };

  const handleSendReminder = () => {
    try {
      const res = billingService.sendInvoiceReminder(currentUser, invoice.id);
      bumpDataVersion();
      addToast({
        title: res.notified ? 'Reminder sent to tenant portal' : 'Reminder logged (no portal user)',
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Reminder failed',
        description: err instanceof Error ? err.message : 'Unable to send reminder.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <Link
            to="/billing/invoices"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            All Invoices
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-display font-bold font-mono">{invoice.number}</h1>
            <InvoiceStatusBadge status={invoice.status} />
            <span className="px-2 py-0.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800">
              {invoice.type}
            </span>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {building?.name ?? 'Building'} · Unit {unit?.unitNumber ?? '-'} · Tenant:{' '}
            {tenant ? (
              <Link to={`/tenants/${tenant.id}`} className="brand-text hover:underline font-medium">
                {tenant.fullName}
              </Link>
            ) : (
              invoice.tenantId
            )}
            {lease && (
              <>
                {' '}
                ·{' '}
                <Link to={`/leases/${lease.id}`} className="brand-text hover:underline">
                  View Lease
                </Link>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              setPrintPayload({
                mode: 'invoice',
                bundle: billingService.getPrintableInvoiceBundle(currentUser, invoice.id),
              })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <Printer className="w-4 h-4" />
            Print / PDF
          </button>

          {canRecordPayment && hasOpenPayable && (
            <button
              type="button"
              disabled={manualMethods.length === 0}
              onClick={openManualModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg brand-bg disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              Record Manual Payment
            </button>
          )}

          {canUpdateInvoice && hasOpenPayable && (
            <button
              type="button"
              onClick={handleSendReminder}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <Bell className="w-4 h-4" />
              Send Reminder
            </button>
          )}

          {canUpdateInvoice &&
            invoice.type === 'RENT' &&
            hasOpenPayable &&
            !hasActiveLateFeeChild && (
              <button
                type="button"
                onClick={handleApplyLateFee}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30"
              >
                <AlertTriangle className="w-4 h-4" />
                Apply Late Fee
              </button>
            )}

          {canUpdateInvoice &&
            invoice.type === 'LATE_FEE' &&
            invoice.status !== 'VOID' &&
            invoice.paidMinor === 0 && (
              <button
                type="button"
                onClick={() => {
                  setWaiveReason('');
                  setWaiveOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300"
              >
                Waive Late Fee
              </button>
            )}

          {canUpdateInvoice &&
            invoice.status !== 'VOID' &&
            invoice.status !== 'DRAFT' &&
            invoice.paidMinor === 0 && (
              <button
                type="button"
                onClick={() => {
                  setVoidReason('');
                  setVoidOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400"
              >
                <Ban className="w-4 h-4" />
                Void
              </button>
            )}
        </div>
      </div>

      {/* Parent / Child Links */}
      {(parentInvoice || childInvoices.length > 0) && (
        <div className="bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3 text-sm space-y-1">
          {parentInvoice && (
            <p>
              Linked to parent invoice:{' '}
              <Link
                to={`/billing/invoices/${parentInvoice.id}`}
                className="font-mono font-semibold brand-text hover:underline"
              >
                {parentInvoice.number}
              </Link>
            </p>
          )}
          {childInvoices.length > 0 && (
            <p>
              Related fee invoices:{' '}
              {childInvoices.map((c, idx) => (
                <React.Fragment key={c.id}>
                  {idx > 0 && ', '}
                  <Link
                    to={`/billing/invoices/${c.id}`}
                    className="font-mono font-semibold brand-text hover:underline"
                  >
                    {c.number} ({c.type}, {c.status})
                  </Link>
                </React.Fragment>
              ))}
            </p>
          )}
        </div>
      )}

      {/* Amounts Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500">Original Amount</p>
          <p className="text-xl font-display font-bold tabular-nums mt-1">
            {formatMoney(invoice.amountMinor, currency, locale)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500">Paid to Date</p>
          <p className="text-xl font-display font-bold tabular-nums mt-1 text-emerald-700 dark:text-emerald-400">
            {formatMoney(invoice.paidMinor, currency, locale)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500">Remaining Balance</p>
          <p className="text-xl font-display font-bold tabular-nums mt-1">
            {formatMoney(invoice.balanceMinor, currency, locale)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500">Due Date &amp; Period</p>
          <p className="text-sm font-semibold tabular-nums mt-1">{invoice.dueDate}</p>
          <p className="text-xs text-slate-500 tabular-nums">
            {invoice.periodStart} → {invoice.periodEnd}
          </p>
        </div>
      </div>

      {/* Payments & Receipts */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-display font-semibold flex items-center gap-2">
            <DollarSign className="w-4 h-4 brand-text" />
            Payments &amp; Receipts ({payments.length})
          </h2>
          <span className="text-xs text-slate-500 tabular-nums">
            {receipts.length} receipt(s) issued
          </span>
        </div>

        {payments.length === 0 ? (
          <p className="text-sm text-slate-500 py-4 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
            No payments recorded against this invoice yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-4">Date</th>
                  <th className="py-2 pr-4">Method &amp; Source</th>
                  <th className="py-2 pr-4">Reference / Details</th>
                  <th className="py-2 pr-4 text-right">Amount</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 text-right">Receipt / Proof</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {payments.map(({ payment, receipt, cheque, proofDocument }) => (
                  <tr key={payment.id}>
                    <td className="py-3 pr-4 text-xs tabular-nums whitespace-nowrap">
                      {payment.receivedAt.slice(0, 10)}
                    </td>
                    <td className="py-3 pr-4 text-xs">
                      <div className="font-semibold">{payment.method}</div>
                      <div className="text-slate-500">{payment.source}</div>
                    </td>
                    <td className="py-3 pr-4 text-xs">
                      <div className="font-mono">{payment.reference}</div>
                      {cheque && (
                        <div className="mt-1 flex items-center gap-1.5">
                          <span className="text-slate-500">
                            Chq #{cheque.chequeNumber} ({cheque.bankName})
                          </span>
                          <ChequeStatusBadge status={cheque.status} />
                        </div>
                      )}
                      {payment.failureReason && (
                        <div className="text-red-600 dark:text-red-400 mt-0.5">
                          {payment.failureReason}
                        </div>
                      )}
                      {payment.refundedMinor > 0 && (
                        <div className="text-amber-600 dark:text-amber-400 mt-0.5 tabular-nums">
                          Refunded: {formatMoney(payment.refundedMinor, currency, locale)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 pr-4 text-right font-semibold tabular-nums whitespace-nowrap">
                      {formatMoney(payment.amountMinor, currency, locale)}
                    </td>
                    <td className="py-3 pr-4">
                      <PaymentStatusBadge status={payment.status} />
                    </td>
                    <td className="py-3 text-right space-x-2 whitespace-nowrap">
                      {proofDocument && (
                        <a
                          href={proofDocument.dataUrl}
                          download={proofDocument.name}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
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
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Printer className="w-3 h-3" />
                          {receipt.number}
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

      {/* Ledger Entries */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-display font-semibold flex items-center gap-2">
            <BookMarked className="w-4 h-4 brand-text" />
            General Ledger Entries ({ledgerEntries.length})
          </h2>
          {can(currentUser, 'view', 'ledger') && (
            <Link to="/accounting/ledger" className="text-xs font-medium brand-text hover:underline">
              Open Full Ledger →
            </Link>
          )}
        </div>

        {ledgerEntries.length === 0 ? (
          <p className="text-sm text-slate-500">No ledger entries posted yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Ref</th>
                  <th className="py-2 pr-3">Account</th>
                  <th className="py-2 pr-3">Memo</th>
                  <th className="py-2 pr-3 text-right">Debit</th>
                  <th className="py-2 text-right">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {ledgerEntries.map((e) => (
                  <tr key={e.id}>
                    <td className="py-2 pr-3 tabular-nums whitespace-nowrap">{e.date}</td>
                    <td className="py-2 pr-3 font-mono">{e.refType}</td>
                    <td className="py-2 pr-3 font-medium">
                      {LEDGER_ACCOUNT_LABELS[e.account]}
                      {e.ownerId ? ` (${e.ownerId})` : ''}
                    </td>
                    <td className="py-2 pr-3 text-slate-600 dark:text-slate-300">{e.memo}</td>
                    <td className="py-2 pr-3 text-right tabular-nums font-medium">
                      {e.debitMinor > 0 ? formatMoney(e.debitMinor, currency, locale) : '-'}
                    </td>
                    <td className="py-2 text-right tabular-nums font-medium">
                      {e.creditMinor > 0 ? formatMoney(e.creditMinor, currency, locale) : '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Manual Payment Modal */}
      {manualOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleManualSubmit}
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4 my-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">
                Record Manual Payment ({invoice.number})
              </h2>
              <button
                type="button"
                onClick={() => setManualOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="mpay-method" className="block text-xs font-medium mb-1">
                  Method *
                </label>
                <select
                  id="mpay-method"
                  value={payMethod}
                  onChange={(e) =>
                    setPayMethod(e.target.value as 'CASH' | 'BANK_TRANSFER' | 'CHEQUE')
                  }
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {manualMethods.map((m) => (
                    <option key={m} value={m}>
                      {m === 'BANK_TRANSFER'
                        ? 'Bank Transfer'
                        : m === 'CASH'
                        ? 'Cash'
                        : 'Cheque (PDC / Current)'}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="mpay-amt" className="block text-xs font-medium mb-1">
                  Amount ({currency}) *
                </label>
                <input
                  id="mpay-amt"
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={fromMinorUnits(invoice.balanceMinor, currency)}
                  required
                  value={payAmountMajor}
                  onChange={(e) => setPayAmountMajor(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="mpay-ref" className="block text-xs font-medium mb-1">
                  Reference / Receipt Note *
                </label>
                <input
                  id="mpay-ref"
                  required
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="e.g. CASH-FRONT-042 or WIRE-8841"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="mpay-date" className="block text-xs font-medium mb-1">
                  Received Date *
                </label>
                <input
                  id="mpay-date"
                  type="date"
                  required
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>

              {payMethod === 'CHEQUE' && (
                <>
                  <div>
                    <label htmlFor="mpay-chq-num" className="block text-xs font-medium mb-1">
                      Cheque Number *
                    </label>
                    <input
                      id="mpay-chq-num"
                      required
                      value={chequeNumber}
                      onChange={(e) => setChequeNumber(e.target.value)}
                      placeholder="e.g. 004812"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="mpay-chq-bank" className="block text-xs font-medium mb-1">
                      Issuing Bank *
                    </label>
                    <input
                      id="mpay-chq-bank"
                      required
                      value={bankName}
                      onChange={(e) => setBankName(e.target.value)}
                      placeholder="e.g. Emirates NBD"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="mpay-chq-date" className="block text-xs font-medium mb-1">
                      Cheque Date (Maturity) *
                    </label>
                    <input
                      id="mpay-chq-date"
                      type="date"
                      required
                      value={chequeDate}
                      onChange={(e) => setChequeDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Cheques start as RECEIVED and do not reduce invoice balance until cleared.
                    </p>
                  </div>
                </>
              )}

              <div className="sm:col-span-2">
                <label htmlFor="mpay-proof" className="block text-xs font-medium mb-1">
                  Optional Proof Document (PDF, JPG, PNG · max 5 MB)
                </label>
                <input
                  id="mpay-proof"
                  type="file"
                  accept="application/pdf,image/jpeg,image/png"
                  onChange={handleProofSelect}
                  className="w-full text-xs file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-medium file:bg-slate-100 dark:file:bg-slate-800"
                />
                {proofFile && (
                  <p className="text-xs text-emerald-600 mt-1">
                    Attached: {proofFile.name} ({Math.round(proofFile.sizeBytes / 1024)} KB)
                  </p>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setManualOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-medium rounded-lg brand-bg">
                {payMethod === 'CHEQUE' ? 'Log Received Cheque' : 'Record & Issue Receipt'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Void Modal */}
      {voidOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleVoid}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold text-red-600 dark:text-red-400">
                Void Invoice {invoice.number}
              </h2>
              <button
                type="button"
                onClick={() => setVoidOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Voiding posts a balanced reversal entry to the general ledger and sets balance due to
              0.
            </p>
            <div>
              <label htmlFor="void-reason" className="block text-xs font-medium mb-1">
                Reason *
              </label>
              <input
                id="void-reason"
                required
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="e.g. Duplicate billing or lease adjustment"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setVoidOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium rounded-lg bg-red-600 text-white hover:bg-red-700"
              >
                Confirm Void
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Waive Late Fee Modal */}
      {waiveOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleWaiveLateFee}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">
                Waive Late Fee {invoice.number}
              </h2>
              <button
                type="button"
                onClick={() => setWaiveOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {invoice.amountMinor > billingSettings.refundWaiveAdminThresholdMinor &&
              currentUser.role !== 'AGENCY_ADMIN' && (
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Fee exceeds the{' '}
                    {formatMoney(
                      billingSettings.refundWaiveAdminThresholdMinor,
                      currency,
                      locale
                    )}{' '}
                    dual-approval threshold. An Agency Admin must waive this fee.
                  </span>
                </div>
              )}

            <div>
              <label htmlFor="waive-reason" className="block text-xs font-medium mb-1">
                Waiver Reason *
              </label>
              <input
                id="waive-reason"
                required
                value={waiveReason}
                onChange={(e) => setWaiveReason(e.target.value)}
                placeholder="e.g. One-time goodwill waiver"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setWaiveOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-medium rounded-lg brand-bg">
                Confirm Waiver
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
