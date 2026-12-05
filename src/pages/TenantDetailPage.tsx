import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Mail,
  Pencil,
  UserCheck,
  UserX,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { ConfirmDialog } from '@/src/components/ConfirmDialog';
import { DocumentManager } from '@/src/components/DocumentManager';
import { NotificationPreferencesPanel } from '@/src/components/NotificationPreferencesPanel';
import {
  InvoiceStatusBadge,
  LeaseStatusBadge,
  PersonStatusBadge,
} from '@/src/components/StatusBadge';
import { TenantIsolationError } from '@/src/lib/errors';
import { formatMoney } from '@/src/lib/money';
import { peopleService } from '@/src/services/peopleService';
import { can } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

export function TenantDetailPage() {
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
  const [nationality, setNationality] = useState('');
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState('');
  const [notes, setNotes] = useState('');

  const bundle = useMemo(() => {
    if (!currentUser) return null;
    try {
      return peopleService.getTenantDetail(currentUser, id);
    } catch (err) {
      if (err instanceof TenantIsolationError) return null;
      return null;
    }
  }, [currentUser, id, dataVersion]);

  if (!currentUser) return null;

  if (!bundle) {
    return (
      <div className="py-12 text-center space-y-3">
        <h1 className="text-xl font-display font-bold">Tenant not found</h1>
        <Link to="/tenants" className="inline-flex px-4 py-2 text-sm font-medium rounded-lg brand-bg">
          Back to Tenants
        </Link>
      </div>
    );
  }

  const { tenant, leases, invoices, documents, preference, unitMap, buildingMap } = bundle;
  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const startEdit = () => {
    setFullName(tenant.fullName);
    setEmail(tenant.email);
    setPhone(tenant.phone);
    setNationalId(tenant.nationalId);
    setNationality(tenant.nationality);
    setEmergencyContactName(tenant.emergencyContactName);
    setEmergencyContactPhone(tenant.emergencyContactPhone);
    setNotes(tenant.notes);
    setEditing(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      peopleService.updateTenant(currentUser, tenant.id, {
        fullName,
        email,
        phone,
        nationalId,
        nationality,
        emergencyContactName,
        emergencyContactPhone,
        notes,
      });
      setEditing(false);
      bumpDataVersion();
      addToast({ title: 'Tenant profile updated', variant: 'success' });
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
      const { invitePath } = peopleService.sendTenantPortalInvite(currentUser, tenant.id);
      setGeneratedInvitePath(invitePath);
      bumpDataVersion();
      addToast({
        title: 'Tenant portal invite ready',
        description: `Share link with ${tenant.email} to activate portal access.`,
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
            to="/tenants"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Tenants Directory
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-display font-bold tracking-tight">{tenant.fullName}</h1>
            <PersonStatusBadge status={tenant.status} />
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {tenant.email} · {tenant.phone}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {can(currentUser, 'update', 'tenant') && !tenant.userId && (
            <button
              type="button"
              onClick={handleSendPortalInvite}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Mail className="w-4 h-4" />
              Send Portal Invite
            </button>
          )}
          {can(currentUser, 'update', 'tenant') && !editing && (
            <button
              type="button"
              onClick={startEdit}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg brand-bg"
            >
              <Pencil className="w-4 h-4" />
              Edit
            </button>
          )}
          {can(currentUser, 'update', 'tenant') && (
            <button
              type="button"
              onClick={() => setConfirmToggleOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {tenant.status === 'ACTIVE' ? (
                <>
                  <UserX className="w-4 h-4" />
                  Mark Former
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
              Tenant Portal Invite Link Generated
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
          <h2 className="text-base font-display font-semibold">Edit Tenant Details</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="ed-ten-name" className="block text-xs font-medium mb-1">
                Full Name *
              </label>
              <input
                id="ed-ten-name"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="ed-ten-email" className="block text-xs font-medium mb-1">
                Email *
              </label>
              <input
                id="ed-ten-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="ed-ten-phone" className="block text-xs font-medium mb-1">
                Phone *
              </label>
              <input
                id="ed-ten-phone"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="ed-ten-nid" className="block text-xs font-medium mb-1">
                National ID / Passport *
              </label>
              <input
                id="ed-ten-nid"
                required
                value={nationalId}
                onChange={(e) => setNationalId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="ed-ten-nat" className="block text-xs font-medium mb-1">
                Nationality *
              </label>
              <input
                id="ed-ten-nat"
                required
                value={nationality}
                onChange={(e) => setNationality(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="ed-ten-ec-name" className="block text-xs font-medium mb-1">
                Emergency Contact Name *
              </label>
              <input
                id="ed-ten-ec-name"
                required
                value={emergencyContactName}
                onChange={(e) => setEmergencyContactName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="ed-ten-ec-phone" className="block text-xs font-medium mb-1">
                Emergency Contact Phone *
              </label>
              <input
                id="ed-ten-ec-phone"
                required
                value={emergencyContactPhone}
                onChange={(e) => setEmergencyContactPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="ed-ten-notes" className="block text-xs font-medium mb-1">
                Notes
              </label>
              <textarea
                id="ed-ten-notes"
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
              <dt className="text-xs text-slate-500 dark:text-slate-400">National ID / License</dt>
              <dd className="text-sm font-mono font-semibold mt-0.5">{tenant.nationalId}</dd>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
              <dt className="text-xs text-slate-500 dark:text-slate-400">Nationality</dt>
              <dd className="text-sm font-semibold mt-0.5">{tenant.nationality}</dd>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
              <dt className="text-xs text-slate-500 dark:text-slate-400">Portal Access</dt>
              <dd className="text-sm font-semibold mt-0.5">
                {tenant.userId ? 'Linked & Active' : 'Not linked yet'}
              </dd>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
              <dt className="text-xs text-slate-500 dark:text-slate-400">Emergency Contact</dt>
              <dd className="text-sm font-semibold mt-0.5">{tenant.emergencyContactName}</dd>
              <dd className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {tenant.emergencyContactPhone}
              </dd>
            </div>
            <div className="sm:col-span-2 p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
              <dt className="text-xs text-slate-500 dark:text-slate-400">Notes</dt>
              <dd className="text-sm mt-0.5">{tenant.notes || 'No notes recorded.'}</dd>
            </div>
          </dl>
        </section>
      )}

      {/* Leases */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-display font-semibold">Current &amp; Past Leases</h2>
          {can(currentUser, 'create', 'lease') && tenant.status === 'ACTIVE' && (
            <Link
              to={`/leases/new?tenantId=${tenant.id}`}
              className="text-xs font-medium brand-text hover:underline"
            >
              + Draft New Lease
            </Link>
          )}
        </div>
        {leases.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">No leases on file.</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {leases.map((lease) => {
              const unit = unitMap.get(lease.unitId);
              const bld = unit ? buildingMap.get(unit.buildingId) : undefined;
              return (
                <li key={lease.id}>
                  <Link
                    to={`/leases/${lease.id}`}
                    className="py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 -mx-2 px-2 rounded-lg"
                  >
                    <div>
                      <p className="text-sm font-medium">
                        {bld?.name ?? 'Building'} · Unit {unit?.unitNumber ?? lease.unitId}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {lease.startDate} to {lease.endDate} ·{' '}
                        {formatMoney(lease.rentAmountMinor, currency, locale)} /{' '}
                        {lease.frequency.toLowerCase()}
                      </p>
                    </div>
                    <LeaseStatusBadge status={lease.status} />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Invoices Activity */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <h2 className="text-base font-display font-semibold">
          Scheduled Invoices ({invoices.length})
        </h2>
        {invoices.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">No invoices issued yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-4">Number</th>
                  <th className="py-2 pr-4">Type</th>
                  <th className="py-2 pr-4">Due Date</th>
                  <th className="py-2 pr-4">Amount</th>
                  <th className="py-2 pr-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {invoices.slice(0, 12).map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-2.5 pr-4 font-mono text-xs">
                      <Link to={`/leases/${inv.leaseId}`} className="brand-text hover:underline">
                        {inv.number}
                      </Link>
                    </td>
                    <td className="py-2.5 pr-4 text-xs">{inv.type}</td>
                    <td className="py-2.5 pr-4 text-xs tabular-nums">{inv.dueDate}</td>
                    <td className="py-2.5 pr-4 font-medium tabular-nums">
                      {formatMoney(inv.amountMinor, currency, locale)}
                    </td>
                    <td className="py-2.5 pr-4">
                      <InvoiceStatusBadge status={inv.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <DocumentManager
        entityType="TENANT"
        entityId={tenant.id}
        documents={documents}
        title="Tenant Identification & Documents"
      />

      <NotificationPreferencesPanel
        profileType="TENANT"
        profileId={tenant.id}
        initialPreference={preference}
      />

      <ConfirmDialog
        open={confirmToggleOpen}
        title={tenant.status === 'ACTIVE' ? 'Mark tenant as Former?' : 'Reactivate tenant?'}
        description={
          tenant.status === 'ACTIVE'
            ? 'Historical leases and invoices remain preserved. Tenants with active leases cannot be marked former.'
            : 'Tenant will be available for new lease agreements.'
        }
        confirmLabel={tenant.status === 'ACTIVE' ? 'Mark Former' : 'Reactivate'}
        destructive={tenant.status === 'ACTIVE'}
        onCancel={() => setConfirmToggleOpen(false)}
        onConfirm={() => {
          setConfirmToggleOpen(false);
          try {
            peopleService.toggleTenantStatus(currentUser, tenant.id);
            bumpDataVersion();
            addToast({ title: 'Tenant status updated', variant: 'success' });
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
