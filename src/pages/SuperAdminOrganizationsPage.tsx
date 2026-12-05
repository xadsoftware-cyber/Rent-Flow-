import React, { useMemo, useState } from 'react';
import { Building2, Check, Copy, Plus, Search, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ConfirmDialog } from '@/src/components/ConfirmDialog';
import { OrganizationStatusBadge } from '@/src/components/StatusBadge';
import type { CurrencyCode, Organization, PlanType } from '@/src/domain/types';
import { CURRENCY_LIST } from '@/src/lib/money';
import { organizationService } from '@/src/services/organizationService';
import { useAppStore } from '@/src/store/useAppStore';

export function SuperAdminOrganizationsPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'SUSPENDED'>('ALL');
  const [createOpen, setCreateOpen] = useState(false);

  // Create form state
  const [orgName, setOrgName] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>('AED');
  const [plan, setPlan] = useState<PlanType>('STARTER');
  const [unitLimit, setUnitLimit] = useState('25');
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [createdInvitePath, setCreatedInvitePath] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Plan edit modal state
  const [editingOrg, setEditingOrg] = useState<Organization | null>(null);
  const [editPlan, setEditPlan] = useState<PlanType>('STARTER');
  const [editLimit, setEditLimit] = useState('25');

  // Suspend/Reactivate confirm state
  const [statusTarget, setStatusTarget] = useState<Organization | null>(null);

  const summaries = useMemo(() => {
    if (!currentUser) return [];
    return organizationService.listAllWithMetrics(currentUser);
  }, [currentUser, dataVersion]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return summaries.filter(({ organization }) => {
      if (statusFilter !== 'ALL' && organization.status !== statusFilter) {
        return false;
      }
      if (q && !organization.name.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [summaries, search, statusFilter]);

  if (!currentUser) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const result = organizationService.createOrganization(currentUser, {
        name: orgName,
        currency,
        plan,
        unitLimit: Number(unitLimit),
        adminName,
        adminEmail,
      });
      bumpDataVersion();
      setCreatedInvitePath(result.invitePath);
      setOrgName('');
      setAdminName('');
      setAdminEmail('');
      addToast({
        title: 'Organization provisioned',
        description: `${result.organization.name} created with an invite for ${result.adminUser.email}.`,
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Could not create organization',
        description: err instanceof Error ? err.message : 'Validation failed.',
        variant: 'error',
      });
    }
  };

  const handleSavePlan = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOrg) return;
    try {
      organizationService.updatePlanAndLimit(
        currentUser,
        editingOrg.id,
        editPlan,
        Number(editLimit)
      );
      bumpDataVersion();
      setEditingOrg(null);
      addToast({
        title: 'Plan & limit updated',
        description: `Updated ${editingOrg.name} to ${editPlan} (${editLimit} units).`,
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Invalid input.',
        variant: 'error',
      });
    }
  };

  const handleToggleStatus = () => {
    if (!statusTarget) return;
    try {
      if (statusTarget.status === 'ACTIVE') {
        organizationService.suspendOrganization(currentUser, statusTarget.id);
        addToast({
          title: 'Organization suspended',
          description: `All users in ${statusTarget.name} are now blocked from signing in.`,
          variant: 'warning',
        });
      } else {
        organizationService.reactivateOrganization(currentUser, statusTarget.id);
        addToast({
          title: 'Organization reactivated',
          description: `${statusTarget.name} users can sign in again.`,
          variant: 'success',
        });
      }
      bumpDataVersion();
      setStatusTarget(null);
    } catch (err) {
      addToast({
        title: 'Action failed',
        description: err instanceof Error ? err.message : 'Error updating status.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight">
            Platform Organizations
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            Provision tenant agencies, configure plans &amp; unit limits, or suspend access.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setCreatedInvitePath(null);
            setCreateOpen(true);
          }}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg brand-bg whitespace-nowrap self-start"
        >
          <Plus className="w-4 h-4" />
          New Organization
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search organizations..."
            aria-label="Search organizations"
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 brand-ring"
          />
        </div>

        <div className="inline-flex p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg self-start">
          {(['ALL', 'ACTIVE', 'SUSPENDED'] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setStatusFilter(status)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === status
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {status === 'ALL' ? 'All' : status === 'ACTIVE' ? 'Active' : 'Suspended'}
            </button>
          ))}
        </div>
      </div>

      {/* Organizations Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/40">
                <th className="py-3 px-4">Organization</th>
                <th className="py-3 px-4">Plan &amp; Quota</th>
                <th className="py-3 px-4 text-right">Buildings</th>
                <th className="py-3 px-4 text-right">Users</th>
                <th className="py-3 px-4">Currency</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {filtered.map(({ organization, buildingCount, activeUnitCount, userCount }) => (
                <tr
                  key={organization.id}
                  className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                >
                  <td className="py-3.5 px-4">
                    <div className="flex items-center gap-3">
                      <div
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-white text-xs font-bold shrink-0"
                        style={{ backgroundColor: organization.brandColor }}
                      >
                        <Building2 className="w-4 h-4" />
                      </div>
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-slate-100">
                          {organization.name}
                        </p>
                        <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                          {organization.id}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="py-3.5 px-4 tabular-nums">
                    <span className="font-medium">{organization.plan}</span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span className="text-slate-600 dark:text-slate-300">
                      {activeUnitCount} / {organization.unitLimit} units
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-right tabular-nums">{buildingCount}</td>
                  <td className="py-3.5 px-4 text-right tabular-nums">{userCount}</td>
                  <td className="py-3.5 px-4 font-mono text-xs">{organization.currency}</td>
                  <td className="py-3.5 px-4">
                    <OrganizationStatusBadge status={organization.status} />
                  </td>
                  <td className="py-3.5 px-4 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingOrg(organization);
                          setEditPlan(organization.plan);
                          setEditLimit(String(organization.unitLimit));
                        }}
                        className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        Plan &amp; Limit
                      </button>
                      <button
                        type="button"
                        onClick={() => setStatusTarget(organization)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md border whitespace-nowrap ${
                          organization.status === 'ACTIVE'
                            ? 'border-red-300 dark:border-red-900 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40'
                            : 'border-emerald-300 dark:border-emerald-900 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                        }`}
                      >
                        {organization.status === 'ACTIVE' ? 'Suspend' : 'Reactivate'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-slate-500">
                    No organizations match your filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Organization Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">Provision New Organization</h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createdInvitePath ? (
              <div className="space-y-4">
                <div className="p-4 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 space-y-2">
                  <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                    Organization created &amp; Agency Admin invited
                  </p>
                  <p className="text-xs text-emerald-800 dark:text-emerald-300">
                    Share or open this invitation link so the agency admin can set their password:
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <code className="flex-1 text-xs font-mono bg-white dark:bg-slate-950 border border-emerald-200 dark:border-emerald-800 px-2.5 py-1.5 rounded truncate">
                      {`${window.location.origin}${createdInvitePath}`}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(
                          `${window.location.origin}${createdInvitePath}`
                        );
                        setCopied(true);
                        setTimeout(() => setCopied(false), 2000);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <Link
                    to={createdInvitePath}
                    className="text-sm font-medium brand-text hover:underline"
                  >
                    Open invite link now
                  </Link>
                  <button
                    type="button"
                    onClick={() => setCreateOpen(false)}
                    className="px-4 py-2 text-sm font-medium rounded-lg brand-bg"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreate} className="space-y-4">
                <div>
                  <label
                    htmlFor="new-org-name"
                    className="block text-sm font-medium mb-1"
                  >
                    Agency / Organization Name
                  </label>
                  <input
                    id="new-org-name"
                    required
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    placeholder="Crescent Urban Properties"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 brand-ring"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="new-org-plan" className="block text-sm font-medium mb-1">
                      Plan
                    </label>
                    <select
                      id="new-org-plan"
                      value={plan}
                      onChange={(e) => {
                        const nextPlan = e.target.value as PlanType;
                        setPlan(nextPlan);
                        setUnitLimit(
                          nextPlan === 'STARTER' ? '25' : nextPlan === 'PRO' ? '150' : '1000'
                        );
                      }}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="STARTER">STARTER</option>
                      <option value="PRO">PRO</option>
                      <option value="ENTERPRISE">ENTERPRISE</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="new-org-limit" className="block text-sm font-medium mb-1">
                      Unit Limit
                    </label>
                    <input
                      id="new-org-limit"
                      type="number"
                      min={1}
                      required
                      value={unitLimit}
                      onChange={(e) => setUnitLimit(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                    />
                  </div>

                  <div>
                    <label htmlFor="new-org-currency" className="block text-sm font-medium mb-1">
                      Currency
                    </label>
                    <select
                      id="new-org-currency"
                      value={currency}
                      onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {CURRENCY_LIST.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.code}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    First Agency Administrator (Receives Invite Link)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="new-org-admin-name" className="block text-sm font-medium mb-1">
                        Admin Name
                      </label>
                      <input
                        id="new-org-admin-name"
                        required
                        value={adminName}
                        onChange={(e) => setAdminName(e.target.value)}
                        placeholder="Zayd Karim"
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label htmlFor="new-org-admin-email" className="block text-sm font-medium mb-1">
                        Admin Email
                      </label>
                      <input
                        id="new-org-admin-email"
                        type="email"
                        required
                        value={adminEmail}
                        onChange={(e) => setAdminEmail(e.target.value)}
                        placeholder="zayd@crescent.ae"
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setCreateOpen(false)}
                    className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 text-sm font-medium rounded-lg brand-bg"
                  >
                    Create &amp; Generate Invite
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Edit Plan & Unit Limit Modal */}
      {editingOrg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSavePlan}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">
                Update Plan · {editingOrg.name}
              </h2>
              <button
                type="button"
                onClick={() => setEditingOrg(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label htmlFor="edit-org-plan" className="block text-sm font-medium mb-1">
                Subscription Plan
              </label>
              <select
                id="edit-org-plan"
                value={editPlan}
                onChange={(e) => setEditPlan(e.target.value as PlanType)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="STARTER">STARTER</option>
                <option value="PRO">PRO</option>
                <option value="ENTERPRISE">ENTERPRISE</option>
              </select>
            </div>

            <div>
              <label htmlFor="edit-org-limit" className="block text-sm font-medium mb-1">
                Active Unit Limit
              </label>
              <input
                id="edit-org-limit"
                type="number"
                min={1}
                required
                value={editLimit}
                onChange={(e) => setEditLimit(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setEditingOrg(null)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-medium rounded-lg brand-bg">
                Save Plan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Suspend / Reactivate Confirmation */}
      <ConfirmDialog
        open={Boolean(statusTarget)}
        title={
          statusTarget?.status === 'ACTIVE'
            ? `Suspend ${statusTarget?.name}?`
            : `Reactivate ${statusTarget?.name}?`
        }
        description={
          statusTarget?.status === 'ACTIVE'
            ? 'All users belonging to this organization will be immediately blocked from logging in until reactivated.'
            : 'Users in this organization will regain access to their workspace.'
        }
        confirmLabel={statusTarget?.status === 'ACTIVE' ? 'Suspend Organization' : 'Reactivate'}
        destructive={statusTarget?.status === 'ACTIVE'}
        onCancel={() => setStatusTarget(null)}
        onConfirm={handleToggleStatus}
      />
    </div>
  );
}
