import { useMemo, useState } from 'react';
import { BookMarked, Download, FileSpreadsheet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { downloadCsv } from '@/src/lib/csv';
import { todayIsoDate } from '@/src/lib/date';
import { formatMoney } from '@/src/lib/money';
import { exportService } from '@/src/services/exportService';
import { useAppStore } from '@/src/store/useAppStore';

export function AccountingExportPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const coa = useMemo(() => {
    if (!currentUser) return [];
    return exportService.getChartOfAccounts(currentUser);
  }, [currentUser, dataVersion]);

  if (!currentUser) return null;

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const handleDownload = (kind: 'coa' | 'ledger' | 'journal') => {
    try {
      const today = todayIsoDate();
      if (kind === 'coa') {
        downloadCsv(
          `rentflow-chart-of-accounts-${today}.csv`,
          exportService.exportChartOfAccountsCsv(currentUser)
        );
      } else if (kind === 'ledger') {
        downloadCsv(
          `rentflow-general-ledger-${today}.csv`,
          exportService.exportGeneralLedgerCsv(currentUser, dateFrom || undefined, dateTo || undefined)
        );
      } else {
        downloadCsv(
          `rentflow-journal-${today}.csv`,
          exportService.exportJournalCsv(currentUser, dateFrom || undefined, dateTo || undefined)
        );
      }
      addToast({ title: 'Accounting CSV exported', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Export failed',
        description: err instanceof Error ? err.message : 'Unable to export CSV.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight">Accounting Exports</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            Download QuickBooks/Xero-compatible Chart of Accounts, General Ledger, and Journal CSVs (UTF-8 BOM, ISO dates, dot decimals).
          </p>
        </div>

        <Link
          to="/accounting/ledger"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
        >
          <BookMarked className="w-3.5 h-3.5" />
          View General Ledger
        </Link>
      </div>

      {/* Export Controls Card */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label htmlFor="exp-from" className="block text-xs font-medium mb-1">
              Posting Date From (Optional)
            </label>
            <input
              id="exp-from"
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="exp-to" className="block text-xs font-medium mb-1">
              Posting Date To (Optional)
            </label>
            <input
              id="exp-to"
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
            />
          </div>
          {(dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                setDateFrom('');
                setDateTo('');
              }}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Clear Dates
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-col justify-between gap-4">
            <div>
              <h2 className="text-sm font-display font-semibold flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 brand-text" />
                Journal Entries CSV
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Standard columns: transactionId, date, account (1000–5000), debit, credit, ownerId, reference, memo.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleDownload('journal')}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg brand-bg"
            >
              <Download className="w-3.5 h-3.5" />
              Download Journal CSV
            </button>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-col justify-between gap-4">
            <div>
              <h2 className="text-sm font-display font-semibold flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 brand-text" />
                Full General Ledger CSV
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Includes Entry IDs, Original Date (if rerouted from closed period), Owner Name, and Reversal references.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleDownload('ledger')}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg brand-bg"
            >
              <Download className="w-3.5 h-3.5" />
              Download General Ledger CSV
            </button>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-col justify-between gap-4">
            <div>
              <h2 className="text-sm font-display font-semibold flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 brand-text" />
                Chart of Accounts CSV
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Account codes 1000–5000 with categories, normal debit/credit sides, and net trial balances.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleDownload('coa')}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              Download Chart of Accounts
            </button>
          </div>
        </div>
      </section>

      {/* Chart of Accounts Preview */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-display font-semibold">Chart of Accounts Mapping</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-xs font-semibold text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4">Code</th>
                <th className="py-3 px-4">Account</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Normal Side</th>
                <th className="py-3 px-4 text-right">Total Debit</th>
                <th className="py-3 px-4 text-right">Total Credit</th>
                <th className="py-3 px-4 text-right">Net Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {coa.map((row) => (
                <tr key={row.code}>
                  <td className="py-3 px-4 font-mono text-xs font-bold">{row.code}</td>
                  <td className="py-3 px-4 font-medium">{row.label}</td>
                  <td className="py-3 px-4 text-xs text-slate-500">{row.category}</td>
                  <td className="py-3 px-4 text-xs">{row.normalSide}</td>
                  <td className="py-3 px-4 text-right tabular-nums text-xs">
                    {formatMoney(row.debitMinor, currency, locale)}
                  </td>
                  <td className="py-3 px-4 text-right tabular-nums text-xs">
                    {formatMoney(row.creditMinor, currency, locale)}
                  </td>
                  <td className="py-3 px-4 text-right font-semibold tabular-nums">
                    {formatMoney(row.netBalanceMinor, currency, locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
