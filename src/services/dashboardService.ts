/**
 * Dashboard analytics service computing role-scoped portfolio totals,
 * collections KPIs, arrears aging buckets, 6-month revenue trend,
 * cheques due, recent payments, and audit activity.
 */
import type {
  AuditLog,
  ChequeStatus,
  IntegrityCheckRun,
  InvoiceType,
  LeaseStatus,
  PaymentMethod,
  PaymentStatus,
  TicketCategory,
  TicketStatus,
  TicketUrgency,
  UnitStatus,
  User,
} from '@/src/domain/types';
import { addDaysIso, diffDaysBetween, todayIsoDate } from '@/src/lib/date';
import {
  chequeRepository,
  integrityCheckRepository,
  invoiceRepository,
  leaseRepository,
  maintenanceTicketRepository,
  ownerRepository,
  ownerStatementRepository,
  paymentRepository,
  receiptRepository,
  tenantRepository,
  vendorJobRepository,
  vendorRepository,
} from '@/src/repositories';
import { auditService } from './auditService';
import { buildingService } from './buildingService';
import { ledgerService } from './ledgerService';
import { assertCan } from './permissionService';
import { unitService } from './unitService';

export interface StatusCountItem {
  status: UnitStatus;
  count: number;
  percentage: number;
}

export interface ExpiringLeaseSummary {
  leaseId: string;
  unitNumber: string;
  buildingName: string;
  tenantName: string;
  endDate: string;
  daysRemaining: number;
  status: LeaseStatus;
}

export interface UpcomingInvoiceSummary {
  invoiceId: string;
  number: string;
  leaseId: string;
  unitNumber: string;
  tenantName: string;
  amountMinor: number;
  balanceMinor: number;
  dueDate: string;
  type: InvoiceType;
}

export interface ArrearsAgingBuckets {
  bucket0to30Minor: number;
  bucket0to30Count: number;
  bucket31to60Minor: number;
  bucket31to60Count: number;
  bucket61to90Minor: number;
  bucket61to90Count: number;
  bucket90PlusMinor: number;
  bucket90PlusCount: number;
}

export interface RevenueTrendPoint {
  monthKey: string;
  monthLabel: string;
  billedMinor: number;
  collectedMinor: number;
}

export interface TopOverdueTenantRow {
  tenantId: string;
  tenantName: string;
  unitLabel: string;
  overdueCount: number;
  overdueMinor: number;
}

export interface DashboardChequeDueRow {
  chequeId: string;
  chequeNumber: string;
  bankName: string;
  chequeDate: string;
  amountMinor: number;
  tenantName: string;
  unitNumber: string;
  status: ChequeStatus;
}

export interface DashboardRecentPaymentRow {
  paymentId: string;
  receiptNumber: string | null;
  invoiceId: string;
  invoiceNumber: string;
  tenantName: string;
  unitNumber: string;
  amountMinor: number;
  method: PaymentMethod;
  status: PaymentStatus;
  receivedAt: string;
}

export interface DashboardMaintenanceMetrics {
  openTicketsCount: number;
  openByUrgency: Record<TicketUrgency, number>;
  countsByStatus: Record<TicketStatus, number>;
  overdueSlaCount: number;
  awaitingApprovalCount: number;
  avgResolutionHours: number;
  slaCompliancePercent: number;
  spendThisMonthMinor: number;
  spendByCategory: Array<{ category: TicketCategory; totalMinor: number; count: number }>;
  topProblemUnits30d: Array<{
    unitId: string;
    unitLabel: string;
    ticketCount: number;
    spendMinor: number;
  }>;
  vendorLeaderboard: Array<{
    vendorId: string;
    companyName: string;
    completedJobs: number;
    ratingAvg: number;
    avgResolutionHours: number;
  }>;
}

export interface DashboardStep5Metrics {
  monthlyVacancyLossMinor: number;
  topOverdueBuildings: Array<{
    buildingId: string;
    buildingName: string;
    overdueCount: number;
    overdueMinor: number;
  }>;
  adminFinancials: {
    draftStatementsCount: number;
    payoutsDueOwnerCount: number;
    payoutsDueMinor: number;
    latestIntegrityRun: IntegrityCheckRun | null;
    depositsHeldMinor: number;
    topProfitableBuildings: Array<{
      buildingId: string;
      buildingName: string;
      collectedMinor: number;
      maintenanceMinor: number;
      netOperatingMinor: number;
    }>;
  } | null;
}

