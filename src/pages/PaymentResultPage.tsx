import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Landmark,
  Printer,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  PrintInvoiceReceiptModal,
  type PrintModalPayload,
} from '@/src/components/PrintInvoiceReceiptModal';
import { formatMoney } from '@/src/lib/money';
import {
  gatewaySessionRepository,
  invoiceRepository,
  paymentRepository,
  receiptRepository,
} from '@/src/repositories';
import { billingService } from '@/src/services/billingService';
import { mockGatewayActions } from '@/src/services/mockGateway';
import { useAppStore } from '@/src/store/useAppStore';

export function PaymentResultPage() {
  const { sessionId = '' } = useParams<{ sessionId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [printPayload, setPrintPayload] = useState<PrintModalPayload | null>(null);
  const [busy, setBusy] = useState(false);

  const bundle = useMemo(() => {
    if (!currentUser) return null;
    const session = gatewaySessionRepository.findById(
      sessionId,
      currentUser.organizationId
    );
    if (!session) return null;
    const invoice = invoiceRepository.findById(
      session.invoiceId,
      currentUser.organizationId
    );
    const payments = paymentRepository
      .findAll(currentUser.organizationId)
      .filter((p) => p.gatewaySessionId === session.id);
    const succeededPayment = payments.find((p) => p.status !== 'FAILED') ?? payments[0] ?? null;
    const receipt = succeededPayment
      ? receiptRepository
          .findAllByInvoice(session.invoiceId, currentUser.organizationId)
          .find((r) => r.paymentId === succeededPayment.id) ?? null
      : null;

    return { session, invoice, payment: succeededPayment, receipt };
  }, [currentUser, sessionId, dataVersion]);

  useEffect(() => {
    if (!bundle || bundle.session.status !== 'PENDING_CONFIRMATION') return;
    const interval = window.setInterval(() => {
      void mockGatewayActions.syncPendingIfElapsed(bundle.session.id).then((changed) => {
        if (changed) {
          bumpDataVersion();
        }
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [bundle, bumpDataVersion]);

  if (!currentUser) return null;

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';
  const cancelled = searchParams.get('cancelled') === '1';

  if (!bundle) {
    return (
      <div className="max-w-lg mx-auto py-12 text-center space-y-4">
        <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
        <h1 className="text-xl font-display font-bold">Checkout Session Not Found</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          We could not locate this payment session in your organization.
        </p>
        <Link
          to="/portal"
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg brand-bg"
        >
          Back to Portal
        </Link>
      </div>
    );
  }

  const { session, invoice, payment, receipt } = bundle;

  const handleRetry = async () => {
    if (!invoice || invoice.balanceMinor <= 0) return;
    setBusy(true);
    try {
      const retryAmount = Math.min(session.amountMinor, invoice.balanceMinor);
      const retryMethod =
        session.method === 'BANK_TRANSFER' ? 'BANK_TRANSFER' : 'CARD';
      const res = await billingService.initiateTenantCheckout(
        currentUser,
        invoice.id,
        retryAmount,
        retryMethod
      );
      bumpDataVersion();
      navigate(res.checkoutUrl);
    } catch (err) {
      addToast({
        title: 'Retry failed',
        description: err instanceof Error ? err.message : 'Unable to start checkout.',
        variant: 'error',
      });
      setBusy(false);
    }
  };

  const handleSimulateBankConfirm = async () => {
    setBusy(true);
    try {
      await mockGatewayActions.simulateBankConfirmation(session.id);
      bumpDataVersion();
      addToast({ title: 'Bank transfer confirmed', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Confirmation failed',
        description: err instanceof Error ? err.message : 'Unable to confirm transfer.',
        variant: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const openReceipt = () => {
    if (!receipt) return;
    try {
      const recBundle = billingService.getPrintableReceiptBundle(currentUser, receipt.id);
      setPrintPayload({ mode: 'receipt', bundle: recBundle });
    } catch (err) {
      addToast({
        title: 'Unable to load receipt',
        description: err instanceof Error ? err.message : 'Error loading receipt.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="max-w-xl mx-auto py-8 space-y-6">
      <Link
        to="/portal"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        Return to Member Portal
      </Link>

      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-5 shadow-sm">
        {session.status === 'COMPLETED' ? (
          <>
            <div className="w-14 h-14 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div className="space-y-1">
              <h1 className="text-2xl font-display font-bold">Payment Successful</h1>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Your payment of{' '}
                <strong className="tabular-nums">
                  {formatMoney(session.amountMinor, currency, locale)}
                </strong>{' '}
                for invoice <span className="font-mono font-semibold">{invoice?.number}</span> has
                settled.
              </p>
            </div>

            <dl className="text-left bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl p-4 space-y-2 text-xs">
              {receipt && (
                <div className="flex justify-between">
                  <dt className="text-slate-500">Receipt Number</dt>
                  <dd className="font-mono font-bold">{receipt.number}</dd>
                </div>
              )}
              <div className="flex justify-between">
                <dt className="text-slate-500">Method</dt>
                <dd className="font-semibold">{session.method}</dd>
              </div>
              {payment?.gatewayRef && (
                <div className="flex justify-between">
                  <dt className="text-slate-500">Gateway Ref</dt>
                  <dd className="font-mono">{payment.gatewayRef}</dd>
                </div>
              )}
              {invoice && (
                <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-700">
                  <dt className="text-slate-500">Remaining Invoice Balance</dt>
                  <dd className="font-bold tabular-nums">
                    {formatMoney(invoice.balanceMinor, currency, locale)}
                  </dd>
                </div>
              )}
            </dl>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              {receipt && (
                <button
                  type="button"
                  onClick={openReceipt}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium rounded-lg brand-bg"
                >
                  <Printer className="w-4 h-4" />
                  View / Print Receipt
                </button>
              )}
              <Link
                to="/portal"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Back to Portal
              </Link>
            </div>
          </>
        ) : session.status === 'PENDING_CONFIRMATION' ? (
          <>
            <div className="w-14 h-14 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
              {session.method === 'BANK_TRANSFER' ? (
                <Landmark className="w-7 h-7" />
              ) : (
                <Clock className="w-7 h-7 animate-pulse" />
              )}
            </div>
            <div className="space-y-1">
              <h1 className="text-2xl font-display font-bold">Payment Pending Confirmation</h1>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {session.method === 'BANK_TRANSFER'
                  ? `Awaiting bank settlement for ${formatMoney(session.amountMinor, currency, locale)} on invoice ${invoice?.number ?? ''}.`
                  : `Waiting for 3DS bank confirmation on ${formatMoney(session.amountMinor, currency, locale)}. This page updates automatically.`}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              {session.method === 'BANK_TRANSFER' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSimulateBankConfirm()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Simulate Bank Confirmation
                </button>
              )}
              <Link
                to="/portal"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Back to Portal
              </Link>
            </div>
          </>
        ) : session.status === 'FAILED' ? (
          <>
            <div className="w-14 h-14 rounded-full bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
              <XCircle className="w-8 h-8" />
            </div>
            <div className="space-y-1">
              <h1 className="text-2xl font-display font-bold">Payment Failed</h1>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Your payment attempt for {invoice?.number} could not be completed.
              </p>
              {session.failureReason && (
                <p className="text-xs font-mono px-3 py-1.5 rounded-md bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 inline-block mt-2">
                  Reason: {session.failureReason}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              {invoice && invoice.balanceMinor > 0 && invoice.status !== 'VOID' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRetry()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium rounded-lg brand-bg"
                >
                  <RefreshCw className="w-4 h-4" />
                  Retry Payment
                </button>
              )}
              <Link
                to="/portal"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Back to Portal
              </Link>
            </div>
          </>
        ) : (
          <>
            <div className="w-14 h-14 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 flex items-center justify-center mx-auto">
              <Clock className="w-7 h-7" />
            </div>
            <div className="space-y-1">
              <h1 className="text-2xl font-display font-bold">
                {cancelled ? 'Checkout Cancelled' : 'Checkout Session Expired'}
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                No funds were captured for invoice {invoice?.number}. You can start a fresh
                payment whenever ready.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              {invoice && invoice.balanceMinor > 0 && invoice.status !== 'VOID' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRetry()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium rounded-lg brand-bg"
                >
                  <RefreshCw className="w-4 h-4" />
                  Pay Again
                </button>
              )}
              <Link
                to="/portal"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Back to Portal
              </Link>
            </div>
          </>
        )}
      </section>

      <PrintInvoiceReceiptModal
        payload={printPayload}
        onClose={() => setPrintPayload(null)}
      />
    </div>
  );
}
