/**
 * Portal service strictly scoping portal data to the signed-in
 * TENANT, OWNER, or VENDOR user's own linked profile.
 * Step 3 enables Tenant invoice payment state & receipts and Owner
 * ledger-backed OWNER_PAYABLE collection metrics with masked tenant names.
 */
import type {
  ApprovalRequest,
  BillingSettings,
  Building,
  DepositSettlement,
  Document,
  GatewaySession,
  Invoice,
  Lease,
  MaintenanceTicket,
  Notification,
  NotificationPreference,
  Organization,
  OwnerProfile,
  Ownership,
  OwnerStatement,
  Payment,
  Payout,
  Receipt,
  TenantProfile,
  Unit,
  User,
  VendorJob,
  VendorProfile,
} from '@/src/domain/types';
import { todayIsoDate } from '@/src/lib/date';
import { AuthorizationError } from '@/src/lib/errors';
import { getOrgBillingSettings } from '@/src/lib/invoiceStatus';
import { getOrgMaintenanceSettings } from '@/src/lib/maintenanceSettings';
import {
  approvalRequestRepository,
  buildingRepository,
  depositSettlementRepository,
  documentRepository,
  gatewaySessionRepository,
  invoiceRepository,
  leaseRepository,
  ledgerRepository,
  maintenanceTicketRepository,
  organizationRepository,
  ownerRepository,
  ownershipRepository,
  ownerStatementRepository,
  paymentRepository,
  payoutRepository,
  receiptRepository,
  tenantRepository,
  unitRepository,
  vendorJobRepository,
  vendorRepository,
} from '@/src/repositories';
import { ledgerService } from './ledgerService';
import { notificationService } from './notificationService';
import { assertCan } from './permissionService';

export interface TenantPortalPaymentRow {
  payment: Payment;
  receipt: Receipt | null;
  invoiceNumber: string;
  unitNumber: string;
}

export interface TenantPortalTicketRow {
  ticket: MaintenanceTicket;
  buildingName: string;
  unitNumber: string | null;
  vendorName: string | null;
  activeJob: VendorJob | null;
}

export interface TenantPortalLeaseUnitOption {
  buildingId: string;
  buildingName: string;
  unitId: string;
  unitNumber: string;
}

export interface TenantStatementLine {
  id: string;
  date: string;
  type: 'INVOICE' | 'PAYMENT' | 'REFUND';
  reference: string;
  description: string;
  chargeMinor: number;
  creditMinor: number;
  runningBalanceMinor: number;
}

export interface TenantPortalData {
  organization: Organization | null;
  tenant: TenantProfile;
  currentLease: Lease | null;
  pastLeases: Lease[];
  nextDueInvoice: Invoice | null;
  outstandingMinor: number;
  overdueCount: number;
  invoices: Invoice[];
  payments: TenantPortalPaymentRow[];
  activeSessionByInvoiceId: Map<string, GatewaySession>;
  billingSettings: BillingSettings;
  unitMap: Map<string, Unit>;
  buildingMap: Map<string, Building>;
  documents: Document[];
  preference: NotificationPreference;
  notifications: Notification[];
  // Step 4 Maintenance
  tickets: TenantPortalTicketRow[];
  openTicketsCount: number;
  leaseUnits: TenantPortalLeaseUnitOption[];
  emergencyPhone: string;
  // Step 5 Statement of Account & Deposit Settlement
  statementOfAccount: TenantStatementLine[];
  statementClosingBalanceMinor: number;
  depositSettlements: DepositSettlement[];
}

export interface OwnerPortalUnitSummary {
  ownership: Ownership;
  unit: Unit;
  building: Building | null;
  activeLease: Lease | null;
  tenantName: string | null;
  totalBilledMinor: number;
  overdueCount: number;
  issuedCount: number;
  documents: Document[];
}

export interface OwnerRecentPaymentRow {
  paymentId: string;
  date: string;
  unitNumber: string;
  buildingName: string;
  invoiceNumber: string;
  maskedTenantName: string;
  grossAmountMinor: number;
  ownerShareMinor: number;
  method: Payment['method'];
  status: Payment['status'];
}