export interface DashboardMetrics {
  totalBuildings: number;
  activeBuildings: number;
  totalUnits: number;
  occupiedUnits: number;
  occupancyRate: number;
  unitsAddedThisMonth: number;
  quota: {
    current: number;
    limit: number;
    plan: string;
    remaining: number;
  };
  occupancyByStatus: StatusCountItem[];
  recentActivity: AuditLog[];
  // Step 2 metrics
  activeLeasesCount: number;
  expectedMonthlyRentMinor: number;
  overdueInvoicesCount: number;
  expiringLeasesIn60Days: ExpiringLeaseSummary[];
  upcomingDueInvoices: UpcomingInvoiceSummary[];
  // Step 3 Collections & Cashflow metrics
  collectedThisMonthMinor: number;
  expectedThisMonthMinor: number;
  collectionRatePercent: number;
  totalOutstandingMinor: number;
  arrearsAging: ArrearsAgingBuckets;
  revenueTrend6Months: RevenueTrendPoint[];
  topOverdueTenants: TopOverdueTenantRow[];
  chequesDueThisWeek: DashboardChequeDueRow[];
  recentPayments: DashboardRecentPaymentRow[];
  // Step 4 Maintenance metrics
  maintenance: DashboardMaintenanceMetrics;
  // Step 5 Financial & Analytics metrics
  step5: DashboardStep5Metrics;
}

function getLastNMonthKeys(count: number): Array<{ monthKey: string; monthLabel: string }> {
  const now = new Date();
  const res: Array<{ monthKey: string; monthLabel: string }> = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const monthKey = `${y}-${m}`;
    const monthLabel = d.toLocaleDateString('en-US', {
      month: 'short',
      year: '2-digit',
      timeZone: 'UTC',
    });
    res.push({ monthKey, monthLabel });
  }
  return res;
}

