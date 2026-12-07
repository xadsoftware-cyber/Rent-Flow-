/**
 * Financial & Operational Analytics Report Service (12 Reports).
 * Static ReportDefinition registry with pure report builders, stable CSV exports
 * (UTF-8 BOM, ISO dates, dot decimals, no currency symbols), building/owner/date filters,
 * and strict RBAC (BUILDING_MANAGER limited to operational reports [1,2,3,4,5,11,12]
 * scoped to assignedBuildingIds; never commission/profitability/owner ledger/deposits).
 */
import type { CurrencyCode, LedgerEntry, User } from '@/src/domain/types';
import { buildCsv, formatCsvDecimal } from '@/src/lib/csv';
import { addDaysIso, diffDaysBetween, todayIsoDate } from '@/src/lib/date';
import { AuthorizationError, ValidationError } from '@/src/lib/errors';
import { minorDecimals } from '@/src/lib/money';
import {
  buildingRepository,
  depositSettlementRepository,
  invoiceRepository,
  leaseRepository,
  ledgerRepository,
  maintenanceTicketRepository,
  organizationRepository,
  ownerRepository,
  ownershipRepository,
  paymentRepository,
  tenantRepository,
  unitRepository,
  vendorJobRepository,
  vendorRepository,
} from '@/src/repositories';
import { ledgerService } from './ledgerService';
import { assertCan } from './permissionService';

export type ReportId =
  | 'rent_roll'
  | 'arrears_aging'
  | 'collections'
  | 'occupancy_vacancy'
  | 'lease_expiry'
  | 'income_vs_expense'
  | 'agency_profitability'
  | 'owner_ledger'
  | 'tenant_statement'
  | 'deposits_held'
  | 'maintenance_vendor'
  | 'unit_performance';

export interface ReportDefinition {
  id: ReportId;
  number: number;
  title: string;
  category: 'OPERATIONAL' | 'FINANCIAL';
  description: string;
  managerAllowed: boolean;
  supportsDateRange: boolean;
  supportsBuildingFilter: boolean;
  supportsOwnerFilter: boolean;
  supportsTenantFilter?: boolean;
}

export const REPORT_DEFINITIONS: ReportDefinition[] = [
  {
    id: 'rent_roll',
    number: 1,
    title: 'Rent Roll',
    category: 'OPERATIONAL',
    description: 'Active and expiring leases with monthly rent, billing frequency, and tenancy dates.',
    managerAllowed: true,
    supportsDateRange: false,
    supportsBuildingFilter: true,
    supportsOwnerFilter: false,
  },
  {
    id: 'arrears_aging',
    number: 2,
    title: 'Arrears Aging',
    category: 'OPERATIONAL',
    description: 'Open receivable aging buckets (Current, 0-30, 31-60, 61-90, 90+ days) reconciled to AR.',
    managerAllowed: true,
    supportsDateRange: false,
    supportsBuildingFilter: true,
    supportsOwnerFilter: false,
  },
  {
    id: 'collections',
    number: 3,
    title: 'Collections',
    category: 'OPERATIONAL',
    description: 'Payment receipts by method, status, invoice reference, and net settled collection.',
    managerAllowed: true,
    supportsDateRange: true,
    supportsBuildingFilter: true,
    supportsOwnerFilter: false,
  },
  {
    id: 'occupancy_vacancy',
    number: 4,
    title: 'Occupancy & Vacancy',
    category: 'OPERATIONAL',
    description: 'Building-level occupancy rates, vacant unit counts, and estimated monthly vacancy loss.',
    managerAllowed: true,
    supportsDateRange: false,
    supportsBuildingFilter: true,
    supportsOwnerFilter: false,
  },
  {
    id: 'lease_expiry',
    number: 5,
    title: 'Lease Expiry & Renewals',
    category: 'OPERATIONAL',
    description: 'Leases expiring within 90 days or already expired with renewal status and notice timing.',
    managerAllowed: true,
    supportsDateRange: false,
    supportsBuildingFilter: true,
    supportsOwnerFilter: false,
  },
  {
    id: 'income_vs_expense',
    number: 6,
    title: 'Income vs Expense',
    category: 'FINANCIAL',
    description: 'Monthly ledger summary of agency commission, late/bounce fees, and maintenance expenses.',
    managerAllowed: false,
    supportsDateRange: true,
    supportsBuildingFilter: false,
    supportsOwnerFilter: false,
  },
  {
    id: 'agency_profitability',
    number: 7,
    title: 'Agency Profitability',
    category: 'FINANCIAL',
    description: 'Management commission, fee income, agency-absorbed maintenance, and net margin by month.',
    managerAllowed: false,
    supportsDateRange: true,
    supportsBuildingFilter: false,
    supportsOwnerFilter: false,
  },
  {
    id: 'owner_ledger',
    number: 8,
    title: 'Owner Ledger',
    category: 'FINANCIAL',
    description: 'Chronological OWNER_PAYABLE ledger entries with running balance per owner.',
    managerAllowed: false,
    supportsDateRange: true,
    supportsBuildingFilter: false,
    supportsOwnerFilter: true,
  },
  {
    id: 'tenant_statement',
    number: 9,
    title: 'Tenant Statement of Account',
    category: 'FINANCIAL',
    description: 'Chronological tenant charges, payments, refunds, and running receivable balance.',
    managerAllowed: false,
    supportsDateRange: true,
    supportsBuildingFilter: true,
    supportsOwnerFilter: false,
    supportsTenantFilter: true,
  },
  {
    id: 'deposits_held',
    number: 10,
    title: 'Deposits Held',
    category: 'FINANCIAL',
    description: 'Active and unsettled lease security deposits reconciled to ledger DEPOSITS_HELD.',
    managerAllowed: false,
    supportsDateRange: false,
    supportsBuildingFilter: true,
    supportsOwnerFilter: false,
  },
  {
    id: 'maintenance_vendor',
    number: 11,
    title: 'Maintenance Costs & Vendor Performance',
    category: 'OPERATIONAL',
    description: 'Vendor job volume, total repair spend, paid vs unpaid jobs, average resolution, and ratings.',
    managerAllowed: true,
    supportsDateRange: true,
    supportsBuildingFilter: true,
    supportsOwnerFilter: false,
  },
  {
    id: 'unit_performance',
    number: 12,
    title: 'Unit Performance',
    category: 'OPERATIONAL',
    description: 'Per-unit billed rent, collected cash, maintenance spend, occupancy status, and net yield.',
    managerAllowed: true,
    supportsDateRange: false,
    supportsBuildingFilter: true,
    supportsOwnerFilter: false,
  },
];

