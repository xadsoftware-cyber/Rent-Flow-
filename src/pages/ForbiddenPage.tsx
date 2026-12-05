import { ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatRoleLabel } from '@/src/components/StatusBadge';
import { getDefaultRouteForRole } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

export function ForbiddenPage({ reason }: { reason?: string }) {
  const currentUser = useAppStore((s) => s.currentUser);
  const homePath = currentUser ? getDefaultRouteForRole(currentUser.role) : '/login';

  return (
    <div className="py-12 flex items-center justify-center">
      <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 text-center space-y-4">
        <div className="w-12 h-12 mx-auto rounded-xl bg-red-50 dark:bg-red-950/60 text-red-600 dark:text-red-400 flex items-center justify-center">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <div>
          <p className="text-xs font-mono font-semibold text-red-600 dark:text-red-400">
            HTTP 403 · ACCESS DENIED
          </p>
          <h1 className="text-xl font-display font-bold mt-1">
            You do not have permission to view this page
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-2 leading-relaxed">
            {reason ||
              (currentUser
                ? `Your current role (${formatRoleLabel(currentUser.role)}) does not grant access to this resource.`
                : 'Please sign in with an authorized account.')}
          </p>
        </div>
        <div className="pt-2">
          <Link
            to={homePath}
            className="inline-flex items-center justify-center px-4 py-2 text-sm font-medium rounded-lg brand-bg"
          >
            Return to Home
          </Link>
        </div>
      </div>
    </div>
  );
}
