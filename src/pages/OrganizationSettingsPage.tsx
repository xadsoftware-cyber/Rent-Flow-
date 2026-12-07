import React, { useEffect, useState } from 'react';
import { Landmark, Palette, Trash2, Upload, Wrench } from 'lucide-react';
import { compressImageToDataUrl } from '@/src/lib/imageCompression';
import { getOrgFinancialSettings } from '@/src/lib/financialSettings';
import { getOrgMaintenanceSettings } from '@/src/lib/maintenanceSettings';
import { CURRENCY_LIST, fromMinorUnits, toMinorUnits } from '@/src/lib/money';
import { applyBrandColor, BRAND_PRESET_COLORS } from '@/src/lib/theme';
import type {
  CurrencyCode,
  FinancialSettings,
  LanguageCode,
  MaintenanceSettings,
  TicketUrgency,
} from '@/src/domain/types';
import { useT } from '@/src/i18n/translations';
import { organizationService } from '@/src/services/organizationService';
import { useAppStore } from '@/src/store/useAppStore';

const URGENCIES: TicketUrgency[] = ['EMERGENCY', 'HIGH', 'MEDIUM', 'LOW'];

export function OrganizationSettingsPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const refreshOrganization = useAppStore((s) => s.refreshOrganization);
  const addToast = useAppStore((s) => s.addToast);

  const { t } = useT();
  const [name, setName] = useState(currentOrganization?.name ?? '');
  const [logo, setLogo] = useState(currentOrganization?.logo ?? '');
  const [brandColor, setBrandColor] = useState(currentOrganization?.brandColor ?? '#0f766e');
  const [currency, setCurrency] = useState<CurrencyCode>(currentOrganization?.currency ?? 'AED');
  const [locale, setLocale] = useState(currentOrganization?.locale ?? 'en-AE');
  const [defaultLanguage, setDefaultLanguage] = useState<LanguageCode>(
    currentOrganization?.defaultLanguage ?? 'en'
  );

  const [maintSettings, setMaintSettings] = useState<MaintenanceSettings>(() =>
    getOrgMaintenanceSettings(currentOrganization)
  );
  const [keywordsText, setKeywordsText] = useState(() =>
    getOrgMaintenanceSettings(currentOrganization).emergencyKeywords.join(', ')
  );
  const [finSettings, setFinSettings] = useState<FinancialSettings>(() =>
    getOrgFinancialSettings(currentOrganization)
  );
  const [minPayoutMajor, setMinPayoutMajor] = useState(() =>
    String(
      fromMinorUnits(
        getOrgFinancialSettings(currentOrganization).minimumPayoutMinor,
        currentOrganization?.currency ?? 'AED'
      )
    )
  );

  useEffect(() => {
    if (currentOrganization) {
      setName(currentOrganization.name);
      setLogo(currentOrganization.logo);
      setBrandColor(currentOrganization.brandColor);
      setCurrency(currentOrganization.currency);
      setLocale(currentOrganization.locale);
      setDefaultLanguage(currentOrganization.defaultLanguage ?? 'en');
      const ms = getOrgMaintenanceSettings(currentOrganization);
      setMaintSettings(ms);
      setKeywordsText(ms.emergencyKeywords.join(', '));
      const fs = getOrgFinancialSettings(currentOrganization);
      setFinSettings(fs);
      setMinPayoutMajor(String(fromMinorUnits(fs.minimumPayoutMinor, currentOrganization.currency)));
    }
  }, [currentOrganization]);

  if (!currentUser || !currentOrganization) return null;

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file, {
        maxWidth: 320,
        maxHeight: 320,
        quality: 0.85,
      });
      setLogo(dataUrl);
    } catch (err) {
      addToast({
        title: 'Logo upload failed',
        description: err instanceof Error ? err.message : 'Invalid image file.',
        variant: 'error',
      });
    }
    e.target.value = '';
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const updated = organizationService.updateProfile(currentUser, {
        name,
        logo,
        brandColor,
        currency,
        locale,
        defaultLanguage,
      });
      applyBrandColor(updated.brandColor);
      refreshOrganization();
      addToast({
        title: 'Organization settings saved',
        description: 'Theme color, logo, and currency preferences updated live.',
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Unable to save settings.',
        variant: 'error',
      });
    }
  };

  const handleSaveMaintenance = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const keywords = keywordsText
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean);
      const saved = organizationService.updateMaintenanceSettings(currentUser, {
        ...maintSettings,
        emergencyKeywords: keywords,
      });
      setMaintSettings(saved);
      setKeywordsText(saved.emergencyKeywords.join(', '));
      refreshOrganization();
      addToast({
        title: 'Maintenance SLA & Rules saved',
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Could not save maintenance settings',
        description: err instanceof Error ? err.message : 'Check configuration values.',
        variant: 'error',
      });
    }
  };

  const handleSaveFinancial = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const minMinor = toMinorUnits(minPayoutMajor || '0', currency);
      const saved = organizationService.updateFinancialSettings(currentUser, {
        ...finSettings,
        minimumPayoutMinor: minMinor,
      });
      setFinSettings(saved);
      setMinPayoutMajor(String(fromMinorUnits(saved.minimumPayoutMinor, currency)));
      refreshOrganization();
      addToast({
        title: 'Financial & Statement settings saved',
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Could not save financial settings',
        description: err instanceof Error ? err.message : 'Check configuration values.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold tracking-tight">Organization Profile</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
          Customize your agency branding, live theme color, portfolio currency, and maintenance SLAs.
        </p>
      </div>

      <form
        onSubmit={handleSave}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label htmlFor="org-name" className="block text-sm font-medium mb-1.5">
              Agency Name *
            </label>
            <input
              id="org-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 brand-ring"
            />
          </div>

          <div>
            <label htmlFor="org-currency" className="block text-sm font-medium mb-1.5">
              Default Currency
            </label>
            <select
              id="org-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {CURRENCY_LIST.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} — {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="org-locale" className="block text-sm font-medium mb-1.5">
              Number &amp; Date Locale
            </label>
            <select
              id="org-locale"
              value={locale}
              onChange={(e) => setLocale(e.target.value)}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="en-AE">English (UAE)</option>
              <option value="en-US">English (US)</option>
              <option value="en-GB">English (UK)</option>
              <option value="ar-AE">Arabic (UAE)</option>
            </select>
          </div>

          <div>
            <label htmlFor="org-default-lang" className="block text-sm font-medium mb-1.5">
              {t('org.defaultLanguage', 'Default Agency Language')}
            </label>
            <select
              id="org-default-lang"
              value={defaultLanguage}
              onChange={(e) => setDefaultLanguage(e.target.value as LanguageCode)}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="en">English (LTR)</option>
              <option value="ar">العربية — Arabic (RTL)</option>
            </select>
          </div>
        </div>

        {/* Logo Upload */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <p className="text-sm font-medium">Organization Logo</p>
          <div className="flex flex-wrap items-center gap-4">
            {logo ? (
              <img
                src={logo}
                alt="Organization logo preview"
                className="w-14 h-14 rounded-xl object-cover border border-slate-200 dark:border-slate-700"
              />
            ) : (
              <div
                className="w-14 h-14 rounded-xl flex items-center justify-center text-white font-display font-bold text-lg"
                style={{ backgroundColor: brandColor }}
              >
                {name.slice(0, 2).toUpperCase() || 'RF'}
              </div>
            )}

            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                <Upload className="w-4 h-4" />
                Upload Logo
                <input type="file" accept="image/*" onChange={handleLogoUpload} className="sr-only" />
              </label>
              {logo && (
                <button
                  type="button"
                  onClick={() => setLogo('')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-red-600 dark:text-red-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Brand Color */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center gap-2">
            <Palette className="w-4 h-4 brand-text" />
            <p className="text-sm font-medium">Live Brand Accent Color</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="color"
              aria-label="Brand color picker"
              value={brandColor}
              onChange={(e) => {
                setBrandColor(e.target.value);
                applyBrandColor(e.target.value);
              }}
              className="w-10 h-10 rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer bg-transparent"
            />
            <input
              type="text"
              aria-label="Brand color hex code"
              value={brandColor}
              onChange={(e) => {
                setBrandColor(e.target.value);
                if (/^#[0-9a-fA-F]{6}$/.test(e.target.value)) {
                  applyBrandColor(e.target.value);
                }
              }}
              className="w-28 px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <div className="flex flex-wrap items-center gap-2">
              {BRAND_PRESET_COLORS.map((preset) => (
                <button
                  key={preset.hex}
                  type="button"
                  title={preset.label}
                  aria-label={`Select ${preset.label}`}
                  onClick={() => {
                    setBrandColor(preset.hex);
                    applyBrandColor(preset.hex);
                  }}
                  className={`w-7 h-7 rounded-lg border-2 transition-transform ${
                    brandColor.toLowerCase() === preset.hex.toLowerCase()
                      ? 'border-slate-900 dark:border-white scale-110'
                      : 'border-transparent'
                  }`}
                  style={{ backgroundColor: preset.hex }}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Plan: {currentOrganization.plan} · Unit Limit: {currentOrganization.unitLimit}
          </p>
          <button type="submit" className="px-5 py-2 text-sm font-semibold rounded-lg brand-bg">
            Save Branding
          </button>
        </div>
      </form>

      {/* Maintenance SLA & Automation Policy */}
      <form
        onSubmit={handleSaveMaintenance}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6"
      >
        <div className="flex items-center gap-2">
          <Wrench className="w-5 h-5 brand-text" />
          <div>
            <h2 className="text-base font-display font-semibold">
              Maintenance SLAs, Approvals &amp; Safety Keywords
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Controls SLA timers, owner approval reminders/expiry, vendor offer windows, and auto-close.
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
            SLA Targets (Hours)
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {URGENCIES.map((urg) => (
              <div
                key={urg}
                className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-2"
              >
                <p className="text-xs font-bold">{urg}</p>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor={`sla-resp-${urg}`} className="block text-[11px] text-slate-500 mb-1">
                      First Response (h)
                    </label>
                    <input
                      id={`sla-resp-${urg}`}
                      type="number"
                      min={1}
                      required
                      value={maintSettings.maintenanceSla[urg].responseHours}
                      onChange={(e) =>
                        setMaintSettings((prev) => ({
                          ...prev,
                          maintenanceSla: {
                            ...prev.maintenanceSla,
                            [urg]: {
                              ...prev.maintenanceSla[urg],
                              responseHours: Number(e.target.value),
                            },
                          },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-sm rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor={`sla-res-${urg}`} className="block text-[11px] text-slate-500 mb-1">
                      Resolution (h)
                    </label>
                    <input
                      id={`sla-res-${urg}`}
                      type="number"
                      min={1}
                      required
                      value={maintSettings.maintenanceSla[urg].resolutionHours}
                      onChange={(e) =>
                        setMaintSettings((prev) => ({
                          ...prev,
                          maintenanceSla: {
                            ...prev.maintenanceSla,
                            [urg]: {
                              ...prev.maintenanceSla[urg],
                              resolutionHours: Number(e.target.value),
                            },
                          },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-sm rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div>
            <label htmlFor="appr-rem" className="block text-xs font-medium mb-1">
              Approval Reminder (h)
            </label>
            <input
              id="appr-rem"
              type="number"
              min={1}
              required
              value={maintSettings.approvalReminderHours}
              onChange={(e) =>
                setMaintSettings((p) => ({ ...p, approvalReminderHours: Number(e.target.value) }))
              }
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="appr-esc" className="block text-xs font-medium mb-1">
              Approval Escalation (h)
            </label>
            <input
              id="appr-esc"
              type="number"
              min={2}
              required
              value={maintSettings.approvalEscalationHours}
              onChange={(e) =>
                setMaintSettings((p) => ({ ...p, approvalEscalationHours: Number(e.target.value) }))
              }
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="appr-exp" className="block text-xs font-medium mb-1">
              Approval Expiry (h)
            </label>
            <input
              id="appr-exp"
              type="number"
              min={3}
              required
              value={maintSettings.approvalExpiryHours}
              onChange={(e) =>
                setMaintSettings((p) => ({ ...p, approvalExpiryHours: Number(e.target.value) }))
              }
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="reappr-pct" className="block text-xs font-medium mb-1">
              Re-Approval Overrun (%)
            </label>
            <input
              id="reappr-pct"
              type="number"
              min={0}
              max={100}
              required
              value={maintSettings.reapprovalOverrunPercent}
              onChange={(e) =>
                setMaintSettings((p) => ({ ...p, reapprovalOverrunPercent: Number(e.target.value) }))
              }
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="vnd-rem" className="block text-xs font-medium mb-1">
              Vendor Offer Reminder (h)
            </label>
            <input
              id="vnd-rem"
              type="number"
              min={1}
              required
              value={maintSettings.vendorOfferReminderHours}
              onChange={(e) =>
                setMaintSettings((p) => ({ ...p, vendorOfferReminderHours: Number(e.target.value) }))
              }
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="vnd-exp" className="block text-xs font-medium mb-1">
              Vendor Offer Expiry (h)
            </label>
            <input
              id="vnd-exp"
              type="number"
              min={1}
              required
              value={maintSettings.vendorOfferExpiryHours}
              onChange={(e) =>
                setMaintSettings((p) => ({ ...p, vendorOfferExpiryHours: Number(e.target.value) }))
              }
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="auto-close" className="block text-xs font-medium mb-1">
              Auto-Close Completed (h)
            </label>
            <input
              id="auto-close"
              type="number"
              min={1}
              required
              value={maintSettings.autoCloseCompletedHours}
              onChange={(e) =>
                setMaintSettings((p) => ({ ...p, autoCloseCompletedHours: Number(e.target.value) }))
              }
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="emg-phone" className="block text-xs font-medium mb-1">
              24/7 Emergency Hotline Phone
            </label>
            <input
              id="emg-phone"
              required
              value={maintSettings.emergencyPhone}
              onChange={(e) =>
                setMaintSettings((p) => ({ ...p, emergencyPhone: e.target.value }))
              }
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div className="sm:col-span-3">
            <label htmlFor="emg-kw" className="block text-xs font-medium mb-1">
              Emergency Safety Keywords (comma-separated, EN/AR)
            </label>
            <textarea
              id="emg-kw"
              rows={2}
              required
              value={keywordsText}
              onChange={(e) => setKeywordsText(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
        </div>

        <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-800">
          <button type="submit" className="px-5 py-2 text-sm font-semibold rounded-lg brand-bg">
            Save Maintenance Rules
          </button>
        </div>
      </form>

      {/* Step 5 Financial Statements, Payouts & Fiscal Settings */}
      <form
        onSubmit={handleSaveFinancial}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6"
      >
        <div className="flex items-center gap-2">
          <Landmark className="w-5 h-5 brand-text" />
          <div>
            <h2 className="text-base font-display font-semibold">
              Owner Statements, Payouts &amp; Fiscal Policy
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Controls automated monthly draft statement day, payout thresholds, and fiscal year start.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor="fin-stmt-day" className="block text-xs font-medium mb-1">
              Statement Day of Month (1–28)
            </label>
            <input
              id="fin-stmt-day"
              type="number"
              min={1}
              max={28}
              required
              value={finSettings.statementDayOfMonth}
              onChange={(e) =>
                setFinSettings((p) => ({
                  ...p,
                  statementDayOfMonth: Number(e.target.value),
                }))
              }
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
            />
          </div>

          <div>
            <label htmlFor="fin-min-payout" className="block text-xs font-medium mb-1">
              Minimum Payout Threshold ({currency})
            </label>
            <input
              id="fin-min-payout"
              type="number"
              min={0}
              step="0.01"
              required
              value={minPayoutMajor}
              onChange={(e) => setMinPayoutMajor(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
            />
          </div>

          <div>
            <label htmlFor="fin-fy-month" className="block text-xs font-medium mb-1">
              Fiscal Year Start Month (1–12)
            </label>
            <select
              id="fin-fy-month"
              value={finSettings.fiscalYearStartMonth}
              onChange={(e) =>
                setFinSettings((p) => ({
                  ...p,
                  fiscalYearStartMonth: Number(e.target.value),
                }))
              }
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {[
                'January',
                'February',
                'March',
                'April',
                'May',
                'June',
                'July',
                'August',
                'September',
                'October',
                'November',
                'December',
              ].map((mName, idx) => (
                <option key={mName} value={idx + 1}>
                  {idx + 1} — {mName}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-2.5">
          <label className="flex items-center gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={finSettings.payoutHoldIfNegative}
              onChange={(e) =>
                setFinSettings((p) => ({ ...p, payoutHoldIfNegative: e.target.checked }))
              }
            />
            <span>Hold owner payouts when Owner Payable balance is negative or below threshold</span>
          </label>
          <label className="flex items-center gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={finSettings.autoGenerateDraftStatements}
              onChange={(e) =>
                setFinSettings((p) => ({
                  ...p,
                  autoGenerateDraftStatements: e.target.checked,
                }))
              }
            />
            <span>Auto-generate DRAFT owner statements on scheduled statement day</span>
          </label>
        </div>

        <div>
          <label htmlFor="fin-retention" className="block text-xs font-medium mb-1">
            Audit &amp; Statement Retention Note (Printed on Statements/Exports)
          </label>
          <textarea
            id="fin-retention"
            rows={2}
            value={finSettings.reportRetentionNote}
            onChange={(e) =>
              setFinSettings((p) => ({ ...p, reportRetentionNote: e.target.value }))
            }
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-800">
          <button type="submit" className="px-5 py-2 text-sm font-semibold rounded-lg brand-bg">
            Save Financial Settings
          </button>
        </div>
      </form>
    </div>
  );
}
