import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FileClock, Search } from 'lucide-react';
import type { AuditAction, AuditEntityType } from '@/src/domain/types';
import { auditService } from '@/src/services/auditService';
import { userService } from '@/src/services/userService';
import { useAppStore } from '@/src/store/useAppStore';

export function AuditLogPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const dataVersion = useAppStore((s) => s.dataVersion);

  const [entityFilter, setEntityFilter] = useState<'ALL' | AuditEntityType>('ALL');
  const [actionFilter, setActionFilter] = useState<'ALL' | AuditAction>('ALL');
  const [actorFilter, setActorFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const users = useMemo(() => {
    if (!currentUser) return [];
    return userService.listUsers(currentUser);
  }, [currentUser, dataVersion]);

  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u.name])), [users]);

  const logs = useMemo(() => {
    if (!currentUser) return [];
    return auditService.listLogs(currentUser, {
      entity: entityFilter,
      action: actionFilter,
      actorId: actorFilter,
      search,
    });
  }, [currentUser, entityFilter, actionFilter, actorFilter, search, dataVersion]);

  if (!currentUser) return null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
          <FileClock className="w-6 h-6 brand-text" />
          Audit Log
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
          Immutable change history recording before and after state for every mutation.
        </p>
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search entity ID or payload..."
            aria-label="Search audit logs"
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        <select
          aria-label="Filter by entity"
          value={entityFilter}
          onChange={(e) => setEntityFilter(e.target.value as 'ALL' | AuditEntityType)}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">All Entities</option>
          <option value="BUILDING">Building</option>
          <option value="FLOOR">Floor</option>
          <option value="UNIT">Unit</option>
          <option value="TENANT">Tenant</option>
          <option value="OWNER">Owner</option>
          <option value="VENDOR">Vendor</option>
          <option value="OWNERSHIP">Ownership</option>
          <option value="LEASE">Lease</option>
          <option value="INVOICE">Invoice</option>
          <option value="PAYMENT">Payment</option>
          <option value="CHEQUE">Cheque</option>
          <option value="RECEIPT">Receipt</option>
          <option value="LEDGER">Ledger</option>
          <option value="DOCUMENT">Document</option>
          <option value="NOTIFICATION_PREFERENCE">Notification Pref</option>
          <option value="MAINTENANCE_TICKET">Maintenance Ticket</option>
          <option value="APPROVAL_REQUEST">Approval Request</option>
          <option value="VENDOR_JOB">Vendor Job</option>
          <option value="RECURRING_TASK">Recurring Task</option>
          <option value="USER">User</option>
          <option value="ORGANIZATION">Organization</option>
          <option value="CUSTOM_FIELD">Custom Field</option>
        </select>

        <select
          aria-label="Filter by action"
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value as 'ALL' | AuditAction)}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">All Actions</option>
          <option value="CREATE">Create</option>
          <option value="UPDATE">Update</option>
          <option value="TRIAGE">Triage</option>
          <option value="APPROVE">Approve</option>
          <option value="REJECT">Reject</option>
          <option value="OVERRIDE">Override</option>
          <option value="DISPUTE">Dispute</option>
          <option value="ASSIGN">Assign</option>
          <option value="SCHEDULE">Schedule</option>
          <option value="START">Start</option>
          <option value="COMPLETE">Complete</option>
          <option value="CLOSE">Close</option>
          <option value="REOPEN">Reopen</option>
          <option value="CANCEL">Cancel</option>
          <option value="VENDOR_PAY">Vendor Pay</option>
          <option value="ACTIVATE">Activate</option>
          <option value="RENEW">Renew</option>
          <option value="TERMINATE">Terminate</option>
          <option value="VOID">Void</option>
          <option value="PAYMENT">Payment</option>
          <option value="REFUND">Refund</option>
          <option value="WAIVE">Waive</option>
          <option value="BOUNCE">Bounce</option>
          <option value="REMINDER">Reminder</option>
          <option value="ARCHIVE">Archive</option>
          <option value="RESTORE">Restore</option>
          <option value="DELETE">Delete</option>
          <option value="INVITE">Invite</option>
          <option value="ACCEPT_INVITE">Accept Invite</option>
        </select>

        <select
          aria-label="Filter by actor"
          value={actorFilter}
          onChange={(e) => setActorFilter(e.target.value)}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">All Actors</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
      </div>

      {/* Audit Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/40">
                <th className="py-3 px-4 w-10"></th>
                <th className="py-3 px-4">Timestamp</th>
                <th className="py-3 px-4">Actor</th>
                <th className="py-3 px-4">Action</th>
                <th className="py-3 px-4">Entity</th>
                <th className="py-3 px-4">Entity ID</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {logs.map((log) => {
                const isExpanded = expandedId === log.id;
                return (
                  <Fragment key={log.id}>
                    <tr
                      onClick={() => setExpandedId(isExpanded ? null : log.id)}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 cursor-pointer"
                    >
                      <td className="py-3 px-4 text-slate-400">
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 font-medium">
                        {userMap.get(log.actorId) ?? log.actorId}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs font-semibold">{log.action}</td>
                      <td className="py-3 px-4 font-mono text-xs">{log.entity}</td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-500 dark:text-slate-400">
                        {log.entityId}
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-slate-50 dark:bg-slate-950/60">
                        <td colSpan={6} className="p-4">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div>
                              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                                Before
                              </p>
                              <pre className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono overflow-x-auto">
                                {JSON.stringify(log.before, null, 2)}
                              </pre>
                            </div>
                            <div>
                              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                                After
                              </p>
                              <pre className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono overflow-x-auto">
                                {JSON.stringify(log.after, null, 2)}
                              </pre>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {logs.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                    No audit entries match your filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
