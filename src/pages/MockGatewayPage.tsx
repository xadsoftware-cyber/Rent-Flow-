import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Building,
  CheckCircle2,
  Clock,
  CreditCard,
  Info,
  Landmark,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  formatCardGroups,
  isValidCardExpiry,
  isValidCvc,
  normalizeCardDigits,
  passesLuhn,
} from '@/src/lib/luhn';
import { formatMoney } from '@/src/lib/money';
import {
  MOCK_TEST_CARDS,
  mockGateway,
  mockGatewayActions,
} from '@/src/services/mockGateway';
import type { ProviderCheckoutSession } from '@/src/services/paymentGateway';
import { useAppStore } from '@/src/store/useAppStore';

export function MockGatewayPage() {
  const { sessionId = '' } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);

  const [session, setSession] = useState<ProviderCheckoutSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'CARD' | 'BANK_TRANSFER'>('CARD');

  const [cardholderName, setCardholderName] = useState('');
  const [cardNumber, setCardNumber] = useState('');
  const [expiry, setExpiry] = useState('12/29');
  const [cvc, setCvc] = useState('424');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void mockGateway.getSession(sessionId).then((loaded) => {
      if (!active) return;
      setSession(loaded);
      if (loaded?.method === 'BANK_TRANSFER') {
        setActiveTab('BANK_TRANSFER');
      } else {
        setActiveTab('CARD');
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [sessionId]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-100 dark:bg-slate-950 flex items-center justify-center text-sm text-slate-600 dark:text-slate-300">
        Connecting to MockPay Secure Checkout...
      </div>
    );
  }

  if (!session) {
    return (
      <div className="min-h-screen bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-center space-y-4 shadow-sm">
          <AlertCircle className="w-10 h-10 text-red-500 mx-auto" />
          <h1 className="text-lg font-display font-bold">Checkout Session Not Found</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            This MockPay checkout link is invalid or has been cleared from browser storage.
          </p>
          <button
            type="button"
            onClick={() => navigate('/portal')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
          >
            Return to Tenant Portal
          </button>
        </div>
      </div>
    );
  }

  const digits = normalizeCardDigits(cardNumber);
  const cardValid =
    digits.length >= 13 &&
    passesLuhn(digits) &&
    isValidCardExpiry(expiry) &&
    isValidCvc(cvc) &&
    cardholderName.trim().length > 1;

  const isExpired =
    session.status === 'EXPIRED' || new Date(session.expiresAt).getTime() <= Date.now();

  const handleCardPay = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await mockGatewayActions.submitCardPayment(session.id, {
        number: cardNumber,
        expiry,
        cvc,
        cardholderName,
      });
      bumpDataVersion();
      navigate(`/portal/payment-result/${session.id}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to process card payment.');
      setSubmitting(false);
    }
  };

  const handleBankTransferPending = async () => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await mockGatewayActions.initiateBankTransferPending(session.id);
      bumpDataVersion();
      navigate(`/portal/payment-result/${session.id}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to initiate bank transfer.');
      setSubmitting(false);
    }
  };

  const handleBankSimulateConfirm = async () => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await mockGatewayActions.simulateBankConfirmation(session.id);
      bumpDataVersion();
      navigate(`/portal/payment-result/${session.id}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to simulate bank confirmation.');
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    setSubmitting(true);
    await mockGatewayActions.cancelOrExpireSession(session.id);
    bumpDataVersion();
    navigate(`/portal/payment-result/${session.id}?cancelled=1`);
  };

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Hosted MockPay Header — Deliberately distinct from RentFlow AppShell */}
      <header className="bg-slate-900 text-white border-b border-slate-800 px-4 sm:px-8 py-4">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-indigo-500 flex items-center justify-center font-display font-bold text-white">
              MP
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-display font-bold text-base tracking-tight">
                  MockPay Test Gateway
                </span>
                <span className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider rounded bg-amber-400/20 text-amber-300 border border-amber-400/30">
                  Sandbox
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Hosted checkout · Signed HMAC-SHA256 webhooks
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleCancel()}
            disabled={submitting}
            className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Cancel &amp; Return
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto p-4 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Merchant & Invoice Summary */}
        <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Building className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Pay to Merchant</p>
              <h1 className="font-display font-bold text-base">{session.organizationName}</h1>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1">
            <p className="text-xs text-slate-500 dark:text-slate-400">Amount Due</p>
            <p className="text-3xl font-display font-bold tabular-nums">
              {formatMoney(session.amountMinor, session.currency)}
            </p>
            <p className="text-xs font-mono text-slate-500 dark:text-slate-400 pt-1">
              Invoice {session.invoiceNumber}
            </p>
          </div>

          <dl className="space-y-2 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-500">Session ID</dt>
              <dd className="font-mono">{session.id}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Expires</dt>
              <dd className="tabular-nums">
                {new Date(session.expiresAt).toLocaleTimeString()}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Status</dt>
              <dd className="font-semibold">{session.status}</dd>
            </div>
          </dl>

          {/* Test Cards Helper */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <p className="text-xs font-semibold flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
              <Info className="w-3.5 h-3.5 text-indigo-500" />
              Sandbox Test Cards (Click to Fill)
            </p>
            <div className="space-y-2">
              {MOCK_TEST_CARDS.map((card) => (
                <button
                  key={card.number}
                  type="button"
                  onClick={() => {
                    setActiveTab('CARD');
                    setCardNumber(card.number);
                    setExpiry(card.expiry);
                    setCvc(card.cvc);
                    if (!cardholderName) setCardholderName('Layla Hassan');
                  }}
                  className="w-full text-left p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-400 dark:hover:border-indigo-500 bg-slate-50/70 dark:bg-slate-800/40 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">{card.label}</span>
                    <span className="font-mono text-[11px] text-indigo-600 dark:text-indigo-400">
                      {card.number}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {card.outcome}
                  </p>
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Right: Payment Form */}
        <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5 shadow-sm">
          {session.status === 'COMPLETED' ? (
            <div className="py-8 text-center space-y-4">
              <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto" />
              <h2 className="text-xl font-display font-bold">Payment Already Completed</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Reference <span className="font-mono">{session.gatewayRef}</span> has already
                settled.
              </p>
              <button
                type="button"
                onClick={() => navigate(`/portal/payment-result/${session.id}`)}
                className="px-5 py-2.5 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700"
              >
                View Payment Receipt
              </button>
            </div>
          ) : isExpired && session.status === 'OPEN' ? (
            <div className="py-8 text-center space-y-4">
              <Clock className="w-12 h-12 text-slate-400 mx-auto" />
              <h2 className="text-xl font-display font-bold">Checkout Session Expired</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                This 30-minute checkout window has ended. Please initiate a new payment from your
                Tenant Portal.
              </p>
              <button
                type="button"
                onClick={() => navigate('/portal')}
                className="px-5 py-2.5 text-sm font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
              >
                Return to Portal
              </button>
            </div>
          ) : (
            <>
              <div className="flex border-b border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setActiveTab('CARD')}
                  className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${
                    activeTab === 'CARD'
                      ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                      : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <CreditCard className="w-4 h-4" />
                  Debit / Credit Card
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('BANK_TRANSFER')}
                  className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${
                    activeTab === 'BANK_TRANSFER'
                      ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                      : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Landmark className="w-4 h-4" />
                  Bank Transfer (Instant EFT)
                </button>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300"
                >
                  {errorMsg}
                </div>
              )}

              {activeTab === 'CARD' ? (
                <form onSubmit={(e) => void handleCardPay(e)} className="space-y-4">
                  <div>
                    <label htmlFor="mp-name" className="block text-xs font-medium mb-1">
                      Cardholder Name *
                    </label>
                    <input
                      id="mp-name"
                      required
                      value={cardholderName}
                      onChange={(e) => setCardholderName(e.target.value)}
                      placeholder="Name on card"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label htmlFor="mp-num" className="block text-xs font-medium">
                        Card Number *
                      </label>
                      {digits.length >= 13 && (
                        <span
                          className={`text-[11px] font-medium ${
                            passesLuhn(digits) ? 'text-emerald-600' : 'text-red-600'
                          }`}
                        >
                          {passesLuhn(digits) ? 'Luhn valid' : 'Invalid card number'}
                        </span>
                      )}
                    </div>
                    <input
                      id="mp-num"
                      required
                      inputMode="numeric"
                      value={cardNumber}
                      onChange={(e) => setCardNumber(formatCardGroups(e.target.value))}
                      placeholder="4242 4242 4242 4242"
                      className="w-full px-3.5 py-2.5 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="mp-exp" className="block text-xs font-medium mb-1">
                        Expiry (MM/YY) *
                      </label>
                      <input
                        id="mp-exp"
                        required
                        value={expiry}
                        onChange={(e) => setExpiry(e.target.value)}
                        placeholder="12/29"
                        className="w-full px-3.5 py-2.5 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                    <div>
                      <label htmlFor="mp-cvc" className="block text-xs font-medium mb-1">
                        CVC *
                      </label>
                      <input
                        id="mp-cvc"
                        required
                        inputMode="numeric"
                        maxLength={4}
                        value={cvc}
                        onChange={(e) => setCvc(e.target.value.replace(/\D/g, ''))}
                        placeholder="424"
                        className="w-full px-3.5 py-2.5 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting || !cardValid}
                    className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                  >
                    <Lock className="w-4 h-4" />
                    {submitting
                      ? 'Authorizing with MockPay...'
                      : `Pay ${formatMoney(session.amountMinor, session.currency)}`}
                  </button>

                  <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                    Card details are validated client-side and never persisted in RentFlow.
                  </p>
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5 text-sm">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      MockPay Virtual Bank Instructions
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <p className="text-xs text-slate-500">Beneficiary Bank</p>
                        <p className="font-semibold">MockPay Clearing Bank UAE</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Virtual IBAN</p>
                        <p className="font-mono text-xs font-semibold">
                          AE07 0331 2345 6789 0123 456
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Exact Transfer Amount</p>
                        <p className="font-bold tabular-nums">
                          {formatMoney(session.amountMinor, session.currency)}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Required Payment Reference</p>
                        <p className="font-mono text-xs font-bold text-indigo-600 dark:text-indigo-400">
                          {session.bankTransferReference}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-3">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleBankTransferPending()}
                      className="flex-1 py-2.5 px-4 rounded-xl text-sm font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      I Sent Transfer (Keep Pending)
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleBankSimulateConfirm()}
                      className="flex-1 py-2.5 px-4 rounded-xl text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700"
                    >
                      Simulate Bank Confirmation
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </main>
    </div>
  );
}
