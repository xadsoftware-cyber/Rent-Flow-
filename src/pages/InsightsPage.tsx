import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BellOff,
  Clock,
  ExternalLink,
  Lightbulb,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useT } from '@/src/i18n/translations';
import type { InsightSeverity, InsightType } from '@/src/domain/types';
import { insightService } from '@/src/services/insightService';
import { useAppStore } from '@/src/store/useAppStore';

const INSIGHT_TYPES: Array<{ value: InsightType; label: string }> = [
  { value: 'REPEATED_TICKETS', label: 'Repeated Tickets' },
  { value: 'SLOW_VENDORS', label: 'Slow Vendors' },
  { value: 'LATE_PAYMENT_PATTERN', label: 'Late Payment Pattern' },
  { value: 'COST_HOTSPOTS', label: 'Cost Hotspots' },
  { value: 'EXPIRING_NO_RENEWAL', label: 'Expiring Without Renewal' },
  { value: 'COLLECTION_RATE_DROP', label: 'Collection Rate Drop' },
  { value: 'LONG_VACANT_UNITS', label: 'Long Vacant Units' },
  { value: 'SLA_BREACH_TREND', label: 'SLA Breach Trend' },
];

function severityBadge(sev: InsightSeverity): string {
  if (sev === 'ALERT') {
    return 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300 border-red-200 dark:border-red-900';
  }
  if (sev === 'WARN') {
    return 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 border-amber-200 dark:border-amber-900';
  }
  return 'bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300 border-sky-200 dark:border-sky-900';
}

export function InsightsPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);
  const { t } = useT();

  const [typeFilter, setTypeFilter] = useState<InsightType | 'ALL'>('ALL');
  const [severityFilter, setSeverityFilter] = useState<InsightSeverity | 'ALL'>('ALL');
  const [includeHistory, setIncludeHistory] = useState(false);
  const [computing, setComputing] = useState(false);
  const [dismissTargetId, setDismissTargetId] = useState<string | null>(null);
  const [dismissReason, setDismissReason] = useState('');

  const allInsights = useMemo(
    () => (currentUser ? insightService.listInsights(currentUser, includeHistory) : []),
    [currentUser, includeHistory, dataVersion]
  );

  const filtered = useMemo(() => {
    return allInsights.filter((ins) => {
      if (typeFilter !== 'ALL' && ins.type !== typeFilter) return false;
      if (severityFilter !== 'ALL' && ins.severity !== severityFilter) return false;
      return true;
    });
  }, [allInsights, typeFilter, severityFilter]);

  if (!currentUser) return null;

  const handleComputeNow = async () => {
    setComputing(true);
    try {
      const created = await insightService.computeInsightsForOrg(currentUser);
      bumpDataVersion();
      addToast({
        title:
          created.length > 0
            ? `Detected ${created.length} new insight(s)`
            : 'No new anomalies detected',
        variant: 'success',
      });
    } finally {
      setComputing(false);
    }
  };

  const handleSnooze = (id: string, days: number) => {
    try {
      insightService.snoozeInsight(currentUser, id, days);
      bumpDataVersion();
      addToast({ title: `Insight snoozed for ${days} days`, variant: 'info' });
    } catch (err) {
      addToast({
        title: 'Unable to snooze insight',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    }
  };

  const handleConfirmDismiss = (id: string) => {
    try {
      insightService.dismissInsight(currentUser, id, dismissReason);
      bumpDataVersion();
      setDismissTargetId(null);
      setDismissReason('');
      addToast({ title: 'Insight dismissed', variant: 'info' });
    } catch (err) {
      addToast({
        title: 'Provide a dismissal reason',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
            <Lightbulb className="w-6 h-6 brand-text" />
            {t('ai.insightsTitle', 'Operational Insights & Anomaly Detectors')}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
            8 deterministic portfolio detectors paired with grounded operational recommendations.
          </p>
        </div>

        <button
          type="button"
          onClick={handleComputeNow}
          disabled={computing}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg brand-bg disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${computing ? 'animate-spin' : ''}`} />
          {computing ? 'Scanning...' : 'Compute Insights Now'}
        </button>
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter by detector type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as InsightType | 'ALL')}
            className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="ALL">All 8 Detectors</option>
            {INSIGHT_TYPES.map((it) => (
              <option key={it.value} value={it.value}>
                {it.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as InsightSeverity | 'ALL')}
            className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="ALL">All Severities</option>
            <option value="ALERT">ALERT</option>
            <option value="WARN">WARN</option>
            <option value="INFO">INFO</option>
          </select>
        </div>

        <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
          <input
            type="checkbox"
            checked={includeHistory}
            onChange={(e) => setIncludeHistory(e.target.checked)}
            className="accent-teal-600"
          />
          Show History (Snoozed / Dismissed)
        </label>
      </div>

      {/* Insight Cards */}
      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500">
          No insights match the selected filters.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((ins) => (
            <div
              key={ins.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${severityBadge(ins.severity)}`}
                    >
                      {ins.severity}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500">{ins.type}</span>
                    {ins.status !== 'ACTIVE' && (
                      <span className="px-2 py-0.5 text-[10px] font-semibold rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        {ins.status}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    <bdi dir="ltr">{ins.detectedAt.slice(0, 10)}</bdi>
                  </span>
                </div>

                <div>
                  <h2 className="text-base font-display font-semibold flex items-center gap-1.5">
                    {ins.severity === 'ALERT' && (
                      <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                    )}
                    {ins.severity === 'WARN' && (
                      <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                    )}
                    {ins.headline}
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{ins.summary}</p>
                </div>

                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
                  <p className="font-semibold flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                    <Sparkles className="w-3.5 h-3.5 brand-text" />
                    Recommended Action
                  </p>
                  <p className="text-slate-600 dark:text-slate-300 mt-1">{ins.aiSuggestion}</p>
                </div>

                {ins.evidenceLinks.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {ins.evidenceLinks.map((ev, idx) => (
                      <Link
                        key={`${ev.to}-${idx}`}
                        to={ev.to}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 brand-text"
                      >
                        {ev.label}
                        <ExternalLink className="w-3 h-3" />
                      </Link>
                    ))}
                  </div>
                )}

                {ins.status === 'DISMISSED' && ins.dismissReason && (
                  <p className="text-xs text-slate-500">Dismiss reason: {ins.dismissReason}</p>
                )}
                {ins.status === 'SNOOZED' && ins.snoozedUntil && (
                  <p className="text-xs text-slate-500">
                    Snoozed until <bdi dir="ltr">{ins.snoozedUntil.slice(0, 10)}</bdi>
                  </p>
                )}
              </div>

              {ins.status === 'ACTIVE' && (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                  {dismissTargetId === ins.id ? (
                    <div className="space-y-2">
                      <input
                        type="text"
                        value={dismissReason}
                        onChange={(e) => setDismissReason(e.target.value)}
                        placeholder="Required reason for dismissing..."
                        className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setDismissTargetId(null);
                            setDismissReason('');
                          }}
                          className="px-2.5 py-1 text-xs text-slate-500 hover:underline"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => handleConfirmDismiss(ins.id)}
                          className="px-3 py-1 text-xs font-semibold rounded bg-red-600 text-white"
                        >
                          Confirm Dismiss
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleSnooze(ins.id, 7)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Clock className="w-3 h-3" />
                          Snooze 7d
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSnooze(ins.id, 14)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Clock className="w-3 h-3" />
                          14d
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setDismissTargetId(ins.id);
                          setDismissReason('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg"
                      >
                        <BellOff className="w-3 h-3" />
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
