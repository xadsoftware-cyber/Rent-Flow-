import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Bell,
  Building2,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  DollarSign,
  Download,
  FileSpreadsheet,
  FileText,
  Flag,
  Hammer,
  Lock,
  MessageSquare,
  Plus,
  Printer,
  ShieldCheck,
  Star,
  Upload,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { AssistantWidget } from '@/src/components/AssistantWidget';
import { DocumentManager } from '@/src/components/DocumentManager';
import { NotificationPreferencesPanel } from '@/src/components/NotificationPreferencesPanel';
import {
  PrintInvoiceReceiptModal,
  type PrintModalPayload,
} from '@/src/components/PrintInvoiceReceiptModal';
import {
  ApprovalStatusBadge,
  InvoiceStatusBadge,
  LeaseStatusBadge,
  PaymentStatusBadge,
  PayoutStatusBadge,
  SettlementStatusBadge,
  StatementStatusBadge,
  TicketStatusBadge,
  TicketUrgencyBadge,
  UnitStatusBadge,
  VendorJobStatusBadge,
} from '@/src/components/StatusBadge';
import type { ApprovalRequest, Invoice, PaymentMethod } from '@/src/domain/types';
import { useT } from '@/src/i18n/translations';
import { buildCsv, downloadCsv, formatCsvDecimal } from '@/src/lib/csv';
import { todayIsoDate } from '@/src/lib/date';
import { compressMaintenancePhoto } from '@/src/lib/imageCompression';
import { formatMoney, fromMinorUnits, minorDecimals, toMinorUnits } from '@/src/lib/money';
import { aiService } from '@/src/services/aiService';
import { billingService } from '@/src/services/billingService';
import {
  maintenanceService,
  type MaintenanceFileInput,
} from '@/src/services/maintenanceService';
import { portalService, type VendorPortalJobRow } from '@/src/services/portalService';
import { useAppStore } from '@/src/store/useAppStore';

async function readInvoiceUpload(file: File): Promise<MaintenanceFileInput> {
  if (file.type === 'application/pdf') {
    if (file.size > 5 * 1024 * 1024) {
      throw new Error(`File "${file.name}" exceeds the 5 MB limit.`);
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () =>
        typeof reader.result === 'string'
          ? resolve(reader.result)
          : reject(new Error('Failed to read file.'));
      reader.onerror = () => reject(new Error('Failed to read file.'));
      reader.readAsDataURL(file);
    });
    return { name: file.name, mimeType: 'application/pdf', sizeBytes: file.size, dataUrl };
  }
  return compressMaintenancePhoto(file);
}

