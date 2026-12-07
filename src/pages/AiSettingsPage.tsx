import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Cpu,
  FlaskConical,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type { AiHealthResult } from '@/src/ai';
import { useT } from '@/src/i18n/translations';
import type {
  AiCallLog,
  AiCallStatus,
  AiFeatureKey,
  AiSettings,
} from '@/src/domain/types';
import { aiService } from '@/src/services/aiService';
import { aiTestConsoleService, type AiTestSuiteReport } from '@/src/services/aiTestConsoleService';
import { useAppStore } from '@/src/store/useAppStore';

const FEATURE_LIST: Array<{ key: AiFeatureKey; labelKey: string; fallbackLabel: string; desc: string }> = [
  {
    key: 'triage',
    labelKey: 'ai.feature.triage',
    fallbackLabel: 'Maintenance Triage',
    desc: 'Suggests category, urgency, safety escalation, and vendor trade.',
  },
  {
    key: 'extraction',
    labelKey: 'ai.feature.extraction',
    fallbackLabel: 'Lease Extraction',
    desc: 'Extracts 16 lease fields from PDF/image uploads into a reviewable draft.',
  },
  {
    key: 'collections',
    labelKey: 'ai.feature.collections',
    fallbackLabel: 'Rent Collections Drafting',
    desc: 'Drafts EN/AR tenant reminder emails, WhatsApp, and SMS for human approval.',
  },
  {
    key: 'assistant',
    labelKey: 'ai.feature.assistant',
    fallbackLabel: 'Portal Assistant',
    desc: 'Read-only EN/AR Q&A assistant in Tenant and Owner portals.',
  },
  {
    key: 'narrative',
    labelKey: 'ai.feature.narrative',
    fallbackLabel: 'Owner Statement Narrative',
    desc: 'Drafts executive summaries on draft owner statements from ledger facts.',
  },
  {
    key: 'insights',
    labelKey: 'ai.feature.insights',
    fallbackLabel: 'Manager Insights Phrasing',
    desc: 'Refines action recommendations on deterministic anomaly detectors.',
  },
];

