import { useMemo, useState } from 'react';
import { BookMarked, CheckCircle2, Download, Scale, Search, XCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { LedgerAccount } from '@/src/domain/types';
import { downloadTextFile } from '@/src/lib/csv';
import { formatMoney } from '@/src/lib/money';
import {
  LEDGER_ACCOUNT_LABELS,
  LEDGER_ACCOUNTS,
  ledgerService,
} from '@/src/services/ledgerService';
import { peopleService } from '@/src/services/peopleService';
import { can } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

export function LedgerPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);

  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [accountFilter, setAccountFilter] = useState<LedgerAccount | 'ALL'>('ALL');
  const [ownerFilter, setOwnerFilter] = useState<string>('ALL');
  const [refSearch, setRefSearch] = useState('');

  const owners = useMemo(() => {
    if (!currentUser) return [];
    return peopleService.listOwners(currentUser);
  }, [currentUser, dataVersion]);

  const ownerMap = useMemo(
    () => new Map(owners.map((o) => [o.id, o.fullName])),
    [owners]
  );

  const groups = useMemo(() => {
    if (!currentUser) return [];
    return ledgerService.listGroupedTransactions(currentUser, {
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      account: accountFilter,
      ownerId: ownerFilter,
      refSearch,
    });
  }, [currentUser, dateFrom, dateTo, accountFilter, ownerFilter, refSearch, dataVersion]);

  if (!currentUser) return null;

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const handleExport = () => {
    const csv = ledgerService.exportLedgerCsv(currentUser, groups, currency, ownerMap);
    downloadTextFile(`rentflow-ledger-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
            <BookMarked className="w-6 h-6 brand-text" />
            General Ledger
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            Append-only double-entry financial transactions. Debits equal credits on every posting.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/accounting/trial-balance"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <Scale className="w-4 h-4" />
            Trial Balance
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

      {/* Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative lg:col-span-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={refSearch}
            onChange={(e) => setRefSearch(e.target.value)}
            placeholder="Ref ID, memo, txn..."
            aria-label="Search ledger reference or memo"
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        <select
          aria-label="Filter by ledger account"
          value={accountFilter}
          onChange={(e) => setAccountFilter(e.target.value as LedgerAccount | 'ALL')}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">All Accounts</option>
          {LEDGER_ACCOUNTS.map((acc) => (
            <option key={acc} value={acc}>
              {LEDGER_ACCOUNT_LABELS[acc]}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by owner"
          value={ownerFilter}
          onChange={(e) => setOwnerFilter(e.target.value)}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">All Owners</option>
          {owners.map((o) => (
            <option key={o.id} value={o.id}>
              {o.fullName}
            </option>
          ))}
        </select>

        <input
          type="date"
          aria-label="From date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
        />

        <input
          type="date"
          aria-label="To date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
        />
      </div>

      {/* Grouped Transactions */}
      {groups.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500">
          No ledger transactions match your filters.
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((grp) => (
            <section
              key={grp.transactionId}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
            >
              <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-mono font-semibold">{grp.transactionId}</span>
                  <span className="tabular-nums text-slate-500">{grp.date}</span>
                  <span className="px-2 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 font-mono">
                    {grp.refType} · {grp.refId}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {grp.balanced ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Balanced ({formatMoney(grp.totalDebitsMinor, currency, locale)})
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-red-600 font-semibold">
                      <XCircle className="w-3.5 h-3.5" />
                      Unbalanced
                    </span>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="py-2 px-4">Account</th>
                      <th className="py-2 px-4">Owner</th>
                      <th className="py-2 px-4">Memo</th>
                      <th className="py-2 px-4 text-right">Debit</th>
                      <th className="py-2 px-4 text-right">Credit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {grp.entries.map((entry) => (
                      <tr key={entry.id}>
                        <td className="py-2 px-4 font-medium whitespace-nowrap">
                          {LEDGER_ACCOUNT_LABELS[entry.account]}
                        </td>
                        <td className="py-2 px-4 text-slate-500 whitespace-nowrap">
                          {entry.ownerId ? ownerMap.get(entry.ownerId) ?? entry.ownerId : '-'}
                        </td>
                        <td className="py-2 px-4 text-slate-600 dark:text-slate-300">
                          {entry.memo}
                          {entry.reversalOfEntryId && (
                            <span className="ml-2 font-mono text-[10px] text-amber-600">
                              (reverses {entry.reversalOfEntryId})
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-4 text-right tabular-nums font-medium whitespace-nowrap">
                          {entry.debitMinor > 0
                            ? formatMoney(entry.debitMinor, currency, locale)
                            : '-'}
                        </td>
                        <td className="py-2 px-4 text-right tabular-nums font-medium whitespace-nowrap">
                          {entry.creditMinor > 0
                            ? formatMoney(entry.creditMinor, currency, locale)
                            : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
