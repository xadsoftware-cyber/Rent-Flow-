import React, { useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Building2,
  KeyRound,
  Languages,
  Moon,
  RotateCcw,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ConfirmDialog } from '@/src/components/ConfirmDialog';
import { formatRoleLabel } from '@/src/components/StatusBadge';
import { useT } from '@/src/i18n/translations';
import { DEMO_ACCOUNTS } from '@/src/repositories/seedData';
import { getDefaultRouteForRole } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

export function LoginPage() {
  const { t } = useT();
  const login = useAppStore((s) => s.login);
  const resetDemoData = useAppStore((s) => s.resetDemoData);
  const sessionError = useAppStore((s) => s.sessionError);
  const clearSessionError = useAppStore((s) => s.clearSessionError);
  const themeMode = useAppStore((s) => s.themeMode);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const language = useAppStore((s) => s.language);
  const setLanguage = useAppStore((s) => s.setLanguage);
  const addToast = useAppStore((s) => s.addToast);

  const navigate = useNavigate();
  const location = useLocation();
  const fromPath = (location.state as { from?: string } | null)?.from;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const completeSignIn = (userEmail: string, userPassword: string) => {
    setError(null);
    clearSessionError();
    try {
      login(userEmail, userPassword);
      const user = useAppStore.getState().currentUser;
      const target = fromPath || (user ? getDefaultRouteForRole(user.role) : '/dashboard');
      navigate(target, { replace: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in.';
      setError(msg);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    completeSignIn(email, password);
  };

  const displayError = error || sessionError;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Minimal Header */}
      <header className="px-4 sm:px-8 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg brand-bg flex items-center justify-center font-display font-bold text-sm">
            RF
          </div>
          <span className="font-display font-bold text-lg tracking-tight">RentFlow</span>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setLanguage(language === 'ar' ? 'en' : 'ar')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Languages className="w-3.5 h-3.5" />
            <span>{language === 'ar' ? 'EN' : 'العربية'}</span>
          </button>
          <Link
            to="/docs"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap"
          >
            <BookOpen className="w-4 h-4" />
            {t('nav.docs', 'Documentation')}
          </Link>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={themeMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {themeMode === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Login Form Card */}
        <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8">
          <div className="space-y-1.5 mb-6">
            <h1 className="text-2xl font-display font-bold tracking-tight text-balance">
              {t('login.title', 'Sign in to RentFlow')}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {t('login.subtitle', 'Multi-tenant property operations for real estate agencies.')}
            </p>
          </div>

          {displayError && (
            <div
              role="alert"
              className="mb-5 p-3.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 flex items-start gap-2.5 text-sm text-red-800 dark:text-red-200"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
              <span>{displayError}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="login-email"
                className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5"
              >
                {t('login.emailLabel', 'Work email')}
              </label>
              <input
                id="login-email"
                type="email"
                dir="ltr"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@gulfprime.ae"
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 brand-ring"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="login-password"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  {t('login.passwordLabel', 'Password')}
                </label>
                <Link
                  to="/forgot-password"
                  className="text-xs font-medium brand-text hover:underline"
                >
                  {t('login.forgotPassword', 'Forgot password?')}
                </Link>
              </div>
              <input
                id="login-password"
                type="password"
                dir="ltr"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 brand-ring"
              />
            </div>

            <button
              type="submit"
              className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg brand-bg transition-colors"
            >
              {t('login.signIn', 'Sign in')}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{t('login.demoPassword', 'Demo password: Password123!')}</span>
            <button
              type="button"
              onClick={() => setConfirmResetOpen(true)}
              className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200 hover:underline"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {t('login.resetDemo', 'Reset demo data')}
            </button>
          </div>
        </section>

        {/* Demo Mode Panel */}
        <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div>
              <h2 className="text-lg font-display font-semibold flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 brand-text" />
                {t('login.demoTitle', 'Demo Accounts & Role Switcher')}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
                {t(
                  'login.demoSubtitle',
                  'One-click sign in to verify tenant isolation, manager building scoping, and role permissions.'
                )}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {DEMO_ACCOUNTS.map((acct) => (
              <button
                key={acct.email}
                type="button"
                onClick={() => completeSignIn(acct.email, acct.password)}
                className="text-start p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600 bg-slate-50/70 dark:bg-slate-950/60 hover:bg-slate-100/70 dark:hover:bg-slate-800/60 transition-colors group"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {acct.label}
                  </span>
                  <KeyRound className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-200 shrink-0" />
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                  <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="truncate">{acct.organizationName}</span>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0">{formatRoleLabel(acct.role)}</span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
                  {acct.scopeSummary}
                </p>
                <p className="mt-1.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                  <bdi dir="ltr">{acct.email}</bdi>
                </p>
              </button>
            ))}
          </div>
        </section>
      </main>

      <ConfirmDialog
        open={confirmResetOpen}
        title="Reset all demo data?"
        description="This restores Gulf Prime Realty, Skyline Estates, all 30 seeded units, tenants, owners, vendors, leases, invoice schedules, custom fields, and audit/event logs back to their initial state."
        confirmLabel="Reset demo data"
        destructive
        onCancel={() => setConfirmResetOpen(false)}
        onConfirm={() => {
          setConfirmResetOpen(false);
          resetDemoData();
          setError(null);
          addToast({
            title: 'Demo database reset',
            description: 'Seeded organizations and accounts are ready.',
            variant: 'success',
          });
        }}
      />
    </div>
  );
}
