import { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, FileCheck2 } from 'lucide-react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import type { LeaseFrequency } from '@/src/domain/types';
import { addDaysIso, addMonthsIso, todayIsoDate } from '@/src/lib/date';
import { generateLeaseInvoiceSchedule } from '@/src/lib/invoiceSchedule';
import { formatMoney, fromMinorUnits, toMinorUnits } from '@/src/lib/money';
import { buildingService } from '@/src/services/buildingService';
import { leaseService } from '@/src/services/leaseService';
import { peopleService } from '@/src/services/peopleService';
import { unitService } from '@/src/services/unitService';
import { useAppStore } from '@/src/store/useAppStore';

const STEPS = [
  { id: 1, label: 'Unit & Tenant' },
  { id: 2, label: 'Dates & Rent' },
  { id: 3, label: 'Deposit & Rules' },
  { id: 4, label: 'Schedule Preview' },
] as const;

interface ExtractedPrefillState {
  unitId?: string;
  tenantId?: string;
  startDate?: string;
  endDate?: string;
  rentMajor?: string;
  depositMajor?: string;
  fileName?: string;
}

export function CreateLeaseWizardPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const routerLocation = useLocation();
  const extractedPrefill = (
    routerLocation.state as { extractedPrefill?: ExtractedPrefillState } | null
  )?.extractedPrefill;

  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const units = useMemo(() => {
    if (!currentUser) return [];
    return unitService
      .listUnits(currentUser)
      .filter((u) => !u.archived && (u.status === 'VACANT' || u.status === 'RESERVED'));
  }, [currentUser, dataVersion]);

  const buildings = useMemo(() => {
    if (!currentUser) return [];
    return buildingService.listBuildings(currentUser, true);
  }, [currentUser, dataVersion]);

  const buildingMap = useMemo(
    () => new Map(buildings.map((b) => [b.id, b.name])),
    [buildings]
  );

  const activeTenants = useMemo(() => {
    if (!currentUser) return [];
    return peopleService.listTenants(currentUser).filter((t) => t.status === 'ACTIVE');
  }, [currentUser, dataVersion]);

  const initialUnitId = extractedPrefill?.unitId || searchParams.get('unitId') || units[0]?.id || '';
  const initialUnit = units.find((u) => u.id === initialUnitId) ?? units[0];
  const initialTenantId =
    extractedPrefill?.tenantId || searchParams.get('tenantId') || activeTenants[0]?.id || '';

  const defaultStart = extractedPrefill?.startDate || todayIsoDate();
  const defaultEnd =
    extractedPrefill?.endDate || addDaysIso(addMonthsIso(defaultStart, 12), -1);

  const [step, setStep] = useState(1);
  const [unitId, setUnitId] = useState(initialUnit?.id ?? '');
  const [tenantId, setTenantId] = useState(initialTenantId);
  const [startDate, setStartDate] = useState(defaultStart);
  const [endDate, setEndDate] = useState(defaultEnd);
  const [frequency, setFrequency] = useState<LeaseFrequency>('MONTHLY');
  const [rentMajor, setRentMajor] = useState(
    extractedPrefill?.rentMajor ||
      (initialUnit ? String(fromMinorUnits(initialUnit.baseRentMinor, currency)) : '6500')
  );
  const [dueDay, setDueDay] = useState('1');
  const [depositMajor, setDepositMajor] = useState(
    extractedPrefill?.depositMajor ||
      (initialUnit ? String(fromMinorUnits(initialUnit.baseRentMinor, currency)) : '6500')
  );
  const [gracePeriodDays, setGracePeriodDays] = useState('5');
  const [autoRenew, setAutoRenew] = useState(false);
  const [notes, setNotes] = useState(
    extractedPrefill?.fileName ? `Imported from ${extractedPrefill.fileName}` : ''
  );

  const selectedUnit = units.find((u) => u.id === unitId);
  const selectedTenant = activeTenants.find((t) => t.id === tenantId);

  const rentAmountMinor = toMinorUnits(rentMajor, currency);
  const securityDepositMinor = toMinorUnits(depositMajor, currency);

  const previewSchedule = useMemo(() => {
    return generateLeaseInvoiceSchedule({
      leaseId: 'preview',
      startDate,
      endDate,
      rentAmountMinor,
      frequency,
      dueDay: Math.max(1, Math.min(28, Number(dueDay) || 1)),
    });
  }, [startDate, endDate, rentAmountMinor, frequency, dueDay]);

  if (!currentUser) return null;

  const handleUnitChange = (nextUnitId: string) => {
    setUnitId(nextUnitId);
    const u = units.find((x) => x.id === nextUnitId);
    if (u) {
      const monthlyMajor = fromMinorUnits(u.baseRentMinor, currency);
      const mult = frequency === 'QUARTERLY' ? 3 : frequency === 'YEARLY' ? 12 : 1;
      setRentMajor(String(monthlyMajor * mult));
      setDepositMajor(String(monthlyMajor));
    }
  };

  const handleFrequencyChange = (nextFreq: LeaseFrequency) => {
    setFrequency(nextFreq);
    if (selectedUnit) {
      const monthlyMajor = fromMinorUnits(selectedUnit.baseRentMinor, currency);
      const mult = nextFreq === 'QUARTERLY' ? 3 : nextFreq === 'YEARLY' ? 12 : 1;
      setRentMajor(String(monthlyMajor * mult));
    }
  };

  const handleNext = () => {
    if (step === 1) {
      if (!unitId || !tenantId) {
        addToast({ title: 'Select both a unit and a tenant', variant: 'error' });
        return;
      }
      setStep(2);
      return;
    }
    if (step === 2) {
      if (!startDate || !endDate || endDate <= startDate) {
        addToast({ title: 'End date must be after start date', variant: 'error' });
        return;
      }
      if (rentAmountMinor <= 0) {
        addToast({ title: 'Rent amount must be greater than zero', variant: 'error' });
        return;
      }
      const d = Number(dueDay);
      if (!Number.isInteger(d) || d < 1 || d > 28) {
        addToast({ title: 'Due day must be between 1 and 28', variant: 'error' });
        return;
      }
      setStep(3);
      return;
    }
    if (step === 3) {
      setStep(4);
    }
  };

  const submitLease = (activateImmediately: boolean) => {
    try {
      const draft = leaseService.createDraftLease(currentUser, {
        unitId,
        tenantId,
        startDate,
        endDate,
        rentAmountMinor,
        frequency,
        dueDay: Number(dueDay),
        securityDepositMinor,
        gracePeriodDays: Number(gracePeriodDays),
        autoRenew,
        notes,
      });

      if (activateImmediately) {
        const res = leaseService.activateLease(currentUser, draft.id);
        bumpDataVersion();
        addToast({
          title: 'Lease activated',
          description: `${res.invoicesCreated.length} scheduled invoice(s) issued.`,
          variant: 'success',
        });
      } else {
        bumpDataVersion();
        addToast({
          title: 'Draft lease created',
          description: 'Activate the lease when signed to issue invoices.',
          variant: 'success',
        });
      }
      navigate(`/leases/${draft.id}`);
    } catch (err) {
      addToast({
        title: 'Lease validation failed',
        description: err instanceof Error ? err.message : 'Check lease fields.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <Link
          to="/leases"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Leases
        </Link>
        <h1 className="text-2xl font-display font-bold tracking-tight mt-1">
          Create Lease Agreement
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          4-step guided contract setup with deterministic invoice schedule preview
        </p>
      </div>

      {/* Stepper */}
      <ol className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {STEPS.map((s) => {
          const active = s.id === step;
          const completed = s.id < step;
          return (
            <li
              key={s.id}
              className={`px-3 py-2.5 rounded-lg border text-xs font-medium flex items-center gap-2 ${
                active
                  ? 'brand-soft-bg brand-text border-current'
                  : completed
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    : 'bg-white dark:bg-slate-900 text-slate-500 border-slate-200 dark:border-slate-800'
              }`}
            >
              <span className="w-5 h-5 rounded-full border border-current flex items-center justify-center text-[11px] font-bold shrink-0">
                {completed ? <Check className="w-3 h-3" /> : s.id}
              </span>
              <span className="truncate">{s.label}</span>
            </li>
          );
        })}
      </ol>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        {step === 1 && (
          <div className="space-y-4">
            <h2 className="text-base font-display font-semibold">1. Select Unit &amp; Tenant</h2>
            {units.length === 0 ? (
              <p className="text-sm text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg p-4">
                No VACANT or RESERVED units are currently available in your accessible buildings.
              </p>
            ) : (
              <div>
                <label htmlFor="lse-unit" className="block text-sm font-medium mb-1">
                  Unit (Vacant or Reserved) *
                </label>
                <select
                  id="lse-unit"
                  value={unitId}
                  onChange={(e) => handleUnitChange(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {buildingMap.get(u.buildingId) ?? 'Building'} — Unit {u.unitNumber} (
                      {u.type}, {u.status}, Base:{' '}
                      {formatMoney(u.baseRentMinor, currency, locale)}/mo)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label htmlFor="lse-tenant" className="block text-sm font-medium mb-1">
                Active Tenant *
              </label>
              <select
                id="lse-tenant"
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {activeTenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.fullName} ({t.email})
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <h2 className="text-base font-display font-semibold">2. Dates &amp; Rent Terms</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="lse-start" className="block text-xs font-medium mb-1">
                  Start Date *
                </label>
                <input
                  id="lse-start"
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="lse-end" className="block text-xs font-medium mb-1">
                  End Date *
                </label>
                <input
                  id="lse-end"
                  type="date"
                  required
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="lse-freq" className="block text-xs font-medium mb-1">
                  Billing Frequency *
                </label>
                <select
                  id="lse-freq"
                  value={frequency}
                  onChange={(e) => handleFrequencyChange(e.target.value as LeaseFrequency)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="MONTHLY">Monthly</option>
                  <option value="QUARTERLY">Quarterly (3 months)</option>
                  <option value="YEARLY">Yearly (12 months)</option>
                </select>
              </div>
              <div>
                <label htmlFor="lse-rent" className="block text-xs font-medium mb-1">
                  Rent per {frequency.toLowerCase()} period ({currency}) *
                </label>
                <input
                  id="lse-rent"
                  type="number"
                  min={1}
                  step="0.01"
                  required
                  value={rentMajor}
                  onChange={(e) => setRentMajor(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="lse-due" className="block text-xs font-medium mb-1">
                  Invoice Due Day (1–28) *
                </label>
                <input
                  id="lse-due"
                  type="number"
                  min={1}
                  max={28}
                  required
                  value={dueDay}
                  onChange={(e) => setDueDay(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <h2 className="text-base font-display font-semibold">
              3. Security Deposit, Grace Period &amp; Renewal
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="lse-dep" className="block text-xs font-medium mb-1">
                  Security Deposit ({currency})
                </label>
                <input
                  id="lse-dep"
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={depositMajor}
                  onChange={(e) => setDepositMajor(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="lse-grace" className="block text-xs font-medium mb-1">
                  Grace Period (days before overdue)
                </label>
                <input
                  id="lse-grace"
                  type="number"
                  min={0}
                  max={60}
                  required
                  value={gracePeriodDays}
                  onChange={(e) => setGracePeriodDays(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="flex items-center gap-2.5 text-sm font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoRenew}
                    onChange={(e) => setAutoRenew(e.target.checked)}
                    className="h-4 w-4 accent-[var(--brand-primary)]"
                  />
                  <span>Auto-generate renewal draft 30 days prior to expiry</span>
                </label>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="lse-notes" className="block text-xs font-medium mb-1">
                  Contract Notes
                </label>
                <textarea
                  id="lse-notes"
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Special clauses, parking bays, chiller terms..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <h2 className="text-base font-display font-semibold">
              4. Review &amp; Deterministic Schedule Preview
            </h2>
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50">
                <dt className="text-xs text-slate-500">Unit</dt>
                <dd className="font-semibold mt-0.5">
                  {selectedUnit ? `Unit ${selectedUnit.unitNumber}` : '-'}
                </dd>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50">
                <dt className="text-xs text-slate-500">Tenant</dt>
                <dd className="font-semibold mt-0.5">{selectedTenant?.fullName ?? '-'}</dd>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50">
                <dt className="text-xs text-slate-500">Term</dt>
                <dd className="font-semibold text-xs tabular-nums mt-0.5">
                  {startDate} → {endDate}
                </dd>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50">
                <dt className="text-xs text-slate-500">Scheduled Total</dt>
                <dd className="font-semibold tabular-nums mt-0.5">
                  {formatMoney(
                    securityDepositMinor +
                      previewSchedule.reduce((acc, i) => acc + i.amountMinor, 0),
                    currency,
                    locale
                  )}
                </dd>
              </div>
            </dl>

            <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/40 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300">
                Invoices Generated on Activation (
                {(securityDepositMinor > 0 ? 1 : 0) + previewSchedule.length})
              </div>
              <div className="max-h-64 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 dark:border-slate-800 text-slate-500">
                      <th className="py-2 px-3">Type</th>
                      <th className="py-2 px-3">Period</th>
                      <th className="py-2 px-3">Due Date</th>
                      <th className="py-2 px-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {securityDepositMinor > 0 && (
                      <tr>
                        <td className="py-2 px-3 font-medium">DEPOSIT</td>
                        <td className="py-2 px-3 tabular-nums">{startDate}</td>
                        <td className="py-2 px-3 tabular-nums">{startDate}</td>
                        <td className="py-2 px-3 text-right font-semibold tabular-nums">
                          {formatMoney(securityDepositMinor, currency, locale)}
                        </td>
                      </tr>
                    )}
                    {previewSchedule.map((item) => (
                      <tr key={item.idempotencyKey}>
                        <td className="py-2 px-3 font-medium">
                          RENT{item.isPartial ? ' (Prorated)' : ''}
                        </td>
                        <td className="py-2 px-3 tabular-nums">
                          {item.periodStart} → {item.periodEnd}
                        </td>
                        <td className="py-2 px-3 tabular-nums">{item.dueDate}</td>
                        <td className="py-2 px-3 text-right font-semibold tabular-nums">
                          {formatMoney(item.amountMinor, currency, locale)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            disabled={step === 1}
            onClick={() => setStep((s) => Math.max(1, s - 1))}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40"
          >
            <ArrowLeft className="w-4 h-4" />
            Previous
          </button>

          {step < 4 ? (
            <button
              type="button"
              onClick={handleNext}
              disabled={units.length === 0}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-medium rounded-lg brand-bg disabled:opacity-50"
            >
              Next Step
              <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={() => submitLease(false)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Save as Draft
              </button>
              <button
                type="button"
                onClick={() => submitLease(true)}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-medium rounded-lg brand-bg"
              >
                <FileCheck2 className="w-4 h-4" />
                Save &amp; Activate Lease
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
