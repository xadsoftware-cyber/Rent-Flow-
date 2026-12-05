import { useMemo } from 'react';
import { BookMarked, CheckCircle2, Download, Scale, XCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { downloadTextFile } from '@/src/lib/csv';
import { formatMoney } from '@/src/lib/money';
import { ledgerService } from '@/src/services/ledgerService';
import { can } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

export function TrialBalancePage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);

  const report = useMemo(() => {
    if (!currentUser) return null;
    return ledgerService.getTrialBalance(currentUser);
  }, [currentUser, dataVersion]);

  if (!currentUser || !report) return null;

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const handleExport = () => {
    const csv = ledgerService.exportTrialBalanceCsv(currentUser, report, currency);
    downloadTextFile(
      `rentflow-trial-balance-${new Date().toISOString().slice(0, 10)}.csv`,
      csv
    );
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
            <Scale className="w-6 h-6 brand-text" />
            Trial Balance
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            Cumulative debit, credit, and net balance verification across all 10 ledger accounts.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/accounting/ledger"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <BookMarked className="w-4 h-4" />
            View Journal
          </Link>
          {can(currentUser, 'export', 'ledger') && (
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg brand-bg"
            >
              <Download className="w-4 h-4" />
              Export CSV
            </button>
          )}
        </div>
      </div>

      {/* Balance Status Banner */}
      <div
        className={`rounded-xl p-4 border flex items-center justify-between gap-4 ${
          report.balanced
            ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-200'
            : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-900 dark:text-red-200'
        }`}
      >
        <div className="flex items-center gap-3">
          {report.balanced ? (
            <CheckCircle2 className="w-6 h-6 text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : (
            <XCircle className="w-6 h-6 text-red-600 shrink-0" />
          )}
          <div>
            <p className="font-display font-bold text-sm">
              {report.balanced ? 'LEDGER BALANCED' : 'LEDGER OUT OF BALANCE'}
            </p>
            <p className="text-xs opacity-90 tabular-nums">
              Total Debits ({formatMoney(report.totalDebitsMinor, currency, locale)}) === Total
              Credits ({formatMoney(report.totalCreditsMinor, currency, locale)})
            </p>
          </div>
        </div>
      </div>

      {/* Accounts Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/40">
                <th className="py-3 px-4">Account</th>
                <th className="py-3 px-4 text-right">Total Debit</th>
                <th className="py-3 px-4 text-right">Total Credit</th>
                <th className="py-3 px-4 text-right">Net Balance (Dr - Cr)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {report.rows.map((row) => (
                <tr key={row.account} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-4 font-medium">
                    <div>{row.label}</div>
                    <div className="text-[11px] font-mono text-slate-500">{row.account}</div>
                  </td>
                  <td className="py-3 px-4 text-right tabular-nums">
                    {formatMoney(row.debitMinor, currency, locale)}
                  </td>
                  <td className="py-3 px-4 text-right tabular-nums">
                    {formatMoney(row.creditMinor, currency, locale)}
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-semibold tabular-nums ${
                      row.netMinor < 0
                        ? 'text-slate-700 dark:text-slate-200'
                        : row.netMinor > 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {row.netMinor < 0 ? '-' : ''}
                    {formatMoney(Math.abs(row.netMinor), currency, locale)}
                    {row.netMinor < 0 ? ' (Cr)' : row.netMinor > 0 ? ' (Dr)' : ''}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 font-bold">
                <td className="py-3.5 px-4">Totals</td>
                <td className="py-3.5 px-4 text-right tabular-nums">
                  {formatMoney(report.totalDebitsMinor, currency, locale)}
                </td>
                <td className="py-3.5 px-4 text-right tabular-nums">
                  {formatMoney(report.totalCreditsMinor, currency, locale)}
                </td>
                <td className="py-3.5 px-4 text-right tabular-nums">
                  {formatMoney(
                    Math.abs(report.totalDebitsMinor - report.totalCreditsMinor),
                    currency,
                    locale
                  )}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
