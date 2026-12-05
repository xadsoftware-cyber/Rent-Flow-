import React, { useMemo, useState } from 'react';
import { Building2, UserCheck } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { formatRoleLabel } from '@/src/components/StatusBadge';
import { authService } from '@/src/services/authService';
import { getDefaultRouteForRole } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

export function InviteAcceptPage() {
  const { token = '' } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const setSessionFromAuth = useAppStore((s) => s.setSessionFromAuth);
  const addToast = useAppStore((s) => s.addToast);

  const inviteInfo = useMemo(() => authService.getInviteContext(token), [token]);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    try {
      const { user, organization } = authService.acceptInvite(token, name, password, phone);
      setSessionFromAuth(user, organization);
      addToast({
        title: `Welcome to ${organization?.name ?? 'RentFlow'}`,
        description: `Signed in as ${formatRoleLabel(user.role)}.`,
        variant: 'success',
      });
      navigate(getDefaultRouteForRole(user.role), { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to accept invitation.');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 space-y-5">
        {!inviteInfo ? (
          <div className="space-y-3">
            <h1 className="text-xl font-display font-bold">Invitation not found</h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              This invitation link is invalid or has been removed.
            </p>
            <Link
              to="/login"
              className="inline-flex items-center px-4 py-2 text-sm font-medium rounded-lg brand-bg"
            >
              Go to Sign In
            </Link>
          </div>
        ) : inviteInfo.accepted ? (
          <div className="space-y-3">
            <h1 className="text-xl font-display font-bold">Invitation already accepted</h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              This invitation for {inviteInfo.email} has already been completed. Sign in with your
              password.
            </p>
            <Link
              to="/login"
              className="inline-flex items-center px-4 py-2 text-sm font-medium rounded-lg brand-bg"
            >
              Go to Sign In
            </Link>
          </div>
        ) : inviteInfo.expired ? (
          <div className="space-y-3">
            <h1 className="text-xl font-display font-bold">Invitation expired</h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Please ask your administrator at {inviteInfo.organizationName} to send a fresh invite.
            </p>
            <Link
              to="/login"
              className="inline-flex items-center px-4 py-2 text-sm font-medium rounded-lg brand-bg"
            >
              Go to Sign In
            </Link>
          </div>
        ) : (
          <>
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-sm font-medium brand-text">
                <UserCheck className="w-4 h-4" />
                <span>Team Invitation</span>
              </div>
              <h1 className="text-xl font-display font-bold">
                Join {inviteInfo.organizationName}
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1">
                  <Building2 className="w-3.5 h-3.5" />
                  {inviteInfo.email}
                </span>
                <span aria-hidden="true">·</span>
                <span>Role: {formatRoleLabel(inviteInfo.role)}</span>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-800 dark:text-red-200"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="invite-name"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5"
                >
                  Full name
                </label>
                <input
                  id="invite-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Enter your full name"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 brand-ring"
                />
              </div>

              <div>
                <label
                  htmlFor="invite-phone"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5"
                >
                  Phone number (optional)
                </label>
                <input
                  id="invite-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+971 50 000 0000"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 brand-ring"
                />
              </div>

              <div>
                <label
                  htmlFor="invite-password"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5"
                >
                  Create password (min 8 characters)
                </label>
                <input
                  id="invite-password"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 brand-ring"
                />
              </div>

              <div>
                <label
                  htmlFor="invite-confirm"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5"
                >
                  Confirm password
                </label>
                <input
                  id="invite-confirm"
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 brand-ring"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg brand-bg"
              >
                Activate Account &amp; Sign In
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
