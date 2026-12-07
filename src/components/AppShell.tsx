import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Banknote,
  BarChart3,
  Bell,
  BookMarked,
  BookOpen,
  Bot,
  Briefcase,
  Building2,
  CalendarCheck2,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Database,
  DoorClosed,
  Download,
  FileClock,
  FileSpreadsheet,
  FileText,
  Globe,
  Hammer,
  Languages,
  LayoutDashboard,
  Lightbulb,
  LogOut,
  MailCheck,
  Menu,
  Moon,
  Percent,
  Receipt,
  Repeat,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  UserCheck,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useT } from '@/src/i18n/translations';
import { aiService } from '@/src/services/aiService';
import { notificationService } from '@/src/services/notificationService';
import { can, getDefaultRouteForRole } from '@/src/services/permissionService';
import { searchService } from '@/src/services/searchService';
import { useAppStore } from '@/src/store/useAppStore';
import { formatRoleLabel } from './StatusBadge';

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  visible: boolean;
}

function buildBreadcrumbs(
  pathname: string,
  t: (key: string, fallback?: string) => string
): Array<{ label: string; to?: string }> {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length === 0) {
    return [{ label: t('shell.home', 'Home') }];
  }

  const labelMap: Record<string, string> = {
    dashboard: t('nav.dashboard', 'Dashboard'),
    buildings: t('nav.buildings', 'Buildings'),
    units: t('nav.units', 'Units'),
    tenants: t('nav.tenants', 'Tenants'),
    owners: t('nav.owners', 'Owners'),
    vendors: t('nav.vendors', 'Vendors'),
    leases: t('nav.leases', 'Leases'),
    extract: t('nav.leaseExtraction', 'Lease Extractor'),
    new: 'New',
    bulk: 'Bulk Add Units',
    settings: 'Settings',
    organization: t('nav.orgSettings', 'Organization'),
    users: t('nav.users', 'Team & Users'),
    'custom-fields': t('nav.customFields', 'Custom Fields'),
    billing: 'Billing',
    ai: t('nav.aiSettings', 'AI Settings'),
    collections: t('nav.collections', 'Collections'),
    insights: t('nav.insights', 'Insights'),
    invoices: t('nav.invoices', 'Invoices'),
    payments: t('nav.payments', 'Payments'),
    cheques: t('nav.cheques', 'Cheques'),
    accounting: 'Accounting',
    ledger: t('nav.ledger', 'General Ledger'),
    'trial-balance': t('nav.trialBalance', 'Trial Balance'),
    'maintenance-costs': t('nav.maintenanceCosts', 'Maint. Costs'),
    statements: t('nav.statements', 'Owner Statements'),
    payouts: t('nav.payouts', 'Owner Payouts'),
    batch: 'Batch Payout',
    periods: t('nav.periods', 'Periods'),
    integrity: t('nav.integrity', 'Integrity Checks'),
    export: t('nav.accountingExport', 'Accounting Export'),
    reports: t('nav.reports', 'Reports'),
    'data-export': t('nav.dataExport', 'Data Backup'),
    maintenance: t('nav.maintenance', 'Maintenance'),
    recurring: t('nav.recurringMaintenance', 'Preventive Maint.'),
    'report-issue': t('nav.reportIssue', 'Report Issue'),
    requests: 'Request Details',
    'payment-result': 'Payment Result',
    audit: t('nav.auditLog', 'Audit Log'),
    events: t('nav.eventLog', 'Event Log'),
    scheduler: t('nav.scheduler', 'Scheduler'),
    admin: 'Platform Admin',
    organizations: t('nav.organizations', 'Organizations'),
    portal: t('nav.portal', 'Portal'),
    docs: t('nav.docs', 'Documentation'),
  };

  return parts.map((part, idx) => {
    const path = `/${parts.slice(0, idx + 1).join('/')}`;
    const isLast = idx === parts.length - 1;
    const isId = part.includes('_') && !labelMap[part];
    const label = isId ? t('shell.details', 'Details') : labelMap[part] ?? part;
    return isLast ? { label } : { label, to: path };
  });
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { t } = useT();
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const themeMode = useAppStore((s) => s.themeMode);
  const language = useAppStore((s) => s.language);
  const useArabicIndicDigits = useAppStore((s) => s.useArabicIndicDigits);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const setLanguage = useAppStore((s) => s.setLanguage);
  const setArabicIndicDigits = useAppStore((s) => s.setArabicIndicDigits);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const logout = useAppStore((s) => s.logout);

  const location = useLocation();
  const navigate = useNavigate();

  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const notificationContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMobileMenuOpen(false);
    setSearchOpen(false);
    setNotificationsOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node)
      ) {
        setSearchOpen(false);
      }
      if (
        notificationContainerRef.current &&
        !notificationContainerRef.current.contains(e.target as Node)
      ) {
        setNotificationsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const notifications = useMemo(() => {
    if (!currentUser || currentUser.role === 'SUPER_ADMIN') return [];
    return notificationService.listForUser(currentUser);
  }, [currentUser, dataVersion]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const navItems: NavItem[] = useMemo(() => {
    if (!currentUser) return [];
    return [
      {
        to: '/admin/organizations',
        label: t('nav.organizations', 'Organizations'),
        icon: Globe,
        visible: can(currentUser, 'view', 'platform_organizations'),
      },
      {
        to: '/dashboard',
        label: t('nav.dashboard', 'Dashboard'),
        icon: LayoutDashboard,
        visible: can(currentUser, 'view', 'dashboard'),
      },
      {
        to: '/buildings',
        label: t('nav.buildings', 'Buildings'),
        icon: Building2,
        visible: can(currentUser, 'view', 'building'),
      },
      {
        to: '/units',
        label: t('nav.units', 'Units'),
        icon: DoorClosed,
        visible: can(currentUser, 'view', 'unit'),
      },
      {
        to: '/leases',
        label: t('nav.leases', 'Leases'),
        icon: FileText,
        visible: can(currentUser, 'view', 'lease'),
      },
      {
        to: '/maintenance',
        label: t('nav.maintenance', 'Maintenance'),
        icon: Wrench,
        visible: can(currentUser, 'view', 'maintenance_ticket'),
      },
      {
        to: '/maintenance/recurring',
        label: t('nav.recurringMaintenance', 'Preventive Maint.'),
        icon: Repeat,
        visible: can(currentUser, 'view', 'recurring_task'),
      },
      {
        to: '/billing/invoices',
        label: t('nav.invoices', 'Invoices'),
        icon: Receipt,
        visible: can(currentUser, 'view', 'invoice'),
      },
      {
        to: '/billing/payments',
        label: t('nav.payments', 'Payments'),
        icon: CreditCard,
        visible: can(currentUser, 'view', 'payment'),
      },
      {
        to: '/billing/cheques',
        label: t('nav.cheques', 'Cheques'),
        icon: Banknote,
        visible: can(currentUser, 'view', 'cheque'),
      },
      {
        to: '/collections',
        label: t('nav.collections', 'Collections'),
        icon: MailCheck,
        visible: can(currentUser, 'view', 'collection_agent'),
      },
      {
        to: '/insights',
        label: t('nav.insights', 'Insights'),
        icon: Lightbulb,
        visible: can(currentUser, 'view', 'insight'),
      },
      {
        to: '/accounting/ledger',
        label: t('nav.ledger', 'General Ledger'),
        icon: BookMarked,
        visible: can(currentUser, 'view', 'ledger'),
      },
      {
        to: '/accounting/trial-balance',
        label: t('nav.trialBalance', 'Trial Balance'),
        icon: Scale,
        visible: can(currentUser, 'view', 'ledger'),
      },
      {
        to: '/accounting/maintenance-costs',
        label: t('nav.maintenanceCosts', 'Maint. Costs'),
        icon: Hammer,
        visible: can(currentUser, 'view', 'maintenance_report'),
      },
      {
        to: '/statements',
        label: t('nav.statements', 'Owner Statements'),
        icon: FileSpreadsheet,
        visible: can(currentUser, 'view', 'statement'),
      },
      {
        to: '/payouts',
        label: t('nav.payouts', 'Owner Payouts'),
        icon: Banknote,
        visible: can(currentUser, 'view', 'payout'),
      },
      {
        to: '/reports',
        label: t('nav.reports', 'Reports'),
        icon: BarChart3,
        visible: can(currentUser, 'view', 'report'),
      },
      {
        to: '/accounting/periods',
        label: t('nav.periods', 'Periods'),
        icon: CalendarCheck2,
        visible: can(currentUser, 'view', 'accounting_period'),
      },
      {
        to: '/accounting/integrity',
        label: t('nav.integrity', 'Integrity Checks'),
        icon: ShieldCheck,
        visible: can(currentUser, 'view', 'integrity_check'),
      },
      {
        to: '/accounting/export',
        label: t('nav.accountingExport', 'Accounting Export'),
        icon: Download,
        visible: can(currentUser, 'view', 'accounting_export'),
      },
      {
        to: '/tenants',
        label: t('nav.tenants', 'Tenants'),
        icon: UserCheck,
        visible: can(currentUser, 'view', 'tenant'),
      },
      {
        to: '/owners',
        label: t('nav.owners', 'Owners'),
        icon: Briefcase,
        visible: can(currentUser, 'view', 'owner'),
      },
      {
        to: '/vendors',
        label: t('nav.vendors', 'Vendors'),
        icon: Hammer,
        visible: can(currentUser, 'view', 'vendor'),
      },
      {
        to: '/portal',
        label: t('nav.portal', 'Portal'),
        icon: LayoutDashboard,
        visible: can(currentUser, 'view', 'portal'),
      },
      {
        to: '/portal/report-issue',
        label: t('nav.reportIssue', 'Report Issue'),
        icon: Wrench,
        visible: currentUser.role === 'TENANT',
      },
      {
        to: '/settings/organization',
        label: t('nav.orgSettings', 'Organization'),
        icon: Settings,
        visible: can(currentUser, 'manage_settings', 'organization'),
      },
      {
        to: '/settings/billing',
        label: t('nav.billingSettings', 'Billing Rules'),
        icon: Percent,
        visible: can(currentUser, 'update', 'billing_settings'),
      },
      {
        to: '/settings/ai',
        label: t('nav.aiSettings', 'AI Settings'),
        icon: Bot,
        visible: can(currentUser, 'view', 'ai_settings'),
      },
      {
        to: '/settings/users',
        label: t('nav.users', 'Team & Users'),
        icon: Users,
        visible: can(currentUser, 'view', 'user'),
      },
      {
        to: '/settings/custom-fields',
        label: t('nav.customFields', 'Custom Fields'),
        icon: SlidersHorizontal,
        visible: can(currentUser, 'view', 'custom_field'),
      },
      {
        to: '/settings/data-export',
        label: t('nav.dataExport', 'Data Backup'),
        icon: Database,
        visible: can(currentUser, 'export', 'data_export'),
      },
      {
        to: '/settings/audit',
        label: t('nav.auditLog', 'Audit Log'),
        icon: FileClock,
        visible: can(currentUser, 'view', 'audit_log'),
      },
      {
        to: '/settings/events',
        label: t('nav.eventLog', 'Event Log'),
        icon: Activity,
        visible: can(currentUser, 'view', 'event_log'),
      },
      {
        to: '/settings/scheduler',
        label: t('nav.scheduler', 'Scheduler'),
        icon: Clock,
        visible: can(currentUser, 'view', 'scheduler'),
      },
      {
        to: '/docs',
        label: t('nav.docs', 'Docs'),
        icon: BookOpen,
        visible: true,
      },
    ].filter((item) => item.visible);
  }, [currentUser, language]);

  const searchResults = useMemo(() => {
    if (!currentUser || !searchQuery.trim()) {
      return { buildings: [], units: [] };
    }
    return searchService.search(currentUser, searchQuery);
  }, [currentUser, searchQuery, dataVersion]);

  const breadcrumbs = useMemo(() => buildBreadcrumbs(location.pathname, t), [location.pathname, language]);
  const showGlobalSearch = Boolean(currentUser && can(currentUser, 'view', 'building'));

  const aiStatusPill = useMemo(() => {
    if (!currentUser || (currentUser.role !== 'AGENCY_ADMIN' && currentUser.role !== 'SUPER_ADMIN')) {
      return null;
    }
    const aiSettings = currentUser.role === 'SUPER_ADMIN' ? null : aiService.getOrgSettings(currentUser);
    const health = aiService.getCachedHealth();
    if (aiSettings && (aiSettings.killSwitch || !aiSettings.enabled)) {
      return { label: t('ai.statusDisabled', 'AI: Disabled'), tone: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300' };
    }
    if (health.configured && health.reachable) {
      return { label: t('ai.statusLive', 'AI: Gemini Live'), tone: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' };
    }
    return { label: t('ai.statusRules', 'AI: Rules Fallback'), tone: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200' };
  }, [currentUser, dataVersion, language]);

  const mobilePrimaryTabs = navItems.slice(0, 4);
  const homePath = currentUser ? getDefaultRouteForRole(currentUser.role) : '/login';

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside
        className={`no-print hidden lg:flex flex-col shrink-0 border-e border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 transition-all duration-200 ${
          sidebarCollapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
          <Link
            to={homePath}
            className="flex items-center gap-2.5 min-w-0 focus-visible:outline-none brand-ring rounded-md"
          >
            {currentOrganization?.logo ? (
              <img
                src={currentOrganization.logo}
                alt={currentOrganization.name}
                className="w-8 h-8 rounded-lg object-cover shrink-0 border border-slate-200 dark:border-slate-700"
              />
            ) : (
              <div className="w-8 h-8 rounded-lg brand-bg flex items-center justify-center font-display font-bold text-sm shrink-0">
                RF
              </div>
            )}
            {!sidebarCollapsed && (
              <span className="font-display font-bold text-base tracking-tight truncate">
                {currentOrganization?.name || 'RentFlow'}
              </span>
            )}
          </Link>
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {sidebarCollapsed ? (
              <ChevronRight className="w-4 h-4 rtl:rotate-180" />
            ) : (
              <ChevronLeft className="w-4 h-4 rtl:rotate-180" />
            )}
          </button>
        </div>

        <nav aria-label="Primary navigation" className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              location.pathname === item.to ||
              (item.to !== '/dashboard' &&
                item.to !== '/docs' &&
                location.pathname.startsWith(`${item.to}/`));

            return (
              <Link
                key={item.to}
                to={item.to}
                title={sidebarCollapsed ? item.label : undefined}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'brand-soft-bg brand-text'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
              </Link>
            );
          })}
        </nav>

        {currentUser && (
          <div className="p-3 border-t border-slate-200 dark:border-slate-800">
            {!sidebarCollapsed && (
              <div className="px-2 pb-2.5">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                  {currentUser.name}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {formatRoleLabel(currentUser.role)}
                </p>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                logout();
                navigate('/login');
              }}
              className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-red-600 dark:hover:text-red-400 transition-colors"
            >
              <LogOut className="w-4 h-4 shrink-0 rtl:rotate-180" />
              {!sidebarCollapsed && <span>{t('shell.signOut', 'Sign out')}</span>}
            </button>
          </div>
        )}
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 pb-16 lg:pb-0">
        {/* Top Header */}
        <header className="no-print h-16 px-4 lg:px-6 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ms-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-5 h-5" />
            </button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm min-w-0">
              {breadcrumbs.map((crumb, idx) => (
                <div key={`${crumb.label}-${idx}`} className="flex items-center gap-1.5 min-w-0">
                  {idx > 0 && (
                    <span className="text-slate-400 dark:text-slate-600" aria-hidden="true">
                      /
                    </span>
                  )}
                  {crumb.to ? (
                    <Link
                      to={crumb.to}
                      className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 truncate"
                    >
                      {crumb.label}
                    </Link>
                  ) : (
                    <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {crumb.label}
                    </span>
                  )}
                </div>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {aiStatusPill && (
              <Link
                to="/settings/ai"
                className={`hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold ${aiStatusPill.tone}`}
                title={t('nav.aiSettings', 'AI Settings')}
              >
                <Bot className="w-3.5 h-3.5" />
                {aiStatusPill.label}
              </Link>
            )}

            {showGlobalSearch && (
              <div ref={searchContainerRef} className="relative hidden sm:block w-52 md:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onFocus={() => setSearchOpen(true)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchOpen(true);
                  }}
                  placeholder={t('shell.searchPlaceholder', 'Search buildings & units...')}
                  aria-label="Global search for buildings and units"
                  className="w-full ps-9 pe-3 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 brand-ring"
                />

                {searchOpen && searchQuery.trim().length > 0 && (
                  <div className="absolute end-0 mt-2 w-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden z-40">
                    {searchResults.buildings.length === 0 &&
                    searchResults.units.length === 0 ? (
                      <div className="p-4 text-sm text-slate-500 dark:text-slate-400">
                        {t('shell.noSearchResults', 'No buildings or units match')} &ldquo;{searchQuery}&rdquo;.
                      </div>
                    ) : (
                      <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                        {searchResults.buildings.length > 0 && (
                          <div className="p-2">
                            <p className="px-2 py-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                              {t('shell.buildings', 'Buildings')}
                            </p>
                            {searchResults.buildings.map((b) => (
                              <button
                                key={b.id}
                                type="button"
                                onClick={() => {
                                  setSearchOpen(false);
                                  setSearchQuery('');
                                  navigate(`/buildings/${b.id}`);
                                }}
                                className="w-full text-start px-2.5 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-2"
                              >
                                <span className="text-sm font-medium truncate">{b.name}</span>
                                <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0">
                                  {b.city}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                        {searchResults.units.length > 0 && (
                          <div className="p-2">
                            <p className="px-2 py-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                              {t('shell.units', 'Units')}
                            </p>
                            {searchResults.units.map(({ unit, buildingName }) => (
                              <button
                                key={unit.id}
                                type="button"
                                onClick={() => {
                                  setSearchOpen(false);
                                  setSearchQuery('');
                                  navigate(`/units/${unit.id}`);
                                }}
                                className="w-full text-start px-2.5 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-2"
                              >
                                <span className="text-sm font-medium truncate">
                                  Unit <bdi dir="ltr">{unit.unitNumber}</bdi>
                                </span>
                                <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                  {buildingName}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setLanguage(language === 'ar' ? 'en' : 'ar')}
              aria-label={language === 'ar' ? 'Switch to English' : 'التبديل إلى العربية'}
              title={language === 'ar' ? 'Switch to English' : 'التبديل إلى العربية'}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Languages className="w-3.5 h-3.5" />
              <span>{language === 'ar' ? 'EN' : 'العربية'}</span>
            </button>

            {language === 'ar' && (
              <button
                type="button"
                onClick={() => setArabicIndicDigits(!useArabicIndicDigits)}
                aria-label={t('shell.arabicDigits', 'Arabic-Indic numerals')}
                title={t('shell.arabicDigits', 'Arabic-Indic numerals')}
                className={`px-2 py-1.5 rounded-lg border text-xs font-semibold ${
                  useArabicIndicDigits
                    ? 'brand-soft-bg brand-text brand-border'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                ١٢٣
              </button>
            )}

            {currentUser && currentUser.role !== 'SUPER_ADMIN' && (
              <div ref={notificationContainerRef} className="relative">
                <button
                  type="button"
                  onClick={() => setNotificationsOpen((prev) => !prev)}
                  aria-label={t('shell.notifications', 'Notifications')}
                  aria-expanded={notificationsOpen}
                  className="relative p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Bell className="w-4 h-4" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -end-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </button>

                {notificationsOpen && (
                  <div className="absolute end-0 mt-2 w-80 sm:w-96 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden z-40">
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-display font-semibold">
                          {t('shell.notifications', 'Notifications')}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {unreadCount} {t('shell.unread', 'unread')}
                        </p>
                      </div>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            notificationService.markAllRead(currentUser);
                            bumpDataVersion();
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium brand-text hover:underline"
                        >
                          <CheckCheck className="w-3.5 h-3.5" />
                          {t('shell.markAllRead', 'Mark all read')}
                        </button>
                      )}
                    </div>

                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                        {t('shell.caughtUp', 'You are all caught up.')}
                      </div>
                    ) : (
                      <ul className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                        {notifications.slice(0, 12).map((ntf) => (
                          <li key={ntf.id}>
                            <button
                              type="button"
                              onClick={() => {
                                if (!ntf.read) {
                                  notificationService.markRead(currentUser, ntf.id);
                                  bumpDataVersion();
                                }
                                setNotificationsOpen(false);
                                navigate(ntf.link);
                              }}
                              className={`w-full text-start px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors flex items-start gap-2.5 ${
                                !ntf.read ? 'bg-slate-50/80 dark:bg-slate-800/40' : ''
                              }`}
                            >
                              <span
                                className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                                  !ntf.read ? 'brand-bg' : 'bg-transparent'
                                }`}
                              />
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                                  {ntf.title}
                                </p>
                                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-2">
                                  {ntf.body}
                                </p>
                                <p className="text-[11px] text-slate-400 mt-1 tabular-nums">
                                  <bdi dir="ltr">{new Date(ntf.createdAt).toLocaleString()}</bdi>
                                </p>
                              </div>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={themeMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {themeMode === 'dark' ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>
          </div>
        </header>

        {/* Page Viewport */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1400px] w-full mx-auto">{children}</main>
      </div>

      {/* Mobile Bottom Tab Bar */}
      <nav
        aria-label="Mobile quick navigation"
        className="no-print lg:hidden fixed bottom-0 inset-x-0 z-30 h-14 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-around px-2"
      >
        {mobilePrimaryTabs.map((item) => {
          const Icon = item.icon;
          const active =
            location.pathname === item.to ||
            (item.to !== '/dashboard' && location.pathname.startsWith(`${item.to}/`));

          return (
            <Link
              key={item.to}
              to={item.to}
              className={`flex flex-col items-center justify-center gap-0.5 px-2 py-1 rounded-md min-w-[60px] text-[11px] font-medium ${
                active ? 'brand-text' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="truncate max-w-[72px]">{item.label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 px-2 py-1 rounded-md min-w-[60px] text-[11px] font-medium text-slate-500 dark:text-slate-400"
        >
          <Menu className="w-4 h-4" />
          <span>{t('shell.more', 'More')}</span>
        </button>
      </nav>

      {/* Mobile Slide-Over Drawer */}
      {mobileMenuOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-slate-950/60 flex"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setMobileMenuOpen(false);
            }
          }}
        >
          <div className="w-72 max-w-[85vw] bg-white dark:bg-slate-900 h-full flex flex-col border-e border-slate-200 dark:border-slate-800">
            <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <span className="font-display font-bold text-base truncate">
                {currentOrganization?.name || 'RentFlow'}
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 p-3 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = location.pathname === item.to;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium ${
                      active
                        ? 'brand-soft-bg brand-text'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>
            {currentUser && (
              <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div>
                  <p className="text-sm font-medium">{currentUser.name}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {formatRoleLabel(currentUser.role)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    logout();
                    navigate('/login');
                  }}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                >
                  <LogOut className="w-4 h-4 rtl:rotate-180" />
                  {t('shell.signOut', 'Sign out')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
