import { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bug,
  CheckCircle2,
  Play,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { IntegrityStatusBadge } from '@/src/components/StatusBadge';
import { readSimulatedCorruption } from '@/src/repositories/storageEngine';
import { integrityService } from '@/src/services/integrityService';
import { can } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

export function IntegrityPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const runs = useMemo(() => {
    if (!currentUser) return [];
    return integrityService.listRuns(currentUser);
  }, [currentUser, dataVersion]);

  const latest = runs[0] ?? null;
  const simActive = useMemo(() => readSimulatedCorruption(), [dataVersion]);

  if (!currentUser) return null;

  const canToggleDemo =
    can(currentUser, 'update', 'integrity_check') &&
    (currentUser.role === 'AGENCY_ADMIN' || currentUser.role === 'SUPER_ADMIN');

  const handleRunNow = () => {
    try {
      const run = integrityService.runAllChecks(currentUser);
      bumpDataVersion();
      addToast({
        title:
          run.overallStatus === 'PASS'
            ? 'All 10 financial integrity checks passed'
            : `Integrity check detected ${run.failedCount} failure(s)`,
        variant: run.overallStatus === 'PASS' ? 'success' : 'error',
      });
    } catch (err) {
      addToast({
        title: 'Integrity check failed',
        description: err instanceof Error ? err.message : 'Unable to execute checks.',
        variant: 'error',
      });
    }
  };

  const handleToggleCorruption = () => {
    try {
      const next = !simActive;
      const run = integrityService.setSimulatedCorruption(currentUser, next);
      bumpDataVersion();
      addToast({
        title: next
          ? 'Demo corruption injected — Integrity checks now FAIL'
          : 'Demo corruption cleared — Integrity checks restored',
        variant: run.overallStatus === 'PASS' ? 'success' : 'error',
      });
    } catch (err) {
      addToast({
        title: 'Toggle failed',
        description: err instanceof Error ? err.message : 'Action not permitted.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight">
            Financial Integrity &amp; Reconciliation
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            10 automated cross-ledger reconciliation checks proving statements, subledgers, and cash match the General Ledger.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {canToggleDemo && (
            <button
              type="button"
              onClick={handleToggleCorruption}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border ${
                simActive
                  ? 'bg-red-600 text-white border-red-600'
                  : 'border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/30'
              }`}
            >
              <Bug className="w-3.5 h-3.5" />
              {simActive ? 'Clear Simulated Corruption' : 'Simulate Corruption (Demo)'}
            </button>
          )}
          <button
            type="button"
            onClick={handleRunNow}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg brand-bg"
          >
            <Play className="w-3.5 h-3.5" />
            Run All 10 Checks
          </button>
        </div>
      </div>

      {/* Latest Run Summary */}
      {latest ? (
        <>
          <div
            className={`rounded-xl p-5 border flex flex-wrap items-center justify-between gap-4 ${
              latest.overallStatus === 'PASS'
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800'
                : 'bg-red-50 dark:bg-red-950/40 border-red-300 dark:border-red-800'
            }`}
          >
            <div className="flex items-center gap-3">
              {latest.overallStatus === 'PASS' ? (
                <ShieldCheck className="w-7 h-7 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <ShieldAlert className="w-7 h-7 text-red-600 dark:text-red-400 shrink-0" />
              )}
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="text-base font-display font-bold">
                    {latest.overallStatus === 'PASS'
                      ? 'System Books Reconciled'
                      : 'Integrity Verification Failed'}
                  </h2>
                  <IntegrityStatusBadge status={latest.overallStatus} />
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
                  {latest.passedCount} passed · {latest.failedCount} failed · Checked at{' '}
                  {new Date(latest.runAt).toLocaleString()}
                  {latest.simulatedCorruptionActive ? ' · Demo corruption active' : ''}
                </p>
              </div>
            </div>

            <Link
              to="/accounting/periods"
              className="inline-flex items-center gap-1.5 text-xs font-semibold brand-text hover:underline"
            >
              Accounting Periods
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">#</th>
                    <th className="py-3 px-4">Verification Check</th>
                    <th className="py-3 px-4 text-right">Expected</th>
                    <th className="py-3 px-4 text-right">Actual</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {latest.checks.map((chk) => (
                    <tr
                      key={chk.code}
                      className={chk.status === 'FAIL' ? 'bg-red-50/50 dark:bg-red-950/20' : ''}
                    >
                      <td className="py-3 px-4 font-mono text-xs tabular-nums">{chk.checkNumber}</td>
                      <td className="py-3 px-4">
                        <div className="font-medium flex items-center gap-1.5">
                          {chk.status === 'PASS' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                          )}
                          <span>{chk.name}</span>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{chk.detail}</p>
                        {chk.offendingIds.length > 0 && (
                          <p className="text-[11px] font-mono text-red-600 dark:text-red-400 mt-0.5">
                            Offending IDs: {chk.offendingIds.join(', ')}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                        {chk.expected}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums font-semibold">
                        {chk.actual}
                      </td>
                      <td className="py-3 px-4">
                        <IntegrityStatusBadge status={chk.status} />
                      </td>
                      <td className="py-3 px-4 text-right">
                        {chk.drilldownLink ? (
                          <Link
                            to={chk.drilldownLink}
                            className="text-xs font-medium brand-text hover:underline whitespace-nowrap"
                          >
                            Drill down
                          </Link>
                        ) : (
                          <span className="text-xs text-slate-400">-</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">No integrity check runs recorded yet.</p>
          <button
            type="button"
            onClick={handleRunNow}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg brand-bg"
          >
            <Play className="w-4 h-4" />
            Run Initial Check
          </button>
        </div>
      )}

      {/* Run History */}
      {runs.length > 1 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
          <h2 className="text-base font-display font-semibold">Recent Check History</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 pr-4">Run At</th>
                  <th className="py-2 pr-4">Passed / Failed</th>
                  <th className="py-2 pr-4">Demo Corruption</th>
                  <th className="py-2">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {runs.slice(0, 10).map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 pr-4 tabular-nums">{new Date(r.runAt).toLocaleString()}</td>
                    <td className="py-2 pr-4 tabular-nums">
                      {r.passedCount} / {r.failedCount}
                    </td>
                    <td className="py-2 pr-4">{r.simulatedCorruptionActive ? 'Active' : 'Off'}</td>
                    <td className="py-2">
                      <IntegrityStatusBadge status={r.overallStatus} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
