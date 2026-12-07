import { Printer, X } from 'lucide-react';
import { useT } from '@/src/i18n/translations';
import { formatMoney } from '@/src/lib/money';
import type { PrintableInvoiceBundle, PrintableReceiptBundle } from '@/src/services/billingService';
import { useAppStore } from '@/src/store/useAppStore';

export type PrintModalPayload =
  | { mode: 'invoice'; bundle: PrintableInvoiceBundle }
  | { mode: 'receipt'; bundle: PrintableReceiptBundle };

export function PrintInvoiceReceiptModal({
  payload,
  onClose,
}: {
  payload: PrintModalPayload | null;
  onClose: () => void;
}) {
  const { t } = useT();
  const useArabicIndicDigits = useAppStore((s) => s.useArabicIndicDigits);
  if (!payload) return null;

  const org = payload.bundle.organization;
  const currency = org.currency;
  const locale = org.locale;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/70 flex items-start justify-center p-4 sm:p-6 overflow-y-auto print-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-3xl bg-white text-slate-900 rounded-xl shadow-2xl border border-slate-200 overflow-hidden my-auto print-sheet">
        {/* Toolbar (hidden on print) */}
        <div className="no-print px-6 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
          <span className="text-sm font-semibold text-slate-700">
            {payload.mode === 'invoice'
              ? `Invoice ${payload.bundle.invoice.number}`
              : `Payment Receipt ${payload.bundle.receipt.number}`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg brand-bg"
            >
              <Printer className="w-3.5 h-3.5" />
              {t('common.printSavePdf', 'Print / Save PDF')}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close print preview"
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Document */}
        {payload.mode === 'invoice' ? (
          <div className="p-8 space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-6">
              <div className="flex items-center gap-3">
                {org.logo ? (
                  <img
                    src={org.logo}
                    alt={org.name}
                    className="w-12 h-12 rounded-lg object-cover border border-slate-200"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-lg bg-teal-700 text-white font-display font-bold flex items-center justify-center">
                    RF
                  </div>
                )}
                <div>
                  <h1 className="text-xl font-display font-bold">{org.name}</h1>
                  <p className="text-xs text-slate-500">Tax &amp; Rental Billing Statement</p>
                </div>
              </div>
              <div className="text-end">
                <p className="text-xs uppercase tracking-wider text-slate-500 font-semibold">
                  Invoice
                </p>
                <p className="text-lg font-mono font-bold">
                  <bdi dir="ltr">{payload.bundle.invoice.number}</bdi>
                </p>
                <p className="text-xs text-slate-600 mt-1 tabular-nums">
                  Status: <span className="font-semibold">{payload.bundle.invoice.status}</span>
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-sm">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">
                  Bill To
                </p>
                <p className="font-semibold">{payload.bundle.tenant?.fullName ?? 'Tenant'}</p>
                <p className="text-xs text-slate-600">
                  <bdi dir="ltr">{payload.bundle.tenant?.email}</bdi>
                </p>
                <p className="text-xs text-slate-600">
                  <bdi dir="ltr">{payload.bundle.tenant?.phone}</bdi>
                </p>
              </div>
              <div className="sm:text-end">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">
                  Property &amp; Dates
                </p>
                <p className="font-semibold">
                  {payload.bundle.building?.name ?? 'Building'} · Unit{' '}
                  <bdi dir="ltr">{payload.bundle.unit?.unitNumber ?? '-'}</bdi>
                </p>
                <p className="text-xs text-slate-600 tabular-nums">
                  Issued: <bdi dir="ltr">{payload.bundle.invoice.createdAt.slice(0, 10)}</bdi>
                </p>
                <p className="text-xs text-slate-600 tabular-nums">
                  Due Date: <bdi dir="ltr">{payload.bundle.invoice.dueDate}</bdi>
                </p>
              </div>
            </div>

            <table className="w-full text-start border-collapse text-sm border border-slate-200">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Description</th>
                  <th className="py-2.5 px-4">Billing Period</th>
                  <th className="py-2.5 px-4 text-end">Amount</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="py-3 px-4 font-medium">
                    {payload.bundle.invoice.type.replace('_', ' ')} Charge
                  </td>
                  <td className="py-3 px-4 text-xs tabular-nums text-slate-600">
                    <bdi dir="ltr">
                      {payload.bundle.invoice.periodStart} → {payload.bundle.invoice.periodEnd}
                    </bdi>
                  </td>
                  <td className="py-3 px-4 text-end font-semibold tabular-nums">
                    {formatMoney(
                      payload.bundle.invoice.amountMinor,
                      currency,
                      locale,
                      useArabicIndicDigits
                    )}
                  </td>
                </tr>
              </tbody>
            </table>

            <div className="flex justify-end">
              <div className="w-full max-w-xs space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-slate-600">Subtotal</span>
                  <span className="font-medium tabular-nums">
                    {formatMoney(
                      payload.bundle.invoice.amountMinor,
                      currency,
                      locale,
                      useArabicIndicDigits
                    )}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Total Paid</span>
                  <span className="font-medium tabular-nums text-emerald-700">
                    -{formatMoney(
                      payload.bundle.invoice.paidMinor,
                      currency,
                      locale,
                      useArabicIndicDigits
                    )}
                  </span>
                </div>
                <div className="flex justify-between pt-2 border-t border-slate-300 font-bold text-base">
                  <span>Balance Due</span>
                  <span className="tabular-nums">
                    {formatMoney(
                      payload.bundle.invoice.balanceMinor,
                      currency,
                      locale,
                      useArabicIndicDigits
                    )}
                  </span>
                </div>
              </div>
            </div>

            {payload.bundle.payments.length > 0 && (
              <div className="pt-4 border-t border-slate-200 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Payment History
                </p>
                <div className="space-y-1 text-xs">
                  {payload.bundle.payments.map((p) => (
                    <div key={p.id} className="flex justify-between tabular-nums text-slate-700">
                      <span>
                        {p.receivedAt.slice(0, 10)} · {p.method} ({p.reference}) [{p.status}]
                      </span>
                      <span className="font-semibold">
                        {formatMoney(p.amountMinor, currency, locale)}
                        {p.refundedMinor > 0
                          ? ` (Refunded ${formatMoney(p.refundedMinor, currency, locale)})`
                          : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="p-8 space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-6">
              <div className="flex items-center gap-3">
                {org.logo ? (
                  <img
                    src={org.logo}
                    alt={org.name}
                    className="w-12 h-12 rounded-lg object-cover border border-slate-200"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-lg bg-teal-700 text-white font-display font-bold flex items-center justify-center">
                    RF
                  </div>
                )}
                <div>
                  <h1 className="text-xl font-display font-bold">{org.name}</h1>
                  <p className="text-xs text-slate-500">Official Payment Receipt</p>
                </div>
              </div>
              <div className="text-end">
                <p className="text-xs uppercase tracking-wider text-slate-500 font-semibold">
                  Receipt Number
                </p>
                <p className="text-lg font-mono font-bold">
                  <bdi dir="ltr">{payload.bundle.receipt.number}</bdi>
                </p>
                <p className="text-xs text-slate-600 mt-1 tabular-nums">
                  Issued: <bdi dir="ltr">{payload.bundle.receipt.issuedAt.slice(0, 10)}</bdi>
                </p>
              </div>
            </div>

            {payload.bundle.payment.refundedMinor > 0 && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                <strong>Refund Notice:</strong>{' '}
                {formatMoney(
                  payload.bundle.payment.refundedMinor,
                  currency,
                  locale,
                  useArabicIndicDigits
                )}{' '}
                of this payment was subsequently refunded ({payload.bundle.payment.status}).
              </div>
            )}

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm bg-slate-50 border border-slate-200 rounded-lg p-5">
              <div>
                <dt className="text-xs text-slate-500">Received From</dt>
                <dd className="font-semibold mt-0.5">
                  {payload.bundle.tenant?.fullName ?? 'Tenant'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Property / Unit</dt>
                <dd className="font-semibold mt-0.5">
                  {payload.bundle.building?.name ?? 'Building'} · Unit{' '}
                  <bdi dir="ltr">{payload.bundle.unit?.unitNumber ?? '-'}</bdi>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Invoice Reference</dt>
                <dd className="font-mono font-semibold mt-0.5">
                  <bdi dir="ltr">{payload.bundle.invoice.number}</bdi> ({payload.bundle.invoice.type})
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Payment Method &amp; Reference</dt>
                <dd className="font-medium mt-0.5">
                  {payload.bundle.payment.method} ·{' '}
                  <bdi dir="ltr" className="font-mono text-xs">
                    {payload.bundle.payment.reference}
                  </bdi>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Payment Date</dt>
                <dd className="tabular-nums mt-0.5">
                  <bdi dir="ltr">{new Date(payload.bundle.payment.receivedAt).toLocaleString()}</bdi>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Gateway Ref</dt>
                <dd className="font-mono text-xs mt-0.5">
                  <bdi dir="ltr">{payload.bundle.payment.gatewayRef ?? 'Manual Entry'}</bdi>
                </dd>
              </div>
            </dl>

            <div className="border border-slate-200 rounded-lg p-5 space-y-2.5 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-600">Amount Paid</span>
                <span className="text-xl font-display font-bold tabular-nums text-emerald-700">
                  {formatMoney(
                    payload.bundle.receipt.amountMinor,
                    currency,
                    locale,
                    useArabicIndicDigits
                  )}
                </span>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-200">
                <span className="text-slate-600">Invoice Balance After Payment</span>
                <span className="font-semibold tabular-nums">
                  {formatMoney(
                    payload.bundle.receipt.balanceAfterMinor,
                    currency,
                    locale,
                    useArabicIndicDigits
                  )}
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-500 text-center pt-4 border-t border-slate-200">
              This receipt was generated electronically by {org.name} via RentFlow and is valid
              without a physical signature.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
