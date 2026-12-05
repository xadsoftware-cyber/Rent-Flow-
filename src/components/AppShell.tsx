import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Banknote,
  Bell,
  BookMarked,
  BookOpen,
  Briefcase,
  Building2,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  DoorClosed,
  FileClock,
  FileText,
  Globe,
  Hammer,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Percent,
  Receipt,
  Repeat,
  Scale,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
  UserCheck,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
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

function buildBreadcrumbs(pathname: string): Array<{ label: string; to?: string }> {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length === 0) {
    return [{ label: 'Home' }];
  }

  const labelMap: Record<string, string> = {
    dashboard: 'Dashboard',
    buildings: 'Buildings',
    units: 'Units',
    tenants: 'Tenants',
    owners: 'Owners',
    vendors: 'Vendors',
    leases: 'Leases',
    new: 'New',
    bulk: 'Bulk Add Units',
    settings: 'Settings',
    organization: 'Organization Profile',
    users: 'Team & Users',
    'custom-fields': 'Custom Fields',
    billing: 'Billing',
    invoices: 'Invoices',
    payments: 'Payments',
    cheques: 'Cheques Register',
    accounting: 'Accounting',
    ledger: 'General Ledger',
    'trial-balance': 'Trial Balance',
    'maintenance-costs': 'Maintenance Costs',
    maintenance: 'Maintenance',
    recurring: 'Preventive Maintenance',
    'report-issue': 'Report Issue',
    requests: 'Request Details',
    'payment-result': 'Payment Result',
    audit: 'Audit Log',
    events: 'Event Log',
    scheduler: 'Scheduler',
    admin: 'Platform Admin',
    organizations: 'Organizations',
    portal: 'Member Portal',
    docs: 'Documentation',
  };

  return parts.map((part, idx) => {
    const path = `/${parts.slice(0, idx + 1).join('/')}`;
    const isLast = idx === parts.length - 1;
    const isId = part.includes('_') && !labelMap[part];
    const label = isId ? 'Details' : labelMap[part] ?? part;
    return isLast ? { label } : { label, to: path };
  });
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const themeMode = useAppStore((s) => s.themeMode);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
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
        label: 'Organizations',
        icon: Globe,
        visible: can(currentUser, 'view', 'platform_organizations'),
      },
      {
        to: '/dashboard',
        label: 'Dashboard',
        icon: LayoutDashboard,
        visible: can(currentUser, 'view', 'dashboard'),
      },
      {
        to: '/buildings',
        label: 'Buildings',
        icon: Building2,
        visible: can(currentUser, 'view', 'building'),
      },
      {
        to: '/units',
        label: 'Units',
        icon: DoorClosed,
        visible: can(currentUser, 'view', 'unit'),
      },
      {
        to: '/leases',
        label: 'Leases',
        icon: FileText,
        visible: can(currentUser, 'view', 'lease'),
      },
      {
        to: '/maintenance',
        label: 'Maintenance',
        icon: Wrench,
        visible: can(currentUser, 'view', 'maintenance_ticket'),
      },
      {
        to: '/maintenance/recurring',
        label: 'Preventive Maint.',
        icon: Repeat,
        visible: can(currentUser, 'view', 'recurring_task'),
      },
      {
        to: '/billing/invoices',
        label: 'Invoices',
        icon: Receipt,
        visible: can(currentUser, 'view', 'invoice'),
      },
      {
        to: '/billing/payments',
        label: 'Payments',
        icon: CreditCard,
        visible: can(currentUser, 'view', 'payment'),
      },
      {
        to: '/billing/cheques',
        label: 'Cheques',
        icon: Banknote,
        visible: can(currentUser, 'view', 'cheque'),
      },
      {
        to: '/accounting/ledger',
        label: 'General Ledger',
        icon: BookMarked,
        visible: can(currentUser, 'view', 'ledger'),
      },
      {
        to: '/accounting/trial-balance',
        label: 'Trial Balance',
        icon: Scale,
        visible: can(currentUser, 'view', 'ledger'),
      },
      {
        to: '/accounting/maintenance-costs',
        label: 'Maint. Costs',
        icon: Hammer,
        visible: can(currentUser, 'view', 'maintenance_report'),
      },
      {
        to: '/tenants',
        label: 'Tenants',
        icon: UserCheck,
        visible: can(currentUser, 'view', 'tenant'),
      },
      {
        to: '/owners',
        label: 'Owners',
        icon: Briefcase,
        visible: can(currentUser, 'view', 'owner'),
      },
      {
        to: '/vendors',
        label: 'Vendors',
        icon: Hammer,
        visible: can(currentUser, 'view', 'vendor'),
      },
      {
        to: '/portal',
        label: 'Portal',
        icon: LayoutDashboard,
        visible: can(currentUser, 'view', 'portal'),
      },
      {
        to: '/portal/report-issue',
        label: 'Report Issue',
        icon: Wrench,
        visible: currentUser.role === 'TENANT',
      },
      {
        to: '/settings/organization',
        label: 'Organization',
        icon: Settings,
        visible: can(currentUser, 'manage_settings', 'organization'),
      },
      {
        to: '/settings/billing',
        label: 'Billing Rules',
        icon: Percent,
        visible: can(currentUser, 'update', 'billing_settings'),
      },
      {
        to: '/settings/users',
        label: 'Team & Users',
        icon: Users,
        visible: can(currentUser, 'view', 'user'),
      },
      {
        to: '/settings/custom-fields',
        label: 'Custom Fields',
        icon: SlidersHorizontal,
        visible: can(currentUser, 'view', 'custom_field'),
      },
      {
        to: '/settings/audit',
        label: 'Audit Log',
        icon: FileClock,
        visible: can(currentUser, 'view', 'audit_log'),
      },
      {
        to: '/settings/events',
        label: 'Event Log',
        icon: Activity,
        visible: can(currentUser, 'view', 'event_log'),
      },
      {
        to: '/settings/scheduler',
        label: 'Scheduler',
        icon: Clock,
        visible: can(currentUser, 'view', 'scheduler'),
      },
      {
        to: '/docs',
        label: 'Docs',
        icon: BookOpen,
        visible: true,
      },
    ].filter((item) => item.visible);
  }, [currentUser]);

  const searchResults = useMemo(() => {
    if (!currentUser || !searchQuery.trim()) {
      return { buildings: [], units: [] };
    }
    return searchService.search(currentUser, searchQuery);
  }, [currentUser, searchQuery, dataVersion]);

  const breadcrumbs = useMemo(() => buildBreadcrumbs(location.pathname), [location.pathname]);
  const showGlobalSearch = Boolean(currentUser && can(currentUser, 'view', 'building'));

  const mobilePrimaryTabs = navItems.slice(0, 4);
  const homePath = currentUser ? getDefaultRouteForRole(currentUser.role) : '/login';

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside
        className={`no-print hidden lg:flex flex-col shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 transition-all duration-200 ${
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
              <ChevronRight className="w-4 h-4" />
            ) : (
              <ChevronLeft className="w-4 h-4" />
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
              <LogOut className="w-4 h-4 shrink-0" />
              {!sidebarCollapsed && <span>Sign out</span>}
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
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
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

          <div className="flex items-center gap-2.5 shrink-0">
            {showGlobalSearch && (
              <div ref={searchContainerRef} className="relative hidden sm:block w-56 md:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onFocus={() => setSearchOpen(true)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchOpen(true);
                  }}
                  placeholder="Search buildings & units..."
                  aria-label="Global search for buildings and units"
                  className="w-full pl-9 pr-3 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 brand-ring"
                />

                {searchOpen && searchQuery.trim().length > 0 && (
                  <div className="absolute right-0 mt-2 w-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden z-40">
                    {searchResults.buildings.length === 0 &&
                    searchResults.units.length === 0 ? (
                      <div className="p-4 text-sm text-slate-500 dark:text-slate-400">
                        No buildings or units match &ldquo;{searchQuery}&rdquo;.
                      </div>
                    ) : (
                      <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                        {searchResults.buildings.length > 0 && (
                          <div className="p-2">
                            <p className="px-2 py-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                              Buildings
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
                                className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-2"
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
                              Units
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
                                className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-2"
                              >
                                <span className="text-sm font-medium truncate">
                                  Unit {unit.unitNumber}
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

            {currentUser && currentUser.role !== 'SUPER_ADMIN' && (
              <div ref={notificationContainerRef} className="relative">
                <button
                  type="button"
                  onClick={() => setNotificationsOpen((prev) => !prev)}
                  aria-label="Notifications"
                  aria-expanded={notificationsOpen}
                  className="relative p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Bell className="w-4 h-4" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </button>

                {notificationsOpen && (
                  <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden z-40">
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-display font-semibold">Notifications</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {unreadCount} unread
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
                          Mark all read
                        </button>
                      )}
                    </div>

                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                        You are all caught up.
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
                              className={`w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors flex items-start gap-2.5 ${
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
                                  {new Date(ntf.createdAt).toLocaleString()}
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
          <span>More</span>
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
          <div className="w-72 max-w-[85vw] bg-white dark:bg-slate-900 h-full flex flex-col border-r border-slate-200 dark:border-slate-800">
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
                  <LogOut className="w-4 h-4" />
                  Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