export interface OwnerPendingApprovalRow {
  approval: ApprovalRequest;
  ticket: MaintenanceTicket;
  buildingName: string;
  unitNumber: string | null;
  ownerSharePercent: number;
  ticketPhotos: Document[];
}

export interface OwnerUnitTicketRow {
  ticket: MaintenanceTicket;
  buildingName: string;
  unitNumber: string | null;
  vendorName: string | null;
  latestApproval: ApprovalRequest | null;
  ownerSharePercent: number;
}

export interface OwnerCashFlowPoint {
  monthKey: string;
  monthLabel: string;
  netCreditedMinor: number;
  maintenanceDebitMinor: number;
  payoutsMinor: number;
}

export interface OwnerPortalData {
  owner: OwnerProfile;
  ownedUnits: OwnerPortalUnitSummary[];
  collectedThisMonthMinor: number;
  collectedToDateMinor: number;
  outstandingMinor: number;
  recentPayments: OwnerRecentPaymentRow[];
  documents: Document[];
  preference: NotificationPreference;
  notifications: Notification[];
  // Step 4 Maintenance
  pendingApprovals: OwnerPendingApprovalRow[];
  unitTickets: OwnerUnitTicketRow[];
  maintenanceSpendMinor: number;
  // Step 5 Statements, Payouts, Cash Flow & Deposits Held
  statements: OwnerStatement[];
  payouts: Payout[];
  currentPayableBalanceMinor: number;
  depositsHeldForUnitsMinor: number;
  cashFlow12Months: OwnerCashFlowPoint[];
}

export interface VendorPortalJobRow {
  job: VendorJob;
  ticket: MaintenanceTicket;
  buildingName: string;
  unitNumber: string | null;
  tenantContact: {
    firstName: string | null;
    phone: string | null;
  };
  ticketPhotos: Document[];
  beforePhotos: Document[];
  afterPhotos: Document[];
  invoiceDoc: Document | null;
}

export interface VendorPortalData {
  vendor: VendorProfile;
  documents: Document[];
  notifications: Notification[];
  preference: NotificationPreference;
  jobs: VendorPortalJobRow[];
  earnings: {
    completedCount: number;
    totalEarnedMinor: number;
    paidMinor: number;
    unpaidMinor: number;
    ledgerPayableBalanceMinor: number;
  };
}

function maskTenantName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'Tenant';
  if (parts.length === 1) return parts[0];
  const first = parts[0];
  const lastInitial = parts[parts.length - 1][0]?.toUpperCase() ?? '';
  return lastInitial ? `${first} ${lastInitial}.` : first;
}

