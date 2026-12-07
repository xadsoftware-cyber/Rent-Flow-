import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Banknote,
  Check,
  Copy,
  FileSpreadsheet,
  Mail,
  Pencil,
  RefreshCw,
  UserCheck,
  UserX,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { ConfirmDialog } from '@/src/components/ConfirmDialog';
import { DocumentManager } from '@/src/components/DocumentManager';
import { NotificationPreferencesPanel } from '@/src/components/NotificationPreferencesPanel';
import {
  LeaseStatusBadge,
  PayoutStatusBadge,
  PersonStatusBadge,
  StatementStatusBadge,
  UnitStatusBadge,
} from '@/src/components/StatusBadge';
import { currentYearMonth } from '@/src/lib/date';
import { formatMoney, fromMinorUnits, toMinorUnits } from '@/src/lib/money';
import { ledgerService } from '@/src/services/ledgerService';
import { payoutService } from '@/src/services/payoutService';
import { peopleService } from '@/src/services/peopleService';
import { can } from '@/src/services/permissionService';
import { statementService } from '@/src/services/statementService';
import { useAppStore } from '@/src/store/useAppStore';

export function OwnerDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [editing, setEditing] = useState(false);
  const [confirmToggleOpen, setConfirmToggleOpen] = useState(false);
  const [generatedInvitePath, setGeneratedInvitePath] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [nationalId, setNationalId] = useState('');
  const [bankName, setBankName] = useState('');
  const [ibanOrAccount, setIbanOrAccount] = useState('');
  const [approvalLimitMajor, setApprovalLimitMajor] = useState('0');
  const [notes, setNotes] = useState('');

  const bundle = useMemo(() => {
    if (!currentUser) return null;
    try {
      return peopleService.getOwnerDetail(currentUser, id);
    } catch {
      return null;
    }
  }, [currentUser, id, dataVersion]);

  const ownerFinancials = useMemo(() => {
    if (!currentUser || !currentOrganization || !bundle) {
      return { payableMinor: 0, statements: [], payouts: [], canViewFinancials: false };
    }
    const canViewStmts = can(currentUser, 'view', 'statement');
    const canViewPayouts = can(currentUser, 'view', 'payout');
    if (!canViewStmts && !canViewPayouts) {
      return { payableMinor: 0, statements: [], payouts: [], canViewFinancials: false };
    }
    return {
      payableMinor: ledgerService.getOwnerPayableBalanceMinor(
        currentOrganization.id,
        bundle.owner.id
      ),
      statements: canViewStmts
        ? statementService.listStatements(currentUser, { ownerId: bundle.owner.id })
        : [],
      payouts: canViewPayouts
        ? payoutService
            .listPayouts(currentUser)
            .filter((p) => p.payout.ownerId === bundle.owner.id)
        : [],
      canViewFinancials: true,
    };
  }, [currentUser, currentOrganization, bundle, dataVersion]);

  if (!currentUser) return null;

  if (!bundle) {
    return (
      <div className="py-12 text-center space-y-3">
        <h1 className="text-xl font-display font-bold">Owner not found</h1>
        <Link to="/owners" className="inline-flex px-4 py-2 text-sm font-medium rounded-lg brand-bg">
          Back to Owners
        </Link>
      </div>
    );
  }

  const { owner, portfolio, documents, preference } = bundle;
  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const startEdit = () => {
    setFullName(owner.fullName);
    setEmail(owner.email);
    setPhone(owner.phone);
    setNationalId(owner.nationalId);
    setBankName(owner.bankName);
    setIbanOrAccount(owner.ibanOrAccount);
    setApprovalLimitMajor(String(fromMinorUnits(owner.maintenanceApprovalLimitMinor, currency)));
    setNotes(owner.notes);
    setEditing(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      peopleService.updateOwner(currentUser, owner.id, {
        fullName,
        email,
        phone,
        nationalId,
        bankName,
        ibanOrAccount,
        maintenanceApprovalLimitMinor: toMinorUnits(approvalLimitMajor, currency),
        notes,
      });
      setEditing(false);
      bumpDataVersion();
      addToast({ title: 'Owner profile updated', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Check fields.',
        variant: 'error',
      });
    }
  };

  const handleSendPortalInvite = () => {
    try {
      const { invitePath } = peopleService.sendOwnerPortalInvite(currentUser, owner.id);
      setGeneratedInvitePath(invitePath);
      bumpDataVersion();
      addToast({
        title: 'Owner portal invite ready',
        description: `Share link with ${owner.email} to activate portal access.`,
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Invite failed',
        description: err instanceof Error ? err.message : 'Unable to send invite.',
        variant: 'error',
      });
    }
  };

  const fullInviteUrl = generatedInvitePath
    ? `${window.location.origin}${generatedInvitePath}`
    : '';

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            to="/owners"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Owners Directory
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-display font-bold tracking-tight">{owner.fullName}</h1>
            <PersonStatusBadge status={owner.status} />
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {owner.email} · {owner.phone} · {portfolio.length} owned unit(s)
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {can(currentUser, 'update', 'owner') && !owner.userId && (
            <button
              type="button"
              onClick={handleSendPortalInvite}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Mail className="w-4 h-4" />
              Send Portal Invite
            </button>
          )}
          {can(currentUser, 'update', 'owner') && !editing && (
            <button
              type="button"
              onClick={startEdit}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg brand-bg"
            >
              <Pencil className="w-4 h-4" />
              Edit
            </button>
          )}
          {can(currentUser, 'update', 'owner') && (
            <button
              type="button"
              onClick={() => setConfirmToggleOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {owner.status === 'ACTIVE' ? (
                <>
                  <UserX className="w-4 h-4" />
                  Deactivate
                </>
              ) : (
                <>
                  <UserCheck className="w-4 h-4" />
                  Reactivate
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {generatedInvitePath && (
        <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
              Owner Portal Invite Link Generated
            </p>
            <p className="text-xs font-mono text-emerald-800 dark:text-emerald-300 truncate mt-0.5">
              {fullInviteUrl}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(fullInviteUrl);
                setCopiedInvite(true);
                setTimeout(() => setCopiedInvite(false), 2000);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700"
            >
              {copiedInvite ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedInvite ? 'Copied' : 'Copy Link'}
            </button>
            <Link
              to={generatedInvitePath}
              className="px-3 py-1.5 text-xs font-medium rounded-lg brand-bg"
            >
              Open Invite
            </Link>
          </div>
        </div>
      )}

      {editing ? (
        <form
          onSubmit={handleSave}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <h2 className="text-base font-display font-semibold">Edit Owner Details</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="ed-own-name" className="block text-xs font-medium mb-1">
                Full Name *
              </label>
              <input
                id="ed-own-name"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="ed-own-email" className="block text-xs font-medium mb-1">
                Email *
              </label>
              <input
                id="ed-own-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="ed-own-phone" className="block text-xs font-medium mb-1">
                Phone *
              </label>
              <input
                id="ed-own-phone"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="ed-own-nid" className="block text-xs font-medium mb-1">
                National ID / Passport *
              </label>
              <input
                id="ed-own-nid"
                required
                value={nationalId}
                onChange={(e) => setNationalId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="ed-own-bank" className="block text-xs font-medium mb-1">
                Bank Name *
              </label>
              <input
                id="ed-own-bank"
                required
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="ed-own-iban" className="block text-xs font-medium mb-1">
                IBAN *
              </label>
              <input
                id="ed-own-iban"
                required
                value={ibanOrAccount}
                onChange={(e) => setIbanOrAccount(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="ed-own-limit" className="block text-xs font-medium mb-1">
                Maintenance Approval Limit ({currency})
              </label>
              <input
                id="ed-own-limit"
                type="number"
                min={0}
                step="0.01"
                required
                value={approvalLimitMajor}
                onChange={(e) => setApprovalLimitMajor(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="ed-own-notes" className="block text-xs font-medium mb-1">
                Notes
              </label>
              <textarea
                id="ed-own-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-medium rounded-lg brand-bg">
              Save Changes
            </button>
          </div>
        </form>
      ) : (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
              <dt className="text-xs text-slate-500 dark:text-slate-400">Bank &amp; IBAN</dt>
              <dd className="text-sm font-semibold mt-0.5">{owner.bankName}</dd>
              <dd className="text-xs font-mono text-slate-600 dark:text-slate-300 mt-0.5 break-all">
                {owner.ibanOrAccount}
              </dd>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
              <dt className="text-xs text-slate-500 dark:text-slate-400">Maintenance Limit</dt>
              <dd className="text-base font-display font-bold tabular-nums mt-0.5">
                {formatMoney(owner.maintenanceApprovalLimitMinor, currency, locale)}
              </dd>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
              <dt className="text-xs text-slate-500 dark:text-slate-400">Portal &amp; ID</dt>
              <dd className="text-sm font-semibold mt-0.5">
                {owner.userId ? 'Portal Linked' : 'Not invited'}
              </dd>
              <dd className="text-xs font-mono text-slate-500 mt-0.5">{owner.nationalId}</dd>
            </div>
          </dl>
        </section>
      )}

      {/* Owned Units Portfolio */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-display font-semibold">
              Owned Units Portfolio ({portfolio.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Active ownership shares and current tenancy status
            </p>
          </div>
        </div>

        {portfolio.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            This owner does not currently hold shares in any unit.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-4">Unit</th>
                  <th className="py-2 pr-4">Share %</th>
                  <th className="py-2 pr-4">Unit Status</th>
                  <th className="py-2 pr-4">Current Tenant</th>
                  <th className="py-2 pr-4">Lease Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {portfolio.map((item) => (
                  <tr key={item.ownership.id}>
                    <td className="py-3 pr-4">
                      <Link
                        to={`/units/${item.unit.id}`}
                        className="font-medium brand-text hover:underline"
                      >
                        {item.building?.name ?? 'Building'} · Unit {item.unit.unitNumber}
                      </Link>
                    </td>
                    <td className="py-3 pr-4 font-semibold tabular-nums">
                      {item.ownership.sharePercent}%
                    </td>
                    <td className="py-3 pr-4">
                      <UnitStatusBadge status={item.unit.status} />
                    </td>
                    <td className="py-3 pr-4">{item.tenantName ?? 'Vacant'}</td>
                    <td className="py-3 pr-4">
                      {item.activeLease ? (
                        <Link to={`/leases/${item.activeLease.id}`}>
                          <LeaseStatusBadge status={item.activeLease.status} />
                        </Link>
                      ) : (
                        <span className="text-xs text-slate-400">No active lease</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Step 5 Owner Statements & Payouts */}
      {ownerFinancials.canViewFinancials && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-base font-display font-semibold flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 brand-text" />
                Financial Ledger, Statements &amp; Payouts
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                Current Owner Payable (Ledger):{' '}
                <strong
                  className={
                    ownerFinancials.payableMinor < 0
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }
                >
                  {formatMoney(ownerFinancials.payableMinor, currency, locale)}
                </strong>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {can(currentUser, 'create', 'statement') && (
                <button
                  type="button"
                  onClick={() => {
                    try {
                      const st = statementService.generateDraftStatement(
                        currentUser,
                        owner.id,
                        currentYearMonth()
                      );
                      bumpDataVersion();
                      addToast({
                        title: `Draft statement ready (${st.periodMonth})`,
                        variant: 'success',
                      });
                    } catch (err) {
                      addToast({
                        title: 'Cannot generate statement',
                        description: err instanceof Error ? err.message : 'Check period status.',
                        variant: 'error',
                      });
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Generate {currentYearMonth()} Draft
                </button>
              )}
              {can(currentUser, 'create', 'payout') && ownerFinancials.payableMinor > 0 && (
                <Link
                  to={`/payouts?ownerId=${owner.id}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg brand-bg"
                >
                  <Banknote className="w-3.5 h-3.5" />
                  Create Payout
                </Link>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Owner Statements ({ownerFinancials.statements.length})
              </h3>
              {ownerFinancials.statements.length === 0 ? (
                <p className="text-xs text-slate-500">No owner statements generated yet.</p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {ownerFinancials.statements.slice(0, 6).map(({ statement: st }) => (
                    <li key={st.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <Link
                          to={`/statements/${st.id}`}
                          className="font-mono font-semibold brand-text hover:underline"
                        >
                          {st.periodMonth} (v{st.version})
                        </Link>
                        <span className="ml-2">
                          <StatementStatusBadge status={st.status} />
                        </span>
                      </div>
                      <span className="font-semibold tabular-nums">
                        {formatMoney(st.closingBalanceMinor, currency, locale)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Payout History ({ownerFinancials.payouts.length})
              </h3>
              {ownerFinancials.payouts.length === 0 ? (
                <p className="text-xs text-slate-500">No payouts recorded yet.</p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {ownerFinancials.payouts.slice(0, 6).map(({ payout }) => (
                    <li key={payout.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-semibold">{payout.reference}</span>
                        <span className="text-slate-500 ml-2 tabular-nums">
                          {payout.paidAt ? payout.paidAt.slice(0, 10) : payout.scheduledDate}
                        </span>
                        <span className="ml-2">
                          <PayoutStatusBadge status={payout.status} />
                        </span>
                      </div>
                      <span className="font-semibold tabular-nums">
                        {formatMoney(payout.amountMinor, currency, locale)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      )}

      <DocumentManager
        entityType="OWNER"
        entityId={owner.id}
        documents={documents}
        title="Owner Title Deeds & KYC Documents"
      />

      <NotificationPreferencesPanel
        profileType="OWNER"
        profileId={owner.id}
        initialPreference={preference}
      />

      <ConfirmDialog
        open={confirmToggleOpen}
        title={owner.status === 'ACTIVE' ? 'Deactivate owner?' : 'Reactivate owner?'}
        description={
          owner.status === 'ACTIVE'
            ? 'Owners holding active unit shares cannot be deactivated until unit ownership is reassigned.'
            : 'Owner will be eligible for new unit ownership allocations.'
        }
        confirmLabel={owner.status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'}
        destructive={owner.status === 'ACTIVE'}
        onCancel={() => setConfirmToggleOpen(false)}
        onConfirm={() => {
          setConfirmToggleOpen(false);
          try {
            peopleService.toggleOwnerStatus(currentUser, owner.id);
            bumpDataVersion();
            addToast({ title: 'Owner status updated', variant: 'success' });
          } catch (err) {
            addToast({
              title: 'Cannot change status',
              description: err instanceof Error ? err.message : 'Action blocked.',
              variant: 'error',
            });
          }
        }}
      />
    </div>
  );
}