export function AiSettingsPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const refreshOrganization = useAppStore((s) => s.refreshOrganization);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);
  const { t } = useT();

  const isAdmin =
    currentUser?.role === 'AGENCY_ADMIN' || currentUser?.role === 'SUPER_ADMIN';

  const initialSettings = useMemo<AiSettings | null>(() => {
    if (!currentUser) return null;
    try {
      return aiService.getOrgSettings(currentUser);
    } catch {
      return null;
    }
  }, [currentUser, dataVersion]);

  const [health, setHealth] = useState<AiHealthResult>(() => aiService.getCachedHealth());
  const [checkingHealth, setCheckingHealth] = useState(false);

  const [featureFilter, setFeatureFilter] = useState<AiFeatureKey | 'ALL'>('ALL');
  const [statusFilter, setStatusFilter] = useState<AiCallStatus | 'ALL'>('ALL');

  const [runningSuite, setRunningSuite] = useState(false);
  const [useLiveAiInConsole, setUseLiveAiInConsole] = useState(false);
  const [suiteReport, setSuiteReport] = useState<AiTestSuiteReport | null>(null);

  if (!currentUser || !initialSettings) {
    return null;
  }

  const boundary = aiService.getBoundaryStatus();
  const metrics = aiService.getQualityMetrics(currentUser);
  const logs: AiCallLog[] = isAdmin
    ? aiService.listCallLogs(currentUser, {
        feature: featureFilter,
        status: statusFilter,
      })
    : [];

  const handleUpdateSettings = (
    patch: Partial<Omit<AiSettings, 'organizationId' | 'updatedAt'>>
  ) => {
    if (!isAdmin) return;
    try {
      aiService.updateOrgSettings(currentUser, patch);
      bumpDataVersion();
      addToast({ title: t('ai.settingsSaved', 'AI settings updated'), variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Unable to update AI settings',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    }
  };

  const handleConsentToggle = (field: 'aiPersonalization' | 'aiShareImages', value: boolean) => {
    try {
      aiService.updateUserConsent(currentUser, { [field]: value });
      refreshOrganization();
      addToast({ title: 'Privacy preference updated', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Failed to update privacy preference',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    }
  };

  const handleTestConnection = async () => {
    setCheckingHealth(true);
    try {
      const res = await aiService.checkHealth(currentUser.organizationId, {
        probe: true,
        actorId: currentUser.id,
      });
      setHealth(res);
      addToast({
        title: res.reachable ? 'Gemini proxy reachable' : 'AI offline — rules fallback active',
        description: res.message || res.error,
        variant: res.reachable ? 'success' : 'warning',
      });
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleRunGoldenSuite = async () => {
    if (!isAdmin) return;
    setRunningSuite(true);
    try {
      const report = await aiTestConsoleService.runGoldenSuite(currentUser, {
        useLiveAi: useLiveAiInConsole,
      });
      setSuiteReport(report);
      addToast({
        title: `AI Test Suite: ${report.passedCases}/${report.totalCases} passed`,
        variant: report.passedCases === report.totalCases ? 'success' : 'warning',
      });
    } catch (err) {
      addToast({
        title: 'AI test suite failed',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setRunningSuite(false);
    }
  };

  const budgetPct = metrics.monthlyPercent;
  const budgetBarColor =
    budgetPct >= 100 ? 'bg-red-600' : budgetPct >= 80 ? 'bg-amber-500' : 'bg-emerald-600';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2.5">
            <Sparkles className="w-6 h-6 brand-text" />
            {t('ai.settingsTitle', 'AI Controls, Governance & Diagnostics')}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
            {t(
              'ai.settingsSubtitle',
              'Configure Gemini 4 AI suggestions, safety kill switch, monthly call quotas, and deterministic rule fallbacks.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleTestConnection}
            disabled={checkingHealth}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${checkingHealth ? 'animate-spin' : ''}`} />
            {checkingHealth ? 'Checking...' : t('ai.testConnection', 'Test Connection')}
          </button>

          <Link
            to="/leases/extract"
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg brand-bg"
          >
            <Bot className="w-4 h-4" />
            {t('ai.openLeaseExtractor', 'Lease Extractor')}
          </Link>
        </div>
      </div>

      {/* Role restriction banner for Building Managers */}
      {!isAdmin && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex items-center gap-3 text-sm text-amber-900 dark:text-amber-200">
          <Lock className="w-4 h-4 shrink-0" />
          <span>
            You have read-only access to organization AI configuration. Agency Admins manage
            organization toggles, call logs, and the AI test suite.
          </span>
        </div>
      )}

      {/* Status + Kill Switch + Boundary Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Kill Switch & Master Switch */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-display font-semibold flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400" />
                Organization Kill Switch
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Immediately halts all Gemini calls and switches every feature to deterministic rules.
              </p>
            </div>
            <button
              type="button"
              disabled={!isAdmin}
              onClick={() => handleUpdateSettings({ killSwitch: !initialSettings.killSwitch })}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-50 ${
                initialSettings.killSwitch
                  ? 'bg-red-600 text-white border-red-600'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
              }`}
            >
              {initialSettings.killSwitch ? 'KILL SWITCH ON' : 'Engage Kill Switch'}
            </button>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <div>
              <p className="text-sm font-medium">Master AI Enabled</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Allow structured AI assistance for this organization
              </p>
            </div>
            <input
              type="checkbox"
              aria-label="Master AI Enabled"
              disabled={!isAdmin}
              checked={initialSettings.enabled}
              onChange={(e) => handleUpdateSettings({ enabled: e.target.checked })}
              className="w-4 h-4 accent-teal-600"
            />
          </div>
        </div>

        {/* Monthly Quota & Model */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-display font-semibold flex items-center gap-2">
              <Cpu className="w-4 h-4 brand-text" />
              Model &amp; Monthly Quota
            </h2>
            <span className="text-xs font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
              {initialSettings.defaultModel}
            </span>
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5 tabular-nums">
              <span className="text-slate-600 dark:text-slate-300">
                Calls this month: <strong>{metrics.monthlyUsed}</strong> /{' '}
                <bdi dir="ltr">{metrics.monthlyBudget}</bdi>
              </span>
              <span className="font-semibold">{budgetPct}%</span>
            </div>
            <div className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all ${budgetBarColor}`}
                style={{ width: `${Math.min(100, budgetPct)}%` }}
              />
            </div>
            {budgetPct >= 80 && (
              <p className="text-xs text-amber-600 dark:text-amber-400 mt-1.5 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                {budgetPct >= 100
                  ? '100% quota reached — deterministic rules fallback active.'
                  : 'Over 80% of monthly call quota consumed.'}
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <label htmlFor="ai-model" className="block text-xs text-slate-500 mb-1">
                Default Model
              </label>
              <select
                id="ai-model"
                disabled={!isAdmin}
                value={initialSettings.defaultModel}
                onChange={(e) => handleUpdateSettings({ defaultModel: e.target.value })}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="gemini-4-hydrogen">gemini-4-hydrogen (Primary)</option>
                <option value="gemini-3-flash-preview">gemini-3-flash-preview (Fallback)</option>
              </select>
            </div>
            <div>
              <label htmlFor="ai-budget" className="block text-xs text-slate-500 mb-1">
                Monthly Budget
              </label>
              <input
                id="ai-budget"
                type="number"
                min={0}
                step={50}
                disabled={!isAdmin}
                value={initialSettings.monthlyCallBudget}
                onChange={(e) => {
                  const val = Math.max(0, Math.round(Number(e.target.value) || 0));
                  handleUpdateSettings({ monthlyCallBudget: val });
                }}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>
          </div>
        </div>

        {/* Gateway Health & Boundary Status */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-display font-semibold flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            Health &amp; Architecture Guard
          </h2>

          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Gemini Proxy:</span>
              <span
                className={`font-semibold ${
                  health.reachable
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {health.reachable ? 'ONLINE' : 'OFFLINE / RULES FALLBACK'}
              </span>
            </div>
            <p className="text-slate-500 dark:text-slate-400">
              {health.message || health.error || 'Run "Test Connection" to probe server API key.'}
            </p>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">/src/ai Boundary Check:</span>
              <span
                className={`font-semibold ${
                  boundary.passed ? 'text-emerald-600' : 'text-red-600'
                }`}
              >
                {boundary.passed ? 'PASS' : 'VIOLATION'} ({boundary.filesChecked} files)
              </span>
            </div>
            <p className="text-slate-500 dark:text-slate-400">
              Zero imports from repositories, @google/genai, or write services.
            </p>
          </div>
        </div>
      </div>

      {/* Per-Feature Toggles & Personal Consent */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <h2 className="text-base font-display font-semibold mb-4">Feature Controls</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {FEATURE_LIST.map((f) => {
              const checked = Boolean(initialSettings.features[f.key]);
              return (
                <label
                  key={f.key}
                  className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <div>
                    <p className="text-sm font-medium">{t(f.labelKey, f.fallbackLabel)}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{f.desc}</p>
                  </div>
                  <input
                    type="checkbox"
                    disabled={!isAdmin}
                    checked={checked}
                    onChange={(e) =>
                      handleUpdateSettings({
                        features: {
                          ...initialSettings.features,
                          [f.key]: e.target.checked,
                        },
                      })
                    }
                    className="mt-1 w-4 h-4 accent-teal-600"
                  />
                </label>
              );
            })}
          </div>
        </div>

        {/* User AI Consent + Quality Metrics Summary */}
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h2 className="text-base font-display font-semibold">My Privacy &amp; AI Consent</h2>
            <label className="flex items-start justify-between gap-3 text-sm cursor-pointer">
              <div>
                <p className="font-medium">AI Assistance &amp; Context</p>
                <p className="text-xs text-slate-500">
                  Use my profile language &amp; context for AI suggestions.
                </p>
              </div>
              <input
                type="checkbox"
                checked={currentUser.aiPersonalization ?? true}
                onChange={(e) => handleConsentToggle('aiPersonalization', e.target.checked)}
                className="mt-1 w-4 h-4 accent-teal-600"
              />
            </label>
            <label className="flex items-start justify-between gap-3 text-sm cursor-pointer pt-2 border-t border-slate-100 dark:border-slate-800">
              <div>
                <p className="font-medium">Share Ticket Images with AI</p>
                <p className="text-xs text-slate-500">
                  Allow EXIF-stripped maintenance &amp; lease images to be sent via proxy.
                </p>
              </div>
              <input
                type="checkbox"
                checked={currentUser.aiShareImages ?? true}
                onChange={(e) => handleConsentToggle('aiShareImages', e.target.checked)}
                className="mt-1 w-4 h-4 accent-teal-600"
              />
            </label>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <h2 className="text-sm font-display font-semibold mb-3 flex items-center gap-2">
              <Activity className="w-4 h-4 brand-text" />
              AI Quality Telemetry
            </h2>
            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950">
                <dt className="text-slate-500">Triage Acceptance</dt>
                <dd className="text-base font-bold tabular-nums mt-0.5">
                  {metrics.triageAcceptanceRatePercent}%
                </dd>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950">
                <dt className="text-slate-500">Fallback Rate</dt>
                <dd className="text-base font-bold tabular-nums mt-0.5">
                  {metrics.fallbackRatePercent}%
                </dd>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950">
                <dt className="text-slate-500">Avg Latency</dt>
                <dd className="text-base font-bold tabular-nums mt-0.5">{metrics.avgLatencyMs} ms</dd>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950">
                <dt className="text-slate-500">Assistant Approval</dt>
                <dd className="text-base font-bold tabular-nums mt-0.5">
                  {metrics.assistantThumbsUpPercent}%
                </dd>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950">
                <dt className="text-slate-500">Drafts Edited</dt>
                <dd className="text-base font-bold tabular-nums mt-0.5">
                  {metrics.collectionEditedRatePercent}%
                </dd>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950">
                <dt className="text-slate-500">Extraction Edits</dt>
                <dd className="text-base font-bold tabular-nums mt-0.5">
                  {metrics.extractionManualCorrections}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </div>

      {/* Admin-only Call Logs & Golden Test Console */}
      {isAdmin && (
        <>
          {/* Golden Test Console */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-display font-semibold flex items-center gap-2">
                  <FlaskConical className="w-4 h-4 brand-text" />
                  Golden AI Regression &amp; Safety Console (26 Cases)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Verifies maintenance safety floor, prompt injection defense, EN/AR normalization,
                  numeric guard, PII redaction, and /src/ai module boundary.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={useLiveAiInConsole}
                    onChange={(e) => setUseLiveAiInConsole(e.target.checked)}
                    className="accent-teal-600"
                  />
                  Compare with live Gemini
                </label>
                <button
                  type="button"
                  onClick={handleRunGoldenSuite}
                  disabled={runningSuite}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg brand-bg disabled:opacity-50"
                >
                  <FlaskConical className="w-3.5 h-3.5" />
                  {runningSuite ? 'Running 26 cases...' : 'Run 26-Case Suite'}
                </button>
              </div>
            </div>

            {suiteReport && (
              <div className="space-y-3">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold">
                    Passed: {suiteReport.passedCases} / {suiteReport.totalCases}
                  </span>
                  <span className="text-slate-500">
                    Boundary: {suiteReport.boundaryPassed ? 'PASS' : 'FAIL'} (
                    {suiteReport.boundaryFilesChecked} files)
                  </span>
                </div>
                <div className="overflow-x-auto max-h-80 border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-start text-xs border-collapse">
                    <thead className="bg-slate-50 dark:bg-slate-800/60 sticky top-0">
                      <tr className="border-b border-slate-200 dark:border-slate-800">
                        <th className="py-2 px-3 text-start">ID</th>
                        <th className="py-2 px-3 text-start">Suite</th>
                        <th className="py-2 px-3 text-start">Case</th>
                        <th className="py-2 px-3 text-start">Result</th>
                        <th className="py-2 px-3 text-start">Actual</th>
                        <th className="py-2 px-3 text-start">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {suiteReport.results.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2 px-3 font-mono">{r.id}</td>
                          <td className="py-2 px-3">{r.suite}</td>
                          <td className="py-2 px-3 font-medium">{r.label}</td>
                          <td className="py-2 px-3">
                            {r.passed ? (
                              <span className="inline-flex items-center gap-1 text-emerald-600 font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" /> PASS
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-red-600 font-semibold">
                                <XCircle className="w-3.5 h-3.5" /> FAIL
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px]">{r.actualSummary}</td>
                          <td className="py-2 px-3 text-slate-500">{r.details}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* PII-free AI Call Logs */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-display font-semibold">
                  AI Call Log (PII-Redacted Audit)
                </h2>
                <p className="text-xs text-slate-500">
                  Stores hashes and redacted summaries only; raw PII never persisted in call logs.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter by feature"
                  value={featureFilter}
                  onChange={(e) => setFeatureFilter(e.target.value as AiFeatureKey | 'ALL')}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="ALL">All Features</option>
                  {FEATURE_LIST.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.key}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter by status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as AiCallStatus | 'ALL')}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="OK">OK</option>
                  <option value="FALLBACK">FALLBACK</option>
                  <option value="BLOCKED_BUDGET">BLOCKED_BUDGET</option>
                  <option value="BLOCKED_RATE">BLOCKED_RATE</option>
                  <option value="ERROR">ERROR</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-start text-xs border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3 text-start">Time</th>
                    <th className="py-2.5 px-3 text-start">Feature</th>
                    <th className="py-2.5 px-3 text-start">Status</th>
                    <th className="py-2.5 px-3 text-start">Model</th>
                    <th className="py-2.5 px-3 text-start">Latency</th>
                    <th className="py-2.5 px-3 text-start">Redacted Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {logs.slice(0, 30).map((log) => (
                    <tr key={log.id}>
                      <td className="py-2 px-3 tabular-nums text-slate-500">
                        <bdi dir="ltr">{log.createdAt.slice(0, 19).replace('T', ' ')}</bdi>
                      </td>
                      <td className="py-2 px-3 font-medium">{log.feature}</td>
                      <td className="py-2 px-3">
                        <span
                          className={`px-2 py-0.5 rounded font-semibold ${
                            log.status === 'OK'
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                              : log.status === 'FALLBACK'
                                ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                                : 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                          }`}
                        >
                          {log.status}
                        </span>
                      </td>
                      <td className="py-2 px-3 font-mono">{log.model}</td>
                      <td className="py-2 px-3 tabular-nums">{log.latencyMs} ms</td>
                      <td className="py-2 px-3 text-slate-600 dark:text-slate-300 max-w-md truncate">
                        {log.redactedInputSummary}
                      </td>
                    </tr>
                  ))}
                  {logs.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500">
                        No AI call logs match the selected filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