export const dashboardService = {
  getMetrics(actor: User): DashboardMetrics {
    assertCan(actor, 'view', 'dashboard');

    const buildings = buildingService.listBuildings(actor, true);
    const activeBuildings = buildings.filter((b) => b.status === 'ACTIVE');
    const units = unitService.listUnits(actor).filter((u) => !u.archived);
    const quota = unitService.getQuotaStatus(actor);

    const buildingMap = new Map(buildings.map((b) => [b.id, b]));
    const accessibleUnitIds = new Set(units.map((u) => u.id));
    const unitMap = new Map(units.map((u) => [u.id, u]));

    const now = new Date();
    const currentYear = now.getUTCFullYear();
    const currentMonth = now.getUTCMonth();
    const currentMonthKey = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;

    const unitsAddedThisMonth = units.filter((u) => {
      const d = new Date(u.createdAt);
      return d.getUTCFullYear() === currentYear && d.getUTCMonth() === currentMonth;
    }).length;

    const statuses: UnitStatus[] = ['OCCUPIED', 'VACANT', 'MAINTENANCE', 'RESERVED'];
    const total = units.length;
    const occupancyByStatus: StatusCountItem[] = statuses.map((status) => {
      const count = units.filter((u) => u.status === status).length;
      const percentage = total > 0 ? Math.round((count / total) * 100) : 0;
      return { status, count, percentage };
    });

    const occupiedUnits = occupancyByStatus.find((s) => s.status === 'OCCUPIED')?.count ?? 0;
    const occupancyRate = total > 0 ? Math.round((occupiedUnits / total) * 100) : 0;

    const today = todayIsoDate();
    const horizon60 = addDaysIso(today, 60);
    const horizon14 = addDaysIso(today, 14);
    const horizon7 = addDaysIso(today, 7);

    const tenantMap = new Map(
      tenantRepository.findAll(actor.organizationId).map((t) => [t.id, t])
    );
    const allLeases = leaseRepository
      .findAll(actor.organizationId)
      .filter((l) => accessibleUnitIds.has(l.unitId));

    const activeLeases = allLeases.filter(
      (l) => l.status === 'ACTIVE' || l.status === 'EXPIRING'
    );

    const expectedMonthlyRentMinor = activeLeases.reduce((acc, lease) => {
      if (lease.frequency === 'MONTHLY') return acc + lease.rentAmountMinor;
      if (lease.frequency === 'QUARTERLY') return acc + Math.round(lease.rentAmountMinor / 3);
      return acc + Math.round(lease.rentAmountMinor / 12);
    }, 0);

    const expiringLeasesIn60Days: ExpiringLeaseSummary[] = activeLeases
      .filter((l) => l.endDate >= today && l.endDate <= horizon60)
      .sort((a, b) => a.endDate.localeCompare(b.endDate))
      .map((l) => {
        const unit = unitMap.get(l.unitId);
        const building = unit ? buildingMap.get(unit.buildingId) : undefined;
        const tenant = tenantMap.get(l.tenantId);
        return {
          leaseId: l.id,
          unitNumber: unit?.unitNumber ?? l.unitId,
          buildingName: building?.name ?? 'Building',
          tenantName: tenant?.fullName ?? 'Tenant',
          endDate: l.endDate,
          daysRemaining: Math.max(0, diffDaysBetween(today, l.endDate)),
          status: l.status,
        };
      });

    const allInvoices = invoiceRepository
      .findAll(actor.organizationId)
      .filter((inv) => accessibleUnitIds.has(inv.unitId));
    const invoiceMap = new Map(allInvoices.map((i) => [i.id, i]));

    const overdueInvoicesCount = allInvoices.filter((i) => i.status === 'OVERDUE').length;

    const upcomingDueInvoices: UpcomingInvoiceSummary[] = allInvoices
      .filter(
        (i) =>
          (i.status === 'ISSUED' || i.status === 'PARTIALLY_PAID') &&
          i.balanceMinor > 0 &&
          i.dueDate >= today &&
          i.dueDate <= horizon14
      )
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .slice(0, 8)
      .map((inv) => {
        const unit = unitMap.get(inv.unitId);
        const tenant = tenantMap.get(inv.tenantId);
        return {
          invoiceId: inv.id,
          number: inv.number,
          leaseId: inv.leaseId,
          unitNumber: unit?.unitNumber ?? inv.unitId,
          tenantName: tenant?.fullName ?? 'Tenant',
          amountMinor: inv.amountMinor,
          balanceMinor: inv.balanceMinor,
          dueDate: inv.dueDate,
          type: inv.type,
        };
      });

    // Step 3 Collections & Cashflow
    const allPayments = paymentRepository
      .findAll(actor.organizationId)
      .filter((p) => accessibleUnitIds.has(p.unitId));

    const settledPayments = allPayments.filter(
      (p) =>
        p.status === 'SUCCEEDED' ||
        p.status === 'PARTIALLY_REFUNDED' ||
        p.status === 'REFUNDED'
    );

    const collectedThisMonthMinor = settledPayments
      .filter((p) => p.receivedAt.slice(0, 7) === currentMonthKey)
      .reduce((acc, p) => acc + Math.max(0, p.amountMinor - p.refundedMinor), 0);

    const expectedThisMonthMinor = allInvoices
      .filter(
        (inv) =>
          inv.status !== 'VOID' &&
          inv.status !== 'DRAFT' &&
          inv.dueDate.slice(0, 7) === currentMonthKey
      )
      .reduce((acc, inv) => acc + inv.amountMinor, 0);

    const collectionRatePercent =
      expectedThisMonthMinor > 0
        ? Math.min(100, Math.round((collectedThisMonthMinor / expectedThisMonthMinor) * 100))
        : collectedThisMonthMinor > 0
        ? 100
        : 0;

    const totalOutstandingMinor = allInvoices
      .filter((inv) => inv.status !== 'VOID' && inv.status !== 'DRAFT' && inv.balanceMinor > 0)
      .reduce((acc, inv) => acc + inv.balanceMinor, 0);

    // Arrears Aging
    const arrearsAging: ArrearsAgingBuckets = {
      bucket0to30Minor: 0,
      bucket0to30Count: 0,
      bucket31to60Minor: 0,
      bucket31to60Count: 0,
      bucket61to90Minor: 0,
      bucket61to90Count: 0,
      bucket90PlusMinor: 0,
      bucket90PlusCount: 0,
    };

    const overdueByTenant = new Map<
      string,
      { tenantName: string; units: Set<string>; overdueCount: number; overdueMinor: number }
    >();

    for (const inv of allInvoices) {
      if (inv.status !== 'OVERDUE' || inv.balanceMinor <= 0) continue;
      const daysPast = Math.max(1, diffDaysBetween(inv.dueDate, today));
      if (daysPast <= 30) {
        arrearsAging.bucket0to30Minor += inv.balanceMinor;
        arrearsAging.bucket0to30Count += 1;
      } else if (daysPast <= 60) {
        arrearsAging.bucket31to60Minor += inv.balanceMinor;
        arrearsAging.bucket31to60Count += 1;
      } else if (daysPast <= 90) {
        arrearsAging.bucket61to90Minor += inv.balanceMinor;
        arrearsAging.bucket61to90Count += 1;
      } else {
        arrearsAging.bucket90PlusMinor += inv.balanceMinor;
        arrearsAging.bucket90PlusCount += 1;
      }

      const tenant = tenantMap.get(inv.tenantId);
      const unit = unitMap.get(inv.unitId);
      const bucket = overdueByTenant.get(inv.tenantId) ?? {
        tenantName: tenant?.fullName ?? inv.tenantId,
        units: new Set<string>(),
        overdueCount: 0,
        overdueMinor: 0,
      };
      if (unit) bucket.units.add(unit.unitNumber);
      bucket.overdueCount += 1;
      bucket.overdueMinor += inv.balanceMinor;
      overdueByTenant.set(inv.tenantId, bucket);
    }

    const topOverdueTenants: TopOverdueTenantRow[] = Array.from(overdueByTenant.entries())
      .map(([tenantId, v]) => ({
        tenantId,
        tenantName: v.tenantName,
        unitLabel: Array.from(v.units).map((u) => `Unit ${u}`).join(', ') || '-',
        overdueCount: v.overdueCount,
        overdueMinor: v.overdueMinor,
      }))
      .sort((a, b) => b.overdueMinor - a.overdueMinor)
      .slice(0, 5);

    // 6-month Revenue Trend
    const last6Months = getLastNMonthKeys(6);
    const revenueTrend6Months: RevenueTrendPoint[] = last6Months.map(({ monthKey, monthLabel }) => {
      const billedMinor = allInvoices
        .filter(
          (i) =>
            i.status !== 'VOID' &&
            i.status !== 'DRAFT' &&
            i.dueDate.slice(0, 7) === monthKey
        )
        .reduce((acc, i) => acc + i.amountMinor, 0);

      const collectedMinor = settledPayments
        .filter((p) => p.receivedAt.slice(0, 7) === monthKey)
        .reduce((acc, p) => acc + Math.max(0, p.amountMinor - p.refundedMinor), 0);

      return { monthKey, monthLabel, billedMinor, collectedMinor };
    });

    // Cheques due within 7 days (or already past due and still RECEIVED/DEPOSITED)
    const paymentById = new Map(allPayments.map((p) => [p.id, p]));
    const chequesDueThisWeek: DashboardChequeDueRow[] = chequeRepository
      .findAll(actor.organizationId)
      .filter(
        (c) =>
          (c.status === 'RECEIVED' || c.status === 'DEPOSITED') &&
          c.chequeDate <= horizon7 &&
          paymentById.has(c.paymentId)
      )
      .sort((a, b) => a.chequeDate.localeCompare(b.chequeDate))
      .slice(0, 6)
      .map((c) => {
        const pay = paymentById.get(c.paymentId)!;
        const unit = unitMap.get(pay.unitId);
        const tenant = tenantMap.get(pay.tenantId);
        return {
          chequeId: c.id,
          chequeNumber: c.chequeNumber,
          bankName: c.bankName,
          chequeDate: c.chequeDate,
          amountMinor: pay.amountMinor,
          tenantName: tenant?.fullName ?? 'Tenant',
          unitNumber: unit?.unitNumber ?? pay.unitId,
          status: c.status,
        };
      });

    // Recent payments
    const receiptByPayment = new Map(
      receiptRepository.findAll(actor.organizationId).map((r) => [r.paymentId, r])
    );
    const recentPayments: DashboardRecentPaymentRow[] = [...allPayments]
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
      .slice(0, 6)
      .map((p) => {
        const inv = invoiceMap.get(p.invoiceId);
        const unit = unitMap.get(p.unitId);
        const tenant = tenantMap.get(p.tenantId);
        return {
          paymentId: p.id,
          receiptNumber: receiptByPayment.get(p.id)?.number ?? null,
          invoiceId: p.invoiceId,
          invoiceNumber: inv?.number ?? p.invoiceId,
          tenantName: tenant?.fullName ?? 'Tenant',
          unitNumber: unit?.unitNumber ?? p.unitId,
          amountMinor: p.amountMinor,
          method: p.method,
          status: p.status,
          receivedAt: p.receivedAt,
        };
      });

    // Step 4 Maintenance Metrics
    const accessibleBuildingIds = new Set(buildings.map((b) => b.id));
    const orgTickets = maintenanceTicketRepository
      .findAll(actor.organizationId)
      .filter((t) => accessibleBuildingIds.has(t.buildingId));
    const orgJobs = vendorJobRepository.findAll(actor.organizationId);
    const jobById = new Map(orgJobs.map((j) => [j.id, j]));

    const openStatuses = new Set<TicketStatus>([
      'NEW',
      'TRIAGED',
      'AWAITING_APPROVAL',
      'ASSIGNED',
      'IN_PROGRESS',
    ]);
    const openByUrgency: Record<TicketUrgency, number> = {
      LOW: 0,
      MEDIUM: 0,
      HIGH: 0,
      EMERGENCY: 0,
    };
    const countsByStatus: Record<TicketStatus, number> = {
      NEW: 0,
      TRIAGED: 0,
      AWAITING_APPROVAL: 0,
      ASSIGNED: 0,
      IN_PROGRESS: 0,
      COMPLETED: 0,
      CLOSED: 0,
      REJECTED: 0,
      CANCELLED: 0,
    };

    let openTicketsCount = 0;
    let overdueSlaCount = 0;
    let awaitingApprovalCount = 0;
    let spendThisMonthMinor = 0;
    let resolutionSumHours = 0;
    let resolutionCount = 0;
    let resolvedSlaMet = 0;
    let resolvedTotal = 0;

    const categorySpendMap = new Map<TicketCategory, { totalMinor: number; count: number }>();
    const unit30dMap = new Map<string, { unitLabel: string; ticketCount: number; spendMinor: number }>();
    const cutoff30d = addDaysIso(today, -30);

    for (const t of orgTickets) {
      countsByStatus[t.status] += 1;
      if (openStatuses.has(t.status)) {
        openTicketsCount += 1;
        openByUrgency[t.urgency] += 1;
        if (t.slaResponseBreached || t.slaResolutionBreached) {
          overdueSlaCount += 1;
        }
      }
      if (t.status === 'AWAITING_APPROVAL') {
        awaitingApprovalCount += 1;
      }

      const activeJob = t.activeJobId ? jobById.get(t.activeJobId) : undefined;
      if (t.status === 'COMPLETED' || t.status === 'CLOSED') {
        resolvedTotal += 1;
        if (!t.slaResolutionBreached) {
          resolvedSlaMet += 1;
        }
        const resolvedAt = activeJob?.completedAt ?? t.closedAt ?? t.updatedAt;
        const hrs =
          (new Date(resolvedAt).getTime() - new Date(t.createdAt).getTime()) / 3_600_000;
        if (Number.isFinite(hrs) && hrs >= 0) {
          resolutionSumHours += hrs;
          resolutionCount += 1;
        }
      }

      if (t.status !== 'CANCELLED' && t.status !== 'REJECTED' && (t.finalCostMinor ?? 0) > 0) {
        const cost = t.finalCostMinor ?? 0;
        const compMonth = (activeJob?.completedAt ?? t.updatedAt).slice(0, 7);
        if (compMonth === currentMonthKey) {
          spendThisMonthMinor += cost;
        }
        const catEntry = categorySpendMap.get(t.category) ?? { totalMinor: 0, count: 0 };
        catEntry.totalMinor += cost;
        catEntry.count += 1;
        categorySpendMap.set(t.category, catEntry);
      }

      if (t.unitId && t.createdAt.slice(0, 10) >= cutoff30d) {
        const u = unitMap.get(t.unitId);
        const b = buildingMap.get(t.buildingId);
        const entry = unit30dMap.get(t.unitId) ?? {
          unitLabel: `${b?.name ?? 'Building'} · Unit ${u?.unitNumber ?? t.unitId}`,
          ticketCount: 0,
          spendMinor: 0,
        };
        entry.ticketCount += 1;
        entry.spendMinor += t.finalCostMinor ?? 0;
        unit30dMap.set(t.unitId, entry);
      }
    }

    const avgResolutionHours =
      resolutionCount > 0 ? Math.round((resolutionSumHours / resolutionCount) * 10) / 10 : 0;
    const slaCompliancePercent =
      resolvedTotal > 0 ? Math.round((resolvedSlaMet / resolvedTotal) * 100) : 100;

    const spendByCategory = Array.from(categorySpendMap.entries())
      .map(([category, v]) => ({ category, ...v }))
      .sort((a, b) => b.totalMinor - a.totalMinor);

    const topProblemUnits30d = Array.from(unit30dMap.entries())
      .map(([unitId, v]) => ({ unitId, ...v }))
      .sort((a, b) => b.ticketCount - a.ticketCount || b.spendMinor - a.spendMinor)
      .slice(0, 5);

    const orgVendors = vendorRepository.findAll(actor.organizationId);
    const ticketById = new Map(orgTickets.map((t) => [t.id, t]));
    const vendorLeaderboard = orgVendors
      .filter((v) => v.status === 'ACTIVE')
      .map((v) => {
        const vJobs = orgJobs.filter(
          (j) => j.vendorId === v.id && j.status === 'DONE' && ticketById.has(j.ticketId)
        );
        const ratedTickets = orgTickets.filter((t) => t.vendorId === v.id && t.rating);
        const ratingAvg =
          ratedTickets.length > 0
            ? Math.round(
                (ratedTickets.reduce((s, t) => s + (t.rating?.stars ?? 0), 0) /
                  ratedTickets.length) *
                  10
              ) / 10
            : v.ratingAvg ?? v.rating;
        const resDurations = vJobs
          .filter((j) => j.completedAt)
          .map(
            (j) =>
              (new Date(j.completedAt!).getTime() - new Date(j.offeredAt).getTime()) /
              3_600_000
          )
          .filter((h) => Number.isFinite(h) && h >= 0);
        const avgVndRes =
          resDurations.length > 0
            ? Math.round(
                (resDurations.reduce((a, b) => a + b, 0) / resDurations.length) * 10
              ) / 10
            : v.avgResolutionHours ?? 0;

        return {
          vendorId: v.id,
          companyName: v.companyName,
          completedJobs: vJobs.length,
          ratingAvg,
          avgResolutionHours: avgVndRes,
        };
      })
      .sort((a, b) => b.completedJobs - a.completedJobs || b.ratingAvg - a.ratingAvg)
      .slice(0, 5);

    // Step 5 Executive Metrics (Building Managers only see operational vacancy/overdue; never admin financials)
    const monthlyVacancyLossMinor = units
      .filter((u) => u.status === 'VACANT' || u.status === 'MAINTENANCE')
      .reduce((s, u) => s + u.baseRentMinor, 0);

    const overdueByBuilding = new Map<
      string,
      { buildingName: string; overdueCount: number; overdueMinor: number }
    >();
    for (const inv of allInvoices) {
      if (inv.status !== 'OVERDUE' || inv.balanceMinor <= 0) continue;
      const u = unitMap.get(inv.unitId);
      if (!u) continue;
      const b = buildingMap.get(u.buildingId);
      const entry = overdueByBuilding.get(u.buildingId) ?? {
        buildingName: b?.name ?? u.buildingId,
        overdueCount: 0,
        overdueMinor: 0,
      };
      entry.overdueCount += 1;
      entry.overdueMinor += inv.balanceMinor;
      overdueByBuilding.set(u.buildingId, entry);
    }
    const topOverdueBuildings = Array.from(overdueByBuilding.entries())
      .map(([buildingId, v]) => ({ buildingId, ...v }))
      .sort((a, b) => b.overdueMinor - a.overdueMinor)
      .slice(0, 5);

    let adminFinancials: DashboardStep5Metrics['adminFinancials'] = null;
    if (actor.role === 'AGENCY_ADMIN' || actor.role === 'SUPER_ADMIN') {
      const draftStatementsCount = ownerStatementRepository
        .findAll(actor.organizationId)
        .filter((s) => s.status === 'DRAFT').length;
      const activeOwners = ownerRepository
        .findAll(actor.organizationId)
        .filter((o) => o.status === 'ACTIVE');
      let payoutsDueOwnerCount = 0;
      let payoutsDueMinor = 0;
      for (const owner of activeOwners) {
        const bal = ledgerService.getOwnerPayableBalanceMinor(actor.organizationId, owner.id);
        if (bal > 0) {
          payoutsDueOwnerCount += 1;
          payoutsDueMinor += bal;
        }
      }
      const latestIntegrityRun = integrityCheckRepository.findLatest(actor.organizationId);
      const depositsHeldMinor = ledgerService.getAccountBalanceSummary(
        actor.organizationId,
        'DEPOSITS_HELD'
      ).creditMinusDebitMinor;

      const buildingPerfMap = new Map<
        string,
        { buildingName: string; collectedMinor: number; maintenanceMinor: number }
      >();
      for (const b of buildings) {
        buildingPerfMap.set(b.id, {
          buildingName: b.name,
          collectedMinor: 0,
          maintenanceMinor: 0,
        });
      }
      for (const p of settledPayments) {
        const u = unitMap.get(p.unitId);
        if (!u) continue;
        const row = buildingPerfMap.get(u.buildingId);
        if (row) row.collectedMinor += Math.max(0, p.amountMinor - p.refundedMinor);
      }
      for (const t of orgTickets) {
        if (t.status === 'CANCELLED' || t.status === 'REJECTED') continue;
        const row = buildingPerfMap.get(t.buildingId);
        if (row) row.maintenanceMinor += t.finalCostMinor ?? 0;
      }

      const topProfitableBuildings = Array.from(buildingPerfMap.entries())
        .map(([buildingId, v]) => ({
          buildingId,
          buildingName: v.buildingName,
          collectedMinor: v.collectedMinor,
          maintenanceMinor: v.maintenanceMinor,
          netOperatingMinor: v.collectedMinor - v.maintenanceMinor,
        }))
        .sort((a, b) => b.netOperatingMinor - a.netOperatingMinor)
        .slice(0, 5);

      adminFinancials = {
        draftStatementsCount,
        payoutsDueOwnerCount,
        payoutsDueMinor,
        latestIntegrityRun,
        depositsHeldMinor,
        topProfitableBuildings,
      };
    }

    return {
      totalBuildings: buildings.length,
      activeBuildings: activeBuildings.length,
      totalUnits: total,
      occupiedUnits,
      occupancyRate,
      unitsAddedThisMonth,
      quota,
      occupancyByStatus,
      recentActivity: auditService.listRecentForDashboard(actor, 8),
      activeLeasesCount: activeLeases.length,
      expectedMonthlyRentMinor,
      overdueInvoicesCount,
      expiringLeasesIn60Days,
      upcomingDueInvoices,
      collectedThisMonthMinor,
      expectedThisMonthMinor,
      collectionRatePercent,
      totalOutstandingMinor,
      arrearsAging,
      revenueTrend6Months,
      topOverdueTenants,
      chequesDueThisWeek,
      recentPayments,
      maintenance: {
        openTicketsCount,
        openByUrgency,
        countsByStatus,
        overdueSlaCount,
        awaitingApprovalCount,
        avgResolutionHours,
        slaCompliancePercent,
        spendThisMonthMinor,
        spendByCategory,
        topProblemUnits30d,
        vendorLeaderboard,
      },
      step5: {
        monthlyVacancyLossMinor,
        topOverdueBuildings,
        adminFinancials,
      },
    };
  },
};
