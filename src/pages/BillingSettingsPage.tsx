import React, { useEffect, useState } from 'react';
import { Calculator, Percent, Save } from 'lucide-react';
import type { BillingSettings, CollectionPolicy, PaymentMethod } from '@/src/domain/types';
import { DEFAULT_COLLECTION_POLICY } from '@/src/lib/invoiceStatus';
import { formatMoney, fromMinorUnits, toMinorUnits } from '@/src/lib/money';
import { billingService } from '@/src/services/billingService';
import { useAppStore } from '@/src/store/useAppStore';
import { useT } from '@/src/i18n/translations';

const ALL_METHODS: Array<{ value: PaymentMethod; label: string }> = [
  { value: 'CARD', label: 'Card (MockPay Checkout)' },
  { value: 'BANK_TRANSFER', label: 'Bank Transfer (Online & Manual)' },
  { value: 'CASH', label: 'Cash (Manual Desk)' },
  { value: 'CHEQUE', label: 'Post-Dated / Bank Cheque' },
];

export function BillingSettingsPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const hydrate = useAppStore((s) => s.hydrate);
  const addToast = useAppStore((s) => s.addToast);

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const [lateType, setLateType] = useState<'NONE' | 'FLAT' | 'PERCENT'>('PERCENT');
  const [lateFlatMajor, setLateFlatMajor] = useState('200');
  const [latePercent, setLatePercent] = useState('5');
  const [lateGraceDays, setLateGraceDays] = useState('5');
  const [lateCapMajor, setLateCapMajor] = useState('500');

  const [commissionPercent, setCommissionPercent] = useState('10');
  const [lateFeeShared, setLateFeeShared] = useState(false);

  const [allowPartial, setAllowPartial] = useState(true);
  const [minPartialMajor, setMinPartialMajor] = useState('500');
  const [enabledMethods, setEnabledMethods] = useState<PaymentMethod[]>([
    'CARD',
    'BANK_TRANSFER',
    'CASH',
    'CHEQUE',
  ]);
  const { t } = useT();
  const [bounceFeeMajor, setBounceFeeMajor] = useState('500');
  const [dualApprovalMajor, setDualApprovalMajor] = useState('2500');
  const [collectionPolicy, setCollectionPolicy] = useState<CollectionPolicy>(DEFAULT_COLLECTION_POLICY);

  // Live preview calculator state
  const [previewInvoiceMajor, setPreviewInvoiceMajor] = useState('5000');
  const [previewDaysLate, setPreviewDaysLate] = useState('10');

  useEffect(() => {
    if (!currentUser) return;
    const s = billingService.getBillingSettings(currentUser);
    setLateType(s.lateFeePolicy.type);
    setLateFlatMajor(String(fromMinorUnits(s.lateFeePolicy.amountMinor, currency)));
    setLatePercent(String(s.lateFeePolicy.percent));
    setLateGraceDays(String(s.lateFeePolicy.graceDays));
    setLateCapMajor(String(fromMinorUnits(s.lateFeePolicy.capMinor, currency)));
    setCommissionPercent(String(s.commissionPercent));
    setLateFeeShared(s.lateFeeIncomeSharedWithOwner);
    setAllowPartial(s.allowPartialPayments);
    setMinPartialMajor(String(fromMinorUnits(s.minPartialPaymentMinor, currency)));
    setEnabledMethods(s.enabledPaymentMethods);
    setBounceFeeMajor(String(fromMinorUnits(s.chequeBounceFeeMinor, currency)));
    setDualApprovalMajor(String(fromMinorUnits(s.refundWaiveAdminThresholdMinor, currency)));
    setCollectionPolicy(s.collectionPolicy ?? DEFAULT_COLLECTION_POLICY);
  }, [currentUser, currentOrganization?.id, currency]);

  if (!currentUser) return null;

  const toggleMethod = (method: PaymentMethod) => {
    setEnabledMethods((prev) =>
      prev.includes(method) ? prev.filter((m) => m !== method) : [...prev, method]
    );
  };

  // Live Preview Calculation
  const sampleMinor = toMinorUnits(previewInvoiceMajor, currency);
  const daysLateNum = Number(previewDaysLate) || 0;
  const graceNum = Number(lateGraceDays) || 0;
  const capMinor = toMinorUnits(lateCapMajor, currency);
  let calculatedPreviewMinor = 0;
  if (daysLateNum > graceNum && lateType !== 'NONE') {
    if (lateType === 'FLAT') {
      calculatedPreviewMinor = toMinorUnits(lateFlatMajor, currency);
    } else {
      calculatedPreviewMinor = Math.round((sampleMinor * (Number(latePercent) || 0)) / 100);
    }
    if (capMinor > 0) {
      calculatedPreviewMinor = Math.min(calculatedPreviewMinor, capMinor);
    }
  }

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload: BillingSettings = {
        lateFeePolicy: {
          type: lateType,
          amountMinor: toMinorUnits(lateFlatMajor, currency),
          percent: Number(latePercent) || 0,
          graceDays: Math.round(Number(lateGraceDays) || 0),
          capMinor: toMinorUnits(lateCapMajor, currency),
          appliesTo: 'RENT',
        },
        commissionPercent: Number(commissionPercent) || 0,
        allowPartialPayments: allowPartial,
        minPartialPaymentMinor: toMinorUnits(minPartialMajor, currency),
        enabledPaymentMethods: enabledMethods,
        chequeBounceFeeMinor: toMinorUnits(bounceFeeMajor, currency),
        lateFeeIncomeSharedWithOwner: lateFeeShared,
        refundWaiveAdminThresholdMinor: toMinorUnits(dualApprovalMajor, currency),
        collectionPolicy,
      };

      billingService.updateBillingSettings(currentUser, payload);
      hydrate();
      bumpDataVersion();
      addToast({ title: 'Billing rules saved', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Check billing rule inputs.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
          <Percent className="w-6 h-6 brand-text" />
          Billing Rules &amp; Policies
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
          Configure late fees, agency commission allocation, partial payment thresholds, and refund
          controls.
        </p>
      </div>

      <form onSubmit={handleSave} className="space-y-6">
        {/* Late Fee Policy */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-display font-semibold">Late Fee Policy (RENT invoices)</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label htmlFor="lf-type" className="block text-xs font-medium mb-1">
                Fee Calculation Type
              </label>
              <select
                id="lf-type"
                value={lateType}
                onChange={(e) => setLateType(e.target.value as 'NONE' | 'FLAT' | 'PERCENT')}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="NONE">Disabled</option>
                <option value="FLAT">Flat Fee ({currency})</option>
                <option value="PERCENT">Percentage of Rent (%)</option>
              </select>
            </div>

            {lateType === 'FLAT' && (
              <div>
                <label htmlFor="lf-flat" className="block text-xs font-medium mb-1">
                  Flat Amount ({currency})
                </label>
                <input
                  id="lf-flat"
                  type="number"
                  step="0.01"
                  min="0"
                  value={lateFlatMajor}
                  onChange={(e) => setLateFlatMajor(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
            )}

            {lateType === 'PERCENT' && (
              <div>
                <label htmlFor="lf-pct" className="block text-xs font-medium mb-1">
                  Percentage (%)
                </label>
                <input
                  id="lf-pct"
                  type="number"
                  step="0.1"
                  min="0"
                  max="50"
                  value={latePercent}
                  onChange={(e) => setLatePercent(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
            )}

            <div>
              <label htmlFor="lf-grace" className="block text-xs font-medium mb-1">
                Policy Grace Days (0-60)
              </label>
              <input
                id="lf-grace"
                type="number"
                min="0"
                max="60"
                value={lateGraceDays}
                onChange={(e) => setLateGraceDays(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="lf-cap" className="block text-xs font-medium mb-1">
                Maximum Fee Cap ({currency}, 0 = none)
              </label>
              <input
                id="lf-cap"
                type="number"
                step="0.01"
                min="0"
                value={lateCapMajor}
                onChange={(e) => setLateCapMajor(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>
          </div>

          {/* Live Preview Calculator */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <Calculator className="w-4 h-4 brand-text" />
              Live Policy Preview Calculator
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span>Sample RENT invoice ({currency}):</span>
              <input
                type="number"
                min="0"
                step="100"
                aria-label="Sample invoice amount"
                value={previewInvoiceMajor}
                onChange={(e) => setPreviewInvoiceMajor(e.target.value)}
                className="w-28 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
              <span>Days past due:</span>
              <input
                type="number"
                min="0"
                aria-label="Sample days past due"
                value={previewDaysLate}
                onChange={(e) => setPreviewDaysLate(e.target.value)}
                className="w-20 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-200 tabular-nums">
              An invoice of{' '}
              <strong>{formatMoney(sampleMinor, currency, locale)}</strong> that is{' '}
              <strong>{daysLateNum} days</strong> late would incur{' '}
              <strong className="brand-text">
                {formatMoney(calculatedPreviewMinor, currency, locale)}
              </strong>{' '}
              {daysLateNum <= graceNum
                ? `(within ${graceNum}-day policy grace period).`
                : capMinor > 0 && calculatedPreviewMinor === capMinor
                ? `(capped at ${formatMoney(capMinor, currency, locale)}).`
                : 'as a child LATE_FEE invoice.'}
            </p>
          </div>
        </section>

        {/* Commission & Fee Allocation */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-display font-semibold">
            Agency Commission &amp; Owner Allocation
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="comm-pct" className="block text-xs font-medium mb-1">
                Default Agency Commission (% of collected RENT)
              </label>
              <input
                id="comm-pct"
                type="number"
                step="0.5"
                min="0"
                max="50"
                value={commissionPercent}
                onChange={(e) => setCommissionPercent(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="bounce-fee" className="block text-xs font-medium mb-1">
                Cheque Bounce Fee ({currency}, 0 = disabled)
              </label>
              <input
                id="bounce-fee"
                type="number"
                step="0.01"
                min="0"
                value={bounceFeeMajor}
                onChange={(e) => setBounceFeeMajor(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={lateFeeShared}
              onChange={(e) => setLateFeeShared(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>
              Share collected late fee income with unit owners (otherwise retained 100% by agency)
            </span>
          </label>
        </section>

        {/* Payment Methods & Governance */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-display font-semibold">
            Payment Methods, Partial Payments &amp; Thresholds
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {ALL_METHODS.map((m) => (
              <label
                key={m.value}
                className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-sm cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={enabledMethods.includes(m.value)}
                  onChange={() => toggleMethod(m.value)}
                  className="rounded border-slate-300"
                />
                <span>{m.label}</span>
              </label>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowPartial}
                  onChange={(e) => setAllowPartial(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Allow partial invoice payments</span>
              </label>
              {allowPartial && (
                <div>
                  <label htmlFor="min-part" className="block text-xs text-slate-500 mb-1">
                    Minimum Partial Payment ({currency})
                  </label>
                  <input
                    id="min-part"
                    type="number"
                    step="0.01"
                    min="0"
                    value={minPartialMajor}
                    onChange={(e) => setMinPartialMajor(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                  />
                </div>
              )}
            </div>

            <div>
              <label htmlFor="dual-thresh" className="block text-xs font-medium mb-1">
                Dual-Approval Threshold for Refunds / Waivers ({currency})
              </label>
              <input
                id="dual-thresh"
                type="number"
                step="0.01"
                min="0"
                value={dualApprovalMajor}
                onChange={(e) => setDualApprovalMajor(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Building Managers cannot refund or waive amounts above this limit (Agency Admin
                required).
              </p>
            </div>
          </div>
        </section>

        {/* Collection Escalation Policy */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-display font-semibold">
            {t('billing.collectionPolicyTitle', 'AI Collection Escalation Policy')}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label htmlFor="cp-friendly" className="block text-xs font-medium mb-1">
                {t('billing.collectionFriendlyDays', 'Friendly Reminder (Days After Due)')}
              </label>
              <input
                id="cp-friendly"
                type="number"
                min="1"
                max="30"
                value={collectionPolicy.friendlyDaysAfterDue}
                onChange={(e) =>
                  setCollectionPolicy((p) => ({
                    ...p,
                    friendlyDaysAfterDue: Math.max(1, Number(e.target.value) || 1),
                  }))
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="cp-firm" className="block text-xs font-medium mb-1">
                {t('billing.collectionFirmDays', 'Firm Reminder (Days After Due)')}
              </label>
              <input
                id="cp-firm"
                type="number"
                min="2"
                max="60"
                value={collectionPolicy.firmDaysAfterDue}
                onChange={(e) =>
                  setCollectionPolicy((p) => ({
                    ...p,
                    firmDaysAfterDue: Math.max(2, Number(e.target.value) || 7),
                  }))
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="cp-final" className="block text-xs font-medium mb-1">
                {t('billing.collectionFinalDays', 'Final Notice (Days After Due)')}
              </label>
              <input
                id="cp-final"
                type="number"
                min="3"
                max="120"
                value={collectionPolicy.finalNoticeDaysAfterDue}
                onChange={(e) =>
                  setCollectionPolicy((p) => ({
                    ...p,
                    finalNoticeDaysAfterDue: Math.max(3, Number(e.target.value) || 21),
                  }))
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="cp-cooldown" className="block text-xs font-medium mb-1">
                {t('billing.collectionCooldownDays', 'Message Cooldown (Days)')}
              </label>
              <input
                id="cp-cooldown"
                type="number"
                min="1"
                max="30"
                value={collectionPolicy.cooldownDays}
                onChange={(e) =>
                  setCollectionPolicy((p) => ({
                    ...p,
                    cooldownDays: Math.max(1, Number(e.target.value) || 7),
                  }))
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>
          </div>
        </section>

        <div className="flex justify-end">
          <button
            type="submit"
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg brand-bg"
          >
            <Save className="w-4 h-4" />
            Save Billing Rules
          </button>
        </div>
      </form>
    </div>
  );
}
