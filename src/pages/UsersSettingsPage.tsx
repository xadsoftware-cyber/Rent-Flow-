import React, { useMemo, useState } from 'react';
import { Check, Copy, MailPlus, Pencil, UserPlus, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ConfirmDialog } from '@/src/components/ConfirmDialog';
import { UserStatusBadge, formatRoleLabel } from '@/src/components/StatusBadge';
import type { Role, User } from '@/src/domain/types';
import { buildingService } from '@/src/services/buildingService';
import { userService } from '@/src/services/userService';
import { useAppStore } from '@/src/store/useAppStore';

const ASSIGNABLE_ROLES: Exclude<Role, 'SUPER_ADMIN'>[] = [
  'AGENCY_ADMIN',
  'BUILDING_MANAGER',
  'OWNER',
  'TENANT',
  'VENDOR',
];

export function UsersSettingsPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  // Invite modal state
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<Exclude<Role, 'SUPER_ADMIN'>>('BUILDING_MANAGER');
  const [inviteBuildings, setInviteBuildings] = useState<string[]>([]);
  const [generatedInvitePath, setGeneratedInvitePath] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Edit user modal
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [editRole, setEditRole] = useState<Exclude<Role, 'SUPER_ADMIN'>>('BUILDING_MANAGER');
  const [editBuildings, setEditBuildings] = useState<string[]>([]);

  // Disable/Reactivate confirm
  const [statusTarget, setStatusTarget] = useState<User | null>(null);

  const users = useMemo(() => {
    if (!currentUser) return [];
    return userService.listUsers(currentUser);
  }, [currentUser, dataVersion]);

  const invites = useMemo(() => {
    if (!currentUser) return [];
    return userService.listInvites(currentUser).filter((i) => !i.acceptedAt);
  }, [currentUser, dataVersion]);

  const buildings = useMemo(() => {
    if (!currentUser) return [];
    return buildingService.listBuildings(currentUser, false);
  }, [currentUser, dataVersion]);

  const buildingMap = useMemo(() => new Map(buildings.map((b) => [b.id, b.name])), [buildings]);

  if (!currentUser) return null;

  const handleInviteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const result = userService.inviteUser(currentUser, {
        email: inviteEmail,
        name: inviteName,
        role: inviteRole,
        assignedBuildingIds: inviteBuildings,
      });
      bumpDataVersion();
      setGeneratedInvitePath(result.invitePath);
      setInviteEmail('');
      setInviteName('');
      setInviteBuildings([]);
      addToast({
        title: 'Invitation created',
        description: `Invite link generated for ${result.user.email}.`,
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

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    try {
      userService.updateUser(currentUser, editingUser.id, {
        role: editRole,
        assignedBuildingIds: editBuildings,
      });
      bumpDataVersion();
      setEditingUser(null);
      addToast({ title: 'User permissions updated', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Could not update user.',
        variant: 'error',
      });
    }
  };

  const handleToggleUserStatus = () => {
    if (!statusTarget) return;
    try {
      const nextStatus = statusTarget.status === 'DISABLED' ? 'ACTIVE' : 'DISABLED';
      userService.updateUser(currentUser, statusTarget.id, { status: nextStatus });
      bumpDataVersion();
      addToast({
        title: nextStatus === 'DISABLED' ? 'User disabled' : 'User reactivated',
        description: statusTarget.email,
        variant: 'info',
      });
      setStatusTarget(null);
    } catch (err) {
      setStatusTarget(null);
      addToast({
        title: 'Action failed',
        description: err instanceof Error ? err.message : 'Error.',
        variant: 'error',
      });
    }
  };

  const copyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight">Team &amp; Users</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            Invite team members, assign roles, and scope building managers to specific properties.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setGeneratedInvitePath(null);
            setInviteOpen(true);
          }}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg brand-bg whitespace-nowrap self-start"
        >
          <UserPlus className="w-4 h-4" />
          Invite User
        </button>
      </div>

      {/* Users Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/40">
                <th className="py-3 px-4">Member</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Building Scope</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-4">
                    <p className="font-semibold">{u.name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{u.email}</p>
                  </td>
                  <td className="py-3 px-4 font-medium">{formatRoleLabel(u.role)}</td>
                  <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                    {u.role === 'BUILDING_MANAGER'
                      ? u.assignedBuildingIds.length > 0
                        ? u.assignedBuildingIds
                            .map((id) => buildingMap.get(id) ?? id)
                            .join(', ')
                        : 'No buildings assigned'
                      : u.role === 'AGENCY_ADMIN'
                        ? 'All buildings'
                        : 'Portal role'}
                  </td>
                  <td className="py-3 px-4">
                    <UserStatusBadge status={u.status} />
                  </td>
                  <td className="py-3 px-4 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingUser(u);
                          setEditRole(
                            u.role === 'SUPER_ADMIN' ? 'AGENCY_ADMIN' : u.role
                          );
                          setEditBuildings(u.assignedBuildingIds);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Pencil className="w-3 h-3" />
                        Edit
                      </button>
                      {u.id !== currentUser.id && u.status !== 'INVITED' && (
                        <button
                          type="button"
                          onClick={() => setStatusTarget(u)}
                          className={`px-2.5 py-1 text-xs font-medium rounded border ${
                            u.status === 'DISABLED'
                              ? 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400'
                              : 'border-red-300 dark:border-red-800 text-red-700 dark:text-red-400'
                          }`}
                        >
                          {u.status === 'DISABLED' ? 'Reactivate' : 'Disable'}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pending Invites */}
      {invites.length > 0 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-base font-display font-semibold flex items-center gap-2">
            <MailPlus className="w-4 h-4 brand-text" />
            Pending Invitations ({invites.length})
          </h2>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {invites.map((inv) => {
              const path = `/invite/${inv.token}`;
              const fullUrl = `${window.location.origin}${path}`;
              return (
                <div
                  key={inv.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-sm font-medium">{inv.email}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Role: {formatRoleLabel(inv.role)} · Expires{' '}
                      {new Date(inv.expiresAt).toLocaleDateString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => copyText(inv.id, fullUrl)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-300 dark:border-slate-700"
                    >
                      {copiedId === inv.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedId === inv.id ? 'Copied' : 'Copy Link'}
                    </button>
                    <Link
                      to={path}
                      className="px-3 py-1.5 text-xs font-medium rounded brand-bg"
                    >
                      Open Invite
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Invite User Modal */}
      {inviteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">Invite Team Member</h2>
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {generatedInvitePath ? (
              <div className="space-y-4">
                <div className="p-4 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 space-y-2">
                  <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                    Invite link ready
                  </p>
                  <p className="text-xs text-emerald-800 dark:text-emerald-300">
                    Open or copy this link so the invitee can set their password and join your
                    organization:
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <code className="flex-1 text-xs font-mono bg-white dark:bg-slate-950 border border-emerald-200 dark:border-emerald-800 px-2.5 py-1.5 rounded truncate">
                      {`${window.location.origin}${generatedInvitePath}`}
                    </code>
                    <button
                      type="button"
                      onClick={() =>
                        copyText('modal_inv', `${window.location.origin}${generatedInvitePath}`)
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      {copiedId === 'modal_inv' ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedId === 'modal_inv' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <Link
                    to={generatedInvitePath}
                    className="text-sm font-medium brand-text hover:underline"
                  >
                    Open invite link now
                  </Link>
                  <button
                    type="button"
                    onClick={() => setInviteOpen(false)}
                    className="px-4 py-2 text-sm font-medium rounded-lg brand-bg"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleInviteSubmit} className="space-y-4">
                <div>
                  <label htmlFor="inv-email" className="block text-sm font-medium mb-1">
                    Email Address *
                  </label>
                  <input
                    id="inv-email"
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="colleague@agency.ae"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <div>
                  <label htmlFor="inv-name" className="block text-sm font-medium mb-1">
                    Full Name (optional)
                  </label>
                  <input
                    id="inv-name"
                    value={inviteName}
                    onChange={(e) => setInviteName(e.target.value)}
                    placeholder="Sanaullah Khan"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <div>
                  <label htmlFor="inv-role" className="block text-sm font-medium mb-1">
                    Role *
                  </label>
                  <select
                    id="inv-role"
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as Exclude<Role, 'SUPER_ADMIN'>)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {ASSIGNABLE_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {formatRoleLabel(r)}
                      </option>
                    ))}
                  </select>
                </div>

                {inviteRole === 'BUILDING_MANAGER' && (
                  <div>
                    <p className="text-sm font-medium mb-2">Assign Buildings</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto">
                      {buildings.map((b) => (
                        <label
                          key={b.id}
                          className="flex items-center gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-sm cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={inviteBuildings.includes(b.id)}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setInviteBuildings((prev) => [...prev, b.id]);
                              } else {
                                setInviteBuildings((prev) => prev.filter((id) => id !== b.id));
                              }
                            }}
                            className="h-4 w-4 accent-[var(--brand-primary)]"
                          />
                          <span className="truncate">{b.name}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setInviteOpen(false)}
                    className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
                  >
                    Cancel
                  </button>
                  <button type="submit" className="px-4 py-2 text-sm font-medium rounded-lg brand-bg">
                    Generate Invite Link
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Edit User Modal */}
      {editingUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">Edit {editingUser.name}</h2>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label htmlFor="edit-usr-role" className="block text-sm font-medium mb-1">
                Role
              </label>
              <select
                id="edit-usr-role"
                value={editRole}
                disabled={editingUser.id === currentUser.id}
                onChange={(e) => setEditRole(e.target.value as Exclude<Role, 'SUPER_ADMIN'>)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-50"
              >
                {ASSIGNABLE_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {formatRoleLabel(r)}
                  </option>
                ))}
              </select>
            </div>

            {editRole === 'BUILDING_MANAGER' && (
              <div>
                <p className="text-sm font-medium mb-2">Assigned Buildings</p>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {buildings.map((b) => (
                    <label
                      key={b.id}
                      className="flex items-center gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-sm cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={editBuildings.includes(b.id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setEditBuildings((prev) => [...prev, b.id]);
                          } else {
                            setEditBuildings((prev) => prev.filter((id) => id !== b.id));
                          }
                        }}
                        className="h-4 w-4 accent-[var(--brand-primary)]"
                      />
                      <span>{b.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-medium rounded-lg brand-bg">
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(statusTarget)}
        title={
          statusTarget?.status === 'DISABLED'
            ? `Reactivate ${statusTarget?.name}?`
            : `Disable ${statusTarget?.name}?`
        }
        description={
          statusTarget?.status === 'DISABLED'
            ? 'This user will regain access to the organization workspace.'
            : 'This user will no longer be able to sign in until reactivated.'
        }
        confirmLabel={statusTarget?.status === 'DISABLED' ? 'Reactivate' : 'Disable Account'}
        destructive={statusTarget?.status !== 'DISABLED'}
        onCancel={() => setStatusTarget(null)}
        onConfirm={handleToggleUserStatus}
      />
    </div>
  );
}