export interface ReportFilter {
  dateFrom?: string;
  dateTo?: string;
  buildingId?: string | 'ALL';
  ownerId?: string | 'ALL';
  tenantId?: string | 'ALL';
}

export interface ReportColumn {
  key: string;
  label: string;
  csvHeader: string;
  align: 'left' | 'right';
  format: 'text' | 'date' | 'money' | 'percent' | 'number';
}

export interface ReportRow {
  id: string;
  cells: Record<string, string | number>;
  drilldownTo?: string;
}

export interface ReportKpi {
  label: string;
  value: string;
}

export interface AgingBreakdownItem {
  label: string;
  amountMinor: number;
  count: number;
  percent: number;
}

export interface ReportResult {
  definition: ReportDefinition;
  currency: CurrencyCode;
  generatedAt: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  totals: Record<string, string | number> | null;
  kpis: ReportKpi[];
  agingBreakdown?: AgingBreakdownItem[];
  reconciliationNote?: string;
}

function assertReportAccess(actor: User, def: ReportDefinition): void {
  assertCan(actor, 'view', 'report');
  if (actor.role === 'BUILDING_MANAGER' && !def.managerAllowed) {
    throw new AuthorizationError(
      `Building Managers cannot access financial report "${def.title}".`
    );
  }
}

function getScopedBuildingIds(actor: User, requestedBuildingId?: string | 'ALL'): Set<string> | null {
  if (actor.role === 'BUILDING_MANAGER') {
    const allowed = new Set(actor.assignedBuildingIds);
    if (requestedBuildingId && requestedBuildingId !== 'ALL') {
      if (!allowed.has(requestedBuildingId)) {
        throw new AuthorizationError('You do not have access to the selected building.');
      }
      return new Set([requestedBuildingId]);
    }
    return allowed;
  }
  if (requestedBuildingId && requestedBuildingId !== 'ALL') {
    return new Set([requestedBuildingId]);
  }
  return null;
}

function monthlyNormalizedRent(rentAmountMinor: number, frequency: 'MONTHLY' | 'QUARTERLY' | 'YEARLY'): number {
  if (frequency === 'MONTHLY') return rentAmountMinor;
  if (frequency === 'QUARTERLY') return Math.round(rentAmountMinor / 3);
  return Math.round(rentAmountMinor / 12);
}