export const portalService = {
  getTenantPortalData(actor: User): TenantPortalData {
    assertCan(actor, 'view', 'portal');
    if (actor.role !== 'TENANT') {
      throw new AuthorizationError('Only tenant accounts can view the tenant portal.');
    }

    const tenant = tenantRepository.findByUserId(actor.id, actor.organizationId);
    if (!tenant) {
      throw new AuthorizationError(
        'Your user account is not linked to a tenant profile in this organization.'
      );
    }

    const org = organizationRepository.findById(actor.organizationId);
    const billingSettings = getOrgBillingSettings(org);

    const leases = leaseRepository
      .findAllByTenant(tenant.id, actor.organizationId)
      .sort((a, b) => b.startDate.localeCompare(a.startDate));
    const currentLease =
      leases.find((l) => l.status === 'ACTIVE' || l.status === 'EXPIRING') ??
      leases.find((l) => l.status === 'DRAFT') ??
      null;
    const pastLeases = leases.filter((l) => l.id !== currentLease?.id);

    const invoices = invoiceRepository
      .findAllByTenant(tenant.id, actor.organizationId)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

    const openInvoices = invoices
      .filter(
        (i) =>
          i.status !== 'VOID' &&
          i.status !== 'PAID' &&
          i.status !== 'DRAFT' &&
          i.balanceMinor > 0
      )
      .sort((a, b) => {
        if (a.status === 'OVERDUE' && b.status !== 'OVERDUE') return -1;
        if (b.status === 'OVERDUE' && a.status !== 'OVERDUE') return 1;
        return a.dueDate.localeCompare(b.dueDate);
      });

    const nextDueInvoice = openInvoices[0] ?? null;
    const outstandingMinor = openInvoices.reduce((acc, i) => acc + i.balanceMinor, 0);
    const overdueCount = openInvoices.filter((i) => i.status === 'OVERDUE').length;

    const units = unitRepository.findAll(actor.organizationId);
    const buildings = buildingRepository.findAll(actor.organizationId);
    const unitMap = new Map(units.map((u) => [u.id, u]));
    const buildingMap = new Map(buildings.map((b) => [b.id, b]));
    const invoiceMap = new Map(invoices.map((i) => [i.id, i]));

    const receiptByPayment = new Map(
      receiptRepository.findAll(actor.organizationId).map((r) => [r.paymentId, r])
    );

    const payments: TenantPortalPaymentRow[] = paymentRepository
      .findAll(actor.organizationId)
      .filter((p) => p.tenantId === tenant.id)
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
      .map((payment) => ({
        payment,
        receipt: receiptByPayment.get(payment.id) ?? null,
        invoiceNumber: invoiceMap.get(payment.invoiceId)?.number ?? payment.invoiceId,
        unitNumber: unitMap.get(payment.unitId)?.unitNumber ?? payment.unitId,
      }));

    const nowIso = new Date().toISOString();
    const activeSessionByInvoiceId = new Map<string, GatewaySession>();
    for (const inv of openInvoices) {
      const sessions = gatewaySessionRepository.findByInvoiceId(
        inv.id,
        actor.organizationId
      );
      const active = sessions.find(
        (s) =>
          (s.status === 'OPEN' && s.expiresAt > nowIso) ||
          s.status === 'PENDING_CONFIRMATION'
      );
      if (active) {
        activeSessionByInvoiceId.set(inv.id, active);
      }
    }

    const profileDocs = documentRepository.findByEntity('TENANT', tenant.id, actor.organizationId);
    const leaseDocs = currentLease
      ? documentRepository.findByEntity('LEASE', currentLease.id, actor.organizationId)
      : [];

    const preference = notificationService.getPreference(actor, 'TENANT', tenant.id);
    const notifications = notificationService.listForUser(actor);

    const maintSettings = getOrgMaintenanceSettings(org);

    const tenantUnitIds = new Set(
      leases
        .filter((l) => l.status === 'ACTIVE' || l.status === 'EXPIRING')
        .map((l) => l.unitId)
    );
    const tenantBuildingIds = new Set(
      Array.from(tenantUnitIds)
        .map((uid) => unitMap.get(uid)?.buildingId)
        .filter((id): id is string => Boolean(id))
    );

    const vendorMap = new Map(
      vendorRepository.findAll(actor.organizationId).map((v) => [v.id, v])
    );
    const jobMap = new Map(
      vendorJobRepository.findAll(actor.organizationId).map((j) => [j.id, j])
    );

    const tickets: TenantPortalTicketRow[] = maintenanceTicketRepository
      .findAll(actor.organizationId)
      .filter(
        (t) =>
          t.raisedBy === actor.id ||
          (t.unitId && tenantUnitIds.has(t.unitId)) ||
          (t.location === 'common area' && tenantBuildingIds.has(t.buildingId))
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((ticket) => ({
        ticket,
        buildingName: buildingMap.get(ticket.buildingId)?.name ?? 'Building',
        unitNumber: ticket.unitId ? unitMap.get(ticket.unitId)?.unitNumber ?? null : null,
        vendorName: ticket.vendorId ? vendorMap.get(ticket.vendorId)?.companyName ?? null : null,
        activeJob: ticket.activeJobId ? jobMap.get(ticket.activeJobId) ?? null : null,
      }));

    const openTicketsCount = tickets.filter(
      (r) =>
        r.ticket.status !== 'CLOSED' &&
        r.ticket.status !== 'CANCELLED' &&
        r.ticket.status !== 'REJECTED'
    ).length;

    const leaseUnits: TenantPortalLeaseUnitOption[] = Array.from(tenantUnitIds)
      .map((uid) => {
        const u = unitMap.get(uid);
        if (!u) return null;
        const b = buildingMap.get(u.buildingId);
        return {
          buildingId: u.buildingId,
          buildingName: b?.name ?? 'Building',
          unitId: u.id,
          unitNumber: u.unitNumber,
        };
      })
      .filter((x): x is TenantPortalLeaseUnitOption => x !== null);

    const rawStatementItems: Array<Omit<TenantStatementLine, 'runningBalanceMinor'>> = [];
    for (const inv of invoices) {
      if (inv.status === 'VOID' || inv.status === 'DRAFT') continue;
      rawStatementItems.push({
        id: `tsoa_inv_${inv.id}`,
        date: inv.createdAt.slice(0, 10) || inv.dueDate,
        type: 'INVOICE',
        reference: inv.number,
        description: `${inv.type} invoice (${inv.periodStart} to ${inv.periodEnd})`,
        chargeMinor: inv.amountMinor,
        creditMinor: 0,
      });
    }
    for (const row of payments) {
      const p = row.payment;
      if (
        p.status !== 'SUCCEEDED' &&
        p.status !== 'PARTIALLY_REFUNDED' &&
        p.status !== 'REFUNDED'
      ) {
        continue;
      }
      rawStatementItems.push({
        id: `tsoa_pay_${p.id}`,
        date: p.receivedAt.slice(0, 10),
        type: 'PAYMENT',
        reference: row.receipt?.number ?? p.reference,
        description: `Payment (${p.method}) for ${row.invoiceNumber}`,
        chargeMinor: 0,
        creditMinor: p.amountMinor,
      });
      if (p.refundedMinor > 0) {
        rawStatementItems.push({
          id: `tsoa_ref_${p.id}`,
          date: p.receivedAt.slice(0, 10),
          type: 'REFUND',
          reference: row.receipt?.number ?? p.reference,
          description: `Refund issued (${row.invoiceNumber})`,
          chargeMinor: p.refundedMinor,
          creditMinor: 0,
        });
      }
    }
    rawStatementItems.sort((a, b) => a.date.localeCompare(b.date));
    let runningBal = 0;
    const statementOfAccount: TenantStatementLine[] = rawStatementItems.map((item) => {
      runningBal += item.chargeMinor - item.creditMinor;
      return {
        ...item,
        runningBalanceMinor: runningBal,
      };
    });

    const tenantLeaseIds = new Set(leases.map((l) => l.id));
    const depositSettlements = depositSettlementRepository
      .findAll(actor.organizationId)
      .filter((s) => tenantLeaseIds.has(s.leaseId));

    return {
      organization: org ?? null,
      tenant,
      currentLease,
      pastLeases,
      nextDueInvoice,
      outstandingMinor,
      overdueCount,
      invoices,
      payments,
      activeSessionByInvoiceId,
      billingSettings,
      unitMap,
      buildingMap,
      documents: [...leaseDocs, ...profileDocs],
      preference,
      notifications,
      tickets,
      openTicketsCount,
      leaseUnits,
      emergencyPhone: maintSettings.emergencyPhone,
      statementOfAccount,
      statementClosingBalanceMinor: runningBal,
      depositSettlements,
    };
  },

  getOwnerPortalData(actor: User): OwnerPortalData {
    assertCan(actor, 'view', 'portal');
    if (actor.role !== 'OWNER') {
      throw new AuthorizationError('Only owner accounts can view the owner portal.');
    }

    const owner = ownerRepository.findByUserId(actor.id, actor.organizationId);
    if (!owner) {
      throw new AuthorizationError(
        'Your user account is not linked to an owner profile in this organization.'
      );
    }

    const shares = ownershipRepository.findAllByOwner(owner.id, false, actor.organizationId);
    const unitMap = new Map(
      unitRepository.findAll(actor.organizationId).map((u) => [u.id, u])
    );
    const buildingMap = new Map(
      buildingRepository.findAll(actor.organizationId).map((b) => [b.id, b])
    );
    const leases = leaseRepository.findAll(actor.organizationId);
    const tenantMap = new Map(
      tenantRepository.findAll(actor.organizationId).map((t) => [t.id, t])
    );
    const invoices = invoiceRepository.findAll(actor.organizationId);
    const invoiceMap = new Map(invoices.map((i) => [i.id, i]));

    const ownedUnitIds = new Set(shares.map((s) => s.unitId));
    const ownedBuildingIds = new Set(
      shares
        .map((s) => unitMap.get(s.unitId)?.buildingId)
        .filter((id): id is string => Boolean(id))
    );
    const shareByUnit = new Map(shares.map((s) => [s.unitId, s.sharePercent]));

    const ownedUnits: OwnerPortalUnitSummary[] = shares
      .map((ownership) => {
        const unit = unitMap.get(ownership.unitId);
        if (!unit) return null;
        const building = buildingMap.get(unit.buildingId) ?? null;
        const activeLease =
          leases.find(
            (l) => l.unitId === unit.id && (l.status === 'ACTIVE' || l.status === 'EXPIRING')
          ) ?? null;
        const rawTenantName = activeLease
          ? tenantMap.get(activeLease.tenantId)?.fullName ?? null
          : null;
        const tenantName = rawTenantName ? maskTenantName(rawTenantName) : null;

        const leaseInvoices = activeLease
          ? invoices.filter((inv) => inv.leaseId === activeLease.id && inv.status !== 'VOID')
          : [];
        const totalBilledMinor = leaseInvoices.reduce((acc, i) => acc + i.amountMinor, 0);
        const overdueCount = leaseInvoices.filter((i) => i.status === 'OVERDUE').length;
        const issuedCount = leaseInvoices.filter(
          (i) => i.status === 'ISSUED' || i.status === 'PARTIALLY_PAID'
        ).length;
        const documents = documentRepository.findByEntity('UNIT', unit.id, actor.organizationId);

        return {
          ownership,
          unit,
          building,
          activeLease,
          tenantName,
          totalBilledMinor,
          overdueCount,
          issuedCount,
          documents,
        };
      })
      .filter((item): item is OwnerPortalUnitSummary => item !== null);

    // Compute rent collected strictly from OWNER_PAYABLE ledger entries for this owner
    const currentMonthKey = todayIsoDate().slice(0, 7);
    const ownerLedgerEntries = ledgerRepository
      .findAll(actor.organizationId)
      .filter((e) => e.account === 'OWNER_PAYABLE' && e.ownerId === owner.id);

    const collectedToDateMinor = Math.max(
      0,
      ownerLedgerEntries.reduce((acc, e) => acc + (e.creditMinor - e.debitMinor), 0)
    );
    const collectedThisMonthMinor = Math.max(
      0,
      ownerLedgerEntries
        .filter((e) => e.date.slice(0, 7) === currentMonthKey)
        .reduce((acc, e) => acc + (e.creditMinor - e.debitMinor), 0)
    );

    const maintenanceSpendMinor = Math.max(
      0,
      ownerLedgerEntries
        .filter((e) => e.refType === 'MAINTENANCE_COST')
        .reduce((acc, e) => acc + (e.debitMinor - e.creditMinor), 0)
    );

    const ownerPayableByPaymentId = new Map<string, number>();
    for (const e of ownerLedgerEntries) {
      if (e.refType === 'PAYMENT') {
        ownerPayableByPaymentId.set(
          e.refId,
          (ownerPayableByPaymentId.get(e.refId) ?? 0) + (e.creditMinor - e.debitMinor)
        );
      }
    }

    // Owner share of unpaid RENT invoices on owned units
    const outstandingMinor = invoices
      .filter(
        (inv) =>
          ownedUnitIds.has(inv.unitId) &&
          inv.type === 'RENT' &&
          inv.status !== 'VOID' &&
          inv.status !== 'DRAFT' &&
          inv.balanceMinor > 0
      )
      .reduce((acc, inv) => {
        const sharePct = shareByUnit.get(inv.unitId) ?? 0;
        return acc + Math.round((inv.balanceMinor * sharePct) / 100);
      }, 0);

    const recentPayments: OwnerRecentPaymentRow[] = paymentRepository
      .findAll(actor.organizationId)
      .filter(
        (p) =>
          ownedUnitIds.has(p.unitId) &&
          (p.status === 'SUCCEEDED' ||
            p.status === 'PARTIALLY_REFUNDED' ||
            p.status === 'REFUNDED')
      )
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
      .slice(0, 8)
      .map((p) => {
        const unit = unitMap.get(p.unitId);
        const building = unit ? buildingMap.get(unit.buildingId) : undefined;
        const inv = invoiceMap.get(p.invoiceId);
        const tenant = tenantMap.get(p.tenantId);
        return {
          paymentId: p.id,
          date: p.receivedAt.slice(0, 10),
          unitNumber: unit?.unitNumber ?? p.unitId,
          buildingName: building?.name ?? 'Building',
          invoiceNumber: inv?.number ?? p.invoiceId,
          maskedTenantName: maskTenantName(tenant?.fullName ?? 'Tenant'),
          grossAmountMinor: p.amountMinor,
          ownerShareMinor: ownerPayableByPaymentId.get(p.id) ?? 0,
          method: p.method,
          status: p.status,
        };
      });

    // Step 4 Pending approvals & maintenance tickets
    const allTickets = maintenanceTicketRepository.findAll(actor.organizationId);
    const ticketMap = new Map(allTickets.map((t) => [t.id, t]));
    const allApprovals = approvalRequestRepository.findAll(actor.organizationId);
    const approvalMap = new Map(allApprovals.map((a) => [a.id, a]));
    const vendorMap = new Map(
      vendorRepository.findAll(actor.organizationId).map((v) => [v.id, v])
    );

    const pendingApprovals: OwnerPendingApprovalRow[] = allApprovals
      .filter((a) => {
        if (a.status !== 'PENDING') return false;
        const t = ticketMap.get(a.ticketId);
        if (!t) return false;
        if (a.ownerId === owner.id) return true;
        return t.unitId ? ownedUnitIds.has(t.unitId) : ownedBuildingIds.has(t.buildingId);
      })
      .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt))
      .map((approval) => {
        const ticket = ticketMap.get(approval.ticketId)!;
        const ticketPhotos = documentRepository.findByEntity(
          'MAINTENANCE_TICKET',
          ticket.id,
          actor.organizationId
        );
        return {
          approval,
          ticket,
          buildingName: buildingMap.get(ticket.buildingId)?.name ?? 'Building',
          unitNumber: ticket.unitId ? unitMap.get(ticket.unitId)?.unitNumber ?? null : null,
          ownerSharePercent: ticket.unitId ? shareByUnit.get(ticket.unitId) ?? 100 : 100,
          ticketPhotos,
        };
      });

    const unitTickets: OwnerUnitTicketRow[] = allTickets
      .filter((t) =>
        t.unitId
          ? ownedUnitIds.has(t.unitId)
          : t.location === 'common area' && ownedBuildingIds.has(t.buildingId)
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((ticket) => ({
        ticket,
        buildingName: buildingMap.get(ticket.buildingId)?.name ?? 'Building',
        unitNumber: ticket.unitId ? unitMap.get(ticket.unitId)?.unitNumber ?? null : null,
        vendorName: ticket.vendorId ? vendorMap.get(ticket.vendorId)?.companyName ?? null : null,
        latestApproval: ticket.approvalRequestId
          ? approvalMap.get(ticket.approvalRequestId) ?? null
          : null,
        ownerSharePercent: ticket.unitId ? shareByUnit.get(ticket.unitId) ?? 100 : 100,
      }));

    const documents = documentRepository.findByEntity('OWNER', owner.id, actor.organizationId);
    const preference = notificationService.getPreference(actor, 'OWNER', owner.id);
    const notifications = notificationService.listForUser(actor);

    // Step 5 Owner Statements (FINAL & PAID only — NEVER DRAFT), Payouts, Ledger Balance, 12m Cash Flow & Deposits Held
    const statements = ownerStatementRepository
      .findByOwner(owner.id, actor.organizationId)
      .filter((s) => s.status === 'FINAL' || s.status === 'PAID');
    const payouts = payoutRepository.findByOwner(owner.id, actor.organizationId);
    const currentPayableBalanceMinor = ledgerService.getOwnerPayableBalanceMinor(
      actor.organizationId,
      owner.id
    );

    const settledLeaseIds = new Set(
      depositSettlementRepository
        .findAll(actor.organizationId)
        .filter((s) => s.status === 'COMPLETED')
        .map((s) => s.leaseId)
    );
    const depositsHeldForUnitsMinor = invoices
      .filter(
        (inv) =>
          ownedUnitIds.has(inv.unitId) &&
          inv.type === 'DEPOSIT' &&
          inv.status !== 'VOID' &&
          inv.status !== 'DRAFT' &&
          !settledLeaseIds.has(inv.leaseId)
      )
      .reduce((acc, inv) => {
        const sharePct = shareByUnit.get(inv.unitId) ?? 0;
        return acc + Math.round((inv.amountMinor * sharePct) / 100);
      }, 0);

    const cashFlow12Months: OwnerCashFlowPoint[] = [];
    const nowDate = new Date();
    for (let i = 11; i >= 0; i -= 1) {
      const d = new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() - i, 1));
      const monthKey = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      const monthLabel = d.toLocaleDateString('en-US', {
        month: 'short',
        year: '2-digit',
        timeZone: 'UTC',
      });
      const mEntries = ownerLedgerEntries.filter((e) => e.date.slice(0, 7) === monthKey);
      const netCreditedMinor = mEntries
        .filter((e) => e.refType === 'PAYMENT' || e.refType === 'DEPOSIT_SETTLEMENT' || e.refType === 'OWNER_ADJUSTMENT')
        .reduce((s, e) => s + (e.creditMinor - e.debitMinor), 0);
      const maintenanceDebitMinor = mEntries
        .filter((e) => e.refType === 'MAINTENANCE_COST')
        .reduce((s, e) => s + (e.debitMinor - e.creditMinor), 0);
      const payoutsMinor = mEntries
        .filter((e) => e.refType === 'OWNER_PAYOUT')
        .reduce((s, e) => s + (e.debitMinor - e.creditMinor), 0);
      cashFlow12Months.push({
        monthKey,
        monthLabel,
        netCreditedMinor,
        maintenanceDebitMinor,
        payoutsMinor,
      });
    }

    return {
      owner,
      ownedUnits,
      collectedThisMonthMinor,
      collectedToDateMinor,
      outstandingMinor,
      recentPayments,
      documents,
      preference,
      notifications,
      pendingApprovals,
      unitTickets,
      maintenanceSpendMinor,
      statements,
      payouts,
      currentPayableBalanceMinor,
      depositsHeldForUnitsMinor,
      cashFlow12Months,
    };
  },

  getVendorPortalData(actor: User): VendorPortalData {
    assertCan(actor, 'view', 'portal');
    if (actor.role !== 'VENDOR') {
      throw new AuthorizationError('Only vendor accounts can view the vendor portal.');
    }
    const vendor = vendorRepository.findByUserId(actor.id, actor.organizationId);
    if (!vendor) {
      throw new AuthorizationError(
        'Your user account is not linked to a vendor profile in this organization.'
      );
    }

    const documents = documentRepository.findByEntity('VENDOR', vendor.id, actor.organizationId);
    const notifications = notificationService.listForUser(actor);
    const preference = notificationService.getPreference(actor, 'VENDOR', vendor.id);

    const buildingMap = new Map(
      buildingRepository.findAll(actor.organizationId).map((b) => [b.id, b])
    );
    const unitMap = new Map(
      unitRepository.findAll(actor.organizationId).map((u) => [u.id, u])
    );
    const ticketMap = new Map(
      maintenanceTicketRepository.findAll(actor.organizationId).map((t) => [t.id, t])
    );
    const leases = leaseRepository.findAll(actor.organizationId);
    const tenantMap = new Map(
      tenantRepository.findAll(actor.organizationId).map((t) => [t.id, t])
    );

    const jobs: VendorPortalJobRow[] = vendorJobRepository
      .findByVendor(vendor.id, actor.organizationId)
      .map((job) => {
        const ticket = ticketMap.get(job.ticketId);
        if (!ticket) return null;

        const jobDocs = documentRepository.findByEntity(
          'VENDOR_JOB',
          job.id,
          actor.organizationId
        );
        const docById = new Map(jobDocs.map((d) => [d.id, d]));

        // PRIVACY GUARD: Mask tenant contact until job is ACCEPTED or beyond
        const canSeeTenantContact =
          job.status === 'ACCEPTED' ||
          job.status === 'SCHEDULED' ||
          job.status === 'IN_PROGRESS' ||
          job.status === 'DONE';

        let tenantContact: { firstName: string | null; phone: string | null } = {
          firstName: null,
          phone: null,
        };
        if (canSeeTenantContact && ticket.unitId) {
          const activeLease =
            leases.find(
              (l) =>
                l.unitId === ticket.unitId &&
                (l.status === 'ACTIVE' || l.status === 'EXPIRING')
            ) ?? leases.find((l) => l.unitId === ticket.unitId);
          if (activeLease) {
            const tProfile = tenantMap.get(activeLease.tenantId);
            if (tProfile) {
              tenantContact = {
                firstName: tProfile.fullName.split(/\s+/)[0] ?? tProfile.fullName,
                phone: tProfile.phone,
              };
            }
          }
        }

        return {
          job,
          ticket,
          buildingName: buildingMap.get(ticket.buildingId)?.name ?? 'Building',
          unitNumber: ticket.unitId ? unitMap.get(ticket.unitId)?.unitNumber ?? null : null,
          tenantContact,
          ticketPhotos: documentRepository.findByEntity(
            'MAINTENANCE_TICKET',
            ticket.id,
            actor.organizationId
          ),
          beforePhotos: job.beforePhotoIds
            .map((id) => docById.get(id))
            .filter((d): d is Document => Boolean(d)),
          afterPhotos: job.afterPhotoIds
            .map((id) => docById.get(id))
            .filter((d): d is Document => Boolean(d)),
          invoiceDoc: job.invoiceDocumentId ? docById.get(job.invoiceDocumentId) ?? null : null,
        };
      })
      .filter((row): row is VendorPortalJobRow => row !== null);

    const doneJobs = jobs.filter((j) => j.job.status === 'DONE');
    const totalEarnedMinor = doneJobs.reduce((s, r) => s + (r.job.finalCostMinor ?? 0), 0);
    const paidMinor = doneJobs
      .filter((r) => Boolean(r.job.vendorPaidAt))
      .reduce((s, r) => s + (r.job.finalCostMinor ?? 0), 0);
    const unpaidMinor = Math.max(0, totalEarnedMinor - paidMinor);
    const ledgerPayableBalanceMinor = ledgerService.getVendorPayableBalanceMinor(
      actor.organizationId,
      new Set(jobs.map((r) => r.job.id))
    );

    return {
      vendor,
      documents,
      notifications,
      preference,
      jobs,
      earnings: {
        completedCount: doneJobs.length,
        totalEarnedMinor,
        paidMinor,
        unpaidMinor,
        ledgerPayableBalanceMinor,
      },
    };
  },
};