export function PortalHomePage() {
  const { t } = useT();
  const navigate = useNavigate();
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const useArabicIndicDigits = useAppStore((s) => s.useArabicIndicDigits);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const refreshOrganization = useAppStore((s) => s.refreshOrganization);
  const addToast = useAppStore((s) => s.addToast);

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const handleToggleConsent = (patch: { aiPersonalization?: boolean; aiShareImages?: boolean }) => {
    if (!currentUser) return;
    try {
      aiService.updateUserConsent(currentUser, patch);
      refreshOrganization();
      addToast({ title: 'AI privacy preferences updated', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Unable to update preferences',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    }
  };

  // Tenant Billing State
  const [invoiceFilter, setInvoiceFilter] = useState<'ALL' | 'OPEN' | 'OVERDUE' | 'PAID'>('ALL');
  const [payModalInvoice, setPayModalInvoice] = useState<Invoice | null>(null);
  const [payMode, setPayMode] = useState<'FULL' | 'PARTIAL'>('FULL');
  const [partialMajor, setPartialMajor] = useState('');
  const [payMethod, setPayMethod] = useState<'CARD' | 'BANK_TRANSFER'>('CARD');
  const [payBusy, setPayBusy] = useState(false);
  const [printPayload, setPrintPayload] = useState<PrintModalPayload | null>(null);

  // Owner Approval & Dispute Modals
  const [rejectTarget, setRejectTarget] = useState<ApprovalRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [disputeTicketId, setDisputeTicketId] = useState<string | null>(null);
  const [disputeReason, setDisputeReason] = useState('');

  // Vendor Portal State
  const [vendorTab, setVendorTab] = useState<'ACTIVE' | 'HISTORY' | 'EARNINGS'>('ACTIVE');
  const [declineJobId, setDeclineJobId] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState('');
  const [scheduleJob, setScheduleJob] = useState<VendorPortalJobRow | null>(null);
  const [schedDate, setSchedDate] = useState(new Date().toISOString().slice(0, 10));
  const [schedStart, setSchedStart] = useState('09:00');
  const [schedEnd, setSchedEnd] = useState('12:00');
  const [startJobRow, setStartJobRow] = useState<VendorPortalJobRow | null>(null);
  const [beforePhotos, setBeforePhotos] = useState<MaintenanceFileInput[]>([]);
  const [completeJobRow, setCompleteJobRow] = useState<VendorPortalJobRow | null>(null);
  const [afterPhotos, setAfterPhotos] = useState<MaintenanceFileInput[]>([]);
  const [labourMajor, setLabourMajor] = useState('0');
  const [materialsMajor, setMaterialsMajor] = useState('0');
  const [otherMajor, setOtherMajor] = useState('0');
  const [vendorInvoice, setVendorInvoice] = useState<MaintenanceFileInput | null>(null);
  const [completeNotes, setCompleteNotes] = useState('');
  const [commentTicketId, setCommentTicketId] = useState<string | null>(null);
  const [vendorCommentBody, setVendorCommentBody] = useState('');

  const tenantData = useMemo(() => {
    if (!currentUser || currentUser.role !== 'TENANT') return null;
    try {
      return portalService.getTenantPortalData(currentUser);
    } catch {
      return null;
    }
  }, [currentUser, dataVersion]);

  const ownerData = useMemo(() => {
    if (!currentUser || currentUser.role !== 'OWNER') return null;
    try {
      return portalService.getOwnerPortalData(currentUser);
    } catch {
      return null;
    }
  }, [currentUser, dataVersion]);

  const vendorData = useMemo(() => {
    if (!currentUser || currentUser.role !== 'VENDOR') return null;
    try {
      return portalService.getVendorPortalData(currentUser);
    } catch {
      return null;
    }
  }, [currentUser, dataVersion]);

  if (!currentUser) return null;

  // =====================================
  // TENANT PORTAL
  // =====================================
  if (currentUser.role === 'TENANT') {
    if (!tenantData) {
      return (
        <div className="max-w-2xl mx-auto py-12 text-center space-y-2">
          <h1 className="text-xl font-display font-bold">Tenant Profile Not Linked</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Contact your agency administrator to link your account to your tenant profile.
          </p>
        </div>
      );
    }

    const {
      tenant,
      currentLease,
      pastLeases,
      nextDueInvoice,
      outstandingMinor,
      overdueCount,
      invoices,
      payments,
      activeSessionByInvoiceId,
      billingSettings,
      unitMap,
      buildingMap,
      documents,
      preference,
      notifications,
      tickets,
      openTicketsCount,
      statementOfAccount,
      statementClosingBalanceMinor,
      depositSettlements,
    } = tenantData;

    const currentUnit = currentLease ? unitMap.get(currentLease.unitId) : undefined;
    const currentBuilding = currentUnit ? buildingMap.get(currentUnit.buildingId) : undefined;

    const onlineMethods = billingSettings.enabledPaymentMethods.filter(
      (m): m is 'CARD' | 'BANK_TRANSFER' => m === 'CARD' || m === 'BANK_TRANSFER'
    );

    const openPayDialog = (invoice: Invoice) => {
      setPayModalInvoice(invoice);
      setPayMode('FULL');
      setPartialMajor(String(fromMinorUnits(invoice.balanceMinor, currency)));
      setPayMethod(onlineMethods[0] ?? 'CARD');
    };

    const handleStartCheckout = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!payModalInvoice) return;
      const amountMinor =
        payMode === 'FULL'
          ? payModalInvoice.balanceMinor
          : toMinorUnits(partialMajor, currency);

      setPayBusy(true);
      try {
        const res = await billingService.initiateTenantCheckout(
          currentUser,
          payModalInvoice.id,
          amountMinor,
          payMethod
        );
        setPayModalInvoice(null);
        bumpDataVersion();
        navigate(res.checkoutUrl);
      } catch (err) {
        addToast({
          title: 'Cannot start checkout',
          description: err instanceof Error ? err.message : 'Check payment amount or method.',
          variant: 'error',
        });
      } finally {
        setPayBusy(false);
      }
    };

    const handleCancelSession = async (sessionId: string) => {
      try {
        await billingService.cancelOpenGatewaySession(currentUser, sessionId);
        bumpDataVersion();
        addToast({ title: 'Open checkout session cancelled', variant: 'info' });
      } catch (err) {
        addToast({
          title: 'Unable to cancel session',
          description: err instanceof Error ? err.message : 'Session cannot be cancelled.',
          variant: 'error',
        });
      }
    };

    const filteredInvoices = invoices.filter((inv) => {
      if (invoiceFilter === 'ALL') return true;
      if (invoiceFilter === 'PAID') return inv.status === 'PAID';
      if (invoiceFilter === 'OVERDUE') return inv.status === 'OVERDUE';
      return (
        inv.status === 'ISSUED' ||
        inv.status === 'PARTIALLY_PAID' ||
        inv.status === 'OVERDUE'
      );
    });

    const nextActiveSession = nextDueInvoice
      ? activeSessionByInvoiceId.get(nextDueInvoice.id)
      : undefined;

    return (
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-display font-bold tracking-tight">
              Welcome, {tenant.fullName}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
              Tenant Portal · {currentOrganization?.name}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {overdueCount > 0 && (
              <div className="px-3.5 py-2 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs font-semibold text-red-700 dark:text-red-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                {overdueCount} overdue ·{' '}
                <span className="tabular-nums">
                  {formatMoney(outstandingMinor, currency, locale)}
                </span>
              </div>
            )}
            <Link
              to="/portal/report-issue"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg brand-bg"
            >
              <Plus className="w-4 h-4" />
              Report Issue
            </Link>
          </div>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-display font-semibold flex items-center gap-2">
                <FileText className="w-4 h-4 brand-text" />
                Current Lease
              </h2>
              {currentLease && <LeaseStatusBadge status={currentLease.status} />}
            </div>

            {currentLease ? (
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-xs text-slate-500">Property</dt>
                  <dd className="font-semibold">
                    {currentBuilding?.name ?? 'Building'} · Unit {currentUnit?.unitNumber}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Term</dt>
                  <dd className="tabular-nums font-medium">
                    {currentLease.startDate} → {currentLease.endDate}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Rent ({currentLease.frequency})</dt>
                  <dd className="font-bold tabular-nums">
                    {formatMoney(currentLease.rentAmountMinor, currency, locale)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Total Outstanding</dt>
                  <dd className="font-bold tabular-nums">
                    {formatMoney(outstandingMinor, currency, locale)}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No active lease contract currently on file.
              </p>
            )}
          </section>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-display font-semibold flex items-center gap-2">
                <CreditCard className="w-4 h-4 brand-text" />
                Next Due Invoice
              </h2>
              {nextDueInvoice && <InvoiceStatusBadge status={nextDueInvoice.status} />}
            </div>

            {nextDueInvoice ? (
              <div className="space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <p className="text-xs font-mono text-slate-500">
                      {nextDueInvoice.number} · {nextDueInvoice.type}
                    </p>
                    <p className="text-2xl font-display font-bold tabular-nums mt-0.5">
                      {formatMoney(nextDueInvoice.balanceMinor, currency, locale)}
                    </p>
                    {nextDueInvoice.paidMinor > 0 && (
                      <p className="text-xs text-slate-500 tabular-nums">
                        Paid {formatMoney(nextDueInvoice.paidMinor, currency, locale)} of{' '}
                        {formatMoney(nextDueInvoice.amountMinor, currency, locale)}
                      </p>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                    Due {nextDueInvoice.dueDate}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {nextActiveSession ? (
                    <>
                      <Link
                        to={
                          nextActiveSession.status === 'OPEN'
                            ? `/mock-gateway/${nextActiveSession.id}`
                            : `/portal/payment-result/${nextActiveSession.id}`
                        }
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg brand-bg"
                      >
                        {nextActiveSession.status === 'OPEN'
                          ? 'Resume Checkout'
                          : 'View Pending Payment'}
                      </Link>
                      {nextActiveSession.status === 'OPEN' && (
                        <button
                          type="button"
                          onClick={() => void handleCancelSession(nextActiveSession.id)}
                          className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
                        >
                          Cancel Session
                        </button>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={onlineMethods.length === 0}
                      onClick={() => openPayDialog(nextDueInvoice)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg brand-bg disabled:opacity-50"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      Pay now
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                You are all caught up — no pending or overdue invoices.
              </p>
            )}
          </section>
        </div>

        {/* Maintenance Requests Card */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-display font-semibold flex items-center gap-2">
              <Wrench className="w-4 h-4 brand-text" />
              Maintenance Requests ({openTicketsCount} open / {tickets.length} total)
            </h2>
            <Link
              to="/portal/report-issue"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Plus className="w-3.5 h-3.5" />
              New Request
            </Link>
          </div>

          {tickets.length === 0 ? (
            <p className="text-sm text-slate-500 py-2">No maintenance requests submitted yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-4">Ticket</th>
                    <th className="py-2 pr-4">Property · Unit</th>
                    <th className="py-2 pr-4">Urgency</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Scheduled Visit</th>
                    <th className="py-2 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {tickets.map((row) => (
                    <tr key={row.ticket.id}>
                      <td className="py-2.5 pr-4">
                        <Link
                          to={`/portal/requests/${row.ticket.id}`}
                          className="font-mono text-xs font-semibold brand-text hover:underline"
                        >
                          {row.ticket.number}
                        </Link>
                        <div className="text-xs font-medium">{row.ticket.title}</div>
                      </td>
                      <td className="py-2.5 pr-4 text-xs">
                        {row.buildingName} · {row.unitNumber ? `Unit ${row.unitNumber}` : 'Common Area'}
                      </td>
                      <td className="py-2.5 pr-4">
                        <TicketUrgencyBadge urgency={row.ticket.urgency} />
                      </td>
                      <td className="py-2.5 pr-4">
                        <TicketStatusBadge status={row.ticket.status} />
                      </td>
                      <td className="py-2.5 pr-4 text-xs tabular-nums">
                        {row.activeJob?.scheduledWindowStart
                          ? row.activeJob.scheduledWindowStart.slice(0, 16).replace('T', ' ')
                          : row.vendorName ?? '-'}
                      </td>
                      <td className="py-2.5 text-right">
                        <Link
                          to={`/portal/requests/${row.ticket.id}`}
                          className="inline-flex items-center px-2.5 py-1 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          {row.ticket.status === 'COMPLETED' ? 'Confirm / Rate' : 'View'}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Invoices Table */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-display font-semibold">
              Your Invoices ({filteredInvoices.length})
            </h2>
            <div className="flex items-center gap-1.5">
              {(['ALL', 'OPEN', 'OVERDUE', 'PAID'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setInvoiceFilter(tab)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md border ${
                    invoiceFilter === tab
                      ? 'brand-soft-bg brand-text brand-border'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {tab === 'ALL'
                    ? 'All'
                    : tab === 'OPEN'
                    ? 'Open'
                    : tab === 'OVERDUE'
                    ? 'Overdue'
                    : 'Paid'}
                </button>
              ))}
            </div>
          </div>

          {filteredInvoices.length === 0 ? (
            <p className="text-sm text-slate-500 py-4 text-center">
              No invoices match this filter.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-4">Number</th>
                    <th className="py-2 pr-4">Type</th>
                    <th className="py-2 pr-4">Due Date</th>
                    <th className="py-2 pr-4 text-right">Amount</th>
                    <th className="py-2 pr-4 text-right">Paid</th>
                    <th className="py-2 pr-4 text-right">Balance</th>
                    <th className="py-2 px-4">Status</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredInvoices.map((inv) => {
                    const activeSession = activeSessionByInvoiceId.get(inv.id);
                    const canPay =
                      inv.status !== 'VOID' &&
                      inv.status !== 'PAID' &&
                      inv.status !== 'DRAFT' &&
                      inv.balanceMinor > 0;
                    return (
                      <tr key={inv.id} className={inv.status === 'VOID' ? 'opacity-50' : ''}>
                        <td className="py-2.5 pr-4 font-mono text-xs font-semibold">
                          {inv.number}
                        </td>
                        <td className="py-2.5 pr-4 text-xs">{inv.type}</td>
                        <td className="py-2.5 pr-4 text-xs tabular-nums">{inv.dueDate}</td>
                        <td className="py-2.5 pr-4 text-right tabular-nums">
                          {formatMoney(inv.amountMinor, currency, locale)}
                        </td>
                        <td className="py-2.5 pr-4 text-right tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formatMoney(inv.paidMinor, currency, locale)}
                        </td>
                        <td className="py-2.5 pr-4 text-right font-semibold tabular-nums">
                          {formatMoney(inv.balanceMinor, currency, locale)}
                        </td>
                        <td className="py-2.5 px-4">
                          <InvoiceStatusBadge status={inv.status} />
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap space-x-2">
                          <button
                            type="button"
                            onClick={() =>
                              setPrintPayload({
                                mode: 'invoice',
                                bundle: billingService.getPrintableInvoiceBundle(
                                  currentUser,
                                  inv.id
                                ),
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            <Printer className="w-3 h-3" />
                            Print
                          </button>
                          {canPay &&
                            (activeSession ? (
                              <Link
                                to={
                                  activeSession.status === 'OPEN'
                                    ? `/mock-gateway/${activeSession.id}`
                                    : `/portal/payment-result/${activeSession.id}`
                                }
                                className="inline-flex items-center px-2.5 py-1 text-xs font-medium rounded brand-bg"
                              >
                                {activeSession.status === 'OPEN' ? 'Resume' : 'Pending'}
                              </Link>
                            ) : (
                              <button
                                type="button"
                                disabled={onlineMethods.length === 0}
                                onClick={() => openPayDialog(inv)}
                                className="inline-flex items-center px-2.5 py-1 text-xs font-medium rounded brand-bg disabled:opacity-50"
                              >
                                Pay now
                              </button>
                            ))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Payments & Receipts History */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-display font-semibold">
            Payment History &amp; Receipts ({payments.length})
          </h2>
          {payments.length === 0 ? (
            <p className="text-sm text-slate-500">No payment attempts recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-4">Date</th>
                    <th className="py-2 pr-4">Invoice</th>
                    <th className="py-2 pr-4">Method</th>
                    <th className="py-2 pr-4 text-right">Amount</th>
                    <th className="py-2 px-4">Status</th>
                    <th className="py-2 text-right">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {payments.map(({ payment, receipt, invoiceNumber }) => (
                    <tr key={payment.id}>
                      <td className="py-2.5 pr-4 text-xs tabular-nums">
                        {payment.receivedAt.slice(0, 10)}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs">{invoiceNumber}</td>
                      <td className="py-2.5 pr-4 text-xs">{payment.method}</td>
                      <td className="py-2.5 pr-4 text-right font-semibold tabular-nums">
                        {formatMoney(payment.amountMinor, currency, locale)}
                      </td>
                      <td className="py-2.5 px-4">
                        <PaymentStatusBadge status={payment.status} />
                      </td>
                      <td className="py-2.5 text-right">
                        {receipt ? (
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
                        ) : (
                          <span className="text-xs text-slate-400">
                            {payment.failureReason ? payment.failureReason : '-'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Step 5: Tenant Statement of Account (AR-backed) */}
        <section className="print-sheet bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-display font-semibold flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 brand-text" />
                Statement of Account
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                Current Closing Balance:{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {formatMoney(statementClosingBalanceMinor, currency, locale)}
                </strong>
              </p>
            </div>
            <div className="no-print flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const dec = minorDecimals(currency);
                  const csv = buildCsv(
                    ['Date', 'Type', 'Reference', 'Description', `Charge (${currency})`, `Credit (${currency})`, `Running Balance (${currency})`],
                    statementOfAccount.map((l) => [
                      l.date,
                      l.type,
                      l.reference,
                      l.description,
                      formatCsvDecimal(l.chargeMinor, dec),
                      formatCsvDecimal(l.creditMinor, dec),
                      formatCsvDecimal(l.runningBalanceMinor, dec),
                    ])
                  );
                  downloadCsv(`tenant-statement-${todayIsoDate()}.csv`, csv);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5" />
                CSV
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Printer className="w-3.5 h-3.5" />
                Print
              </button>
            </div>
          </div>

          {statementOfAccount.length === 0 ? (
            <p className="text-sm text-slate-500">No posted charges or payments yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-4">Date</th>
                    <th className="py-2 pr-4">Reference</th>
                    <th className="py-2 pr-4">Description</th>
                    <th className="py-2 pr-4 text-right">Charge</th>
                    <th className="py-2 pr-4 text-right">Credit</th>
                    <th className="py-2 text-right">Running Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {statementOfAccount.map((line) => (
                    <tr key={line.id}>
                      <td className="py-2 pr-4 text-xs tabular-nums">{line.date}</td>
                      <td className="py-2 pr-4 font-mono text-xs">{line.reference}</td>
                      <td className="py-2 pr-4 text-xs">{line.description}</td>
                      <td className="py-2 pr-4 text-right text-xs tabular-nums">
                        {line.chargeMinor > 0 ? formatMoney(line.chargeMinor, currency, locale) : '-'}
                      </td>
                      <td className="py-2 pr-4 text-right text-xs tabular-nums text-emerald-700 dark:text-emerald-400">
                        {line.creditMinor > 0 ? formatMoney(line.creditMinor, currency, locale) : '-'}
                      </td>
                      <td className="py-2 text-right font-semibold text-xs tabular-nums">
                        {formatMoney(line.runningBalanceMinor, currency, locale)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Step 5: Security Deposit Settlement Details */}
        {depositSettlements.length > 0 && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h2 className="text-base font-display font-semibold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 brand-text" />
              Security Deposit Settlement
            </h2>
            <div className="space-y-3">
              {depositSettlements.map((s) => (
                <div
                  key={s.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <SettlementStatusBadge status={s.status} />
                      <span className="text-xs font-mono text-slate-500 tabular-nums">
                        {s.settlementDate}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
                      <span>Held: {formatMoney(s.depositHeldMinor, currency, locale)}</span>
                      <span>Deductions: {formatMoney(s.totalDeductionsMinor, currency, locale)}</span>
                      <span className="font-bold text-emerald-700 dark:text-emerald-400">
                        Refund: {formatMoney(s.refundMinor, currency, locale)}
                      </span>
                    </div>
                  </div>
                  {s.deductions.length > 0 && (
                    <ul className="divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
                      {s.deductions.map((d) => (
                        <li key={d.id} className="py-1.5 flex items-center justify-between gap-2">
                          <span>
                            <span className="font-mono font-semibold mr-2">{d.category}</span>
                            {d.description}
                          </span>
                          <span className="tabular-nums font-medium">
                            {formatMoney(d.amountMinor, currency, locale)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {s.notes && <p className="text-xs text-slate-500">{s.notes}</p>}
                </div>
              ))}
            </div>
          </section>
        )}

        {pastLeases.length > 0 && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
            <h2 className="text-base font-display font-semibold">Previous Leases</h2>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {pastLeases.map((l) => {
                const u = unitMap.get(l.unitId);
                const b = u ? buildingMap.get(u.buildingId) : undefined;
                return (
                  <li key={l.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <span className="font-medium">
                        {b?.name ?? 'Building'} · Unit {u?.unitNumber}
                      </span>
                      <span className="text-xs text-slate-500 ml-2 tabular-nums">
                        {l.startDate} → {l.endDate}
                      </span>
                    </div>
                    <LeaseStatusBadge status={l.status} />
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <DocumentManager
          entityType="TENANT"
          entityId={tenant.id}
          documents={documents}
          readOnly
          title="Lease & Personal Documents"
        />

        <NotificationPreferencesPanel
          profileType="TENANT"
          profileId={tenant.id}
          initialPreference={preference}
        />

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
          <h2 className="text-base font-display font-semibold flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 brand-text" />
            {t('portal.aiConsentTitle', 'AI Privacy & Assistant Preferences')}
          </h2>
          <div className="space-y-2.5 text-sm">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={currentUser.aiPersonalization ?? true}
                onChange={(e) => handleToggleConsent({ aiPersonalization: e.target.checked })}
                className="mt-0.5 rounded border-slate-300"
              />
              <span>
                {t(
                  'portal.aiPersonalizationLabel',
                  'Allow personalized AI summaries & assistant responses using my tenancy/ownership context'
                )}
              </span>
            </label>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={currentUser.aiShareImages ?? true}
                onChange={(e) => handleToggleConsent({ aiShareImages: e.target.checked })}
                className="mt-0.5 rounded border-slate-300"
              />
              <span>
                {t(
                  'portal.aiShareImagesLabel',
                  'Allow maintenance photos to be analyzed for automated triage'
                )}
              </span>
            </label>
          </div>
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
          <h2 className="text-base font-display font-semibold flex items-center gap-2">
            <Bell className="w-4 h-4 text-slate-500" />
            Recent Notifications
          </h2>
          {notifications.length === 0 ? (
            <p className="text-sm text-slate-500">No notifications received yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {notifications.slice(0, 6).map((n) => (
                <li key={n.id} className="py-2.5">
                  <p className="font-medium">{n.title}</p>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{n.body}</p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <AssistantWidget />

        {/* Online Checkout Modal */}
        {payModalInvoice && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
            role="dialog"
            aria-modal="true"
          >
            <form
              onSubmit={(e) => void handleStartCheckout(e)}
              className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-display font-bold">
                  Pay Invoice {payModalInvoice.number}
                </h2>
                <button
                  type="button"
                  onClick={() => setPayModalInvoice(null)}
                  aria-label="Close payment modal"
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 text-sm flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-300">Remaining Balance</span>
                <span className="font-bold tabular-nums">
                  {formatMoney(payModalInvoice.balanceMinor, currency, locale)}
                </span>
              </div>

              {billingSettings.allowPartialPayments && (
                <div className="space-y-2">
                  <label className="block text-xs font-medium">Payment Amount</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPayMode('FULL')}
                      className={`py-2 px-3 text-xs font-medium rounded-lg border ${
                        payMode === 'FULL'
                          ? 'brand-soft-bg brand-text brand-border'
                          : 'border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      Pay Full Balance
                    </button>
                    <button
                      type="button"
                      onClick={() => setPayMode('PARTIAL')}
                      className={`py-2 px-3 text-xs font-medium rounded-lg border ${
                        payMode === 'PARTIAL'
                          ? 'brand-soft-bg brand-text brand-border'
                          : 'border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      Partial Payment
                    </button>
                  </div>

                  {payMode === 'PARTIAL' && (
                    <div>
                      <label htmlFor="tp-partial" className="block text-xs text-slate-500 mb-1">
                        Enter amount ({currency}) — min{' '}
                        {formatMoney(billingSettings.minPartialPaymentMinor, currency, locale)}
                      </label>
                      <input
                        id="tp-partial"
                        type="number"
                        step="0.01"
                        min={fromMinorUnits(
                          Math.max(1, billingSettings.minPartialPaymentMinor),
                          currency
                        )}
                        max={fromMinorUnits(payModalInvoice.balanceMinor, currency)}
                        required
                        value={partialMajor}
                        onChange={(e) => setPartialMajor(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-medium">Payment Method</label>
                <div className="grid grid-cols-2 gap-2">
                  {onlineMethods.map((method: PaymentMethod) => (
                    <button
                      key={method}
                      type="button"
                      onClick={() => setPayMethod(method as 'CARD' | 'BANK_TRANSFER')}
                      className={`py-2.5 px-3 text-xs font-medium rounded-lg border ${
                        payMethod === method
                          ? 'brand-soft-bg brand-text brand-border'
                          : 'border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      {method === 'CARD' ? 'Card (MockPay)' : 'Bank Transfer'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPayModalInvoice(null)}
                  className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={payBusy}
                  className="px-4 py-2 text-sm font-medium rounded-lg brand-bg disabled:opacity-50"
                >
                  {payBusy ? 'Redirecting...' : 'Continue to MockPay'}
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

  // =====================================
  // OWNER PORTAL (APPROVALS + PORTFOLIO)
  // =====================================
  if (currentUser.role === 'OWNER') {
    if (!ownerData) {
      return (
        <div className="max-w-2xl mx-auto py-12 text-center space-y-2">
          <h1 className="text-xl font-display font-bold">Owner Profile Not Linked</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Contact your agency administrator to link your account to your owner profile.
          </p>
        </div>
      );
    }

    const {
      owner,
      ownedUnits,
      collectedThisMonthMinor,
      collectedToDateMinor,
      outstandingMinor,
      recentPayments,
      documents,
      preference,
      notifications,
      pendingApprovals,
      unitTickets,
      maintenanceSpendMinor,
      statements,
      payouts,
      currentPayableBalanceMinor,
      depositsHeldForUnitsMinor,
      cashFlow12Months,
    } = ownerData;
    const occupiedCount = ownedUnits.filter((u) => u.unit.status === 'OCCUPIED').length;
    const allOwnerDocs = [...documents, ...ownedUnits.flatMap((u) => u.documents)];
    const maxCashFlowMinor = Math.max(
      1,
      ...cashFlow12Months.flatMap((m) => [
        m.netCreditedMinor,
        m.maintenanceDebitMinor,
        m.payoutsMinor,
      ])
    );

    const handleApprove = (approvalId: string) => {
      try {
        maintenanceService.respondToApproval(currentUser, approvalId, 'APPROVED');
        bumpDataVersion();
        addToast({ title: 'Maintenance estimate approved', variant: 'success' });
      } catch (err) {
        addToast({
          title: 'Approval failed',
          description: err instanceof Error ? err.message : 'Unable to approve.',
          variant: 'error',
        });
      }
    };

    return (
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight">
            Owner Portfolio · {owner.fullName}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            Owner Portal · {currentOrganization?.name} · Approval threshold:{' '}
            <span className="tabular-nums font-medium">
              {formatMoney(owner.maintenanceApprovalLimitMinor, currency, locale)}
            </span>
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500 flex items-center justify-between">
              <span>Net Rent Collected (Month)</span>
              <DollarSign className="w-4 h-4 text-emerald-500" />
            </p>
            <p className="text-2xl font-display font-bold tabular-nums mt-1 text-emerald-700 dark:text-emerald-400">
              {formatMoney(collectedThisMonthMinor, currency, locale)}
            </p>
            <p className="text-xs text-slate-500 mt-1 tabular-nums">
              To date: {formatMoney(collectedToDateMinor, currency, locale)}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500">Your Maintenance Spend</p>
            <p className="text-2xl font-display font-bold tabular-nums mt-1">
              {formatMoney(maintenanceSpendMinor, currency, locale)}
            </p>
            <p className="text-xs text-slate-500 mt-1 tabular-nums">
              {pendingApprovals.length} pending approval(s)
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500">Your Outstanding Share</p>
            <p className="text-2xl font-display font-bold tabular-nums mt-1">
              {formatMoney(outstandingMinor, currency, locale)}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {occupiedCount} / {ownedUnits.length} units occupied
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500 flex items-center justify-between">
              <span>Payable Balance (Ledger)</span>
              <Banknote className="w-4 h-4 brand-text" />
            </p>
            <p
              className={`text-2xl font-display font-bold tabular-nums mt-1 ${
                currentPayableBalanceMinor < 0
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {formatMoney(currentPayableBalanceMinor, currency, locale)}
            </p>
            <p className="text-xs text-slate-500 mt-1 truncate">
              {owner.bankName} · {owner.ibanOrAccount}
            </p>
          </div>
        </div>

        {/* Step 5: Deposits Held & 12-Month Owner Cash Flow */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-slate-500 flex items-center justify-between">
                <span>Security Deposits Held on Your Units</span>
                <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              </p>
              <p className="text-2xl font-display font-bold tabular-nums mt-1.5">
                {formatMoney(depositsHeldForUnitsMinor, currency, locale)}
              </p>
            </div>
            <p className="text-xs text-slate-500">
              Active tenant trust deposits apportioned to your ownership shares (held until move-out settlement).
            </p>
          </div>

          <section className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-display font-semibold">12-Month Cash-Flow Overview</h2>
              <div className="flex items-center gap-3 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600 dark:bg-emerald-500" />
                  Net Rent
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 dark:bg-amber-400" />
                  Maint.
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-blue-600 dark:bg-blue-500" />
                  Payouts
                </span>
              </div>
            </div>
            <div className="grid grid-cols-12 gap-1.5 items-end h-28 pt-2 border-b border-slate-100 dark:border-slate-800">
              {cashFlow12Months.map((pt) => {
                const netH =
                  pt.netCreditedMinor > 0
                    ? Math.max(8, Math.round((pt.netCreditedMinor / maxCashFlowMinor) * 100))
                    : 0;
                const maintH =
                  pt.maintenanceDebitMinor > 0
                    ? Math.max(8, Math.round((pt.maintenanceDebitMinor / maxCashFlowMinor) * 100))
                    : 0;
                const payH =
                  pt.payoutsMinor > 0
                    ? Math.max(8, Math.round((pt.payoutsMinor / maxCashFlowMinor) * 100))
                    : 0;
                return (
                  <div key={pt.monthKey} className="flex flex-col items-center h-full justify-end gap-1">
                    <div className="w-full flex items-end justify-center gap-0.5 h-20">
                      <div
                        className="w-1.5 rounded-t bg-emerald-600 dark:bg-emerald-500"
                        style={{ height: `${netH}%` }}
                        title={`${pt.monthLabel} Net Credited: ${formatMoney(pt.netCreditedMinor, currency, locale)}`}
                      />
                      <div
                        className="w-1.5 rounded-t bg-amber-500 dark:bg-amber-400"
                        style={{ height: `${maintH}%` }}
                        title={`${pt.monthLabel} Maint.: ${formatMoney(pt.maintenanceDebitMinor, currency, locale)}`}
                      />
                      <div
                        className="w-1.5 rounded-t bg-blue-600 dark:bg-blue-500"
                        style={{ height: `${payH}%` }}
                        title={`${pt.monthLabel} Payouts: ${formatMoney(pt.payoutsMinor, currency, locale)}`}
                      />
                    </div>
                    <span className="text-[10px] text-slate-500 tabular-nums truncate w-full text-center">
                      {pt.monthLabel}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        {/* Step 5: Owner Finalized & Paid Monthly Statements */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-display font-semibold flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 brand-text" />
            Monthly Owner Statements ({statements.length})
          </h2>
          {statements.length === 0 ? (
            <p className="text-sm text-slate-500">
              No finalized monthly statements are available yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-2 pe-4">Period</th>
                    <th className="py-2 pe-4 text-end">Opening</th>
                    <th className="py-2 pe-4 text-end">Gross Rent</th>
                    <th className="py-2 pe-4 text-end">Comm. + Maint.</th>
                    <th className="py-2 pe-4 text-end">Closing Balance</th>
                    <th className="py-2 px-4">Status</th>
                    <th className="py-2 text-end">View / Print</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {statements.map((st) => (
                    <tr key={st.id}>
                      <td className="py-2.5 pe-4 font-mono text-xs font-semibold tabular-nums">
                        <bdi dir="ltr">{st.periodMonth} (v{st.version})</bdi>
                      </td>
                      <td className="py-2.5 pe-4 text-end text-xs tabular-nums">
                        {formatMoney(st.openingBalanceMinor, currency, locale, useArabicIndicDigits)}
                      </td>
                      <td className="py-2.5 pe-4 text-end text-xs tabular-nums">
                        {formatMoney(st.grossRentMinor, currency, locale, useArabicIndicDigits)}
                      </td>
                      <td className="py-2.5 pe-4 text-end text-xs tabular-nums">
                        {formatMoney(
                          st.commissionMinor + st.maintenanceChargesMinor,
                          currency,
                          locale,
                          useArabicIndicDigits
                        )}
                      </td>
                      <td className="py-2.5 pe-4 text-end font-semibold text-xs tabular-nums">
                        {formatMoney(st.closingBalanceMinor, currency, locale, useArabicIndicDigits)}
                      </td>
                      <td className="py-2.5 px-4">
                        <StatementStatusBadge status={st.status} />
                      </td>
                      <td className="py-2.5 text-end">
                        <Link
                          to={`/statements/${st.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Printer className="w-3 h-3" />
                          Open
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Step 5: Owner Payouts History */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-display font-semibold flex items-center gap-2">
            <Banknote className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            Payouts History ({payouts.length})
          </h2>
          {payouts.length === 0 ? (
            <p className="text-sm text-slate-500">No owner payouts recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-2 pe-4">Reference</th>
                    <th className="py-2 pe-4">Date</th>
                    <th className="py-2 pe-4">Method</th>
                    <th className="py-2 pe-4">Bank / IBAN</th>
                    <th className="py-2 pe-4 text-end">Amount</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {payouts.map((po) => (
                    <tr key={po.id}>
                      <td className="py-2.5 pe-4 font-mono text-xs font-semibold">
                        <bdi dir="ltr">{po.reference}</bdi>
                      </td>
                      <td className="py-2.5 pe-4 text-xs tabular-nums">
                        <bdi dir="ltr">{po.paidAt ? po.paidAt.slice(0, 10) : po.scheduledDate}</bdi>
                      </td>
                      <td className="py-2.5 pe-4 text-xs">{po.method}</td>
                      <td className="py-2.5 pe-4 text-xs font-mono">
                        {po.bankName} · <bdi dir="ltr">{po.ibanOrAccount}</bdi>
                      </td>
                      <td className="py-2.5 pe-4 text-end font-semibold tabular-nums">
                        {formatMoney(po.amountMinor, currency, locale, useArabicIndicDigits)}
                      </td>
                      <td className="py-2.5">
                        <PayoutStatusBadge status={po.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Owner Pending Maintenance Approvals */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-display font-semibold flex items-center gap-2">
              <Wrench className="w-4 h-4 brand-text" />
              Pending Maintenance Approvals ({pendingApprovals.length})
            </h2>
          </div>

          {pendingApprovals.length === 0 ? (
            <p className="text-sm text-slate-500">No pending estimates require your approval.</p>
          ) : (
            <div className="space-y-3">
              {pendingApprovals.map((row) => (
                <div
                  key={row.approval.id}
                  className="p-4 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20 flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold">{row.ticket.number}</span>
                      <TicketUrgencyBadge urgency={row.ticket.urgency} />
                      <span className="text-xs text-slate-500">
                        {row.buildingName} ·{' '}
                        {row.unitNumber ? `Unit ${row.unitNumber}` : 'Common Area'} (Your share:{' '}
                        {row.ownerSharePercent}%)
                      </span>
                    </div>
                    <p className="text-sm font-semibold">{row.ticket.title}</p>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {row.ticket.description}
                    </p>
                    <p className="text-xs font-semibold tabular-nums">
                      Estimated Repair Cost:{' '}
                      {formatMoney(row.approval.estimatedCostMinor, currency, locale)} · Expires{' '}
                      {row.approval.expiresAt.slice(0, 16).replace('T', ' ')}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleApprove(row.approval.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg brand-bg"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRejectTarget(row.approval);
                        setRejectReason('');
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Owned Units Maintenance History + Emergency Dispute Flag */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-display font-semibold">
            Property Maintenance History ({unitTickets.length})
          </h2>
          {unitTickets.length === 0 ? (
            <p className="text-sm text-slate-500">No maintenance tickets on your units yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-4">Ticket</th>
                    <th className="py-2 pr-4">Property · Unit</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Approval</th>
                    <th className="py-2 pr-4 text-right">Est / Final</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {unitTickets.map((row) => (
                    <tr key={row.ticket.id}>
                      <td className="py-2.5 pr-4">
                        <div className="font-mono text-xs font-semibold">{row.ticket.number}</div>
                        <div className="text-xs">{row.ticket.title}</div>
                      </td>
                      <td className="py-2.5 pr-4 text-xs">
                        {row.buildingName} ·{' '}
                        {row.unitNumber ? `Unit ${row.unitNumber}` : 'Common Area'}
                      </td>
                      <td className="py-2.5 pr-4">
                        <TicketStatusBadge status={row.ticket.status} />
                      </td>
                      <td className="py-2.5 pr-4">
                        {row.latestApproval ? (
                          <div className="space-y-0.5">
                            <ApprovalStatusBadge status={row.latestApproval.status} />
                            {row.latestApproval.disputeFlagged && (
                              <div className="text-[11px] text-red-600 font-semibold">
                                Dispute flagged
                              </div>
                            )}
                          </div>
                        ) : row.ticket.urgency === 'EMERGENCY' ? (
                          <span className="text-xs text-red-600 font-medium">
                            Emergency Bypass
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">Auto-approved</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-4 text-right text-xs font-semibold tabular-nums">
                        {row.ticket.finalCostMinor !== undefined
                          ? formatMoney(row.ticket.finalCostMinor, currency, locale)
                          : row.ticket.estimatedCostMinor !== undefined
                          ? formatMoney(row.ticket.estimatedCostMinor, currency, locale)
                          : '-'}
                      </td>
                      <td className="py-2.5 text-right">
                        {row.ticket.urgency === 'EMERGENCY' &&
                          !row.latestApproval?.disputeFlagged && (
                            <button
                              type="button"
                              onClick={() => {
                                setDisputeTicketId(row.ticket.id);
                                setDisputeReason('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300"
                            >
                              <Flag className="w-3 h-3" />
                              Flag Dispute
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

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-display font-semibold flex items-center gap-2">
            <Building2 className="w-4 h-4 brand-text" />
            Your Units &amp; Lease Summary
          </h2>
          {ownedUnits.length === 0 ? (
            <p className="text-sm text-slate-500">No active unit ownerships recorded.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-4">Unit</th>
                    <th className="py-2 pr-4">Share</th>
                    <th className="py-2 pr-4">Occupancy</th>
                    <th className="py-2 pr-4">Tenant &amp; Lease Term</th>
                    <th className="py-2 pr-4">Scheduled Billed</th>
                    <th className="py-2">Invoice Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {ownedUnits.map((item) => (
                    <tr key={item.ownership.id}>
                      <td className="py-3 pr-4">
                        <div className="font-medium">Unit {item.unit.unitNumber}</div>
                        <div className="text-xs text-slate-500">
                          {item.building?.name ?? 'Building'}
                        </div>
                      </td>
                      <td className="py-3 pr-4 font-semibold tabular-nums">
                        {item.ownership.sharePercent}%
                      </td>
                      <td className="py-3 pr-4">
                        <UnitStatusBadge status={item.unit.status} />
                      </td>
                      <td className="py-3 pr-4 text-xs">
                        {item.activeLease ? (
                          <div>
                            <div className="font-medium">{item.tenantName ?? 'Tenant'}</div>
                            <div className="text-slate-500 tabular-nums">
                              {item.activeLease.startDate} → {item.activeLease.endDate}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">Vacant</span>
                        )}
                      </td>
                      <td className="py-3 pr-4 font-semibold tabular-nums">
                        {formatMoney(item.totalBilledMinor, currency, locale)}
                      </td>
                      <td className="py-3 text-xs tabular-nums">
                        <div>{item.issuedCount} open</div>
                        {item.overdueCount > 0 && (
                          <div className="text-red-600 dark:text-red-400 font-semibold">
                            {item.overdueCount} overdue
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-display font-semibold">
            Recent Rent Payments (Net Owner Share)
          </h2>
          {recentPayments.length === 0 ? (
            <p className="text-sm text-slate-500">No settled payments recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-4">Date</th>
                    <th className="py-2 pr-4">Property · Unit</th>
                    <th className="py-2 pr-4">Tenant</th>
                    <th className="py-2 pr-4">Method</th>
                    <th className="py-2 pr-4 text-right">Gross Rent</th>
                    <th className="py-2 pr-4 text-right">Your Share (Net)</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {recentPayments.map((row) => (
                    <tr key={row.paymentId}>
                      <td className="py-2.5 pr-4 text-xs tabular-nums">{row.date}</td>
                      <td className="py-2.5 pr-4 text-xs">
                        {row.buildingName} · Unit {row.unitNumber}
                      </td>
                      <td className="py-2.5 pr-4 text-xs">{row.maskedTenantName}</td>
                      <td className="py-2.5 pr-4 text-xs">{row.method}</td>
                      <td className="py-2.5 pr-4 text-right tabular-nums">
                        {formatMoney(row.grossAmountMinor, currency, locale)}
                      </td>
                      <td className="py-2.5 pr-4 text-right font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                        {formatMoney(row.ownerShareMinor, currency, locale)}
                      </td>
                      <td className="py-2.5">
                        <PaymentStatusBadge status={row.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <DocumentManager
          entityType="OWNER"
          entityId={owner.id}
          documents={allOwnerDocs}
          readOnly
          title="Ownership & Unit Documents"
        />

        <NotificationPreferencesPanel
          profileType="OWNER"
          profileId={owner.id}
          initialPreference={preference}
        />

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
          <h2 className="text-base font-display font-semibold flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 brand-text" />
            {t('portal.aiConsentTitle', 'AI Privacy & Assistant Preferences')}
          </h2>
          <label className="flex items-start gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={currentUser.aiPersonalization ?? true}
              onChange={(e) => handleToggleConsent({ aiPersonalization: e.target.checked })}
              className="mt-0.5 rounded border-slate-300"
            />
            <span>
              {t(
                'portal.aiPersonalizationLabel',
                'Allow personalized AI summaries & assistant responses using my tenancy/ownership context'
              )}
            </span>
          </label>
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
          <h2 className="text-base font-display font-semibold flex items-center gap-2">
            <Bell className="w-4 h-4 text-slate-500" />
            Recent Notifications
          </h2>
          {notifications.length === 0 ? (
            <p className="text-sm text-slate-500">No notifications received yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {notifications.slice(0, 6).map((n) => (
                <li key={n.id} className="py-2.5">
                  <p className="font-medium">{n.title}</p>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{n.body}</p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <AssistantWidget />

        {/* Reject Approval Modal */}
        {rejectTarget && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
            role="dialog"
            aria-modal="true"
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                try {
                  maintenanceService.respondToApproval(
                    currentUser,
                    rejectTarget.id,
                    'REJECTED',
                    rejectReason
                  );
                  setRejectTarget(null);
                  bumpDataVersion();
                  addToast({ title: 'Approval rejected & ticket closed', variant: 'info' });
                } catch (err) {
                  addToast({
                    title: 'Rejection failed',
                    description: err instanceof Error ? err.message : 'Reason required.',
                    variant: 'error',
                  });
                }
              }}
              className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
            >
              <h2 className="text-lg font-display font-bold">Reject Estimate</h2>
              <textarea
                rows={3}
                required
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Reason for rejecting this repair estimate..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRejectTarget(null)}
                  className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-semibold rounded-lg bg-red-600 text-white"
                >
                  Confirm Rejection
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Emergency Dispute Flag Modal */}
        {disputeTicketId && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
            role="dialog"
            aria-modal="true"
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                try {
                  maintenanceService.flagEmergencyDispute(
                    currentUser,
                    disputeTicketId,
                    disputeReason
                  );
                  setDisputeTicketId(null);
                  bumpDataVersion();
                  addToast({ title: 'Emergency cost dispute flagged for admin review', variant: 'info' });
                } catch (err) {
                  addToast({
                    title: 'Cannot flag dispute',
                    description: err instanceof Error ? err.message : 'Reason required.',
                    variant: 'error',
                  });
                }
              }}
              className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
            >
              <h2 className="text-lg font-display font-bold">Flag Emergency Expense Dispute</h2>
              <textarea
                rows={3}
                required
                value={disputeReason}
                onChange={(e) => setDisputeReason(e.target.value)}
                placeholder="Explain your concern about the emergency work order..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDisputeTicketId(null)}
                  className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-semibold rounded-lg bg-red-600 text-white"
                >
                  Submit Dispute Flag
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  // =====================================
  // FULL VENDOR PORTAL
  // =====================================
  if (!vendorData) {
    return (
      <div className="max-w-2xl mx-auto py-12 text-center space-y-2">
        <h1 className="text-xl font-display font-bold">Vendor Profile Not Linked</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Contact your agency administrator to link your user account to your vendor company profile.
        </p>
      </div>
    );
  }

  const { vendor, documents, notifications, preference, jobs, earnings } = vendorData;
  const activeJobs = jobs.filter(
    (j) =>
      j.job.status === 'OFFERED' ||
      j.job.status === 'ACCEPTED' ||
      j.job.status === 'SCHEDULED' ||
      j.job.status === 'IN_PROGRESS'
  );
  const historyJobs = jobs.filter(
    (j) =>
      j.job.status === 'DONE' ||
      j.job.status === 'DECLINED' ||
      j.job.status === 'EXPIRED' ||
      j.job.status === 'CANCELLED'
  );

  const completeTotalMinor =
    toMinorUnits(labourMajor || '0', currency) +
    toMinorUnits(materialsMajor || '0', currency) +
    toMinorUnits(otherMajor || '0', currency);

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Vendor Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="w-11 h-11 rounded-xl brand-soft-bg brand-text flex items-center justify-center shrink-0">
            <Hammer className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-display font-bold">{vendor.companyName}</h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Vendor Work Order Portal · {currentOrganization?.name}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Trades: {vendor.trades.join(' · ')} ·{' '}
              <span className="tabular-nums font-medium">
                {formatMoney(vendor.hourlyRateMinor, currency, locale)}/hr
              </span>{' '}
              ·{' '}
              <span className="inline-flex items-center gap-0.5 tabular-nums font-medium">
                <Star className="w-3 h-3 text-amber-500 fill-amber-500" />
                {(vendor.ratingAvg ?? vendor.rating).toFixed(1)}
              </span>
            </p>
          </div>
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5">
          {(
            [
              ['ACTIVE', `Offers & Active (${activeJobs.length})`],
              ['HISTORY', `History (${historyJobs.length})`],
              ['EARNINGS', 'Earnings & Payouts'],
            ] as const
          ).map(([tabKey, label]) => (
            <button
              key={tabKey}
              type="button"
              onClick={() => setVendorTab(tabKey)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                vendorTab === tabKey
                  ? 'brand-bg'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab: Offers & Active Jobs */}
      {vendorTab === 'ACTIVE' && (
        <div className="space-y-4">
          {activeJobs.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500">
              No active job offers or work orders right now.
            </div>
          ) : (
            activeJobs.map((row) => (
              <section
                key={row.job.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold">{row.ticket.number}</span>
                      <VendorJobStatusBadge status={row.job.status} />
                      <TicketUrgencyBadge urgency={row.ticket.urgency} />
                      <span className="text-xs text-slate-500">{row.ticket.category}</span>
                    </div>
                    <h2 className="text-base font-display font-semibold mt-1">
                      {row.ticket.title}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {row.buildingName} ·{' '}
                      {row.unitNumber ? `Unit ${row.unitNumber}` : 'Common Area'}
                      {row.ticket.accessInstructions
                        ? ` · Access: ${row.ticket.accessInstructions}`
                        : ''}
                    </p>
                  </div>

                  {row.job.status === 'OFFERED' && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          try {
                            maintenanceService.acceptVendorJob(currentUser, row.job.id);
                            bumpDataVersion();
                            addToast({ title: 'Job offer accepted!', variant: 'success' });
                          } catch (err) {
                            addToast({
                              title: 'Cannot accept offer',
                              description:
                                err instanceof Error ? err.message : 'Offer may have expired.',
                              variant: 'error',
                            });
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg brand-bg"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Accept Offer
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeclineJobId(row.job.id);
                          setDeclineReason('');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Decline
                      </button>
                    </div>
                  )}

                  {(row.job.status === 'ACCEPTED' || row.job.status === 'SCHEDULED') && (
                    <div className="flex flex-wrap items-center gap-2">
                      {row.job.status === 'ACCEPTED' && (
                        <button
                          type="button"
                          onClick={() => setScheduleJob(row)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
                        >
                          <CalendarClock className="w-3.5 h-3.5" />
                          Schedule Visit
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setStartJobRow(row);
                          setBeforePhotos([]);
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg brand-bg"
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        Start Work (Before Photo)
                      </button>
                    </div>
                  )}

                  {row.job.status === 'IN_PROGRESS' && (
                    <button
                      type="button"
                      onClick={() => {
                        setCompleteJobRow(row);
                        setAfterPhotos([]);
                        setLabourMajor('0');
                        setMaterialsMajor('0');
                        setOtherMajor('0');
                        setVendorInvoice(null);
                        setCompleteNotes('');
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg brand-bg"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Complete Job
                    </button>
                  )}
                </div>

                <p className="text-sm text-slate-700 dark:text-slate-200">
                  {row.ticket.description}
                </p>

                {/* Privacy Guarded Tenant Contact */}
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs flex flex-wrap items-center justify-between gap-2">
                  {row.tenantContact.phone ? (
                    <span>
                      <strong>Resident Contact:</strong> {row.tenantContact.firstName} ·{' '}
                      <span className="font-mono font-semibold">{row.tenantContact.phone}</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-slate-500">
                      <Lock className="w-3.5 h-3.5" />
                      Tenant contact details hidden until you accept the job offer.
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setCommentTicketId(row.ticket.id);
                      setVendorCommentBody('');
                    }}
                    className="inline-flex items-center gap-1 font-medium brand-text hover:underline"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    Message Agency / Tenant
                  </button>
                </div>

                {row.ticketPhotos.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {row.ticketPhotos.map((p) => (
                      <img
                        key={p.id}
                        src={p.dataUrl}
                        alt={p.name}
                        className="w-16 h-16 rounded-lg object-cover border border-slate-200 dark:border-slate-700"
                      />
                    ))}
                  </div>
                )}
              </section>
            ))
          )}
        </div>
      )}

      {/* Tab: History */}
      {vendorTab === 'HISTORY' && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Ticket</th>
                  <th className="py-3 px-4">Property · Unit</th>
                  <th className="py-3 px-4">Job Status</th>
                  <th className="py-3 px-4 text-right">Final Cost</th>
                  <th className="py-3 px-4">Payout</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {historyJobs.map((row) => (
                  <tr key={row.job.id}>
                    <td className="py-3 px-4">
                      <div className="font-mono text-xs font-semibold">{row.ticket.number}</div>
                      <div className="text-xs">{row.ticket.title}</div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {row.buildingName} · {row.unitNumber ? `Unit ${row.unitNumber}` : 'Common Area'}
                    </td>
                    <td className="py-3 px-4">
                      <VendorJobStatusBadge status={row.job.status} />
                    </td>
                    <td className="py-3 px-4 text-right font-semibold tabular-nums text-xs">
                      {row.job.finalCostMinor !== undefined
                        ? formatMoney(row.job.finalCostMinor, currency, locale)
                        : '-'}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {row.job.vendorPaidAt ? (
                        <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                          Paid ({row.job.vendorPaymentRef})
                        </span>
                      ) : row.job.status === 'DONE' ? (
                        <span className="text-amber-700 dark:text-amber-400">Pending payout</span>
                      ) : (
                        '-'
                      )}
                    </td>
                  </tr>
                ))}
                {historyJobs.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-sm text-slate-500">
                      No completed or past work orders yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Tab: Earnings & Payouts */}
      {vendorTab === 'EARNINGS' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">Completed Jobs</p>
              <p className="text-2xl font-display font-bold tabular-nums mt-1">
                {earnings.completedCount}
              </p>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">Total Earned</p>
              <p className="text-2xl font-display font-bold tabular-nums mt-1">
                {formatMoney(earnings.totalEarnedMinor, currency, locale)}
              </p>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">Paid Out</p>
              <p className="text-2xl font-display font-bold tabular-nums mt-1 text-emerald-700 dark:text-emerald-400">
                {formatMoney(earnings.paidMinor, currency, locale)}
              </p>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">Unpaid Payable Balance</p>
              <p className="text-2xl font-display font-bold tabular-nums mt-1 text-amber-700 dark:text-amber-400">
                {formatMoney(earnings.ledgerPayableBalanceMinor, currency, locale)}
              </p>
            </div>
          </div>
        </div>
      )}

      <DocumentManager
        entityType="VENDOR"
        entityId={vendor.id}
        documents={documents}
        readOnly
        title="Vendor Compliance Documents"
      />

      <NotificationPreferencesPanel
        profileType="VENDOR"
        profileId={vendor.id}
        initialPreference={preference}
      />

      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
        <h2 className="text-base font-display font-semibold flex items-center gap-2">
          <Bell className="w-4 h-4 text-slate-500" />
          Recent Notifications
        </h2>
        {notifications.length === 0 ? (
          <p className="text-sm text-slate-500">No notifications received yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
            {notifications.slice(0, 6).map((n) => (
              <li key={n.id} className="py-2.5">
                <p className="font-medium">{n.title}</p>
                <p className="text-xs text-slate-600 dark:text-slate-300">{n.body}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Vendor Modals */}
      {declineJobId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              try {
                maintenanceService.declineVendorJob(currentUser, declineJobId, declineReason);
                setDeclineJobId(null);
                bumpDataVersion();
                addToast({ title: 'Offer declined', variant: 'info' });
              } catch (err) {
                addToast({
                  title: 'Cannot decline offer',
                  description: err instanceof Error ? err.message : 'Reason required.',
                  variant: 'error',
                });
              }
            }}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <h2 className="text-lg font-display font-bold">Decline Job Offer</h2>
            <textarea
              rows={3}
              required
              value={declineReason}
              onChange={(e) => setDeclineReason(e.target.value)}
              placeholder="Provide reason (e.g. crew booked until tomorrow)..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeclineJobId(null)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-semibold rounded-lg bg-red-600 text-white"
              >
                Decline Offer
              </button>
            </div>
          </form>
        </div>
      )}

      {scheduleJob && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              try {
                maintenanceService.scheduleVendorJob(
                  currentUser,
                  scheduleJob.job.id,
                  `${schedDate}T${schedStart}:00`,
                  `${schedDate}T${schedEnd}:00`
                );
                setScheduleJob(null);
                bumpDataVersion();
                addToast({ title: 'Visit scheduled', variant: 'success' });
              } catch (err) {
                addToast({
                  title: 'Schedule failed',
                  description: err instanceof Error ? err.message : 'Invalid time window.',
                  variant: 'error',
                });
              }
            }}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <h2 className="text-lg font-display font-bold">
              Schedule Visit · {scheduleJob.ticket.number}
            </h2>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="date"
                required
                value={schedDate}
                onChange={(e) => setSchedDate(e.target.value)}
                className="px-2.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <input
                type="time"
                required
                value={schedStart}
                onChange={(e) => setSchedStart(e.target.value)}
                className="px-2.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <input
                type="time"
                required
                value={schedEnd}
                onChange={(e) => setSchedEnd(e.target.value)}
                className="px-2.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setScheduleJob(null)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg brand-bg">
                Confirm Window
              </button>
            </div>
          </form>
        </div>
      )}

      {startJobRow && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4">
            <h2 className="text-lg font-display font-bold">
              Start Work · {startJobRow.ticket.number}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Upload at least one compressed &ldquo;before&rdquo; photo to begin work.
            </p>
            <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-dashed border-slate-300 dark:border-slate-700 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              Attach Before Photos ({beforePhotos.length}/5)
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                onChange={async (e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  try {
                    const out: MaintenanceFileInput[] = [];
                    for (const f of files.slice(0, 5 - beforePhotos.length)) {
                      out.push(await compressMaintenancePhoto(f));
                    }
                    setBeforePhotos((prev) => [...prev, ...out]);
                  } catch (err) {
                    addToast({
                      title: 'Photo error',
                      description: err instanceof Error ? err.message : 'Invalid file.',
                      variant: 'error',
                    });
                  }
                }}
                className="hidden"
              />
            </label>
            {beforePhotos.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {beforePhotos.map((p, idx) => (
                  <img
                    key={`${p.name}-${idx}`}
                    src={p.dataUrl}
                    alt={p.name}
                    className="w-16 h-16 rounded object-cover"
                  />
                ))}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setStartJobRow(null)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={beforePhotos.length === 0}
                onClick={() => {
                  try {
                    maintenanceService.startVendorJob(
                      currentUser,
                      startJobRow.job.id,
                      beforePhotos
                    );
                    setStartJobRow(null);
                    bumpDataVersion();
                    addToast({ title: 'Work started!', variant: 'success' });
                  } catch (err) {
                    addToast({
                      title: 'Cannot start work',
                      description: err instanceof Error ? err.message : 'Before photo required.',
                      variant: 'error',
                    });
                  }
                }}
                className="px-4 py-2 text-sm font-semibold rounded-lg brand-bg disabled:opacity-50"
              >
                Start Job
              </button>
            </div>
          </div>
        </div>
      )}

      {completeJobRow && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              try {
                const lMin = toMinorUnits(labourMajor || '0', currency);
                const mMin = toMinorUnits(materialsMajor || '0', currency);
                const oMin = toMinorUnits(otherMajor || '0', currency);
                const res = maintenanceService.completeVendorJob(currentUser, completeJobRow.job.id, {
                  afterPhotos,
                  costBreakdown: { labourMinor: lMin, materialsMinor: mMin, otherMinor: oMin },
                  finalCostMinor: lMin + mMin + oMin,
                  invoiceFile: vendorInvoice ?? undefined,
                  notes: completeNotes,
                });
                setCompleteJobRow(null);
                bumpDataVersion();
                addToast(
                  res.overrunApprovalRequired
                    ? {
                        title: 'Cost overrun — owner approval requested',
                        description:
                          'Final cost exceeds the approved overrun tolerance. Job will complete once owner approves.',
                        variant: 'warning',
                      }
                    : { title: 'Work order completed!', variant: 'success' }
                );
              } catch (err) {
                addToast({
                  title: 'Cannot complete job',
                  description: err instanceof Error ? err.message : 'Check photos & breakdown.',
                  variant: 'error',
                });
              }
            }}
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4 my-8"
          >
            <h2 className="text-lg font-display font-bold">
              Complete Work Order · {completeJobRow.ticket.number}
            </h2>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Labour ({currency})</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={labourMajor}
                  onChange={(e) => setLabourMajor(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Materials ({currency})</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={materialsMajor}
                  onChange={(e) => setMaterialsMajor(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Other ({currency})</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={otherMajor}
                  onChange={(e) => setOtherMajor(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between text-sm">
              <span className="text-slate-600 dark:text-slate-300">Final Invoice Total</span>
              <span className="font-bold tabular-nums">
                {formatMoney(completeTotalMinor, currency, locale)}
              </span>
            </div>

            <div className="flex flex-wrap gap-3">
              <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-dashed border-slate-300 dark:border-slate-700 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                After Photos * ({afterPhotos.length}/5)
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  onChange={async (e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = '';
                    try {
                      const out: MaintenanceFileInput[] = [];
                      for (const f of files.slice(0, 5 - afterPhotos.length)) {
                        out.push(await compressMaintenancePhoto(f));
                      }
                      setAfterPhotos((prev) => [...prev, ...out]);
                    } catch (err) {
                      addToast({
                        title: 'Photo error',
                        description: err instanceof Error ? err.message : 'Invalid file.',
                        variant: 'error',
                      });
                    }
                  }}
                  className="hidden"
                />
              </label>

              <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-dashed border-slate-300 dark:border-slate-700 cursor-pointer">
                <FileText className="w-3.5 h-3.5" />
                {vendorInvoice ? vendorInvoice.name : 'Upload Invoice (PDF/Image)'}
                <input
                  type="file"
                  accept="application/pdf,image/png,image/jpeg"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    try {
                      setVendorInvoice(await readInvoiceUpload(file));
                    } catch (err) {
                      addToast({
                        title: 'Invoice error',
                        description: err instanceof Error ? err.message : 'Invalid file.',
                        variant: 'error',
                      });
                    }
                  }}
                  className="hidden"
                />
              </label>
            </div>

            <textarea
              rows={2}
              value={completeNotes}
              onChange={(e) => setCompleteNotes(e.target.value)}
              placeholder="Work summary & parts replaced..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCompleteJobRow(null)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={afterPhotos.length === 0}
                className="px-4 py-2 text-sm font-semibold rounded-lg brand-bg disabled:opacity-50"
              >
                Submit Completion
              </button>
            </div>
          </form>
        </div>
      )}

      {commentTicketId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              try {
                maintenanceService.addComment(currentUser, commentTicketId, {
                  body: vendorCommentBody,
                  visibility: 'PUBLIC',
                });
                setCommentTicketId(null);
                bumpDataVersion();
                addToast({ title: 'Message sent', variant: 'success' });
              } catch (err) {
                addToast({
                  title: 'Failed to send',
                  description: err instanceof Error ? err.message : 'Message empty.',
                  variant: 'error',
                });
              }
            }}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <h2 className="text-lg font-display font-bold">Post Public Update</h2>
            <textarea
              rows={3}
              required
              value={vendorCommentBody}
              onChange={(e) => setVendorCommentBody(e.target.value)}
              placeholder="Share ETA, access question, or repair status..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCommentTicketId(null)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg brand-bg">
                Post Update
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
