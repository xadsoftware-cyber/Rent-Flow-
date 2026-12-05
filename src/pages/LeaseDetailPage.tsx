import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ConfirmDialog } from '@/src/components/ConfirmDialog';
import { DocumentManager } from '@/src/components/DocumentManager';
import { InvoiceStatusBadge, LeaseStatusBadge } from '@/src/components/StatusBadge';
import { addDaysIso, addMonthsIso, todayIsoDate } from '@/src/lib/date';
import { AuthorizationError } from '@/src/lib/errors';
import { formatMoney, toMinorUnits } from '@/src/lib/money';
import { ForbiddenPage } from '@/src/pages/ForbiddenPage';
import { leaseService } from '@/src/services/leaseService';
import { can } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

export function LeaseDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [activateOpen, setActivateOpen] = useState(false);

  // Renew modal
  const [renewOpen, setRenewOpen] = useState(false);
  const [renewStart, setRenewStart] = useState('');
  const [renewEnd, setRenewEnd] = useState('');
  const [rentIncreasePct, setRentIncreasePct] = useState('5');
  const [renewNotes, setRenewNotes] = useState('');

  // Terminate modal
  const [terminateOpen, setTerminateOpen] = useState(false);
  const [terminationDate, setTerminationDate] = useState(todayIsoDate());
  const [terminationReason, setTerminationReason] = useState('');
  const [deductionsMajor, setDeductionsMajor] = useState('0');
  const [deductionNotes, setDeductionNotes] = useState('');

  const lookup = useMemo(() => {
    if (!currentUser) return { bundle: null, forbidden: false };
    try {
      return { bundle: leaseService.getLeaseDetail(currentUser, id), forbidden: false };
    } catch (err) {
      if (err instanceof AuthorizationError) {
        return { bundle: null, forbidden: true, reason: err.message };
      }
      return { bundle: null, forbidden: false };
    }
  }, [currentUser, id, dataVersion]);

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const terminationPreview = useMemo(() => {
    if (!currentUser || !lookup.bundle || !terminateOpen) return null;
    try {
      return leaseService.previewEarlyTermination(
        currentUser,
        lookup.bundle.lease.id,
        terminationDate,
        toMinorUnits(deductionsMajor, currency)
      );
    } catch {
      return null;
    }
  }, [currentUser, lookup.bundle, terminateOpen, terminationDate, deductionsMajor, currency]);

  if (!currentUser) return null;
  if (lookup.forbidden) return <ForbiddenPage reason={lookup.reason} />;

  if (!lookup.bundle) {
    return (
      <div className="py-12 text-center space-y-3">
        <h1 className="text-xl font-display font-bold">Lease not found</h1>
        <Link to="/leases" className="inline-flex px-4 py-2 text-sm font-medium rounded-lg brand-bg">
          Back to Leases
        </Link>
      </div>
    );
  }

  const { lease, unit, building, tenant, invoices, documents, renewalChild, renewalParent } =
    lookup.bundle;

  const canModify = can(currentUser, 'update', 'lease', unit?.buildingId);

  const openRenewModal = () => {
    const nextStart = addDaysIso(lease.endDate, 1);
    const nextEnd = addDaysIso(addMonthsIso(nextStart, 12), -1);
    setRenewStart(nextStart);
    setRenewEnd(nextEnd);
    setRentIncreasePct('5');
    setRenewNotes('');
    setRenewOpen(true);
  };

  const handleRenewSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = leaseService.renewLease(currentUser, lease.id, {
        startDate: renewStart,
        endDate: renewEnd,
        rentIncreasePercent: Number(rentIncreasePct),
        notes: renewNotes,
      });
      setRenewOpen(false);
      bumpDataVersion();
      addToast({ title: 'Renewal draft lease created', variant: 'success' });
      navigate(`/leases/${created.id}`);
    } catch (err) {
      addToast({
        title: 'Renewal failed',
        description: err instanceof Error ? err.message : 'Check renewal dates.',
        variant: 'error',
      });
    }
  };

  const handleTerminateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = leaseService.terminateLeaseEarly(currentUser, lease.id, {
        terminationDate,
        terminationReason,
        deductionsMinor: toMinorUnits(deductionsMajor, currency),
        deductionNotes,
      });
      setTerminateOpen(false);
      bumpDataVersion();
      addToast({
        title: 'Lease terminated early',
        description: `${res.voidedCount} invoice(s) voided. Unit is now VACANT.`,
        variant: 'info',
      });
    } catch (err) {
      addToast({
        title: 'Termination failed',
        description: err instanceof Error ? err.message : 'Check termination details.',
        variant: 'error',
      });
    }
  };

  const totalNonVoidMinor = invoices
    .filter((i) => i.status !== 'VOID')
    .reduce((acc, i) => acc + i.amountMinor, 0);

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            to="/leases"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Leases Directory
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-display font-bold tracking-tight">
              {building?.name ?? 'Building'} · Unit {unit?.unitNumber ?? lease.unitId}
            </h1>
            <LeaseStatusBadge status={lease.status} />
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Tenant:{' '}
            {tenant ? (
              <Link to={`/tenants/${tenant.id}`} className="brand-text hover:underline font-medium">
                {tenant.fullName}
              </Link>
            ) : (
              lease.tenantId
            )}{' '}
            ·{' '}
            {unit && (
              <Link to={`/units/${unit.id}`} className="brand-text hover:underline">
                View Unit
              </Link>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {canModify && lease.status === 'DRAFT' && (
            <button
              type="button"
              onClick={() => setActivateOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg brand-bg"
            >
              <CheckCircle2 className="w-4 h-4" />
              Activate Lease
            </button>
          )}
          {canModify &&
            (lease.status === 'ACTIVE' ||
              lease.status === 'EXPIRING' ||
              lease.status === 'EXPIRED') &&
            !renewalChild && (
              <button
                type="button"
                onClick={openRenewModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <RefreshCw className="w-4 h-4" />
                Renew Lease
              </button>
            )}
          {canModify && (lease.status === 'ACTIVE' || lease.status === 'EXPIRING') && (
            <button
              type="button"
              onClick={() => {
                const defaultTermDate =
                  todayIsoDate() >= lease.startDate && todayIsoDate() <= lease.endDate
                    ? todayIsoDate()
                    : lease.startDate;
                setTerminationDate(defaultTermDate);
                setTerminationReason('');
                setDeductionsMajor('0');
                setDeductionNotes('');
                setTerminateOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 bg-white dark:bg-slate-900"
            >
              <XCircle className="w-4 h-4" />
              Terminate Early
            </button>
          )}
        </div>
      </div>

      {/* Renewal Links Banner */}
      {(renewalParent || renewalChild) && (
        <div className="bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3 text-sm flex flex-wrap items-center justify-between gap-2">
          {renewalParent && (
            <span>
              Renewed from previous contract:{' '}
              <Link to={`/leases/${renewalParent.id}`} className="brand-text font-medium hover:underline">
                {renewalParent.startDate} to {renewalParent.endDate}
              </Link>
            </span>
          )}
          {renewalChild && (
            <span>
              Renewal contract drafted:{' '}
              <Link to={`/leases/${renewalChild.id}`} className="brand-text font-medium hover:underline">
                {renewalChild.startDate} to {renewalChild.endDate} ({renewalChild.status})
              </Link>
            </span>
          )}
        </div>
      )}

      {/* Key Terms */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
            <dt className="text-xs text-slate-500 dark:text-slate-400">Lease Term</dt>
            <dd className="text-sm font-semibold tabular-nums mt-0.5">
              {lease.startDate} → {lease.endDate}
            </dd>
          </div>
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
            <dt className="text-xs text-slate-500 dark:text-slate-400">Rent ({lease.frequency})</dt>
            <dd className="text-base font-display font-bold tabular-nums mt-0.5">
              {formatMoney(lease.rentAmountMinor, currency, locale)}
            </dd>
          </div>
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
            <dt className="text-xs text-slate-500 dark:text-slate-400">Security Deposit</dt>
            <dd className="text-base font-semibold tabular-nums mt-0.5">
              {formatMoney(lease.securityDepositMinor, currency, locale)}
            </dd>
          </div>
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
            <dt className="text-xs text-slate-500 dark:text-slate-400">Billing Rules</dt>
            <dd className="text-sm font-semibold tabular-nums mt-0.5">
              Day {lease.dueDay} · {lease.gracePeriodDays}d grace ·{' '}
              {lease.autoRenew ? 'Auto-renew' : 'Manual'}
            </dd>
          </div>
        </dl>

        {lease.notes && (
          <p className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 text-sm text-slate-600 dark:text-slate-300">
            <span className="font-medium text-slate-800 dark:text-slate-100">Notes: </span>
            {lease.notes}
          </p>
        )}
      </section>

      {/* Termination & Deposit Settlement Summary */}
      {lease.status === 'TERMINATED' && (
        <section className="bg-red-50/70 dark:bg-red-950/20 border border-red-200 dark:border-red-900 rounded-xl p-6 space-y-3">
          <h2 className="text-base font-display font-semibold text-red-900 dark:text-red-200">
            Early Termination Summary
          </h2>
          <p className="text-sm text-red-800 dark:text-red-300">
            Effective Date: <span className="font-mono font-semibold">{lease.terminationDate}</span>{' '}
            · Reason: {lease.terminationReason}
          </p>
          {lease.depositSettlement && (
            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
              <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900">
                <dt className="text-xs text-slate-500">Deposit Held</dt>
                <dd className="text-sm font-bold tabular-nums mt-0.5">
                  {formatMoney(lease.depositSettlement.depositHeldMinor, currency, locale)}
                </dd>
              </div>
              <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900">
                <dt className="text-xs text-slate-500">Deductions</dt>
                <dd className="text-sm font-bold tabular-nums mt-0.5">
                  {formatMoney(lease.depositSettlement.deductionsMinor, currency, locale)}
                </dd>
              </div>
              <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900">
                <dt className="text-xs text-slate-500">Net Deposit Return (Informational)</dt>
                <dd className="text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                  {formatMoney(lease.depositSettlement.amountToReturnMinor, currency, locale)}
                </dd>
              </div>
            </dl>
          )}
        </section>
      )}

      {/* Invoice Schedule */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-display font-semibold">
              Invoice Schedule ({invoices.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Active non-void total: {formatMoney(totalNonVoidMinor, currency, locale)}
            </p>
          </div>
        </div>

        {invoices.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400 py-4 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
            Activate this DRAFT lease to issue the deposit and scheduled rent invoices.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pr-4">Invoice #</th>
                  <th className="py-2.5 pr-4">Type</th>
                  <th className="py-2.5 pr-4">Period</th>
                  <th className="py-2.5 pr-4">Due Date</th>
                  <th className="py-2.5 pr-4 text-right">Amount</th>
                  <th className="py-2.5 pr-4 text-right">Paid</th>
                  <th className="py-2.5 pr-4 text-right">Balance</th>
                  <th className="py-2.5 pl-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {invoices.map((inv) => (
                  <tr key={inv.id} className={inv.status === 'VOID' ? 'opacity-50' : ''}>
                    <td className="py-3 pr-4 font-mono text-xs font-semibold">
                      <Link
                        to={`/billing/invoices/${inv.id}`}
                        className="brand-text hover:underline"
                      >
                        {inv.number}
                      </Link>
                    </td>
                    <td className="py-3 pr-4 text-xs">{inv.type}</td>
                    <td className="py-3 pr-4 text-xs tabular-nums">
                      {inv.periodStart} → {inv.periodEnd}
                    </td>
                    <td className="py-3 pr-4 text-xs tabular-nums">{inv.dueDate}</td>
                    <td className="py-3 pr-4 text-right font-semibold tabular-nums">
                      {formatMoney(inv.amountMinor, currency, locale)}
                    </td>
                    <td className="py-3 pr-4 text-right tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatMoney(inv.paidMinor, currency, locale)}
                    </td>
                    <td className="py-3 pr-4 text-right font-semibold tabular-nums">
                      {formatMoney(inv.balanceMinor, currency, locale)}
                    </td>
                    <td className="py-3 pl-4">
                      <InvoiceStatusBadge status={inv.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <DocumentManager
        entityType="LEASE"
        entityId={lease.id}
        documents={documents}
        title="Lease Agreements & Addenda"
      />

      {/* Activate Confirm */}
      <ConfirmDialog
        open={activateOpen}
        title="Activate this lease?"
        description="Activating will set the unit to OCCUPIED and issue the security deposit invoice plus the full rent schedule."
        confirmLabel="Activate & Issue Invoices"
        onCancel={() => setActivateOpen(false)}
        onConfirm={() => {
          setActivateOpen(false);
          try {
            const res = leaseService.activateLease(currentUser, lease.id);
            bumpDataVersion();
            addToast({
              title: 'Lease activated',
              description: `${res.invoicesCreated.length} invoice(s) generated.`,
              variant: 'success',
            });
          } catch (err) {
            addToast({
              title: 'Activation failed',
              description: err instanceof Error ? err.message : 'Unable to activate lease.',
              variant: 'error',
            });
          }
        }}
      />

      {/* Renew Modal */}
      {renewOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleRenewSubmit}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">Renew Lease Contract</h2>
              <button
                type="button"
                onClick={() => setRenewOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="rnw-start" className="block text-xs font-medium mb-1">
                  New Start Date
                </label>
                <input
                  id="rnw-start"
                  type="date"
                  required
                  value={renewStart}
                  onChange={(e) => setRenewStart(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="rnw-end" className="block text-xs font-medium mb-1">
                  New End Date
                </label>
                <input
                  id="rnw-end"
                  type="date"
                  required
                  value={renewEnd}
                  onChange={(e) => setRenewEnd(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="rnw-inc" className="block text-xs font-medium mb-1">
                  Optional Rent Adjustment (%)
                </label>
                <input
                  id="rnw-inc"
                  type="number"
                  step="0.1"
                  value={rentIncreasePct}
                  onChange={(e) => setRentIncreasePct(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
                <p className="text-xs text-slate-500 mt-1 tabular-nums">
                  Projected rent:{' '}
                  {formatMoney(
                    Math.round(
                      lease.rentAmountMinor * (1 + (Number(rentIncreasePct) || 0) / 100)
                    ),
                    currency,
                    locale
                  )}
                </p>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="rnw-notes" className="block text-xs font-medium mb-1">
                  Notes
                </label>
                <textarea
                  id="rnw-notes"
                  rows={2}
                  value={renewNotes}
                  onChange={(e) => setRenewNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenewOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-medium rounded-lg brand-bg">
                Create Renewal Draft
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Early Termination Modal */}
      {terminateOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleTerminateSubmit}
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4 my-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold text-red-700 dark:text-red-400">
                Early Lease Termination
              </h2>
              <button
                type="button"
                onClick={() => setTerminateOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="trm-date" className="block text-xs font-medium mb-1">
                  Termination Date *
                </label>
                <input
                  id="trm-date"
                  type="date"
                  min={lease.startDate}
                  max={lease.endDate}
                  required
                  value={terminationDate}
                  onChange={(e) => setTerminationDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="trm-ded" className="block text-xs font-medium mb-1">
                  Deposit Deductions ({currency})
                </label>
                <input
                  id="trm-ded"
                  type="number"
                  min={0}
                  step="0.01"
                  value={deductionsMajor}
                  onChange={(e) => setDeductionsMajor(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="trm-reason" className="block text-xs font-medium mb-1">
                  Termination Reason *
                </label>
                <input
                  id="trm-reason"
                  required
                  value={terminationReason}
                  onChange={(e) => setTerminationReason(e.target.value)}
                  placeholder="e.g. Mutual early exit / Tenant relocation"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="trm-ded-notes" className="block text-xs font-medium mb-1">
                  Deduction Notes
                </label>
                <input
                  id="trm-ded-notes"
                  value={deductionNotes}
                  onChange={(e) => setDeductionNotes(e.target.value)}
                  placeholder="Painting, deep cleaning, or keys..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            {terminationPreview && (
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs space-y-1.5">
                <p className="font-semibold text-slate-800 dark:text-slate-100">
                  Impact Preview
                </p>
                <p>
                  Invoices to void:{' '}
                  <strong className="tabular-nums">
                    {terminationPreview.invoicesToVoid.length}
                  </strong>
                </p>
                {terminationPreview.proratedFinalInvoice && (
                  <p>
                    Prorated final rent invoice (replaces{' '}
                    {terminationPreview.proratedFinalInvoice.replacedInvoiceNumber}):{' '}
                    <strong className="tabular-nums">
                      {formatMoney(
                        terminationPreview.proratedFinalInvoice.amountMinor,
                        currency,
                        locale
                      )}
                    </strong>{' '}
                    ({terminationPreview.proratedFinalInvoice.periodStart} →{' '}
                    {terminationPreview.proratedFinalInvoice.periodEnd})
                  </p>
                )}
                <p>
                  Informational net deposit return:{' '}
                  <strong className="tabular-nums">
                    {formatMoney(
                      terminationPreview.depositSettlement.amountToReturnMinor,
                      currency,
                      locale
                    )}
                  </strong>
                </p>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTerminateOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium rounded-lg bg-red-600 text-white hover:bg-red-700"
              >
                Confirm Termination
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
