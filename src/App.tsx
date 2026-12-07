import React, { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/src/components/AppShell';
import { ErrorBoundary } from '@/src/components/ErrorBoundary';
import { ProtectedRoute, RequirePermission } from '@/src/components/RouteGuards';
import { ToastContainer } from '@/src/components/ToastContainer';
import { AccountingExportPage } from '@/src/pages/AccountingExportPage';
import { AccountingPeriodsPage } from '@/src/pages/AccountingPeriodsPage';
import { AddUnitWizardPage } from '@/src/pages/AddUnitWizardPage';
import { AiSettingsPage } from '@/src/pages/AiSettingsPage';
import { AuditLogPage } from '@/src/pages/AuditLogPage';
import { BillingSettingsPage } from '@/src/pages/BillingSettingsPage';
import { BuildingDetailPage } from '@/src/pages/BuildingDetailPage';
import { BuildingsListPage } from '@/src/pages/BuildingsListPage';
import { BulkAddUnitsPage } from '@/src/pages/BulkAddUnitsPage';
import { ChequesRegisterPage } from '@/src/pages/ChequesRegisterPage';
import { CollectionsPage } from '@/src/pages/CollectionsPage';
import { CreateLeaseWizardPage } from '@/src/pages/CreateLeaseWizardPage';
import { CustomFieldsPage } from '@/src/pages/CustomFieldsPage';
import { DashboardPage } from '@/src/pages/DashboardPage';
import { DataExportSettingsPage } from '@/src/pages/DataExportSettingsPage';
import { DocsPage } from '@/src/pages/DocsPage';
import { EventLogPage } from '@/src/pages/EventLogPage';
import { ForgotPasswordPage } from '@/src/pages/ForgotPasswordPage';
import { InsightsPage } from '@/src/pages/InsightsPage';
import { IntegrityPage } from '@/src/pages/IntegrityPage';
import { InviteAcceptPage } from '@/src/pages/InviteAcceptPage';
import { InvoiceDetailPage } from '@/src/pages/InvoiceDetailPage';
import { InvoicesListPage } from '@/src/pages/InvoicesListPage';
import { LeaseDetailPage } from '@/src/pages/LeaseDetailPage';
import { LeaseExtractionPage } from '@/src/pages/LeaseExtractionPage';
import { LeasesListPage } from '@/src/pages/LeasesListPage';
import { LedgerPage } from '@/src/pages/LedgerPage';
import { LoginPage } from '@/src/pages/LoginPage';
import { MaintenanceBoardPage } from '@/src/pages/MaintenanceBoardPage';
import { MaintenanceCostsReportPage } from '@/src/pages/MaintenanceCostsReportPage';
import { MaintenanceTicketDetailPage } from '@/src/pages/MaintenanceTicketDetailPage';
import { MockGatewayPage } from '@/src/pages/MockGatewayPage';
import { OrganizationSettingsPage } from '@/src/pages/OrganizationSettingsPage';
import { OwnerDetailPage } from '@/src/pages/OwnerDetailPage';
import { OwnersListPage } from '@/src/pages/OwnersListPage';
import { PaymentResultPage } from '@/src/pages/PaymentResultPage';
import { PaymentsListPage } from '@/src/pages/PaymentsListPage';
import { PayoutsPage } from '@/src/pages/PayoutsPage';
import { PortalHomePage } from '@/src/pages/PortalHomePage';
import { PortalReportIssuePage } from '@/src/pages/PortalReportIssuePage';
import { PortalRequestDetailPage } from '@/src/pages/PortalRequestDetailPage';
import { RecurringMaintenancePage } from '@/src/pages/RecurringMaintenancePage';
import { ReportsPage } from '@/src/pages/ReportsPage';
import { ResetPasswordPage } from '@/src/pages/ResetPasswordPage';
import { SchedulerPage } from '@/src/pages/SchedulerPage';
import { StatementDetailPage } from '@/src/pages/StatementDetailPage';
import { StatementsListPage } from '@/src/pages/StatementsListPage';
import { SuperAdminOrganizationsPage } from '@/src/pages/SuperAdminOrganizationsPage';
import { TenantDetailPage } from '@/src/pages/TenantDetailPage';
import { TenantsListPage } from '@/src/pages/TenantsListPage';
import { TrialBalancePage } from '@/src/pages/TrialBalancePage';
import { UnitDetailPage } from '@/src/pages/UnitDetailPage';
import { UnitsListPage } from '@/src/pages/UnitsListPage';
import { UsersSettingsPage } from '@/src/pages/UsersSettingsPage';
import { VendorDetailPage } from '@/src/pages/VendorDetailPage';
import { VendorsListPage } from '@/src/pages/VendorsListPage';
import { getDefaultRouteForRole } from '@/src/services/permissionService';
import { schedulerService } from '@/src/services/schedulerService';
import { useAppStore } from '@/src/store/useAppStore';

function HomeRedirect() {
  const currentUser = useAppStore((s) => s.currentUser);
  if (!currentUser) {
    return <Navigate to="/login" replace />;
  }
  return <Navigate to={getDefaultRouteForRole(currentUser.role)} replace />;
}

function DocsRouteWrapper() {
  const currentUser = useAppStore((s) => s.currentUser);
  if (currentUser) {
    return (
      <AppShell>
        <DocsPage />
      </AppShell>
    );
  }
  return <DocsPage />;
}

function ShellPage({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute>
      <AppShell>{children}</AppShell>
    </ProtectedRoute>
  );
}

export default function App() {
  const hydrate = useAppStore((s) => s.hydrate);
  const initialized = useAppStore((s) => s.initialized);
  const currentUser = useAppStore((s) => s.currentUser);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (
      !initialized ||
      !currentUser ||
      currentUser.status !== 'ACTIVE' ||
      currentUser.role === 'SUPER_ADMIN'
    ) {
      return;
    }

    const runSchedulerTick = () => {
      try {
        const result = schedulerService.runAllJobs(currentUser, false);
        if (result.totalProcessed > 0) {
          bumpDataVersion();
        }
      } catch {
        // Ignore transient errors if session changes mid-tick
      }
    };

    runSchedulerTick();
    const timer = window.setInterval(runSchedulerTick, 60_000);
    return () => window.clearInterval(timer);
  }, [initialized, currentUser, bumpDataVersion]);

  if (!initialized) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center text-sm text-slate-500">
        Loading RentFlow...
      </div>
    );
  }

  return (
    <ErrorBoundary>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password/:token" element={<ResetPasswordPage />} />
          <Route path="/invite/:token" element={<InviteAcceptPage />} />
          <Route path="/docs" element={<DocsRouteWrapper />} />

          <Route path="/" element={<HomeRedirect />} />

          <Route
            path="/admin/organizations"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="platform_organizations">
                  <SuperAdminOrganizationsPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/dashboard"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="dashboard">
                  <DashboardPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/buildings"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="building">
                  <BuildingsListPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/buildings/:id"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="building">
                  <BuildingDetailPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/units"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="unit">
                  <UnitsListPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/units/new"
            element={
              <ShellPage>
                <RequirePermission action="create" resource="unit">
                  <AddUnitWizardPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/units/bulk"
            element={
              <ShellPage>
                <RequirePermission action="create" resource="unit">
                  <BulkAddUnitsPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/units/:id"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="unit">
                  <UnitDetailPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/leases"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="lease">
                  <LeasesListPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/leases/new"
            element={
              <ShellPage>
                <RequirePermission action="create" resource="lease">
                  <CreateLeaseWizardPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/leases/extract"
            element={
              <ShellPage>
                <RequirePermission action="create" resource="lease_extraction">
                  <LeaseExtractionPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/leases/:id"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="lease">
                  <LeaseDetailPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/tenants"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="tenant">
                  <TenantsListPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/tenants/:id"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="tenant">
                  <TenantDetailPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/owners"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="owner">
                  <OwnersListPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/owners/:id"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="owner">
                  <OwnerDetailPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/vendors"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="vendor">
                  <VendorsListPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/vendors/:id"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="vendor">
                  <VendorDetailPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/settings/organization"
            element={
              <ShellPage>
                <RequirePermission action="manage_settings" resource="organization">
                  <OrganizationSettingsPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/settings/users"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="user">
                  <UsersSettingsPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/settings/custom-fields"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="custom_field">
                  <CustomFieldsPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/settings/scheduler"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="scheduler">
                  <SchedulerPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/settings/audit"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="audit_log">
                  <AuditLogPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/settings/events"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="event_log">
                  <EventLogPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/settings/billing"
            element={
              <ShellPage>
                <RequirePermission action="update" resource="billing_settings">
                  <BillingSettingsPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/settings/ai"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="ai_settings">
                  <AiSettingsPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/collections"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="collection_agent">
                  <CollectionsPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/insights"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="insight">
                  <InsightsPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/billing/invoices"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="invoice">
                  <InvoicesListPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/billing/invoices/:id"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="invoice">
                  <InvoiceDetailPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/billing/payments"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="payment">
                  <PaymentsListPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/billing/cheques"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="cheque">
                  <ChequesRegisterPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/accounting/ledger"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="ledger">
                  <LedgerPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/accounting/trial-balance"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="ledger">
                  <TrialBalancePage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/accounting/maintenance-costs"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="maintenance_report">
                  <MaintenanceCostsReportPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/accounting/periods"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="accounting_period">
                  <AccountingPeriodsPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/accounting/integrity"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="integrity_check">
                  <IntegrityPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/accounting/export"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="accounting_export">
                  <AccountingExportPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/statements"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="statement">
                  <StatementsListPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/statements/:id"
            element={
              <ShellPage>
                <StatementDetailPage />
              </ShellPage>
            }
          />

          <Route
            path="/payouts"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="payout">
                  <PayoutsPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/payouts/batch"
            element={
              <ShellPage>
                <RequirePermission action="create" resource="payout">
                  <PayoutsPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/reports"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="report">
                  <ReportsPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/reports/:reportId"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="report">
                  <ReportsPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/settings/data-export"
            element={
              <ShellPage>
                <RequirePermission action="export" resource="data_export">
                  <DataExportSettingsPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/maintenance"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="maintenance_ticket">
                  <MaintenanceBoardPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/maintenance/recurring"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="recurring_task">
                  <RecurringMaintenancePage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/maintenance/:id"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="maintenance_ticket">
                  <MaintenanceTicketDetailPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/portal"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="portal">
                  <PortalHomePage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/portal/report-issue"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="portal">
                  <PortalReportIssuePage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/portal/requests/:id"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="portal">
                  <PortalRequestDetailPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/portal/payment-result/:sessionId"
            element={
              <ShellPage>
                <RequirePermission action="view" resource="portal">
                  <PaymentResultPage />
                </RequirePermission>
              </ShellPage>
            }
          />

          <Route
            path="/mock-gateway/:sessionId"
            element={
              <ProtectedRoute>
                <MockGatewayPage />
              </ProtectedRoute>
            }
          />

          <Route path="*" element={<HomeRedirect />} />
        </Routes>
        <ToastContainer />
      </BrowserRouter>
    </ErrorBoundary>
  );
}