export const reportService = {
  listAvailableReports(actor: User): ReportDefinition[] {
    assertCan(actor, 'view', 'report');
    if (actor.role === 'BUILDING_MANAGER') {
      return REPORT_DEFINITIONS.filter((d) => d.managerAllowed);
    }
    return REPORT_DEFINITIONS;
  },

  getDefinition(reportId: string): ReportDefinition {
    const def = REPORT_DEFINITIONS.find((d) => d.id === reportId);
    if (!def) {
      throw new ValidationError(`Report "${reportId}" does not exist.`);
    }
    return def;
  },

  runReport(actor: User, reportId: string, filter: ReportFilter = {}): ReportResult {
    const def = this.getDefinition(reportId);
    assertReportAccess(actor, def);

    const orgId = actor.organizationId;
    const org = organizationRepository.findById(orgId);
    const currency: CurrencyCode = org?.currency ?? 'AED';
    const today = todayIsoDate();
    const scopedBuildings = getScopedBuildingIds(actor, filter.buildingId);

    const buildings = buildingRepository.findAll(orgId);
    const buildingMap = new Map(buildings.map((b) => [b.id, b]));
    const units = unitRepository.findAll(orgId).filter((u) => !u.archived);
    const allowedUnits = scopedBuildings
      ? units.filter((u) => scopedBuildings.has(u.buildingId))
      : units;
    const unitMap = new Map(units.map((u) => [u.id, u]));
    const allowedUnitIds = new Set(allowedUnits.map((u) => u.id));

    const tenants = tenantRepository.findAll(orgId);
    const tenantMap = new Map(tenants.map((t) => [t.id, t]));
    const owners = ownerRepository.findAll(orgId);
    const ownerMap = new Map(owners.map((o) => [o.id, o]));
    const leases = leaseRepository.findAll(orgId);
    const invoices = invoiceRepository.findAll(orgId);
    const payments = paymentRepository.findAll(orgId);
    const entries = ledgerRepository.findAll(orgId);
    const tickets = maintenanceTicketRepository.findAll(orgId);
    const vendorJobs = vendorJobRepository.findAll(orgId);
    const vendors = vendorRepository.findAll(orgId);
    const vendorMap = new Map(vendors.map((v) => [v.id, v]));
    const settlements = depositSettlementRepository.findAll(orgId);

    const inDateRange = (isoDate: string): boolean => {
      const d = isoDate.slice(0, 10);
      if (filter.dateFrom && d < filter.dateFrom) return false;
      if (filter.dateTo && d > filter.dateTo) return false;
      return true;
    };

    const generatedAt = new Date().toISOString();

    // 1. RENT ROLL
    if (def.id === 'rent_roll') {
      const columns: ReportColumn[] = [
        { key: 'building', label: 'Building', csvHeader: 'Building', align: 'left', format: 'text' },
        { key: 'unit', label: 'Unit', csvHeader: 'Unit', align: 'left', format: 'text' },
        { key: 'tenant', label: 'Tenant', csvHeader: 'Tenant', align: 'left', format: 'text' },
        { key: 'status', label: 'Status', csvHeader: 'Status', align: 'left', format: 'text' },
        { key: 'frequency', label: 'Frequency', csvHeader: 'Frequency', align: 'left', format: 'text' },
        { key: 'startDate', label: 'Start Date', csvHeader: 'Start Date', align: 'left', format: 'date' },
        { key: 'endDate', label: 'End Date', csvHeader: 'End Date', align: 'left', format: 'date' },
        { key: 'contractRentMinor', label: 'Contract Rent', csvHeader: 'Contract Rent', align: 'right', format: 'money' },
        { key: 'monthlyEqMinor', label: 'Monthly Equiv.', csvHeader: 'Monthly Equivalent', align: 'right', format: 'money' },
      ];

      const active = leases
        .filter(
          (l) =>
            (l.status === 'ACTIVE' || l.status === 'EXPIRING') &&
            allowedUnitIds.has(l.unitId)
        )
        .sort((a, b) => a.startDate.localeCompare(b.startDate));

      let totalContract = 0;
      let totalMonthly = 0;

      const rows: ReportRow[] = active.map((l) => {
        const u = unitMap.get(l.unitId);
        const b = u ? buildingMap.get(u.buildingId) : undefined;
        const t = tenantMap.get(l.tenantId);
        const monthly = monthlyNormalizedRent(l.rentAmountMinor, l.frequency);
        totalContract += l.rentAmountMinor;
        totalMonthly += monthly;
        return {
          id: l.id,
          drilldownTo: `/leases/${l.id}`,
          cells: {
            building: b?.name ?? 'Building',
            unit: u?.unitNumber ?? l.unitId,
            tenant: t?.fullName ?? l.tenantId,
            status: l.status,
            frequency: l.frequency,
            startDate: l.startDate,
            endDate: l.endDate,
            contractRentMinor: l.rentAmountMinor,
            monthlyEqMinor: monthly,
          },
        };
      });

      return {
        definition: def,
        currency,
        generatedAt,
        columns,
        rows,
        totals: {
          building: `Total (${rows.length} leases)`,
          unit: '',
          tenant: '',
          status: '',
          frequency: '',
          startDate: '',
          endDate: '',
          contractRentMinor: totalContract,
          monthlyEqMinor: totalMonthly,
        },
        kpis: [
          { label: 'Active Leases', value: String(rows.length) },
          { label: 'Monthly Rent Roll', value: String(totalMonthly) },
        ],
      };
    }

    // 2. ARREARS AGING
    if (def.id === 'arrears_aging') {
      const columns: ReportColumn[] = [
        { key: 'invoiceNumber', label: 'Invoice #', csvHeader: 'Invoice Number', align: 'left', format: 'text' },
        { key: 'building', label: 'Building', csvHeader: 'Building', align: 'left', format: 'text' },
        { key: 'unit', label: 'Unit', csvHeader: 'Unit', align: 'left', format: 'text' },
        { key: 'tenant', label: 'Tenant', csvHeader: 'Tenant', align: 'left', format: 'text' },
        { key: 'dueDate', label: 'Due Date', csvHeader: 'Due Date', align: 'left', format: 'date' },
        { key: 'bucket', label: 'Aging Bucket', csvHeader: 'Aging Bucket', align: 'left', format: 'text' },
        { key: 'daysPastDue', label: 'Days Past Due', csvHeader: 'Days Past Due', align: 'right', format: 'number' },
        { key: 'balanceMinor', label: 'Open Balance', csvHeader: 'Open Balance', align: 'right', format: 'money' },
      ];

      const openInvoices = invoices
        .filter(
          (i) =>
            i.status !== 'VOID' &&
            i.status !== 'DRAFT' &&
            i.balanceMinor > 0 &&
            allowedUnitIds.has(i.unitId)
        )
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

      const buckets = {
        current: { label: 'Current / Not Yet Overdue', amountMinor: 0, count: 0 },
        b0to30: { label: '0–30 Days', amountMinor: 0, count: 0 },
        b31to60: { label: '31–60 Days', amountMinor: 0, count: 0 },
        b61to90: { label: '61–90 Days', amountMinor: 0, count: 0 },
        b90plus: { label: '90+ Days', amountMinor: 0, count: 0 },
      };

      const rows: ReportRow[] = openInvoices.map((inv) => {
        const u = unitMap.get(inv.unitId);
        const b = u ? buildingMap.get(u.buildingId) : undefined;
        const t = tenantMap.get(inv.tenantId);
        const isOverdue = inv.status === 'OVERDUE' || inv.dueDate < today;
        const daysPast = isOverdue ? Math.max(0, diffDaysBetween(inv.dueDate, today)) : 0;

        let bucketLabel = buckets.current.label;
        if (!isOverdue) {
          buckets.current.amountMinor += inv.balanceMinor;
          buckets.current.count += 1;
        } else if (daysPast <= 30) {
          bucketLabel = buckets.b0to30.label;
          buckets.b0to30.amountMinor += inv.balanceMinor;
          buckets.b0to30.count += 1;
        } else if (daysPast <= 60) {
          bucketLabel = buckets.b31to60.label;
          buckets.b31to60.amountMinor += inv.balanceMinor;
          buckets.b31to60.count += 1;
        } else if (daysPast <= 90) {
          bucketLabel = buckets.b61to90.label;
          buckets.b61to90.amountMinor += inv.balanceMinor;
          buckets.b61to90.count += 1;
        } else {
          bucketLabel = buckets.b90plus.label;
          buckets.b90plus.amountMinor += inv.balanceMinor;
          buckets.b90plus.count += 1;
        }

        return {
          id: inv.id,
          drilldownTo: `/billing/invoices/${inv.id}`,
          cells: {
            invoiceNumber: inv.number,
            building: b?.name ?? 'Building',
            unit: u?.unitNumber ?? inv.unitId,
            tenant: t?.fullName ?? inv.tenantId,
            dueDate: inv.dueDate,
            bucket: bucketLabel,
            daysPastDue: daysPast,
            balanceMinor: inv.balanceMinor,
          },
        };
      });

      const totalOpen = openInvoices.reduce((s, i) => s + i.balanceMinor, 0);
      const ledgerAr = ledgerService.getAccountBalanceSummary(orgId, 'ACCOUNTS_RECEIVABLE').debitMinusCreditMinor;
      const agingList = [buckets.current, buckets.b0to30, buckets.b31to60, buckets.b61to90, buckets.b90plus].map(
        (b) => ({
          ...b,
          percent: totalOpen > 0 ? Math.round((b.amountMinor / totalOpen) * 100) : 0,
        })
      );

      const reconciliationNote =
        scopedBuildings === null
          ? totalOpen === ledgerAr
            ? `Reconciled with Accounts Receivable ledger (${totalOpen} minor units).`
            : `AR discrepancy: invoices (${totalOpen}) != ledger (${ledgerAr}).`
          : `Building-filtered view showing ${openInvoices.length} open invoices totaling ${totalOpen} minor units.`;

      return {
        definition: def,
        currency,
        generatedAt,
        columns,
        rows,
        totals: {
          invoiceNumber: `Total (${rows.length})`,
          building: '',
          unit: '',
          tenant: '',
          dueDate: '',
          bucket: '',
          daysPastDue: '',
          balanceMinor: totalOpen,
        },
        kpis: [{ label: 'Total Open Receivables', value: String(totalOpen) }],
        agingBreakdown: agingList,
        reconciliationNote,
      };
    }

    // 3. COLLECTIONS
    if (def.id === 'collections') {
      const columns: ReportColumn[] = [
        { key: 'date', label: 'Date', csvHeader: 'Date', align: 'left', format: 'date' },
        { key: 'building', label: 'Building', csvHeader: 'Building', align: 'left', format: 'text' },
        { key: 'unit', label: 'Unit', csvHeader: 'Unit', align: 'left', format: 'text' },
        { key: 'tenant', label: 'Tenant', csvHeader: 'Tenant', align: 'left', format: 'text' },
        { key: 'method', label: 'Method', csvHeader: 'Method', align: 'left', format: 'text' },
        { key: 'status', label: 'Status', csvHeader: 'Status', align: 'left', format: 'text' },
        { key: 'reference', label: 'Reference', csvHeader: 'Reference', align: 'left', format: 'text' },
        { key: 'amountMinor', label: 'Received', csvHeader: 'Amount Received', align: 'right', format: 'money' },
        { key: 'refundedMinor', label: 'Refunded', csvHeader: 'Refunded', align: 'right', format: 'money' },
        { key: 'netMinor', label: 'Net Collected', csvHeader: 'Net Collected', align: 'right', format: 'money' },
      ];

      const filtered = payments
        .filter((p) => allowedUnitIds.has(p.unitId) && inDateRange(p.receivedAt))
        .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));

      let sumAmt = 0;
      let sumRef = 0;
      let sumNet = 0;

      const rows: ReportRow[] = filtered.map((p) => {
        const u = unitMap.get(p.unitId);
        const b = u ? buildingMap.get(u.buildingId) : undefined;
        const t = tenantMap.get(p.tenantId);
        const settled =
          p.status === 'SUCCEEDED' ||
          p.status === 'PARTIALLY_REFUNDED' ||
          p.status === 'REFUNDED';
        const net = settled ? Math.max(0, p.amountMinor - p.refundedMinor) : 0;
        if (settled) {
          sumAmt += p.amountMinor;
          sumRef += p.refundedMinor;
          sumNet += net;
        }
        return {
          id: p.id,
          drilldownTo: `/billing/invoices/${p.invoiceId}`,
          cells: {
            date: p.receivedAt.slice(0, 10),
            building: b?.name ?? 'Building',
            unit: u?.unitNumber ?? p.unitId,
            tenant: t?.fullName ?? p.tenantId,
            method: p.method,
            status: p.status,
            reference: p.reference,
            amountMinor: p.amountMinor,
            refundedMinor: p.refundedMinor,
            netMinor: net,
          },
        };
      });

      return {
        definition: def,
        currency,
        generatedAt,
        columns,
        rows,
        totals: {
          date: `Total (${rows.length})`,
          building: '',
          unit: '',
          tenant: '',
          method: '',
          status: '',
          reference: '',
          amountMinor: sumAmt,
          refundedMinor: sumRef,
          netMinor: sumNet,
        },
        kpis: [{ label: 'Net Collected', value: String(sumNet) }],
      };
    }

    // 4. OCCUPANCY & VACANCY (with vacancy loss estimate)
    if (def.id === 'occupancy_vacancy') {
      const columns: ReportColumn[] = [
        { key: 'building', label: 'Building', csvHeader: 'Building', align: 'left', format: 'text' },
        { key: 'totalUnits', label: 'Units', csvHeader: 'Total Units', align: 'right', format: 'number' },
        { key: 'occupied', label: 'Occupied', csvHeader: 'Occupied', align: 'right', format: 'number' },
        { key: 'vacant', label: 'Vacant', csvHeader: 'Vacant', align: 'right', format: 'number' },
        { key: 'maintenance', label: 'Maintenance', csvHeader: 'Maintenance', align: 'right', format: 'number' },
        { key: 'reserved', label: 'Reserved', csvHeader: 'Reserved', align: 'right', format: 'number' },
        { key: 'occupancyPct', label: 'Occupancy %', csvHeader: 'Occupancy Percent', align: 'right', format: 'percent' },
        { key: 'vacancyLossMinor', label: 'Est. Monthly Vacancy Loss', csvHeader: 'Est Monthly Vacancy Loss', align: 'right', format: 'money' },
      ];

      const relevantBuildings = buildings.filter((b) =>
        scopedBuildings ? scopedBuildings.has(b.id) : true
      );

      let totUnits = 0;
      let totOcc = 0;
      let totVac = 0;
      let totMnt = 0;
      let totRes = 0;
      let totLoss = 0;

      const rows: ReportRow[] = relevantBuildings.map((b) => {
        const bUnits = allowedUnits.filter((u) => u.buildingId === b.id);
        const occ = bUnits.filter((u) => u.status === 'OCCUPIED').length;
        const vac = bUnits.filter((u) => u.status === 'VACANT').length;
        const mnt = bUnits.filter((u) => u.status === 'MAINTENANCE').length;
        const res = bUnits.filter((u) => u.status === 'RESERVED').length;
        const pct = bUnits.length > 0 ? Math.round((occ / bUnits.length) * 100) : 0;
        const lossMinor = bUnits
          .filter((u) => u.status === 'VACANT' || u.status === 'MAINTENANCE')
          .reduce((s, u) => s + u.baseRentMinor, 0);

        totUnits += bUnits.length;
        totOcc += occ;
        totVac += vac;
        totMnt += mnt;
        totRes += res;
        totLoss += lossMinor;

        return {
          id: b.id,
          drilldownTo: `/buildings/${b.id}`,
          cells: {
            building: b.name,
            totalUnits: bUnits.length,
            occupied: occ,
            vacant: vac,
            maintenance: mnt,
            reserved: res,
            occupancyPct: pct,
            vacancyLossMinor: lossMinor,
          },
        };
      });

      return {
        definition: def,
        currency,
        generatedAt,
        columns,
        rows,
        totals: {
          building: 'Portfolio Total',
          totalUnits: totUnits,
          occupied: totOcc,
          vacant: totVac,
          maintenance: totMnt,
          reserved: totRes,
          occupancyPct: totUnits > 0 ? Math.round((totOcc / totUnits) * 100) : 0,
          vacancyLossMinor: totLoss,
        },
        kpis: [
          { label: 'Vacant + Maint Units', value: String(totVac + totMnt) },
          { label: 'Monthly Vacancy Loss', value: String(totLoss) },
        ],
      };
    }

    // 5. LEASE EXPIRY & RENEWALS
    if (def.id === 'lease_expiry') {
      const columns: ReportColumn[] = [
        { key: 'building', label: 'Building', csvHeader: 'Building', align: 'left', format: 'text' },
        { key: 'unit', label: 'Unit', csvHeader: 'Unit', align: 'left', format: 'text' },
        { key: 'tenant', label: 'Tenant', csvHeader: 'Tenant', align: 'left', format: 'text' },
        { key: 'status', label: 'Status', csvHeader: 'Status', align: 'left', format: 'text' },
        { key: 'endDate', label: 'End Date', csvHeader: 'End Date', align: 'left', format: 'date' },
        { key: 'daysRemaining', label: 'Days Remaining', csvHeader: 'Days Remaining', align: 'right', format: 'number' },
        { key: 'autoRenew', label: 'Auto-Renew', csvHeader: 'Auto Renew', align: 'left', format: 'text' },
        { key: 'rentMinor', label: 'Rent', csvHeader: 'Rent', align: 'right', format: 'money' },
      ];

      const horizon90 = addDaysIso(today, 90);
      const expiring = leases
        .filter(
          (l) =>
            allowedUnitIds.has(l.unitId) &&
            (l.status === 'EXPIRING' ||
              l.status === 'EXPIRED' ||
              (l.status === 'ACTIVE' && l.endDate <= horizon90))
        )
        .sort((a, b) => a.endDate.localeCompare(b.endDate));

      const rows: ReportRow[] = expiring.map((l) => {
        const u = unitMap.get(l.unitId);
        const b = u ? buildingMap.get(u.buildingId) : undefined;
        const t = tenantMap.get(l.tenantId);
        return {
          id: l.id,
          drilldownTo: `/leases/${l.id}`,
          cells: {
            building: b?.name ?? 'Building',
            unit: u?.unitNumber ?? l.unitId,
            tenant: t?.fullName ?? l.tenantId,
            status: l.status,
            endDate: l.endDate,
            daysRemaining: diffDaysBetween(today, l.endDate),
            autoRenew: l.autoRenew ? 'Yes' : 'No',
            rentMinor: l.rentAmountMinor,
          },
        };
      });

      return {
        definition: def,
        currency,
        generatedAt,
        columns,
        rows,
        totals: null,
        kpis: [{ label: 'Expiring / Expired Leases', value: String(rows.length) }],
      };
    }

    // 6. INCOME VS EXPENSE (Admin only, Ledger-derived)
    if (def.id === 'income_vs_expense') {
      const columns: ReportColumn[] = [
        { key: 'month', label: 'Month', csvHeader: 'Month', align: 'left', format: 'text' },
        { key: 'commissionMinor', label: 'Commission Income', csvHeader: 'Commission Income', align: 'right', format: 'money' },
        { key: 'feeIncomeMinor', label: 'Late & Bounce Fees', csvHeader: 'Fee Income', align: 'right', format: 'money' },
        { key: 'maintenanceExpenseMinor', label: 'Agency Maint. Expense', csvHeader: 'Maintenance Expense', align: 'right', format: 'money' },
        { key: 'netOperatingMinor', label: 'Net Agency Operating', csvHeader: 'Net Agency Operating', align: 'right', format: 'money' },
      ];

      const byMonth = new Map<string, { comm: number; fees: number; exp: number }>();
      for (const e of entries) {
        if (!inDateRange(e.date)) continue;
        const ym = e.date.slice(0, 7);
        const b = byMonth.get(ym) ?? { comm: 0, fees: 0, exp: 0 };
        if (e.account === 'AGENCY_COMMISSION') b.comm += e.creditMinor - e.debitMinor;
        if (e.account === 'LATE_FEE_INCOME' || e.account === 'BOUNCE_FEE_INCOME') {
          b.fees += e.creditMinor - e.debitMinor;
        }
        if (e.account === 'MAINTENANCE_EXPENSE') {
          b.exp += e.debitMinor - e.creditMinor;
        }
        byMonth.set(ym, b);
      }

      const sortedMonths = Array.from(byMonth.keys()).sort();
      let tComm = 0;
      let tFees = 0;
      let tExp = 0;

      const rows: ReportRow[] = sortedMonths.map((ym) => {
        const d = byMonth.get(ym)!;
        const net = d.comm + d.fees - d.exp;
        tComm += d.comm;
        tFees += d.fees;
        tExp += d.exp;
        return {
          id: ym,
          drilldownTo: '/billing/ledger',
          cells: {
            month: ym,
            commissionMinor: d.comm,
            feeIncomeMinor: d.fees,
            maintenanceExpenseMinor: d.exp,
            netOperatingMinor: net,
          },
        };
      });

      return {
        definition: def,
        currency,
        generatedAt,
        columns,
        rows,
        totals: {
          month: 'Total',
          commissionMinor: tComm,
          feeIncomeMinor: tFees,
          maintenanceExpenseMinor: tExp,
          netOperatingMinor: tComm + tFees - tExp,
        },
        kpis: [{ label: 'Net Operating Income', value: String(tComm + tFees - tExp) }],
      };
    }

    // 7. AGENCY PROFITABILITY (Admin only, Ledger-derived)
    if (def.id === 'agency_profitability') {
      const columns: ReportColumn[] = [
        { key: 'month', label: 'Month', csvHeader: 'Month', align: 'left', format: 'text' },
        { key: 'grossRentClearedMinor', label: 'Rent Cleared', csvHeader: 'Rent Cleared', align: 'right', format: 'money' },
        { key: 'commissionMinor', label: 'Commission Earned', csvHeader: 'Commission Earned', align: 'right', format: 'money' },
        { key: 'feeRevenueMinor', label: 'Fee Revenue', csvHeader: 'Fee Revenue', align: 'right', format: 'money' },
        { key: 'agencyMaintMinor', label: 'Unrecovered Maint.', csvHeader: 'Unrecovered Maintenance', align: 'right', format: 'money' },
        { key: 'netProfitMinor', label: 'Net Profit', csvHeader: 'Net Profit', align: 'right', format: 'money' },
        { key: 'marginPct', label: 'Margin %', csvHeader: 'Margin Percent', align: 'right', format: 'percent' },
      ];

      const byMonth = new Map<string, { rent: number; comm: number; fees: number; maint: number }>();
      for (const e of entries) {
        if (!inDateRange(e.date)) continue;
        const ym = e.date.slice(0, 7);
        const b = byMonth.get(ym) ?? { rent: 0, comm: 0, fees: 0, maint: 0 };
        if (e.account === 'RENT_CLEARING') b.rent += e.debitMinor; // rent allocated out on cash receipt
        if (e.account === 'AGENCY_COMMISSION') b.comm += e.creditMinor - e.debitMinor;
        if (e.account === 'LATE_FEE_INCOME' || e.account === 'BOUNCE_FEE_INCOME') {
          b.fees += e.creditMinor - e.debitMinor;
        }
        if (e.account === 'MAINTENANCE_EXPENSE') {
          b.maint += e.debitMinor - e.creditMinor;
        }
        byMonth.set(ym, b);
      }

      let tRent = 0;
      let tComm = 0;
      let tFees = 0;
      let tMaint = 0;

      const rows: ReportRow[] = Array.from(byMonth.keys())
        .sort()
        .map((ym) => {
          const d = byMonth.get(ym)!;
          const totalRev = d.comm + d.fees;
          const profit = totalRev - d.maint;
          const margin = totalRev > 0 ? Math.round((profit / totalRev) * 100) : 0;
          tRent += d.rent;
          tComm += d.comm;
          tFees += d.fees;
          tMaint += d.maint;
          return {
            id: ym,
            cells: {
              month: ym,
              grossRentClearedMinor: d.rent,
              commissionMinor: d.comm,
              feeRevenueMinor: d.fees,
              agencyMaintMinor: d.maint,
              netProfitMinor: profit,
              marginPct: margin,
            },
          };
        });

      const totRev = tComm + tFees;
      const totProfit = totRev - tMaint;
      return {
        definition: def,
        currency,
        generatedAt,
        columns,
        rows,
        totals: {
          month: 'Total',
          grossRentClearedMinor: tRent,
          commissionMinor: tComm,
          feeRevenueMinor: tFees,
          agencyMaintMinor: tMaint,
          netProfitMinor: totProfit,
          marginPct: totRev > 0 ? Math.round((totProfit / totRev) * 100) : 0,
        },
        kpis: [{ label: 'Agency Net Profit', value: String(totProfit) }],
      };
    }

    // 8. OWNER LEDGER (Admin only)
    if (def.id === 'owner_ledger') {
      const columns: ReportColumn[] = [
        { key: 'date', label: 'Date', csvHeader: 'Date', align: 'left', format: 'date' },
        { key: 'owner', label: 'Owner', csvHeader: 'Owner', align: 'left', format: 'text' },
        { key: 'refType', label: 'Ref Type', csvHeader: 'Reference Type', align: 'left', format: 'text' },
        { key: 'memo', label: 'Memo', csvHeader: 'Memo', align: 'left', format: 'text' },
        { key: 'creditMinor', label: 'Credit (+)', csvHeader: 'Credit', align: 'right', format: 'money' },
        { key: 'debitMinor', label: 'Debit (-)', csvHeader: 'Debit', align: 'right', format: 'money' },
        { key: 'runningBalanceMinor', label: 'Running Payable', csvHeader: 'Running Balance', align: 'right', format: 'money' },
      ];

      const relevant = entries
        .filter(
          (e) =>
            e.account === 'OWNER_PAYABLE' &&
            inDateRange(e.date) &&
            (!filter.ownerId || filter.ownerId === 'ALL' || e.ownerId === filter.ownerId)
        )
        .sort((a, b) => {
          const cmp = a.date.localeCompare(b.date);
          return cmp !== 0 ? cmp : a.createdAt.localeCompare(b.createdAt);
        });

      const runningByOwner = new Map<string, number>();
      let tCredit = 0;
      let tDebit = 0;

      const rows: ReportRow[] = relevant.map((e: LedgerEntry) => {
        const key = e.ownerId ?? 'UNASSIGNED';
        const nextBal = (runningByOwner.get(key) ?? 0) + (e.creditMinor - e.debitMinor);
        runningByOwner.set(key, nextBal);
        tCredit += e.creditMinor;
        tDebit += e.debitMinor;
        return {
          id: e.id,
          drilldownTo: e.ownerId ? `/owners/${e.ownerId}` : '/billing/ledger',
          cells: {
            date: e.date,
            owner: e.ownerId ? ownerMap.get(e.ownerId)?.fullName ?? e.ownerId : 'Unassigned',
            refType: e.refType,
            memo: e.memo,
            creditMinor: e.creditMinor,
            debitMinor: e.debitMinor,
            runningBalanceMinor: nextBal,
          },
        };
      });

      return {
        definition: def,
        currency,
        generatedAt,
        columns,
        rows,
        totals: {
          date: `Total (${rows.length})`,
          owner: '',
          refType: '',
          memo: '',
          creditMinor: tCredit,
          debitMinor: tDebit,
          runningBalanceMinor: tCredit - tDebit,
        },
        kpis: [{ label: 'Net Owner Payable Activity', value: String(tCredit - tDebit) }],
      };
    }

    // 9. TENANT STATEMENT OF ACCOUNT (Admin)
    if (def.id === 'tenant_statement') {
      const columns: ReportColumn[] = [
        { key: 'date', label: 'Date', csvHeader: 'Date', align: 'left', format: 'date' },
        { key: 'tenant', label: 'Tenant', csvHeader: 'Tenant', align: 'left', format: 'text' },
        { key: 'unit', label: 'Unit', csvHeader: 'Unit', align: 'left', format: 'text' },
        { key: 'type', label: 'Type', csvHeader: 'Entry Type', align: 'left', format: 'text' },
        { key: 'reference', label: 'Reference', csvHeader: 'Reference', align: 'left', format: 'text' },
        { key: 'chargeMinor', label: 'Charge (+)', csvHeader: 'Charge', align: 'right', format: 'money' },
        { key: 'creditMinor', label: 'Payment / Credit (-)', csvHeader: 'Credit', align: 'right', format: 'money' },
        { key: 'balanceMinor', label: 'Running Balance', csvHeader: 'Running Balance', align: 'right', format: 'money' },
      ];

      interface TxItem {
        id: string;
        date: string;
        tenantId: string;
        unitId: string;
        type: string;
        reference: string;
        chargeMinor: number;
        creditMinor: number;
        drilldownTo: string;
      }

      const items: TxItem[] = [];
      for (const inv of invoices) {
        if (inv.status === 'VOID' || inv.status === 'DRAFT') continue;
        if (!allowedUnitIds.has(inv.unitId)) continue;
        if (filter.tenantId && filter.tenantId !== 'ALL' && inv.tenantId !== filter.tenantId) {
          continue;
        }
        const d = inv.createdAt.slice(0, 10) || inv.dueDate;
        if (!inDateRange(d)) continue;
        items.push({
          id: `stmt_inv_${inv.id}`,
          date: d,
          tenantId: inv.tenantId,
          unitId: inv.unitId,
          type: `INVOICE (${inv.type})`,
          reference: inv.number,
          chargeMinor: inv.amountMinor,
          creditMinor: 0,
          drilldownTo: `/billing/invoices/${inv.id}`,
        });
      }

      for (const pay of payments) {
        if (
          pay.status !== 'SUCCEEDED' &&
          pay.status !== 'PARTIALLY_REFUNDED' &&
          pay.status !== 'REFUNDED'
        ) {
          continue;
        }
        if (!allowedUnitIds.has(pay.unitId)) continue;
        if (filter.tenantId && filter.tenantId !== 'ALL' && pay.tenantId !== filter.tenantId) {
          continue;
        }
        const d = pay.receivedAt.slice(0, 10);
        if (!inDateRange(d)) continue;
        const netPaid = Math.max(0, pay.amountMinor - pay.refundedMinor);
        items.push({
          id: `stmt_pay_${pay.id}`,
          date: d,
          tenantId: pay.tenantId,
          unitId: pay.unitId,
          type: `PAYMENT (${pay.method})`,
          reference: pay.reference,
          chargeMinor: 0,
          creditMinor: netPaid,
          drilldownTo: `/billing/invoices/${pay.invoiceId}`,
        });
      }

      items.sort((a, b) => a.date.localeCompare(b.date));
      const runningByTenant = new Map<string, number>();
      let tCharge = 0;
      let tCredit = 0;

      const rows: ReportRow[] = items.map((item) => {
        const next = (runningByTenant.get(item.tenantId) ?? 0) + item.chargeMinor - item.creditMinor;
        runningByTenant.set(item.tenantId, next);
        tCharge += item.chargeMinor;
        tCredit += item.creditMinor;
        return {
          id: item.id,
          drilldownTo: item.drilldownTo,
          cells: {
            date: item.date,
            tenant: tenantMap.get(item.tenantId)?.fullName ?? item.tenantId,
            unit: unitMap.get(item.unitId)?.unitNumber ?? item.unitId,
            type: item.type,
            reference: item.reference,
            chargeMinor: item.chargeMinor,
            creditMinor: item.creditMinor,
            balanceMinor: next,
          },
        };
      });

      return {
        definition: def,
        currency,
        generatedAt,
        columns,
        rows,
        totals: {
          date: `Total (${rows.length})`,
          tenant: '',
          unit: '',
          type: '',
          reference: '',
          chargeMinor: tCharge,
          creditMinor: tCredit,
          balanceMinor: tCharge - tCredit,
        },
        kpis: [{ label: 'Net Tenant Balance', value: String(tCharge - tCredit) }],
      };
    }

    // 10. DEPOSITS HELD (Admin only, Reconciled to DEPOSITS_HELD)
    if (def.id === 'deposits_held') {
      const columns: ReportColumn[] = [
        { key: 'invoiceNumber', label: 'Deposit Invoice', csvHeader: 'Deposit Invoice', align: 'left', format: 'text' },
        { key: 'building', label: 'Building', csvHeader: 'Building', align: 'left', format: 'text' },
        { key: 'unit', label: 'Unit', csvHeader: 'Unit', align: 'left', format: 'text' },
        { key: 'tenant', label: 'Tenant', csvHeader: 'Tenant', align: 'left', format: 'text' },
        { key: 'settlementStatus', label: 'Settlement Status', csvHeader: 'Settlement Status', align: 'left', format: 'text' },
        { key: 'issuedMinor', label: 'Issued Liability', csvHeader: 'Issued Liability', align: 'right', format: 'money' },
        { key: 'settledMinor', label: 'Settled', csvHeader: 'Settled', align: 'right', format: 'money' },
        { key: 'heldMinor', label: 'Deposits Held', csvHeader: 'Deposits Held', align: 'right', format: 'money' },
      ];

      const completedByLease = new Map(
        settlements
          .filter((s) => s.status === 'COMPLETED')
          .map((s) => [s.leaseId, s])
      );

      const depositInvs = invoices.filter(
        (i) =>
          i.type === 'DEPOSIT' &&
          i.status !== 'VOID' &&
          i.status !== 'DRAFT' &&
          allowedUnitIds.has(i.unitId)
      );

      let sumIssued = 0;
      let sumSettled = 0;
      let sumHeld = 0;

      const rows: ReportRow[] = depositInvs.map((inv) => {
        const u = unitMap.get(inv.unitId);
        const b = u ? buildingMap.get(u.buildingId) : undefined;
        const t = tenantMap.get(inv.tenantId);
        const settled = completedByLease.get(inv.leaseId);
        const settledAmt = settled ? settled.depositHeldMinor : 0;
        const heldAmt = inv.amountMinor - settledAmt;
        sumIssued += inv.amountMinor;
        sumSettled += settledAmt;
        sumHeld += heldAmt;
        return {
          id: inv.id,
          drilldownTo: `/leases/${inv.leaseId}`,
          cells: {
            invoiceNumber: inv.number,
            building: b?.name ?? 'Building',
            unit: u?.unitNumber ?? inv.unitId,
            tenant: t?.fullName ?? inv.tenantId,
            settlementStatus: settled ? 'SETTLED' : 'HELD',
            issuedMinor: inv.amountMinor,
            settledMinor: settledAmt,
            heldMinor: heldAmt,
          },
        };
      });

      const ledgerHeld = ledgerService.getAccountBalanceSummary(orgId, 'DEPOSITS_HELD').creditMinusDebitMinor;
      const reconciliationNote =
        scopedBuildings === null
          ? sumHeld === ledgerHeld
            ? `Reconciled with DEPOSITS_HELD ledger account (${ledgerHeld} minor units).`
            : `Deposit mismatch: subledger (${sumHeld}) != DEPOSITS_HELD (${ledgerHeld}).`
          : `Building-filtered deposits held: ${sumHeld} minor units.`;

      return {
        definition: def,
        currency,
        generatedAt,
        columns,
        rows,
        totals: {
          invoiceNumber: `Total (${rows.length})`,
          building: '',
          unit: '',
          tenant: '',
          settlementStatus: '',
          issuedMinor: sumIssued,
          settledMinor: sumSettled,
          heldMinor: sumHeld,
        },
        kpis: [{ label: 'Deposits Held', value: String(sumHeld) }],
        reconciliationNote,
      };
    }

    // 11. MAINTENANCE COSTS & VENDOR PERFORMANCE
    if (def.id === 'maintenance_vendor') {
      const columns: ReportColumn[] = [
        { key: 'vendor', label: 'Vendor', csvHeader: 'Vendor', align: 'left', format: 'text' },
        { key: 'jobsDone', label: 'Jobs Completed', csvHeader: 'Jobs Completed', align: 'right', format: 'number' },
        { key: 'totalCostMinor', label: 'Total Spend', csvHeader: 'Total Spend', align: 'right', format: 'money' },
        { key: 'paidMinor', label: 'Paid to Vendor', csvHeader: 'Paid', align: 'right', format: 'money' },
        { key: 'unpaidMinor', label: 'Unpaid Payable', csvHeader: 'Unpaid Payable', align: 'right', format: 'money' },
        { key: 'avgRating', label: 'Avg Rating', csvHeader: 'Average Rating', align: 'right', format: 'number' },
      ];

      const ticketById = new Map(tickets.map((t) => [t.id, t]));
      let sumJobs = 0;
      let sumCost = 0;
      let sumPaid = 0;
      let sumUnpaid = 0;

      const rows: ReportRow[] = vendors.map((v) => {
        const done = vendorJobs.filter((j) => {
          if (j.vendorId !== v.id || j.status !== 'DONE') return false;
          const t = ticketById.get(j.ticketId);
          if (!t) return false;
          if (scopedBuildings && !scopedBuildings.has(t.buildingId)) return false;
          if (j.completedAt && !inDateRange(j.completedAt)) return false;
          return true;
        });
        const total = done.reduce((s, j) => s + (j.finalCostMinor ?? 0), 0);
        const paid = done
          .filter((j) => Boolean(j.vendorPaidAt))
          .reduce((s, j) => s + (j.finalCostMinor ?? 0), 0);
        const unpaid = total - paid;
        const rated = tickets.filter((t) => t.vendorId === v.id && t.rating);
        const avg =
          rated.length > 0
            ? Math.round(
                (rated.reduce((s, t) => s + (t.rating?.stars ?? 0), 0) / rated.length) * 10
              ) / 10
            : v.ratingAvg ?? v.rating;

        sumJobs += done.length;
        sumCost += total;
        sumPaid += paid;
        sumUnpaid += unpaid;

        return {
          id: v.id,
          drilldownTo: '/vendors',
          cells: {
            vendor: vendorMap.get(v.id)?.companyName ?? v.id,
            jobsDone: done.length,
            totalCostMinor: total,
            paidMinor: paid,
            unpaidMinor: unpaid,
            avgRating: avg,
          },
        };
      });

      return {
        definition: def,
        currency,
        generatedAt,
        columns,
        rows,
        totals: {
          vendor: 'Total',
          jobsDone: sumJobs,
          totalCostMinor: sumCost,
          paidMinor: sumPaid,
          unpaidMinor: sumUnpaid,
          avgRating: '',
        },
        kpis: [{ label: 'Total Maintenance Spend', value: String(sumCost) }],
      };
    }

    // 12. UNIT PERFORMANCE
    const columns: ReportColumn[] = [
      { key: 'building', label: 'Building', csvHeader: 'Building', align: 'left', format: 'text' },
      { key: 'unit', label: 'Unit', csvHeader: 'Unit', align: 'left', format: 'text' },
      { key: 'status', label: 'Status', csvHeader: 'Status', align: 'left', format: 'text' },
      { key: 'billedRentMinor', label: 'Billed Rent', csvHeader: 'Billed Rent', align: 'right', format: 'money' },
      { key: 'collectedMinor', label: 'Collected Cash', csvHeader: 'Collected Cash', align: 'right', format: 'money' },
      { key: 'maintenanceMinor', label: 'Maintenance Cost', csvHeader: 'Maintenance Cost', align: 'right', format: 'money' },
      { key: 'netYieldMinor', label: 'Net Operating', csvHeader: 'Net Operating', align: 'right', format: 'money' },
    ];

    let sumBilled = 0;
    let sumCol = 0;
    let sumMaint = 0;

    const rows: ReportRow[] = allowedUnits.map((u) => {
      const b = buildingMap.get(u.buildingId);
      const billed = invoices
        .filter((i) => i.unitId === u.id && i.type === 'RENT' && i.status !== 'VOID' && i.status !== 'DRAFT')
        .reduce((s, i) => s + i.amountMinor, 0);
      const collected = payments
        .filter(
          (p) =>
            p.unitId === u.id &&
            (p.status === 'SUCCEEDED' || p.status === 'PARTIALLY_REFUNDED' || p.status === 'REFUNDED')
        )
        .reduce((s, p) => s + Math.max(0, p.amountMinor - p.refundedMinor), 0);
      const maint = tickets
        .filter((t) => t.unitId === u.id && t.status !== 'CANCELLED' && t.status !== 'REJECTED')
        .reduce((s, t) => s + (t.finalCostMinor ?? 0), 0);

      sumBilled += billed;
      sumCol += collected;
      sumMaint += maint;

      return {
        id: u.id,
        drilldownTo: `/units/${u.id}`,
        cells: {
          building: b?.name ?? 'Building',
          unit: u.unitNumber,
          status: u.status,
          billedRentMinor: billed,
          collectedMinor: collected,
          maintenanceMinor: maint,
          netYieldMinor: collected - maint,
        },
      };
    });

    return {
      definition: def,
      currency,
      generatedAt,
      columns,
      rows,
      totals: {
        building: `Total (${rows.length} units)`,
        unit: '',
        status: '',
        billedRentMinor: sumBilled,
        collectedMinor: sumCol,
        maintenanceMinor: sumMaint,
        netYieldMinor: sumCol - sumMaint,
      },
      kpis: [{ label: 'Portfolio Net Unit Yield', value: String(sumCol - sumMaint) }],
    };
  },

  exportReportCsv(actor: User, reportId: string, filter: ReportFilter = {}): string {
    const result = this.runReport(actor, reportId, filter);
    const dec = minorDecimals(result.currency);

    const headers = result.columns.map((c) => c.csvHeader);
    const formatCell = (col: ReportColumn, raw: string | number | undefined): string | number => {
      if (raw === undefined || raw === null) return '';
      if (col.format === 'money' && typeof raw === 'number') {
        return formatCsvDecimal(raw, dec);
      }
      return raw;
    };

    const rows: Array<Array<string | number>> = result.rows.map((r) =>
      result.columns.map((c) => formatCell(c, r.cells[c.key]))
    );

    if (result.totals) {
      rows.push(result.columns.map((c) => formatCell(c, result.totals![c.key])));
    }

    return buildCsv(headers, rows);
  },
};
