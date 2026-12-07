/**
 * Maintenance Tickets, Rule-Based Triage, Owner Approvals, Vendor Jobs,
 * Cost Accounting, Vendor Payouts, Preventive Maintenance, and Reporting Service.
 */
import type {
  ApprovalRequest,
  Building,
  CostBreakdown,
  CostResponsibility,
  CurrencyCode,
  Document,
  Invoice,
  MaintenanceTicket,
  OwnerProfile,
  RecurringFrequency,
  RecurringTask,
  Role,
  TenantProfile,
  TicketCategory,
  TicketComment,
  TicketCommentVisibility,
  TicketEvent,
  TicketLocation,
  TicketSource,
  TicketStatus,
  TicketUrgency,
  Unit,
  User,
  VendorJob,
  VendorProfile,
} from '@/src/domain/types';
import { buildCsv } from '@/src/lib/csv';
import { addDaysIso, addMonthsIso, todayIsoDate } from '@/src/lib/date';
import { AuthorizationError, TenantIsolationError, ValidationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import {
  computeSlaDeadlines,
  getOrgMaintenanceSettings,
} from '@/src/lib/maintenanceSettings';
import {
  assertTicketTransition,
  assertVendorJobTransition,
  TICKET_TRANSITIONS,
} from '@/src/lib/maintenanceStateMachine';
import { fromMinorUnits } from '@/src/lib/money';
import {
  approvalRequestRepository,
  buildingRepository,
  documentRepository,
  invoiceRepository,
  leaseRepository,
  ledgerRepository,
  maintenanceTicketRepository,
  organizationRepository,
  ownerRepository,
  ownershipRepository,
  recurringTaskRepository,
  tenantRepository,
  ticketCommentRepository,
  ticketEventRepository,
  unitRepository,
  userRepository,
  vendorJobRepository,
  vendorRepository,
} from '@/src/repositories';
import { runAtomically } from '@/src/repositories/storageEngine';
import { auditService } from './auditService';
import { ALLOWED_DOCUMENT_MIME_TYPES, MAX_DOCUMENT_BYTES } from './documentService';
import { eventBus } from './eventBus';
import { ledgerService } from './ledgerService';
import { notificationService } from './notificationService';
import { assertCan } from './permissionService';
import { defaultTriageProvider, type TriageResult } from './triageProvider';

export interface MaintenanceFileInput {
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
}

export interface CreateTicketInput {
  buildingId: string;
  unitId?: string;
  location: TicketLocation;
  title: string;
  description: string;
  category: TicketCategory;
  urgency: TicketUrgency;
  preferredTimeSlots?: string[];
  permissionToEnter: boolean;
  accessInstructions?: string;
  photos?: MaintenanceFileInput[];
  estimatedCostMinor?: number;
  costResponsibility?: CostResponsibility;
  unitUninhabitable?: boolean;
  source?: TicketSource;
  recurringTaskId?: string;
}

export interface TriageTicketInput {
  category: TicketCategory;
  urgency: TicketUrgency;
  estimatedCostMinor?: number;
  costResponsibility: CostResponsibility;
  unitUninhabitable?: boolean;
  notes?: string;
}

export interface CompleteVendorJobInput {
  afterPhotos: MaintenanceFileInput[];
  costBreakdown: CostBreakdown;
  finalCostMinor: number;
  invoiceFile?: MaintenanceFileInput;
  notes?: string;
}

export interface EnrichedTicketRow {
  ticket: MaintenanceTicket;
  building: Building | null;
  unit: Unit | null;
  vendor: VendorProfile | null;
  activeJob: VendorJob | null;
  latestApproval: ApprovalRequest | null;
  raisedByName: string;
  primaryOwnerName: string | null;
}

export interface RecommendedVendorOption {
  vendor: VendorProfile;
  activeJobsCount: number;
  matchesTrade: boolean;
  matchesBuilding: boolean;
  ratingAvg: number;
  recommended: boolean;
}

export interface TicketDetailBundle {
  ticket: MaintenanceTicket;
  building: Building | null;
  unit: Unit | null;
  vendor: VendorProfile | null;
  activeJob: VendorJob | null;
  jobs: VendorJob[];
  approvals: ApprovalRequest[];
  latestApproval: ApprovalRequest | null;
  events: TicketEvent[];
  comments: TicketComment[];
  ticketPhotos: Document[];
  jobDocuments: Record<string, Document[]>;
  primaryOwner: OwnerProfile | null;
  tenantContact: {
    firstName: string | null;
    fullName: string | null;
    phone: string | null;
  };
  chargeInvoice: Invoice | null;
  allowedNextStatuses: TicketStatus[];
  needsApprovalBeforeAssign: boolean;
  recommendedVendors: RecommendedVendorOption[];
}

export interface TicketFilter {
  buildingId?: string | 'ALL';
  status?: TicketStatus | 'ALL';
  urgency?: TicketUrgency | 'ALL';
  category?: TicketCategory | 'ALL';
  vendorId?: string | 'ALL';
  slaBreachedOnly?: boolean;
  search?: string;
}

export interface MaintenanceCostReportRow {
  ticketId: string;
  ticketNumber: string;
  title: string;
  buildingId: string;
  buildingName: string;
  unitId?: string;
  unitNumber: string;
  category: TicketCategory;
  vendorId?: string;
  vendorName: string;
  costResponsibility: CostResponsibility;
  finalCostMinor: number;
  labourMinor: number;
  materialsMinor: number;
  otherMinor: number;
  vendorPaid: boolean;
  completedAt: string;
}

export interface MaintenanceCostReport {
  rows: MaintenanceCostReportRow[];
  totalSpendMinor: number;
  byResponsibility: Record<CostResponsibility, number>;
  byCategory: Array<{ category: TicketCategory; totalMinor: number; count: number }>;
  byBuilding: Array<{ buildingId: string; buildingName: string; totalMinor: number; count: number }>;
  byVendor: Array<{ vendorId: string; vendorName: string; totalMinor: number; count: number; unpaidMinor: number }>;
  topUnits: Array<{ unitId: string; unitLabel: string; totalMinor: number; count: number }>;
}

const MAX_PHOTOS_PER_UPLOAD = 5;

function validateMediaFile(file: MaintenanceFileInput, allowPdf = false): void {
  if (!file.name.trim()) {
    throw new ValidationError('Attachment filename is required.');
  }
  const allowed = allowPdf
    ? ALLOWED_DOCUMENT_MIME_TYPES.has(file.mimeType)
    : file.mimeType === 'image/jpeg' || file.mimeType === 'image/png';
  if (!allowed) {
    throw new ValidationError(
      allowPdf ? 'Only PDF, JPG, or PNG files are allowed.' : 'Only JPG or PNG photos are allowed.'
    );
  }
  if (!Number.isFinite(file.sizeBytes) || file.sizeBytes <= 0) {
    throw new ValidationError('Uploaded file appears empty.');
  }
  if (file.sizeBytes > MAX_DOCUMENT_BYTES) {
    throw new ValidationError(`File "${file.name}" exceeds the 5 MB size limit.`);
  }
  if (!file.dataUrl.startsWith('data:')) {
    throw new ValidationError('Invalid file data payload.');
  }
}

function getBuildingStaffUserIds(orgId: string, buildingId: string): string[] {
  return userRepository
    .findAll(orgId)
    .filter((u) => {
      if (u.status !== 'ACTIVE') return false;
      if (u.role === 'AGENCY_ADMIN') return true;
      if (u.role === 'BUILDING_MANAGER') {
        return u.assignedBuildingIds.includes(buildingId);
      }
      return false;
    })
    .map((u) => u.id);
}

function getAgencyAdminUserIds(orgId: string): string[] {
  return userRepository
    .findAll(orgId)
    .filter((u) => u.status === 'ACTIVE' && u.role === 'AGENCY_ADMIN')
    .map((u) => u.id);
}

function getPrimaryOwnerForTicket(
  ticket: Pick<MaintenanceTicket, 'organizationId' | 'unitId' | 'buildingId'>
): OwnerProfile | null {
  const owners = ownerRepository.findAll(ticket.organizationId);
  const ownerMap = new Map(owners.map((o) => [o.id, o]));

  if (ticket.unitId) {
    const shares = ownershipRepository
      .findAllByUnit(ticket.unitId, false, ticket.organizationId)
      .sort((a, b) => {
        if (b.sharePercent !== a.sharePercent) return b.sharePercent - a.sharePercent;
        return a.startDate.localeCompare(b.startDate);
      });
    for (const sh of shares) {
      const o = ownerMap.get(sh.ownerId);
      if (o && o.status === 'ACTIVE') return o;
    }
  }

  // Common area fallback: first active owner holding any unit in the building
  const buildingUnits = unitRepository
    .findAllByBuilding(ticket.buildingId, ticket.organizationId)
    .map((u) => u.id);
  const unitSet = new Set(buildingUnits);
  const buildingShares = ownershipRepository
    .findAll(ticket.organizationId)
    .filter((s) => !s.endDate && unitSet.has(s.unitId))
    .sort((a, b) => b.sharePercent - a.sharePercent);
  for (const sh of buildingShares) {
    const o = ownerMap.get(sh.ownerId);
    if (o && o.status === 'ACTIVE') return o;
  }

  return null;
}

function getUnitOwnerUserIds(
  orgId: string,
  unitId?: string,
  buildingId?: string
): string[] {
  const owners = new Map(ownerRepository.findAll(orgId).map((o) => [o.id, o]));
  let shares = unitId
    ? ownershipRepository.findAllByUnit(unitId, false, orgId)
    : [];
  if (shares.length === 0 && buildingId) {
    const bUnits = new Set(
      unitRepository.findAllByBuilding(buildingId, orgId).map((u) => u.id)
    );
    shares = ownershipRepository
      .findAll(orgId)
      .filter((s) => !s.endDate && bUnits.has(s.unitId));
  }
  const ids = new Set<string>();
  for (const s of shares) {
    const owner = owners.get(s.ownerId);
    if (owner?.userId) ids.add(owner.userId);
  }
  return Array.from(ids);
}

function appendTicketEvent(input: {
  organizationId: string;
  ticketId: string;
  actorId: string;
  actorRole: Role;
  type: TicketEvent['type'];
  payload: Record<string, unknown>;
  createdAt?: string;
}): TicketEvent {
  return ticketEventRepository.create(
    {
      id: generateId('tev'),
      organizationId: input.organizationId,
      ticketId: input.ticketId,
      actorId: input.actorId,
      actorRole: input.actorRole,
      type: input.type,
      payload: input.payload,
      createdAt: input.createdAt ?? new Date().toISOString(),
    },
    input.organizationId
  );
}

function restoreUnitStatusIfUninhabitable(
  ticket: MaintenanceTicket,
  actorId: string,
  actorRole: Role
): void {
  if (!ticket.unitUninhabitable || !ticket.unitId || !ticket.previousUnitStatus) return;
  const unit = unitRepository.findById(ticket.unitId, ticket.organizationId);
  if (!unit || unit.status !== 'MAINTENANCE') return;

  unitRepository.update(
    unit.id,
    { status: ticket.previousUnitStatus },
    ticket.organizationId
  );
  appendTicketEvent({
    organizationId: ticket.organizationId,
    ticketId: ticket.id,
    actorId,
    actorRole,
    type: 'UNIT_STATUS_CHANGED',
    payload: {
      unitId: unit.id,
      from: 'MAINTENANCE',
      to: ticket.previousUnitStatus,
      reason: 'Ticket resolved or closed',
    },
  });
}

function setUnitUninhabitableState(
  ticket: MaintenanceTicket,
  uninhabitable: boolean,
  actorId: string,
  actorRole: Role
): Partial<MaintenanceTicket> {
  if (!ticket.unitId) return { unitUninhabitable: false };
  const unit = unitRepository.findById(ticket.unitId, ticket.organizationId);
  if (!unit) return { unitUninhabitable: false };

  if (uninhabitable && !ticket.unitUninhabitable) {
    const prev = unit.status;
    if (unit.status !== 'MAINTENANCE') {
      unitRepository.update(unit.id, { status: 'MAINTENANCE' }, ticket.organizationId);
      appendTicketEvent({
        organizationId: ticket.organizationId,
        ticketId: ticket.id,
        actorId,
        actorRole,
        type: 'UNIT_STATUS_CHANGED',
        payload: {
          unitId: unit.id,
          from: prev,
          to: 'MAINTENANCE',
          reason: 'Unit marked uninhabitable',
        },
      });
    }
    return { unitUninhabitable: true, previousUnitStatus: prev };
  }

  if (!uninhabitable && ticket.unitUninhabitable) {
    restoreUnitStatusIfUninhabitable(ticket, actorId, actorRole);
    return { unitUninhabitable: false, previousUnitStatus: undefined };
  }

  return {};
}

function issueTenantMaintenanceChargeInvoice(
  ticket: MaintenanceTicket,
  amountMinor: number,
  actorId: string
): Invoice {
  if (!ticket.unitId) {
    throw new ValidationError(
      'Cannot charge tenant because this common-area ticket is not linked to a unit.'
    );
  }
  const unitLeases = leaseRepository
    .findAllByUnit(ticket.unitId, ticket.organizationId)
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
  const targetLease =
    unitLeases.find((l) => l.status === 'ACTIVE' || l.status === 'EXPIRING') ??
    unitLeases[0];

  if (!targetLease) {
    throw new ValidationError(
      'No lease found on this unit to bill the tenant maintenance charge.'
    );
  }

  const today = todayIsoDate();
  const dueDate = addDaysIso(today, 14);
  const year = Number(today.slice(0, 4));
  const number = invoiceRepository.nextInvoiceNumber(year, ticket.organizationId);
  const idemKey = `mnt_charge_${ticket.id}_${generateId('k').slice(-6)}`;

  const invoice = invoiceRepository.create(
    {
      id: generateId('inv'),
      organizationId: ticket.organizationId,
      leaseId: targetLease.id,
      unitId: targetLease.unitId,
      tenantId: targetLease.tenantId,
      number,
      type: 'MAINTENANCE_CHARGE',
      periodStart: today,
      periodEnd: dueDate,
      amountMinor,
      paidMinor: 0,
      balanceMinor: amountMinor,
      dueDate,
      status: 'ISSUED',
      idempotencyKey: idemKey,
      createdAt: new Date().toISOString(),
    },
    ticket.organizationId
  );

  // Credits MAINTENANCE_EXPENSE and debits ACCOUNTS_RECEIVABLE
  ledgerService.postInvoiceIssued(invoice, today);

  auditService.record({
    organizationId: ticket.organizationId,
    actorId,
    action: 'CREATE',
    entity: 'INVOICE',
    entityId: invoice.id,
    before: null,
    after: {
      buildingId: ticket.buildingId,
      number: invoice.number,
      type: 'MAINTENANCE_CHARGE',
      amountMinor,
      ticketNumber: ticket.number,
    },
  });

  eventBus.emit('invoice.generated', {
    organizationId: ticket.organizationId,
    entityId: invoice.id,
    actorId,
    data: {
      invoiceNumber: invoice.number,
      type: 'MAINTENANCE_CHARGE',
      amountMinor,
      ticketId: ticket.id,
      ticketNumber: ticket.number,
    },
  });

  const tenant = tenantRepository.findById(targetLease.tenantId, ticket.organizationId);
  if (tenant?.userId) {
    notificationService.notifyUsers({
      organizationId: ticket.organizationId,
      actorId,
      userIds: [tenant.userId],
      title: `Maintenance charge ${invoice.number} issued`,
      body: `Invoice ${invoice.number} for ${ticket.number} is due by ${dueDate}.`,
      link: '/portal',
      dedupeKey: `mnt_inv_${invoice.id}`,
    });
  }

  return invoice;
}

function getLatestApprovalForTicket(
  ticket: MaintenanceTicket,
  orgId: string
): ApprovalRequest | null {
  if (ticket.approvalRequestId) {
    const linked = approvalRequestRepository.findById(ticket.approvalRequestId, orgId);
    if (linked) return linked;
  }
  const list = approvalRequestRepository.findByTicket(ticket.id, orgId);
  return list.length > 0 ? list[0] : null;
}

function doesTicketNeedOwnerApproval(
  ticket: MaintenanceTicket,
  estimatedCostMinor: number | undefined,
  orgId: string
): { needed: boolean; owner: OwnerProfile | null; reason: string } {
  if (ticket.urgency === 'EMERGENCY') {
    return { needed: false, owner: null, reason: 'Emergency bypasses pre-approval' };
  }
  if (ticket.costResponsibility === 'TENANT' || ticket.costResponsibility === 'AGENCY') {
    return { needed: false, owner: null, reason: 'Not owner-funded' };
  }
  if (estimatedCostMinor === undefined || estimatedCostMinor <= 0) {
    return { needed: false, owner: null, reason: 'No estimated cost above zero' };
  }

  const primaryOwner = getPrimaryOwnerForTicket(ticket);
  if (!primaryOwner) {
    return { needed: false, owner: null, reason: 'No primary owner configured' };
  }

  const org = organizationRepository.findById(orgId);
  const settings = getOrgMaintenanceSettings(org);

  if (estimatedCostMinor <= primaryOwner.maintenanceApprovalLimitMinor) {
    return { needed: false, owner: primaryOwner, reason: 'Within owner auto-approval limit' };
  }

  const latest = getLatestApprovalForTicket(ticket, orgId);
  if (latest) {
    if (latest.status === 'OVERRIDDEN') {
      return { needed: false, owner: primaryOwner, reason: 'Overridden by Agency Admin' };
    }
    if (latest.status === 'APPROVED') {
      const overrunCap = Math.round(
        latest.estimatedCostMinor * (1 + settings.reapprovalOverrunPercent / 100)
      );
      if (estimatedCostMinor <= overrunCap) {
        return { needed: false, owner: primaryOwner, reason: 'Approved within overrun tolerance' };
      }
      return {
        needed: true,
        owner: primaryOwner,
        reason: `Estimate increased above ${settings.reapprovalOverrunPercent}% overrun threshold`,
      };
    }
  }

  return {
    needed: true,
    owner: primaryOwner,
    reason: 'Exceeds owner maintenance approval limit',
  };
}

function assertActorCanAccessTicket(
  actor: User,
  ticket: MaintenanceTicket,
  mode: 'view' | 'staff_update'
): void {
  if (actor.role === 'AGENCY_ADMIN') return;
  if (actor.role === 'BUILDING_MANAGER') {
    assertCan(actor, mode === 'view' ? 'view' : 'update', 'maintenance_ticket', ticket.buildingId);
    return;
  }
  if (mode === 'staff_update') {
    throw new AuthorizationError('Only agency staff can perform this ticket operation.');
  }
  if (actor.role === 'TENANT') {
    const tenant = tenantRepository.findByUserId(actor.id, actor.organizationId);
    if (!tenant) throw new AuthorizationError('Tenant profile not linked.');
    if (ticket.raisedBy === actor.id) return;
    const leases = leaseRepository.findAllByTenant(tenant.id, actor.organizationId);
    if (ticket.unitId && leases.some((l) => l.unitId === ticket.unitId)) return;
    if (
      ticket.location === 'common area' &&
      leases.some((l) => {
        const u = unitRepository.findById(l.unitId, actor.organizationId);
        return u?.buildingId === ticket.buildingId;
      })
    ) {
      return;
    }
    throw new AuthorizationError('You do not have access to this maintenance ticket.');
  }
  if (actor.role === 'OWNER') {
    const owner = ownerRepository.findByUserId(actor.id, actor.organizationId);
    if (!owner) throw new AuthorizationError('Owner profile not linked.');
    const shares = ownershipRepository.findAllByOwner(owner.id, false, actor.organizationId);
    if (ticket.unitId && shares.some((s) => s.unitId === ticket.unitId)) return;
    const ownedBlds = new Set(
      shares
        .map((s) => unitRepository.findById(s.unitId, actor.organizationId)?.buildingId)
        .filter((id): id is string => Boolean(id))
    );
    if (ownedBlds.has(ticket.buildingId)) return;
    throw new AuthorizationError('You do not have access to this maintenance ticket.');
  }
  if (actor.role === 'VENDOR') {
    const vendor = vendorRepository.findByUserId(actor.id, actor.organizationId);
    if (!vendor) throw new AuthorizationError('Vendor profile not linked.');
    const jobs = vendorJobRepository.findByTicket(ticket.id, actor.organizationId);
    if (jobs.some((j) => j.vendorId === vendor.id)) return;
    throw new AuthorizationError('You do not have access to this maintenance ticket.');
  }
  throw new AuthorizationError('Access denied.');
}

function getTicketTenantContact(
  ticket: MaintenanceTicket,
  actorRole: Role,
  viewerVendorJobStatus?: VendorJob['status']
): { firstName: string | null; fullName: string | null; phone: string | null } {
  if (!ticket.unitId) {
    return { firstName: null, fullName: null, phone: null };
  }
  const leases = leaseRepository
    .findAllByUnit(ticket.unitId, ticket.organizationId)
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
  const activeLease =
    leases.find((l) => l.status === 'ACTIVE' || l.status === 'EXPIRING') ?? leases[0];
  if (!activeLease) {
    return { firstName: null, fullName: null, phone: null };
  }
  const tenant = tenantRepository.findById(activeLease.tenantId, ticket.organizationId);
  if (!tenant) {
    return { firstName: null, fullName: null, phone: null };
  }

  const firstName = tenant.fullName.trim().split(/\s+/)[0] ?? 'Tenant';
  if (actorRole === 'OWNER') {
    return { firstName, fullName: `${firstName}.`, phone: null };
  }
  if (actorRole === 'VENDOR') {
    const unlocked =
      viewerVendorJobStatus === 'ACCEPTED' ||
      viewerVendorJobStatus === 'SCHEDULED' ||
      viewerVendorJobStatus === 'IN_PROGRESS' ||
      viewerVendorJobStatus === 'DONE';
    if (!unlocked) {
      return { firstName: null, fullName: null, phone: null };
    }
    return { firstName, fullName: firstName, phone: tenant.phone };
  }
  return { firstName, fullName: tenant.fullName, phone: tenant.phone };
}

function refreshVendorStoredStats(vendorId: string, organizationId: string): void {
  const vendor = vendorRepository.findById(vendorId, organizationId);
  if (!vendor) return;
  const jobs = vendorJobRepository.findByVendor(vendorId, organizationId);
  const doneJobs = jobs.filter((j) => j.status === 'DONE');
  const tickets = maintenanceTicketRepository.findAll(organizationId);
  const rated = tickets.filter((t) => t.vendorId === vendorId && t.rating);

  const responseHours = jobs
    .filter((j) => j.acceptedAt)
    .map(
      (j) =>
        Math.max(0, new Date(j.acceptedAt!).getTime() - new Date(j.offeredAt).getTime()) /
        3600_000
    );
  const resolutionHours = doneJobs
    .filter((j) => j.completedAt)
    .map(
      (j) =>
        Math.max(0, new Date(j.completedAt!).getTime() - new Date(j.offeredAt).getTime()) /
        3600_000
    );

  const ratingAvg =
    rated.length > 0
      ? Math.round((rated.reduce((s, t) => s + (t.rating?.stars ?? 0), 0) / rated.length) * 10) / 10
      : vendor.ratingAvg ?? vendor.rating;

  vendorRepository.update(
    vendorId,
    {
      completedJobs: doneJobs.length,
      avgResponseHours:
        responseHours.length > 0
          ? Math.round((responseHours.reduce((a, b) => a + b, 0) / responseHours.length) * 10) / 10
          : vendor.avgResponseHours ?? 0,
      avgResolutionHours:
        resolutionHours.length > 0
          ? Math.round(
              (resolutionHours.reduce((a, b) => a + b, 0) / resolutionHours.length) * 10
            ) / 10
          : vendor.avgResolutionHours ?? 0,
      ratingAvg,
      rating: rated.length > 0 ? ratingAvg : vendor.rating,
    },
    organizationId
  );
}

export const maintenanceService = {
  async suggestTriage(
    actor: User,
    input: { title: string; description: string; photos?: string[]; language?: string }
  ): Promise<TriageResult> {
    const org = organizationRepository.findById(actor.organizationId);
    const settings = getOrgMaintenanceSettings(org);
    return defaultTriageProvider.suggest({
      title: input.title,
      description: input.description,
      photos: (input.photos ?? []).slice(0, 3),
      language: input.language ?? actor.language,
      staffLanguage: org?.defaultLanguage ?? actor.language,
      emergencyKeywords: settings.emergencyKeywords,
      organizationId: actor.organizationId,
      actorId: actor.id,
      imagesConsented: actor.aiShareImages ?? true,
      personalizationConsented: actor.aiPersonalization ?? true,
    });
  },

  findRecentDuplicates(
    actor: User,
    unitId: string | undefined,
    category: TicketCategory
  ): MaintenanceTicket[] {
    if (!unitId) return [];
    const sevenDaysAgo = Date.now() - 7 * 24 * 3600_000;
    return maintenanceTicketRepository
      .findByUnit(unitId, actor.organizationId)
      .filter(
        (t) =>
          t.category === category &&
          t.status !== 'REJECTED' &&
          t.status !== 'CANCELLED' &&
          t.status !== 'CLOSED' &&
          new Date(t.createdAt).getTime() >= sevenDaysAgo
      );
  },

  async createTicket(actor: User, input: CreateTicketInput): Promise<MaintenanceTicket> {
    const building = buildingRepository.findById(input.buildingId, actor.organizationId);
    if (!building) {
      throw new TenantIsolationError('Building not found in your organization.');
    }

    if (actor.role === 'AGENCY_ADMIN' || actor.role === 'BUILDING_MANAGER') {
      assertCan(actor, 'create', 'maintenance_ticket', building.id);
    } else if (actor.role === 'TENANT') {
      const tenant = tenantRepository.findByUserId(actor.id, actor.organizationId);
      if (!tenant) throw new AuthorizationError('Tenant portal profile is not linked.');
      const leases = leaseRepository.findAllByTenant(tenant.id, actor.organizationId);
      const allowedUnits = new Set(leases.map((l) => l.unitId));
      if (input.unitId && !allowedUnits.has(input.unitId)) {
        throw new AuthorizationError('You can only raise maintenance tickets for your leased unit.');
      }
      if (!input.unitId) {
        const tenantBuildings = new Set(
          leases
            .map((l) => unitRepository.findById(l.unitId, actor.organizationId)?.buildingId)
            .filter((b): b is string => Boolean(b))
        );
        if (!tenantBuildings.has(building.id)) {
          throw new AuthorizationError('You can only raise issues for your own building.');
        }
      }
    } else if (actor.role === 'OWNER') {
      const owner = ownerRepository.findByUserId(actor.id, actor.organizationId);
      if (!owner) throw new AuthorizationError('Owner portal profile is not linked.');
      const shares = ownershipRepository.findAllByOwner(owner.id, false, actor.organizationId);
      const ownedUnits = new Set(shares.map((s) => s.unitId));
      if (input.unitId && !ownedUnits.has(input.unitId)) {
        throw new AuthorizationError('You can only raise tickets for units you own.');
      }
    } else {
      throw new AuthorizationError('Your role cannot create maintenance tickets.');
    }

    const title = input.title.trim();
    const description = input.description.trim();
    if (!title) throw new ValidationError('Issue title is required.');
    if (!description) throw new ValidationError('Issue description is required.');

    let unit: Unit | null = null;
    if (input.unitId) {
      unit = unitRepository.findById(input.unitId, actor.organizationId);
      if (!unit || unit.buildingId !== building.id) {
        throw new ValidationError('Selected unit does not belong to the chosen building.');
      }
    } else if (input.location === 'inside unit') {
      throw new ValidationError('Select a unit for an inside-unit maintenance ticket.');
    }

    const photos = input.photos ?? [];
    if (photos.length > MAX_PHOTOS_PER_UPLOAD) {
      throw new ValidationError(`Maximum ${MAX_PHOTOS_PER_UPLOAD} photos are allowed per ticket.`);
    }
    for (const p of photos) {
      validateMediaFile(p, false);
    }

    const org = organizationRepository.findById(actor.organizationId);
    const settings = getOrgMaintenanceSettings(org);
    const suggestion = await defaultTriageProvider.suggest({
      title,
      description,
      photos: photos.slice(0, 3).map((p) => p.dataUrl),
      language: actor.language,
      staffLanguage: org?.defaultLanguage ?? actor.language,
      emergencyKeywords: settings.emergencyKeywords,
      organizationId: actor.organizationId,
      actorId: actor.id,
      imagesConsented: actor.aiShareImages ?? true,
      personalizationConsented: actor.aiPersonalization ?? true,
    });

    const nowIso = new Date().toISOString();
    const deadlines = computeSlaDeadlines(nowIso, input.urgency, settings);
    const ticketId = generateId('mnt');
    const year = new Date(nowIso).getUTCFullYear();

    return runAtomically(() => {
      const number = maintenanceTicketRepository.nextTicketNumber(year, actor.organizationId);
      const photoDocumentIds: string[] = [];

      for (const file of photos) {
        const doc = documentRepository.create(
          {
            id: generateId('doc'),
            organizationId: actor.organizationId,
            entityType: 'MAINTENANCE_TICKET',
            entityId: ticketId,
            name: file.name.trim(),
            mimeType: file.mimeType,
            sizeBytes: Math.round(file.sizeBytes),
            dataUrl: file.dataUrl,
            uploadedBy: actor.id,
            createdAt: nowIso,
          },
          actor.organizationId
        );
        photoDocumentIds.push(doc.id);
      }

      const acceptedSuggestion =
        input.category === suggestion.suggestedCategory &&
        input.urgency === suggestion.suggestedUrgency;

      let previousUnitStatus: Unit['status'] | undefined;
      const markUninhabitable = Boolean(input.unitUninhabitable && unit);
      if (markUninhabitable && unit) {
        previousUnitStatus = unit.status;
        if (unit.status !== 'MAINTENANCE') {
          unitRepository.update(unit.id, { status: 'MAINTENANCE' }, actor.organizationId);
        }
      }

      const source: TicketSource =
        input.source ??
        (actor.role === 'TENANT'
          ? 'TENANT'
          : actor.role === 'OWNER'
          ? 'OWNER'
          : 'MANAGER');

      const ticket = maintenanceTicketRepository.create(
        {
          id: ticketId,
          organizationId: actor.organizationId,
          number,
          unitId: unit?.id,
          buildingId: building.id,
          raisedBy: actor.id,
          raisedByRole: actor.role,
          title,
          description,
          category: input.category,
          urgency: input.urgency,
          status: 'NEW',
          location: input.location,
          photoDocumentIds,
          preferredTimeSlots: (input.preferredTimeSlots ?? []).filter(Boolean),
          permissionToEnter: input.permissionToEnter,
          accessInstructions: input.accessInstructions?.trim() ?? '',
          estimatedCostMinor: input.estimatedCostMinor,
          costResponsibility: input.costResponsibility ?? 'UNDETERMINED',
          unitUninhabitable: markUninhabitable,
          previousUnitStatus,
          source,
          recurringTaskId: input.recurringTaskId,
          triage: {
            suggestedCategory: suggestion.suggestedCategory,
            suggestedUrgency: suggestion.suggestedUrgency,
            summary: suggestion.summary,
            safetyRisk: suggestion.safetyRisk,
            safetyReason: suggestion.safetyReason,
            suggestedTrade: suggestion.suggestedTrade,
            needsPhotoRequest: suggestion.needsPhotoRequest,
            clarifyingQuestion: suggestion.clarifyingQuestion,
            reasoning: suggestion.reasoning,
            confidence: suggestion.confidence,
            provider: suggestion.provider,
            accepted: acceptedSuggestion,
            overriddenBy: acceptedSuggestion ? undefined : actor.id,
          },
          reopenCount: 0,
          slaResponseDeadline: deadlines.slaResponseDeadline,
          slaResolutionDeadline: deadlines.slaResolutionDeadline,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        actor.organizationId
      );

      eventBus.emit('ai.triage_suggested', {
        organizationId: actor.organizationId,
        entityId: ticket.id,
        actorId: actor.id,
        data: {
          ticketNumber: ticket.number,
          provider: suggestion.provider,
          source: suggestion.source,
          suggestedCategory: suggestion.suggestedCategory,
          suggestedUrgency: suggestion.suggestedUrgency,
          safetyRisk: suggestion.safetyRisk,
        },
      });

      appendTicketEvent({
        organizationId: actor.organizationId,
        ticketId: ticket.id,
        actorId: actor.id,
        actorRole: actor.role,
        type: 'CREATED',
        payload: {
          number: ticket.number,
          category: ticket.category,
          urgency: ticket.urgency,
          location: ticket.location,
          safetyRisk: suggestion.safetyRisk,
        },
        createdAt: nowIso,
      });

      if (markUninhabitable && unit && previousUnitStatus) {
        appendTicketEvent({
          organizationId: actor.organizationId,
          ticketId: ticket.id,
          actorId: actor.id,
          actorRole: actor.role,
          type: 'UNIT_STATUS_CHANGED',
          payload: {
            unitId: unit.id,
            from: previousUnitStatus,
            to: 'MAINTENANCE',
            reason: 'Unit marked uninhabitable on ticket creation',
          },
          createdAt: nowIso,
        });
      }

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'CREATE',
        entity: 'MAINTENANCE_TICKET',
        entityId: ticket.id,
        before: null,
        after: {
          buildingId: building.id,
          unitId: unit?.id,
          number: ticket.number,
          title: ticket.title,
          category: ticket.category,
          urgency: ticket.urgency,
        },
      });

      eventBus.emit('ticket.created', {
        organizationId: actor.organizationId,
        entityId: ticket.id,
        actorId: actor.id,
        data: {
          number: ticket.number,
          buildingId: building.id,
          unitId: unit?.id ?? null,
          category: ticket.category,
          urgency: ticket.urgency,
          safetyRisk: suggestion.safetyRisk,
          source: ticket.source,
        },
      });

      const staffIds = getBuildingStaffUserIds(actor.organizationId, building.id).filter(
        (id) => id !== actor.id
      );
      if (staffIds.length > 0) {
        notificationService.notifyUsers({
          organizationId: actor.organizationId,
          actorId: actor.id,
          userIds: staffIds,
          title:
            ticket.urgency === 'EMERGENCY'
              ? `EMERGENCY ${ticket.number}: ${ticket.title}`
              : `New ticket ${ticket.number}: ${ticket.title}`,
          body: `${building.name}${unit ? ` · Unit ${unit.unitNumber}` : ' · Common Area'} (${ticket.category})`,
          link: `/maintenance/${ticket.id}`,
          dedupeKey: `mnt_new_${ticket.id}`,
        });
      }

      if (ticket.urgency === 'EMERGENCY') {
        const ownerUserIds = getUnitOwnerUserIds(actor.organizationId, unit?.id, building.id);
        if (ownerUserIds.length > 0) {
          notificationService.notifyUsers({
            organizationId: actor.organizationId,
            actorId: actor.id,
            userIds: ownerUserIds,
            title: `Emergency notice: ${ticket.number}`,
            body: `An emergency ticket ("${ticket.title}") was opened and bypasses pre-approval for immediate dispatch.`,
            link: '/portal',
            dedupeKey: `mnt_emg_owner_${ticket.id}`,
          });
        }
        appendTicketEvent({
          organizationId: actor.organizationId,
          ticketId: ticket.id,
          actorId: actor.id,
          actorRole: actor.role,
          type: 'EMERGENCY_OWNER_NOTICE',
          payload: {
            reason: 'Emergency ticket opened — owner notified immediately',
          },
          createdAt: nowIso,
        });
      }

      return ticket;
    });
  },

  listTickets(actor: User, filter: TicketFilter = {}): EnrichedTicketRow[] {
    assertCan(actor, 'view', 'maintenance_ticket');

    const tickets = maintenanceTicketRepository.findAll(actor.organizationId);
    const buildings = buildingRepository.findAll(actor.organizationId);
    const units = unitRepository.findAll(actor.organizationId);
    const vendors = vendorRepository.findAll(actor.organizationId);
    const users = userRepository.findAll(actor.organizationId);
    const owners = ownerRepository.findAll(actor.organizationId);
    const ownerships = ownershipRepository.findAll(actor.organizationId).filter((o) => !o.endDate);
    const jobs = vendorJobRepository.findAll(actor.organizationId);
    const approvals = approvalRequestRepository.findAll(actor.organizationId);

    const buildingMap = new Map(buildings.map((b) => [b.id, b]));
    const unitMap = new Map(units.map((u) => [u.id, u]));
    const vendorMap = new Map(vendors.map((v) => [v.id, v]));
    const userMap = new Map(users.map((u) => [u.id, u]));
    const ownerMap = new Map(owners.map((o) => [o.id, o]));
    const jobMap = new Map(jobs.map((j) => [j.id, j]));
    const approvalMap = new Map(approvals.map((a) => [a.id, a]));

    const allowedBuildings =
      actor.role === 'BUILDING_MANAGER' ? new Set(actor.assignedBuildingIds) : null;
    const search = filter.search?.trim().toLowerCase() ?? '';

    return tickets
      .filter((t) => {
        if (allowedBuildings && !allowedBuildings.has(t.buildingId)) return false;
        if (filter.buildingId && filter.buildingId !== 'ALL' && t.buildingId !== filter.buildingId) {
          return false;
        }
        if (filter.status && filter.status !== 'ALL' && t.status !== filter.status) return false;
        if (filter.urgency && filter.urgency !== 'ALL' && t.urgency !== filter.urgency) return false;
        if (filter.category && filter.category !== 'ALL' && t.category !== filter.category) return false;
        if (filter.vendorId && filter.vendorId !== 'ALL' && t.vendorId !== filter.vendorId) return false;
        if (filter.slaBreachedOnly && !t.slaResponseBreached && !t.slaResolutionBreached) {
          return false;
        }
        if (search) {
          const unit = t.unitId ? unitMap.get(t.unitId) : undefined;
          const bld = buildingMap.get(t.buildingId);
          const vnd = t.vendorId ? vendorMap.get(t.vendorId) : undefined;
          const hay =
            `${t.number} ${t.title} ${t.description} ${t.category} ${unit?.unitNumber ?? ''} ${bld?.name ?? ''} ${vnd?.companyName ?? ''}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .map((ticket) => {
        const building = buildingMap.get(ticket.buildingId) ?? null;
        const unit = ticket.unitId ? unitMap.get(ticket.unitId) ?? null : null;
        const vendor = ticket.vendorId ? vendorMap.get(ticket.vendorId) ?? null : null;
        const activeJob = ticket.activeJobId ? jobMap.get(ticket.activeJobId) ?? null : null;
        const latestApproval = ticket.approvalRequestId
          ? approvalMap.get(ticket.approvalRequestId) ?? null
          : null;
        const raisedByName = userMap.get(ticket.raisedBy)?.name ?? ticket.raisedByRole;

        let primaryOwnerName: string | null = null;
        if (unit) {
          const topShare = ownerships
            .filter((o) => o.unitId === unit.id)
            .sort((a, b) => b.sharePercent - a.sharePercent)[0];
          if (topShare) {
            primaryOwnerName = ownerMap.get(topShare.ownerId)?.fullName ?? null;
          }
        }

        return {
          ticket,
          building,
          unit,
          vendor,
          activeJob,
          latestApproval,
          raisedByName,
          primaryOwnerName,
        };
      });
  },

  getRecommendedVendors(actor: User, ticketId: string): RecommendedVendorOption[] {
    const ticket = maintenanceTicketRepository.findById(ticketId, actor.organizationId);
    if (!ticket) {
      throw new TenantIsolationError('Maintenance ticket not found.');
    }
    assertActorCanAccessTicket(actor, ticket, 'view');

    const vendors = vendorRepository
      .findAll(actor.organizationId)
      .filter((v) => v.status === 'ACTIVE');
    const jobs = vendorJobRepository.findAll(actor.organizationId);

    return vendors
      .map((vendor) => {
        const activeJobsCount = jobs.filter(
          (j) =>
            j.vendorId === vendor.id &&
            (j.status === 'OFFERED' ||
              j.status === 'ACCEPTED' ||
              j.status === 'SCHEDULED' ||
              j.status === 'IN_PROGRESS')
        ).length;
        const matchesTrade = vendor.trades.includes(ticket.category);
        const area = vendor.serviceAreaBuildingIds ?? [];
        const matchesBuilding = area.length === 0 || area.includes(ticket.buildingId);
        const ratingAvg = vendor.ratingAvg ?? vendor.rating;
        return {
          vendor,
          activeJobsCount,
          matchesTrade,
          matchesBuilding,
          ratingAvg,
          recommended: matchesTrade && matchesBuilding,
        };
      })
      .sort((a, b) => {
        if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
        if (a.matchesTrade !== b.matchesTrade) return a.matchesTrade ? -1 : 1;
        if (b.ratingAvg !== a.ratingAvg) return b.ratingAvg - a.ratingAvg;
        if (a.activeJobsCount !== b.activeJobsCount) return a.activeJobsCount - b.activeJobsCount;
        return a.vendor.companyName.localeCompare(b.vendor.companyName);
      });
  },

  getTicketDetailBundle(actor: User, ticketId: string): TicketDetailBundle {
    const ticket = maintenanceTicketRepository.findById(ticketId, actor.organizationId);
    if (!ticket) {
      throw new TenantIsolationError('Maintenance ticket not found in your organization.');
    }
    assertActorCanAccessTicket(actor, ticket, 'view');

    const building = buildingRepository.findById(ticket.buildingId, actor.organizationId);
    const unit = ticket.unitId
      ? unitRepository.findById(ticket.unitId, actor.organizationId)
      : null;
    const vendor = ticket.vendorId
      ? vendorRepository.findById(ticket.vendorId, actor.organizationId)
      : null;
    const jobs = vendorJobRepository.findByTicket(ticket.id, actor.organizationId);
    const activeJob =
      (ticket.activeJobId ? jobs.find((j) => j.id === ticket.activeJobId) : undefined) ??
      jobs[0] ??
      null;

    const approvals = approvalRequestRepository.findByTicket(ticket.id, actor.organizationId);
    const latestApproval = approvals.length > 0 ? approvals[approvals.length - 1] : null;
    const events = ticketEventRepository.findAllByTicket(ticket.id, actor.organizationId);

    const isStaff = actor.role === 'AGENCY_ADMIN' || actor.role === 'BUILDING_MANAGER';
    const rawComments = ticketCommentRepository.findAllByTicket(ticket.id, actor.organizationId);
    // Strict visibility firewall: INTERNAL notes NEVER leave service layer for TENANT, OWNER, or VENDOR
    const comments = isStaff
      ? rawComments
      : rawComments.filter((c) => c.visibility === 'PUBLIC');

    const ticketPhotos = documentRepository.findByEntity(
      'MAINTENANCE_TICKET',
      ticket.id,
      actor.organizationId
    );
    const jobDocuments: Record<string, Document[]> = {};
    for (const j of jobs) {
      jobDocuments[j.id] = documentRepository.findByEntity(
        'VENDOR_JOB',
        j.id,
        actor.organizationId
      );
    }

    let viewerJobStatus: VendorJob['status'] | undefined;
    if (actor.role === 'VENDOR') {
      const myVendor = vendorRepository.findByUserId(actor.id, actor.organizationId);
      const myJob = myVendor ? jobs.find((j) => j.vendorId === myVendor.id) : undefined;
      viewerJobStatus = myJob?.status;
    }

    const primaryOwner = getPrimaryOwnerForTicket(ticket);
    const tenantContact = getTicketTenantContact(ticket, actor.role, viewerJobStatus);
    const chargeInvoice = ticket.maintenanceChargeInvoiceId
      ? invoiceRepository.findById(ticket.maintenanceChargeInvoiceId, actor.organizationId)
      : null;

    const approvalCheck = doesTicketNeedOwnerApproval(
      ticket,
      ticket.estimatedCostMinor,
      actor.organizationId
    );

    const recommendedVendors = isStaff ? this.getRecommendedVendors(actor, ticket.id) : [];
    const allowedNextStatuses = [...TICKET_TRANSITIONS[ticket.status]];

    return {
      ticket,
      building,
      unit,
      vendor,
      activeJob,
      jobs,
      approvals,
      latestApproval,
      events,
      comments,
      ticketPhotos,
      jobDocuments,
      primaryOwner,
      tenantContact,
      chargeInvoice,
      allowedNextStatuses,
      needsApprovalBeforeAssign: approvalCheck.needed,
      recommendedVendors,
    };
  },

  triageTicket(actor: User, ticketId: string, input: TriageTicketInput): MaintenanceTicket {
    const ticket = maintenanceTicketRepository.findById(ticketId, actor.organizationId);
    if (!ticket) {
      throw new TenantIsolationError('Maintenance ticket not found in your organization.');
    }
    assertActorCanAccessTicket(actor, ticket, 'staff_update');

    if (
      input.estimatedCostMinor !== undefined &&
      (!Number.isInteger(input.estimatedCostMinor) || input.estimatedCostMinor < 0)
    ) {
      throw new ValidationError('Estimated cost must be a non-negative integer minor unit.');
    }

    const org = organizationRepository.findById(actor.organizationId);
    const settings = getOrgMaintenanceSettings(org);
    const nowIso = new Date().toISOString();

    return runAtomically(() => {
      let nextStatus: TicketStatus = ticket.status;
      if (ticket.status === 'NEW') {
        assertTicketTransition('NEW', 'TRIAGED');
        nextStatus = 'TRIAGED';
      } else if (
        ticket.status !== 'TRIAGED' &&
        ticket.status !== 'AWAITING_APPROVAL' &&
        ticket.status !== 'ASSIGNED'
      ) {
        throw new ValidationError(`Cannot triage or re-estimate a ticket in status ${ticket.status}.`);
      }

      const uninhabitablePatch = setUnitUninhabitableState(
        ticket,
        Boolean(input.unitUninhabitable),
        actor.id,
        actor.role
      );

      const suggested = ticket.triage;
      const acceptedSuggestion = suggested
        ? input.category === suggested.suggestedCategory &&
          input.urgency === suggested.suggestedUrgency
        : true;

      const updatedTriage = suggested
        ? {
            ...suggested,
            accepted: acceptedSuggestion,
            overriddenBy: acceptedSuggestion ? undefined : actor.id,
          }
        : undefined;

      const deadlines = computeSlaDeadlines(ticket.createdAt, input.urgency, settings);

      const candidate: MaintenanceTicket = {
        ...ticket,
        ...uninhabitablePatch,
        category: input.category,
        urgency: input.urgency,
        estimatedCostMinor: input.estimatedCostMinor,
        costResponsibility: input.costResponsibility,
        firstRespondedAt: ticket.firstRespondedAt ?? nowIso,
        triage: updatedTriage,
        slaResponseDeadline: deadlines.slaResponseDeadline,
        slaResolutionDeadline: deadlines.slaResolutionDeadline,
        status: nextStatus,
        updatedAt: nowIso,
      };

      const approvalCheck = doesTicketNeedOwnerApproval(
        candidate,
        input.estimatedCostMinor,
        actor.organizationId
      );

      let approvalRequestId = ticket.approvalRequestId;

      if (approvalCheck.needed && approvalCheck.owner) {
        if (nextStatus !== 'AWAITING_APPROVAL') {
          assertTicketTransition(nextStatus, 'AWAITING_APPROVAL');
          nextStatus = 'AWAITING_APPROVAL';
        }

        // If ticket had a pending/unstarted vendor offer because cost overran, cancel that offer
        if (ticket.activeJobId) {
          const currentJob = vendorJobRepository.findById(ticket.activeJobId, actor.organizationId);
          if (currentJob && (currentJob.status === 'OFFERED' || currentJob.status === 'ACCEPTED')) {
            vendorJobRepository.update(
              currentJob.id,
              { status: 'CANCELLED', updatedAt: nowIso },
              actor.organizationId
            );
          }
        }

        const existingPending = approvalRequestRepository
          .findByTicket(ticket.id, actor.organizationId)
          .find((a) => a.status === 'PENDING');

        if (!existingPending) {
          const req = approvalRequestRepository.create(
            {
              id: generateId('apr'),
              organizationId: actor.organizationId,
              ticketId: ticket.id,
              ownerId: approvalCheck.owner.id,
              estimatedCostMinor: input.estimatedCostMinor!,
              status: 'PENDING',
              expiresAt: new Date(
                Date.now() + settings.approvalExpiryHours * 3600_000
              ).toISOString(),
              createdAt: nowIso,
            },
            actor.organizationId
          );
          approvalRequestId = req.id;

          appendTicketEvent({
            organizationId: actor.organizationId,
            ticketId: ticket.id,
            actorId: actor.id,
            actorRole: actor.role,
            type: 'APPROVAL_REQUESTED',
            payload: {
              approvalId: req.id,
              ownerId: approvalCheck.owner.id,
              estimatedCostMinor: input.estimatedCostMinor,
              reason: approvalCheck.reason,
            },
            createdAt: nowIso,
          });

          eventBus.emit('approval.requested', {
            organizationId: actor.organizationId,
            entityId: req.id,
            actorId: actor.id,
            data: {
              ticketId: ticket.id,
              ticketNumber: ticket.number,
              ownerId: approvalCheck.owner.id,
              estimatedCostMinor: input.estimatedCostMinor,
            },
          });

          if (approvalCheck.owner.userId) {
            notificationService.notifyUsers({
              organizationId: actor.organizationId,
              actorId: actor.id,
              userIds: [approvalCheck.owner.userId],
              title: `Approval needed: ${ticket.number}`,
              body: `Estimated repair cost for "${ticket.title}" exceeds your approval limit.`,
              link: '/portal',
              dedupeKey: `apr_req_${req.id}`,
            });
          }
        } else {
          approvalRequestRepository.update(
            existingPending.id,
            { estimatedCostMinor: input.estimatedCostMinor! },
            actor.organizationId
          );
        }
      }

      const saved = maintenanceTicketRepository.update(
        ticket.id,
        {
          ...uninhabitablePatch,
          category: input.category,
          urgency: input.urgency,
          estimatedCostMinor: input.estimatedCostMinor,
          costResponsibility: input.costResponsibility,
          firstRespondedAt: ticket.firstRespondedAt ?? nowIso,
          triage: updatedTriage,
          slaResponseDeadline: deadlines.slaResponseDeadline,
          slaResolutionDeadline: deadlines.slaResolutionDeadline,
          status: nextStatus,
          approvalRequestId,
          updatedAt: nowIso,
        },
        actor.organizationId
      );

      appendTicketEvent({
        organizationId: actor.organizationId,
        ticketId: ticket.id,
        actorId: actor.id,
        actorRole: actor.role,
        type: 'TRIAGED',
        payload: {
          category: input.category,
          urgency: input.urgency,
          estimatedCostMinor: input.estimatedCostMinor ?? null,
          costResponsibility: input.costResponsibility,
          triageAccepted: acceptedSuggestion,
          notes: input.notes?.trim() || undefined,
        },
        createdAt: nowIso,
      });

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'TRIAGE',
        entity: 'MAINTENANCE_TICKET',
        entityId: ticket.id,
        before: {
          status: ticket.status,
          category: ticket.category,
          urgency: ticket.urgency,
          estimatedCostMinor: ticket.estimatedCostMinor,
        },
        after: {
          buildingId: ticket.buildingId,
          status: saved.status,
          category: saved.category,
          urgency: saved.urgency,
          estimatedCostMinor: saved.estimatedCostMinor,
          costResponsibility: saved.costResponsibility,
          triageAccepted: acceptedSuggestion,
        },
      });

      eventBus.emit('ticket.triaged', {
        organizationId: actor.organizationId,
        entityId: ticket.id,
        actorId: actor.id,
        data: {
          number: ticket.number,
          category: saved.category,
          urgency: saved.urgency,
          status: saved.status,
          triageAccepted: acceptedSuggestion,
        },
      });

      if (suggested) {
        eventBus.emit(
          acceptedSuggestion ? 'ai.triage_accepted' : 'ai.triage_overridden',
          {
            organizationId: actor.organizationId,
            entityId: ticket.id,
            actorId: actor.id,
            data: {
              number: ticket.number,
              provider: suggested.provider,
              suggestedCategory: suggested.suggestedCategory,
              chosenCategory: saved.category,
              suggestedUrgency: suggested.suggestedUrgency,
              chosenUrgency: saved.urgency,
            },
          }
        );
      }

      return saved;
    });
  },

  respondToApproval(
    actor: User,
    approvalId: string,
    decision: 'APPROVED' | 'REJECTED',
    reason?: string
  ): ApprovalRequest {
    if (actor.role !== 'OWNER') {
      throw new AuthorizationError('Only the property owner can approve or reject owner spending requests.');
    }
    const owner = ownerRepository.findByUserId(actor.id, actor.organizationId);
    if (!owner) {
      throw new AuthorizationError('Owner profile is not linked.');
    }

    const req = approvalRequestRepository.findById(approvalId, actor.organizationId);
    if (!req) {
      throw new TenantIsolationError('Approval request not found in your organization.');
    }
    if (req.ownerId !== owner.id) {
      throw new AuthorizationError('You are not authorized to respond to this approval request.');
    }
    if (req.status !== 'PENDING') {
      throw new ValidationError(`Approval request is already ${req.status}.`);
    }
    if (decision === 'REJECTED' && !reason?.trim()) {
      throw new ValidationError('Please provide a reason when rejecting an estimate.');
    }

    const ticket = maintenanceTicketRepository.findById(req.ticketId, actor.organizationId);
    if (!ticket) {
      throw new TenantIsolationError('Associated maintenance ticket not found.');
    }

    const nowIso = new Date().toISOString();

    return runAtomically(() => {
      const updatedReq = approvalRequestRepository.update(
        req.id,
        {
          status: decision,
          reason: reason?.trim() || undefined,
          respondedBy: actor.id,
          respondedAt: nowIso,
        },
        actor.organizationId
      );

      if (decision === 'APPROVED') {
        if (ticket.status === 'AWAITING_APPROVAL') {
          const activeJob = ticket.activeJobId
            ? vendorJobRepository.findById(ticket.activeJobId, actor.organizationId)
            : null;
          const targetTicketStatus: TicketStatus =
            activeJob?.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'TRIAGED';
          assertTicketTransition('AWAITING_APPROVAL', targetTicketStatus);
          maintenanceTicketRepository.update(
            ticket.id,
            { status: targetTicketStatus, updatedAt: nowIso },
            actor.organizationId
          );
        }
        appendTicketEvent({
          organizationId: actor.organizationId,
          ticketId: ticket.id,
          actorId: actor.id,
          actorRole: actor.role,
          type: 'APPROVAL_DECIDED',
          payload: { approvalId: req.id, decision: 'APPROVED', reason: reason?.trim() },
          createdAt: nowIso,
        });
        auditService.record({
          organizationId: actor.organizationId,
          actorId: actor.id,
          action: 'APPROVE',
          entity: 'APPROVAL_REQUEST',
          entityId: req.id,
          before: { status: 'PENDING' },
          after: { buildingId: ticket.buildingId, status: 'APPROVED', ticketId: ticket.id },
        });
        eventBus.emit('approval.approved', {
          organizationId: actor.organizationId,
          entityId: req.id,
          actorId: actor.id,
          data: { ticketId: ticket.id, ticketNumber: ticket.number, ownerId: owner.id },
        });
      } else {
        assertTicketTransition(ticket.status, 'REJECTED');
        restoreUnitStatusIfUninhabitable(ticket, actor.id, actor.role);
        maintenanceTicketRepository.update(
          ticket.id,
          { status: 'REJECTED', closedAt: nowIso, updatedAt: nowIso },
          actor.organizationId
        );
        appendTicketEvent({
          organizationId: actor.organizationId,
          ticketId: ticket.id,
          actorId: actor.id,
          actorRole: actor.role,
          type: 'APPROVAL_DECIDED',
          payload: { approvalId: req.id, decision: 'REJECTED', reason: reason?.trim() },
          createdAt: nowIso,
        });
        auditService.record({
          organizationId: actor.organizationId,
          actorId: actor.id,
          action: 'REJECT',
          entity: 'APPROVAL_REQUEST',
          entityId: req.id,
          before: { status: 'PENDING' },
          after: {
            buildingId: ticket.buildingId,
            status: 'REJECTED',
            reason: reason?.trim(),
            ticketId: ticket.id,
          },
        });
        eventBus.emit('approval.rejected', {
          organizationId: actor.organizationId,
          entityId: req.id,
          actorId: actor.id,
          data: { ticketId: ticket.id, ticketNumber: ticket.number, reason: reason?.trim() },
        });
        eventBus.emit('ticket.rejected', {
          organizationId: actor.organizationId,
          entityId: ticket.id,
          actorId: actor.id,
          data: { ticketNumber: ticket.number, reason: reason?.trim() },
        });
      }

      const staffIds = getBuildingStaffUserIds(actor.organizationId, ticket.buildingId);
      if (staffIds.length > 0) {
        notificationService.notifyUsers({
          organizationId: actor.organizationId,
          actorId: actor.id,
          userIds: staffIds,
          title: `Owner ${decision.toLowerCase()} ${ticket.number}`,
          body:
            decision === 'APPROVED'
              ? `${owner.fullName} approved the estimate. Ready to assign vendor.`
              : `${owner.fullName} rejected the estimate: ${reason?.trim()}`,
          link: `/maintenance/${ticket.id}`,
          dedupeKey: `apr_dec_${req.id}`,
        });
      }

      return updatedReq;
    });
  },

  overrideApproval(
    actor: User,
    approvalId: string,
    reason: string,
    confirmSafetyEmergency: boolean
  ): ApprovalRequest {
    if (actor.role !== 'AGENCY_ADMIN') {
      throw new AuthorizationError(
        'Only an Agency Admin can override an owner approval for safety emergencies.'
      );
    }
    if (!confirmSafetyEmergency) {
      throw new ValidationError(
        'Safety emergency confirmation is required to override owner approval.'
      );
    }
    if (!reason.trim()) {
      throw new ValidationError('A mandatory override justification reason is required.');
    }

    const req = approvalRequestRepository.findById(approvalId, actor.organizationId);
    if (!req) {
      throw new TenantIsolationError('Approval request not found.');
    }
    if (req.status !== 'PENDING' && req.status !== 'EXPIRED') {
      throw new ValidationError(`Cannot override an approval request with status ${req.status}.`);
    }

    const ticket = maintenanceTicketRepository.findById(req.ticketId, actor.organizationId);
    if (!ticket) {
      throw new TenantIsolationError('Ticket not found.');
    }

    const nowIso = new Date().toISOString();

    return runAtomically(() => {
      const updatedReq = approvalRequestRepository.update(
        req.id,
        {
          status: 'OVERRIDDEN',
          overrideReason: reason.trim(),
          respondedBy: actor.id,
          respondedAt: nowIso,
        },
        actor.organizationId
      );

      if (ticket.status === 'AWAITING_APPROVAL') {
        const activeJob = ticket.activeJobId
          ? vendorJobRepository.findById(ticket.activeJobId, actor.organizationId)
          : null;
        const targetTicketStatus: TicketStatus =
          activeJob?.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'TRIAGED';
        assertTicketTransition('AWAITING_APPROVAL', targetTicketStatus);
        maintenanceTicketRepository.update(
          ticket.id,
          { status: targetTicketStatus, updatedAt: nowIso },
          actor.organizationId
        );
      }

      appendTicketEvent({
        organizationId: actor.organizationId,
        ticketId: ticket.id,
        actorId: actor.id,
        actorRole: actor.role,
        type: 'APPROVAL_OVERRIDDEN',
        payload: {
          approvalId: req.id,
          reason: reason.trim(),
        },
        createdAt: nowIso,
      });

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'OVERRIDE',
        entity: 'APPROVAL_REQUEST',
        entityId: req.id,
        before: { status: req.status },
        after: {
          buildingId: ticket.buildingId,
          status: 'OVERRIDDEN',
          overrideReason: reason.trim(),
          ticketId: ticket.id,
        },
      });

      eventBus.emit('approval.overridden', {
        organizationId: actor.organizationId,
        entityId: req.id,
        actorId: actor.id,
        data: {
          ticketId: ticket.id,
          ticketNumber: ticket.number,
          overrideReason: reason.trim(),
        },
      });

      const owner = ownerRepository.findById(req.ownerId, actor.organizationId);
      if (owner?.userId) {
        notificationService.notifyUsers({
          organizationId: actor.organizationId,
          actorId: actor.id,
          userIds: [owner.userId],
          title: `Safety override on ${ticket.number}`,
          body: `Agency Admin overrode approval for safety emergency: ${reason.trim()}`,
          link: '/portal',
          dedupeKey: `apr_ovr_${req.id}`,
        });
      }

      return updatedReq;
    });
  },

  flagEmergencyDispute(actor: User, ticketId: string, reason: string): ApprovalRequest {
    if (actor.role !== 'OWNER') {
      throw new AuthorizationError('Only the property owner can flag an emergency cost dispute.');
    }
    if (!reason.trim()) {
      throw new ValidationError('Please describe the reason for flagging this emergency expense.');
    }
    const owner = ownerRepository.findByUserId(actor.id, actor.organizationId);
    if (!owner) throw new AuthorizationError('Owner profile not linked.');

    const ticket = maintenanceTicketRepository.findById(ticketId, actor.organizationId);
    if (!ticket) throw new TenantIsolationError('Ticket not found.');
    assertActorCanAccessTicket(actor, ticket, 'view');

    if (ticket.urgency !== 'EMERGENCY') {
      throw new ValidationError('Emergency dispute flag applies only to EMERGENCY tickets.');
    }

    const nowIso = new Date().toISOString();
    const existingList = approvalRequestRepository.findByTicket(ticket.id, actor.organizationId);
    let record = ticket.approvalRequestId
      ? approvalRequestRepository.findById(ticket.approvalRequestId, actor.organizationId) ??
        existingList[0] ??
        null
      : existingList[0] ?? null;

    if (!record) {
      record = approvalRequestRepository.create(
        {
          id: generateId('apr'),
          organizationId: actor.organizationId,
          ticketId: ticket.id,
          ownerId: owner.id,
          estimatedCostMinor: ticket.finalCostMinor ?? ticket.estimatedCostMinor ?? 0,
          status: 'OVERRIDDEN',
          overrideReason: 'Emergency post-completion owner notice',
          respondedBy: actor.id,
          respondedAt: nowIso,
          expiresAt: nowIso,
          disputeFlagged: true,
          disputeReason: reason.trim(),
          createdAt: nowIso,
        },
        actor.organizationId
      );
    } else {
      record = approvalRequestRepository.update(
        record.id,
        {
          disputeFlagged: true,
          disputeReason: reason.trim(),
        },
        actor.organizationId
      );
    }

    appendTicketEvent({
      organizationId: actor.organizationId,
      ticketId: ticket.id,
      actorId: actor.id,
      actorRole: actor.role,
      type: 'OWNER_DISPUTE_FLAGGED',
      payload: { reason: reason.trim(), ownerId: owner.id },
      createdAt: nowIso,
    });

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'DISPUTE',
      entity: 'MAINTENANCE_TICKET',
      entityId: ticket.id,
      before: null,
      after: { buildingId: ticket.buildingId, disputeFlagged: true, reason: reason.trim() },
    });

    const admins = getAgencyAdminUserIds(actor.organizationId);
    if (admins.length > 0) {
      notificationService.notifyUsers({
        organizationId: actor.organizationId,
        actorId: actor.id,
        userIds: admins,
        title: `Owner flagged emergency cost on ${ticket.number}`,
        body: `${owner.fullName} flagged: ${reason.trim()}`,
        link: `/maintenance/${ticket.id}`,
      });
    }

    return record;
  },

  assignVendor(
    actor: User,
    ticketId: string,
    vendorId: string
  ): { ticket: MaintenanceTicket; job: VendorJob } {
    const ticket = maintenanceTicketRepository.findById(ticketId, actor.organizationId);
    if (!ticket) {
      throw new TenantIsolationError('Maintenance ticket not found.');
    }
    assertActorCanAccessTicket(actor, ticket, 'staff_update');

    const vendor = vendorRepository.findById(vendorId, actor.organizationId);
    if (!vendor) {
      throw new TenantIsolationError('Vendor not found in your organization.');
    }
    if (vendor.status !== 'ACTIVE') {
      throw new ValidationError('Cannot assign an inactive vendor.');
    }

    const approvalCheck = doesTicketNeedOwnerApproval(
      ticket,
      ticket.estimatedCostMinor,
      actor.organizationId
    );
    if (approvalCheck.needed) {
      throw new ValidationError(
        `Vendor assignment blocked: ${approvalCheck.reason}. Request owner approval first.`
      );
    }
    if (ticket.status === 'AWAITING_APPROVAL') {
      throw new ValidationError('Ticket is awaiting owner approval and cannot be assigned yet.');
    }

    if (ticket.status === 'NEW') {
      throw new ValidationError('Triage the ticket before assigning a vendor.');
    }

    const org = organizationRepository.findById(actor.organizationId);
    const settings = getOrgMaintenanceSettings(org);
    const nowIso = new Date().toISOString();

    return runAtomically(() => {
      // Cancel previous active offer if reassigning
      if (ticket.activeJobId) {
        const prevJob = vendorJobRepository.findById(ticket.activeJobId, actor.organizationId);
        if (
          prevJob &&
          (prevJob.status === 'OFFERED' ||
            prevJob.status === 'ACCEPTED' ||
            prevJob.status === 'SCHEDULED')
        ) {
          assertVendorJobTransition(prevJob.status, 'CANCELLED');
          vendorJobRepository.update(
            prevJob.id,
            { status: 'CANCELLED', updatedAt: nowIso },
            actor.organizationId
          );
        }
      }

      if (ticket.status !== 'ASSIGNED') {
        assertTicketTransition(ticket.status, 'ASSIGNED');
      }

      const expiryHours = ticket.urgency === 'EMERGENCY' ? 1 : settings.vendorOfferExpiryHours;
      const offerExpiresAt = new Date(
        Date.now() + expiryHours * 3600_000
      ).toISOString();

      const job = vendorJobRepository.create(
        {
          id: generateId('job'),
          organizationId: actor.organizationId,
          ticketId: ticket.id,
          vendorId: vendor.id,
          status: 'OFFERED',
          offeredAt: nowIso,
          offerExpiresAt,
          beforePhotoIds: [],
          afterPhotoIds: [],
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        actor.organizationId
      );

      const updatedTicket = maintenanceTicketRepository.update(
        ticket.id,
        {
          status: 'ASSIGNED',
          vendorId: vendor.id,
          activeJobId: job.id,
          firstRespondedAt: ticket.firstRespondedAt ?? nowIso,
          updatedAt: nowIso,
        },
        actor.organizationId
      );

      appendTicketEvent({
        organizationId: actor.organizationId,
        ticketId: ticket.id,
        actorId: actor.id,
        actorRole: actor.role,
        type: 'VENDOR_OFFERED',
        payload: {
          jobId: job.id,
          vendorId: vendor.id,
          companyName: vendor.companyName,
          offerExpiresAt,
        },
        createdAt: nowIso,
      });

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'ASSIGN',
        entity: 'VENDOR_JOB',
        entityId: job.id,
        before: { status: ticket.status, vendorId: ticket.vendorId ?? null },
        after: {
          buildingId: ticket.buildingId,
          status: 'ASSIGNED',
          vendorId: vendor.id,
          ticketId: ticket.id,
        },
      });

      eventBus.emit('vendor.offered', {
        organizationId: actor.organizationId,
        entityId: job.id,
        actorId: actor.id,
        data: {
          ticketId: ticket.id,
          ticketNumber: ticket.number,
          vendorId: vendor.id,
          offerExpiresAt,
        },
      });

      eventBus.emit('ticket.assigned', {
        organizationId: actor.organizationId,
        entityId: ticket.id,
        actorId: actor.id,
        data: {
          number: ticket.number,
          vendorId: vendor.id,
          jobId: job.id,
        },
      });

      if (vendor.userId) {
        notificationService.notifyUsers({
          organizationId: actor.organizationId,
          actorId: actor.id,
          userIds: [vendor.userId],
          title: `New job offer: ${ticket.number}`,
          body: `${ticket.title} (${ticket.urgency}). Accept or decline before ${offerExpiresAt.slice(0, 16).replace('T', ' ')}.`,
          link: '/portal',
          dedupeKey: `vnd_offer_${job.id}`,
        });
      }

      return { ticket: updatedTicket, job };
    });
  },

  acceptVendorJob(actor: User, jobId: string): VendorJob {
    const job = vendorJobRepository.findById(jobId, actor.organizationId);
    if (!job) throw new TenantIsolationError('Vendor job not found.');

    const vendor = vendorRepository.findById(job.vendorId, actor.organizationId);
    if (!vendor) throw new TenantIsolationError('Vendor not found.');

    if (actor.role === 'VENDOR') {
      if (vendor.userId !== actor.id) {
        throw new AuthorizationError('You can only accept offers assigned to your company.');
      }
    } else {
      throw new AuthorizationError('Only the assigned vendor can accept a job offer.');
    }

    if (new Date(job.offerExpiresAt).getTime() <= Date.now()) {
      throw new ValidationError('This job offer has expired.');
    }

    assertVendorJobTransition(job.status, 'ACCEPTED');
    const ticket = maintenanceTicketRepository.findById(job.ticketId, actor.organizationId);
    if (!ticket) throw new TenantIsolationError('Ticket not found.');

    const nowIso = new Date().toISOString();

    return runAtomically(() => {
      const updated = vendorJobRepository.update(
        job.id,
        { status: 'ACCEPTED', acceptedAt: nowIso, updatedAt: nowIso },
        actor.organizationId
      );

      if (!ticket.firstRespondedAt) {
        maintenanceTicketRepository.update(
          ticket.id,
          { firstRespondedAt: nowIso, updatedAt: nowIso },
          actor.organizationId
        );
      }

      appendTicketEvent({
        organizationId: actor.organizationId,
        ticketId: ticket.id,
        actorId: actor.id,
        actorRole: actor.role,
        type: 'VENDOR_ACCEPTED',
        payload: { jobId: job.id, vendorId: vendor.id, companyName: vendor.companyName },
        createdAt: nowIso,
      });

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'UPDATE',
        entity: 'VENDOR_JOB',
        entityId: job.id,
        before: { status: 'OFFERED' },
        after: { buildingId: ticket.buildingId, status: 'ACCEPTED', ticketId: ticket.id },
      });

      eventBus.emit('vendor.accepted', {
        organizationId: actor.organizationId,
        entityId: job.id,
        actorId: actor.id,
        data: { ticketId: ticket.id, ticketNumber: ticket.number, vendorId: vendor.id },
      });

      const staffIds = getBuildingStaffUserIds(actor.organizationId, ticket.buildingId);
      if (staffIds.length > 0) {
        notificationService.notifyUsers({
          organizationId: actor.organizationId,
          actorId: actor.id,
          userIds: staffIds,
          title: `${vendor.companyName} accepted ${ticket.number}`,
          body: `Vendor accepted the offer for "${ticket.title}".`,
          link: `/maintenance/${ticket.id}`,
          dedupeKey: `vnd_acc_${job.id}`,
        });
      }

      return updated;
    });
  },

  declineVendorJob(actor: User, jobId: string, reason: string): VendorJob {
    if (!reason.trim()) {
      throw new ValidationError('Please provide a reason when declining a job offer.');
    }
    const job = vendorJobRepository.findById(jobId, actor.organizationId);
    if (!job) throw new TenantIsolationError('Vendor job not found.');

    const vendor = vendorRepository.findById(job.vendorId, actor.organizationId);
    if (!vendor) throw new TenantIsolationError('Vendor not found.');
    if (actor.role !== 'VENDOR' || vendor.userId !== actor.id) {
      throw new AuthorizationError('Only the assigned vendor can decline this offer.');
    }

    assertVendorJobTransition(job.status, 'DECLINED');
    const ticket = maintenanceTicketRepository.findById(job.ticketId, actor.organizationId);
    if (!ticket) throw new TenantIsolationError('Ticket not found.');

    const nowIso = new Date().toISOString();

    return runAtomically(() => {
      const updated = vendorJobRepository.update(
        job.id,
        { status: 'DECLINED', declineReason: reason.trim(), updatedAt: nowIso },
        actor.organizationId
      );

      if (ticket.status === 'ASSIGNED') {
        assertTicketTransition('ASSIGNED', 'TRIAGED');
        maintenanceTicketRepository.update(
          ticket.id,
          {
            status: 'TRIAGED',
            vendorId: undefined,
            activeJobId: undefined,
            updatedAt: nowIso,
          },
          actor.organizationId
        );
      }

      appendTicketEvent({
        organizationId: actor.organizationId,
        ticketId: ticket.id,
        actorId: actor.id,
        actorRole: actor.role,
        type: 'VENDOR_DECLINED',
        payload: {
          jobId: job.id,
          vendorId: vendor.id,
          companyName: vendor.companyName,
          reason: reason.trim(),
        },
        createdAt: nowIso,
      });

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'UPDATE',
        entity: 'VENDOR_JOB',
        entityId: job.id,
        before: { status: 'OFFERED' },
        after: {
          buildingId: ticket.buildingId,
          status: 'DECLINED',
          declineReason: reason.trim(),
          ticketId: ticket.id,
        },
      });

      eventBus.emit('vendor.declined', {
        organizationId: actor.organizationId,
        entityId: job.id,
        actorId: actor.id,
        data: {
          ticketId: ticket.id,
          ticketNumber: ticket.number,
          vendorId: vendor.id,
          reason: reason.trim(),
        },
      });

      const staffIds = getBuildingStaffUserIds(actor.organizationId, ticket.buildingId);
      if (staffIds.length > 0) {
        notificationService.notifyUsers({
          organizationId: actor.organizationId,
          actorId: actor.id,
          userIds: staffIds,
          title: `${vendor.companyName} declined ${ticket.number}`,
          body: `Reason: ${reason.trim()}. Ticket returned to Triaged for reassignment.`,
          link: `/maintenance/${ticket.id}`,
          dedupeKey: `vnd_dec_${job.id}`,
        });
      }

      return updated;
    });
  },

  scheduleVendorJob(
    actor: User,
    jobId: string,
    windowStartIso: string,
    windowEndIso: string
  ): VendorJob {
    const job = vendorJobRepository.findById(jobId, actor.organizationId);
    if (!job) throw new TenantIsolationError('Vendor job not found.');
    const ticket = maintenanceTicketRepository.findById(job.ticketId, actor.organizationId);
    if (!ticket) throw new TenantIsolationError('Ticket not found.');

    if (actor.role === 'VENDOR') {
      const vendor = vendorRepository.findById(job.vendorId, actor.organizationId);
      if (!vendor || vendor.userId !== actor.id) {
        throw new AuthorizationError('You are not assigned to this job.');
      }
    } else {
      assertActorCanAccessTicket(actor, ticket, 'staff_update');
    }

    if (!windowStartIso || !windowEndIso) {
      throw new ValidationError('Select both start and end times for the visit window.');
    }
    if (new Date(windowEndIso).getTime() <= new Date(windowStartIso).getTime()) {
      throw new ValidationError('Scheduled window end must be after start time.');
    }

    assertVendorJobTransition(job.status, 'SCHEDULED');
    const nowIso = new Date().toISOString();

    return runAtomically(() => {
      const updated = vendorJobRepository.update(
        job.id,
        {
          status: 'SCHEDULED',
          scheduledWindowStart: windowStartIso,
          scheduledWindowEnd: windowEndIso,
          updatedAt: nowIso,
        },
        actor.organizationId
      );

      appendTicketEvent({
        organizationId: actor.organizationId,
        ticketId: ticket.id,
        actorId: actor.id,
        actorRole: actor.role,
        type: 'JOB_SCHEDULED',
        payload: { jobId: job.id, windowStartIso, windowEndIso },
        createdAt: nowIso,
      });

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'SCHEDULE',
        entity: 'VENDOR_JOB',
        entityId: job.id,
        before: { status: job.status },
        after: {
          buildingId: ticket.buildingId,
          status: 'SCHEDULED',
          scheduledWindowStart: windowStartIso,
          scheduledWindowEnd: windowEndIso,
        },
      });

      eventBus.emit('ticket.scheduled', {
        organizationId: actor.organizationId,
        entityId: ticket.id,
        actorId: actor.id,
        data: {
          ticketNumber: ticket.number,
          jobId: job.id,
          scheduledWindowStart: windowStartIso,
          scheduledWindowEnd: windowEndIso,
        },
      });

      const tenant = ticket.raisedByRole === 'TENANT'
        ? userRepository.findById(ticket.raisedBy, actor.organizationId)
        : null;
      if (tenant) {
        notificationService.notifyUsers({
          organizationId: actor.organizationId,
          actorId: actor.id,
          userIds: [tenant.id],
          title: `Visit scheduled for ${ticket.number}`,
          body: `Technician visit scheduled from ${windowStartIso.slice(0, 16).replace('T', ' ')}.`,
          link: `/portal/requests/${ticket.id}`,
        });
      }

      return updated;
    });
  },

  startVendorJob(
    actor: User,
    jobId: string,
    beforePhotos: MaintenanceFileInput[]
  ): VendorJob {
    const job = vendorJobRepository.findById(jobId, actor.organizationId);
    if (!job) throw new TenantIsolationError('Vendor job not found.');
    const ticket = maintenanceTicketRepository.findById(job.ticketId, actor.organizationId);
    if (!ticket) throw new TenantIsolationError('Ticket not found.');

    if (actor.role === 'VENDOR') {
      const vendor = vendorRepository.findById(job.vendorId, actor.organizationId);
      if (!vendor || vendor.userId !== actor.id) {
        throw new AuthorizationError('You are not assigned to this job.');
      }
    } else {
      assertActorCanAccessTicket(actor, ticket, 'staff_update');
    }

    if (!beforePhotos || beforePhotos.length === 0) {
      throw new ValidationError('At least one "before" photo is required before starting work.');
    }
    if (beforePhotos.length > MAX_PHOTOS_PER_UPLOAD) {
      throw new ValidationError(`Maximum ${MAX_PHOTOS_PER_UPLOAD} before photos allowed.`);
    }
    for (const f of beforePhotos) {
      validateMediaFile(f, false);
    }

    assertVendorJobTransition(job.status, 'IN_PROGRESS');
    if (ticket.status !== 'IN_PROGRESS') {
      assertTicketTransition(ticket.status, 'IN_PROGRESS');
    }

    const nowIso = new Date().toISOString();

    return runAtomically(() => {
      const beforePhotoIds = [...job.beforePhotoIds];
      for (const file of beforePhotos) {
        const doc = documentRepository.create(
          {
            id: generateId('doc'),
            organizationId: actor.organizationId,
            entityType: 'VENDOR_JOB',
            entityId: job.id,
            name: `before_${file.name.trim()}`,
            mimeType: file.mimeType,
            sizeBytes: Math.round(file.sizeBytes),
            dataUrl: file.dataUrl,
            uploadedBy: actor.id,
            createdAt: nowIso,
          },
          actor.organizationId
        );
        beforePhotoIds.push(doc.id);
      }

      const updatedJob = vendorJobRepository.update(
        job.id,
        {
          status: 'IN_PROGRESS',
          startedAt: nowIso,
          beforePhotoIds,
          updatedAt: nowIso,
        },
        actor.organizationId
      );

      maintenanceTicketRepository.update(
        ticket.id,
        { status: 'IN_PROGRESS', updatedAt: nowIso },
        actor.organizationId
      );

      appendTicketEvent({
        organizationId: actor.organizationId,
        ticketId: ticket.id,
        actorId: actor.id,
        actorRole: actor.role,
        type: 'JOB_STARTED',
        payload: { jobId: job.id, beforePhotoCount: beforePhotos.length },
        createdAt: nowIso,
      });

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'START',
        entity: 'VENDOR_JOB',
        entityId: job.id,
        before: { status: job.status, ticketStatus: ticket.status },
        after: {
          buildingId: ticket.buildingId,
          status: 'IN_PROGRESS',
          ticketStatus: 'IN_PROGRESS',
          beforePhotoIds,
        },
      });

      eventBus.emit('ticket.started', {
        organizationId: actor.organizationId,
        entityId: ticket.id,
        actorId: actor.id,
        data: { number: ticket.number, jobId: job.id },
      });

      return updatedJob;
    });
  },

  completeVendorJob(
    actor: User,
    jobId: string,
    input: CompleteVendorJobInput
  ): { job: VendorJob; ticket: MaintenanceTicket; overrunApprovalRequired?: boolean } {
    const job = vendorJobRepository.findById(jobId, actor.organizationId);
    if (!job) throw new TenantIsolationError('Vendor job not found.');
    const ticket = maintenanceTicketRepository.findById(job.ticketId, actor.organizationId);
    if (!ticket) throw new TenantIsolationError('Ticket not found.');

    if (actor.role === 'VENDOR') {
      const vendor = vendorRepository.findById(job.vendorId, actor.organizationId);
      if (!vendor || vendor.userId !== actor.id) {
        throw new AuthorizationError('You are not assigned to this job.');
      }
    } else {
      assertActorCanAccessTicket(actor, ticket, 'staff_update');
    }

    if (!input.afterPhotos || input.afterPhotos.length === 0) {
      throw new ValidationError('At least one "after" photo is required to complete the job.');
    }
    if (input.afterPhotos.length > MAX_PHOTOS_PER_UPLOAD) {
      throw new ValidationError(`Maximum ${MAX_PHOTOS_PER_UPLOAD} after photos allowed.`);
    }
    for (const f of input.afterPhotos) {
      validateMediaFile(f, false);
    }

    const { labourMinor, materialsMinor, otherMinor } = input.costBreakdown;
    if (
      !Number.isInteger(labourMinor) ||
      !Number.isInteger(materialsMinor) ||
      !Number.isInteger(otherMinor) ||
      !Number.isInteger(input.finalCostMinor)
    ) {
      throw new ValidationError('Cost breakdown amounts must be whole integer minor units.');
    }
    if (labourMinor < 0 || materialsMinor < 0 || otherMinor < 0 || input.finalCostMinor < 0) {
      throw new ValidationError('Cost breakdown amounts cannot be negative.');
    }
    if (labourMinor + materialsMinor + otherMinor !== input.finalCostMinor) {
      throw new ValidationError(
        'Cost breakdown (labour + materials + other) must equal the final cost total.'
      );
    }

    if (input.invoiceFile) {
      validateMediaFile(input.invoiceFile, true);
    }

    const overrunCheck = doesTicketNeedOwnerApproval(
      ticket,
      input.finalCostMinor,
      actor.organizationId
    );

    if (!overrunCheck.needed) {
      assertVendorJobTransition(job.status, 'DONE');
      assertTicketTransition(ticket.status, 'COMPLETED');
    }

    const nowIso = new Date().toISOString();
    const today = todayIsoDate();
    const org = organizationRepository.findById(actor.organizationId);
    const settings = getOrgMaintenanceSettings(org);

    return runAtomically(() => {
      const afterPhotoIds = [...job.afterPhotoIds];
      for (const file of input.afterPhotos) {
        const doc = documentRepository.create(
          {
            id: generateId('doc'),
            organizationId: actor.organizationId,
            entityType: 'VENDOR_JOB',
            entityId: job.id,
            name: `after_${file.name.trim()}`,
            mimeType: file.mimeType,
            sizeBytes: Math.round(file.sizeBytes),
            dataUrl: file.dataUrl,
            uploadedBy: actor.id,
            createdAt: nowIso,
          },
          actor.organizationId
        );
        afterPhotoIds.push(doc.id);
      }

      let invoiceDocumentId = job.invoiceDocumentId;
      if (input.invoiceFile) {
        const invDoc = documentRepository.create(
          {
            id: generateId('doc'),
            organizationId: actor.organizationId,
            entityType: 'VENDOR_JOB',
            entityId: job.id,
            name: `vendor_invoice_${input.invoiceFile.name.trim()}`,
            mimeType: input.invoiceFile.mimeType,
            sizeBytes: Math.round(input.invoiceFile.sizeBytes),
            dataUrl: input.invoiceFile.dataUrl,
            uploadedBy: actor.id,
            createdAt: nowIso,
          },
          actor.organizationId
        );
        invoiceDocumentId = invDoc.id;
      }

      if (overrunCheck.needed && overrunCheck.owner) {
        assertTicketTransition(ticket.status, 'AWAITING_APPROVAL');
        const pausedJob = vendorJobRepository.update(
          job.id,
          {
            afterPhotoIds,
            costBreakdown: { labourMinor, materialsMinor, otherMinor },
            finalCostMinor: input.finalCostMinor,
            invoiceDocumentId,
            notes: input.notes?.trim() || job.notes,
            updatedAt: nowIso,
          },
          actor.organizationId
        );

        const expiresAt = new Date(
          Date.now() + settings.approvalExpiryHours * 3600_000
        ).toISOString();
        const approvalReq = approvalRequestRepository.create(
          {
            id: generateId('apr'),
            organizationId: actor.organizationId,
            ticketId: ticket.id,
            ownerId: overrunCheck.owner.id,
            estimatedCostMinor: input.finalCostMinor,
            status: 'PENDING',
            reason: 'cost overrun',
            expiresAt,
            createdAt: nowIso,
          },
          actor.organizationId
        );

        const pausedTicket = maintenanceTicketRepository.update(
          ticket.id,
          {
            status: 'AWAITING_APPROVAL',
            estimatedCostMinor: input.finalCostMinor,
            approvalRequestId: approvalReq.id,
            updatedAt: nowIso,
          },
          actor.organizationId
        );

        appendTicketEvent({
          organizationId: actor.organizationId,
          ticketId: ticket.id,
          actorId: actor.id,
          actorRole: actor.role,
          type: 'APPROVAL_REQUESTED',
          payload: {
            approvalId: approvalReq.id,
            ownerId: overrunCheck.owner.id,
            estimatedCostMinor: input.finalCostMinor,
            reason: 'cost overrun',
          },
          createdAt: nowIso,
        });

        auditService.record({
          organizationId: actor.organizationId,
          actorId: actor.id,
          action: 'UPDATE',
          entity: 'APPROVAL_REQUEST',
          entityId: approvalReq.id,
          before: { ticketStatus: ticket.status, estimatedCostMinor: ticket.estimatedCostMinor ?? 0 },
          after: {
            buildingId: ticket.buildingId,
            status: 'PENDING',
            reason: 'cost overrun',
            estimatedCostMinor: input.finalCostMinor,
          },
        });

        eventBus.emit('approval.requested', {
          organizationId: actor.organizationId,
          entityId: approvalReq.id,
          actorId: actor.id,
          data: {
            ticketId: ticket.id,
            ticketNumber: ticket.number,
            ownerId: overrunCheck.owner.id,
            estimatedCostMinor: input.finalCostMinor,
            reason: 'cost overrun',
          },
        });

        if (overrunCheck.owner.userId) {
          notificationService.notifyUsers({
            organizationId: actor.organizationId,
            actorId: actor.id,
            userIds: [overrunCheck.owner.userId],
            title: `Cost overrun approval needed: ${ticket.number}`,
            body: `Final job cost (${fromMinorUnits(input.finalCostMinor, org?.currency ?? 'AED')}) exceeded the approved overrun threshold.`,
            link: '/portal',
            dedupeKey: `apr_ovr_${approvalReq.id}`,
          });
        }

        const staffIds = getBuildingStaffUserIds(actor.organizationId, ticket.buildingId);
        if (staffIds.length > 0) {
          notificationService.notifyUsers({
            organizationId: actor.organizationId,
            actorId: actor.id,
            userIds: staffIds,
            title: `Cost overrun paused completion on ${ticket.number}`,
            body: `Awaiting owner re-approval for ${fromMinorUnits(input.finalCostMinor, org?.currency ?? 'AED')}.`,
            link: `/maintenance/${ticket.id}`,
            dedupeKey: `apr_ovr_staff_${approvalReq.id}`,
          });
        }

        return {
          job: pausedJob,
          ticket: pausedTicket,
          overrunApprovalRequired: true,
        };
      }

      const updatedJob = vendorJobRepository.update(
        job.id,
        {
          status: 'DONE',
          completedAt: nowIso,
          afterPhotoIds,
          costBreakdown: { labourMinor, materialsMinor, otherMinor },
          finalCostMinor: input.finalCostMinor,
          invoiceDocumentId,
          notes: input.notes?.trim() || job.notes,
          updatedAt: nowIso,
        },
        actor.organizationId
      );

      restoreUnitStatusIfUninhabitable(ticket, actor.id, actor.role);

      let maintenanceChargeInvoiceId = ticket.maintenanceChargeInvoiceId;
      const updatedTicketDraft: MaintenanceTicket = {
        ...ticket,
        status: 'COMPLETED',
        finalCostMinor: input.finalCostMinor,
        updatedAt: nowIso,
      };

      if (input.finalCostMinor > 0) {
        // Step 1: Dr MAINTENANCE_EXPENSE / Cr VENDOR_PAYABLE
        ledgerService.postVendorJobExpense(updatedJob, updatedTicketDraft, today);

        // Step 2: Cost responsibility allocation
        if (updatedTicketDraft.costResponsibility === 'OWNER') {
          ledgerService.postOwnerMaintenanceRecharge(updatedJob, updatedTicketDraft, today);
        } else if (updatedTicketDraft.costResponsibility === 'TENANT') {
          const inv = issueTenantMaintenanceChargeInvoice(
            updatedTicketDraft,
            input.finalCostMinor,
            actor.id
          );
          maintenanceChargeInvoiceId = inv.id;
        }
      }

      const updatedTicket = maintenanceTicketRepository.update(
        ticket.id,
        {
          status: 'COMPLETED',
          finalCostMinor: input.finalCostMinor,
          maintenanceChargeInvoiceId,
          updatedAt: nowIso,
        },
        actor.organizationId
      );

      refreshVendorStoredStats(job.vendorId, actor.organizationId);

      appendTicketEvent({
        organizationId: actor.organizationId,
        ticketId: ticket.id,
        actorId: actor.id,
        actorRole: actor.role,
        type: 'JOB_COMPLETED',
        payload: {
          jobId: job.id,
          finalCostMinor: input.finalCostMinor,
          costBreakdown: { labourMinor, materialsMinor, otherMinor },
          costResponsibility: updatedTicket.costResponsibility,
        },
        createdAt: nowIso,
      });

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'COMPLETE',
        entity: 'VENDOR_JOB',
        entityId: job.id,
        before: { status: job.status, ticketStatus: ticket.status },
        after: {
          buildingId: ticket.buildingId,
          status: 'DONE',
          ticketStatus: 'COMPLETED',
          finalCostMinor: input.finalCostMinor,
          costResponsibility: updatedTicket.costResponsibility,
        },
      });

      eventBus.emit('ticket.completed', {
        organizationId: actor.organizationId,
        entityId: ticket.id,
        actorId: actor.id,
        data: {
          number: ticket.number,
          jobId: job.id,
          finalCostMinor: input.finalCostMinor,
          costResponsibility: updatedTicket.costResponsibility,
        },
      });

      if (input.finalCostMinor > 0) {
        eventBus.emit('maintenance.cost_recorded', {
          organizationId: actor.organizationId,
          entityId: job.id,
          actorId: actor.id,
          data: {
            ticketId: ticket.id,
            ticketNumber: ticket.number,
            finalCostMinor: input.finalCostMinor,
            costResponsibility: updatedTicket.costResponsibility,
          },
        });
      }

      // Notify tenant to confirm & rate, and staff
      const notifyTargets = new Set(getBuildingStaffUserIds(actor.organizationId, ticket.buildingId));
      if (ticket.raisedByRole === 'TENANT') {
        notifyTargets.add(ticket.raisedBy);
      } else if (ticket.unitId) {
        const activeLease = leaseRepository
          .findAllByUnit(ticket.unitId, actor.organizationId)
          .find((l) => l.status === 'ACTIVE' || l.status === 'EXPIRING');
        if (activeLease) {
          const t = tenantRepository.findById(activeLease.tenantId, actor.organizationId);
          if (t?.userId) notifyTargets.add(t.userId);
        }
      }
      notifyTargets.delete(actor.id);
      if (notifyTargets.size > 0) {
        notificationService.notifyUsers({
          organizationId: actor.organizationId,
          actorId: actor.id,
          userIds: Array.from(notifyTargets),
          title: `Work completed on ${ticket.number}`,
          body: `Please review the repair for "${ticket.title}" and confirm completion.`,
          link: `/maintenance/${ticket.id}`,
          dedupeKey: `mnt_done_${job.id}`,
        });
      }

      if (ticket.urgency === 'EMERGENCY' && input.finalCostMinor > 0 && ticket.costResponsibility === 'OWNER') {
        const primaryOwner = getPrimaryOwnerForTicket(ticket);
        if (primaryOwner?.userId) {
          appendTicketEvent({
            organizationId: actor.organizationId,
            ticketId: ticket.id,
            actorId: actor.id,
            actorRole: actor.role,
            type: 'EMERGENCY_OWNER_NOTICE',
            payload: {
              finalCostMinor: input.finalCostMinor,
              ownerId: primaryOwner.id,
            },
            createdAt: nowIso,
          });
          notificationService.notifyUsers({
            organizationId: actor.organizationId,
            actorId: actor.id,
            userIds: [primaryOwner.userId],
            title: `Emergency repair cost notice: ${ticket.number}`,
            body: `Emergency repair completed (${fromMinorUnits(input.finalCostMinor, org?.currency ?? 'AED')}). Review or flag dispute in your portal.`,
            link: '/portal',
            dedupeKey: `em_post_${job.id}`,
          });
        }
      }

      return { job: updatedJob, ticket: updatedTicket };
    });
  },

  /**
   * Updates cost responsibility and/or final cost on a completed ticket/job.
   * Properly reverses any prior VENDOR_JOB / MAINTENANCE_COST / unpaid TENANT invoice
   * before posting balanced replacement entries.
   */
  updateCompletedCostAndResponsibility(
    actor: User,
    ticketId: string,
    input: {
      costResponsibility: CostResponsibility;
      finalCostMinor?: number;
      costBreakdown?: CostBreakdown;
      reason?: string;
    }
  ): MaintenanceTicket {
    const ticket = maintenanceTicketRepository.findById(ticketId, actor.organizationId);
    if (!ticket) throw new TenantIsolationError('Ticket not found.');
    assertActorCanAccessTicket(actor, ticket, 'staff_update');

    const activeJob = ticket.activeJobId
      ? vendorJobRepository.findById(ticket.activeJobId, actor.organizationId)
      : null;

    const nextCostMinor = input.finalCostMinor ?? ticket.finalCostMinor ?? activeJob?.finalCostMinor ?? 0;
    if (!Number.isInteger(nextCostMinor) || nextCostMinor < 0) {
      throw new ValidationError('Final cost must be a whole non-negative minor-unit integer.');
    }

    if (input.costBreakdown) {
      const sum =
        input.costBreakdown.labourMinor +
        input.costBreakdown.materialsMinor +
        input.costBreakdown.otherMinor;
      if (sum !== nextCostMinor) {
        throw new ValidationError('Cost breakdown sum must match final cost total.');
      }
    }

    const isDoneJob = activeJob && activeJob.status === 'DONE';
    if (isDoneJob && activeJob.vendorPaidAt && nextCostMinor !== (activeJob.finalCostMinor ?? 0)) {
      throw new ValidationError(
        'Final cost cannot be altered after vendor payment has been recorded.'
      );
    }

    const today = todayIsoDate();
    const nowIso = new Date().toISOString();

    return runAtomically(() => {
      let maintenanceChargeInvoiceId = ticket.maintenanceChargeInvoiceId;

      if (isDoneJob) {
        const memoPrefix = input.reason?.trim() || `Adjustment on ${ticket.number}`;

        // Void prior unpaid tenant charge invoice if one exists
        if (maintenanceChargeInvoiceId) {
          const prevInv = invoiceRepository.findById(
            maintenanceChargeInvoiceId,
            actor.organizationId
          );
          if (prevInv && prevInv.status !== 'VOID') {
            if (prevInv.paidMinor > 0) {
              throw new ValidationError(
                'Cannot adjust tenant-billed maintenance cost after tenant has made a payment.'
              );
            }
            invoiceRepository.update(
              prevInv.id,
              { status: 'VOID', balanceMinor: 0 },
              actor.organizationId
            );
            ledgerService.postInvoiceReversal(prevInv, 'VOID', memoPrefix, today);
            maintenanceChargeInvoiceId = undefined;
          }
        }

        // Reverse prior VENDOR_JOB and MAINTENANCE_COST ledger entries for this job
        ledgerService.reverseMaintenanceJobEntries({
          organizationId: actor.organizationId,
          jobId: activeJob.id,
          refTypes: ['VENDOR_JOB', 'MAINTENANCE_COST'],
          memoPrefix,
          date: today,
        });

        const updatedJob = vendorJobRepository.update(
          activeJob.id,
          {
            finalCostMinor: nextCostMinor,
            costBreakdown: input.costBreakdown ?? {
              labourMinor: nextCostMinor,
              materialsMinor: 0,
              otherMinor: 0,
            },
            updatedAt: nowIso,
          },
          actor.organizationId
        );

        const nextTicketState: MaintenanceTicket = {
          ...ticket,
          costResponsibility: input.costResponsibility,
          finalCostMinor: nextCostMinor,
          updatedAt: nowIso,
        };

        if (nextCostMinor > 0) {
          ledgerService.postVendorJobExpense(updatedJob, nextTicketState, today);
          if (input.costResponsibility === 'OWNER') {
            ledgerService.postOwnerMaintenanceRecharge(updatedJob, nextTicketState, today);
          } else if (input.costResponsibility === 'TENANT') {
            const inv = issueTenantMaintenanceChargeInvoice(
              nextTicketState,
              nextCostMinor,
              actor.id
            );
            maintenanceChargeInvoiceId = inv.id;
          }
        }
      }

      const savedTicket = maintenanceTicketRepository.update(
        ticket.id,
        {
          costResponsibility: input.costResponsibility,
          finalCostMinor: isDoneJob ? nextCostMinor : ticket.finalCostMinor,
          maintenanceChargeInvoiceId,
          updatedAt: nowIso,
        },
        actor.organizationId
      );

      appendTicketEvent({
        organizationId: actor.organizationId,
        ticketId: ticket.id,
        actorId: actor.id,
        actorRole: actor.role,
        type: 'COST_UPDATED',
        payload: {
          costResponsibility: input.costResponsibility,
          finalCostMinor: nextCostMinor,
          reason: input.reason?.trim() || undefined,
        },
        createdAt: nowIso,
      });

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'UPDATE',
        entity: 'MAINTENANCE_TICKET',
        entityId: ticket.id,
        before: {
          costResponsibility: ticket.costResponsibility,
          finalCostMinor: ticket.finalCostMinor ?? null,
        },
        after: {
          buildingId: ticket.buildingId,
          costResponsibility: savedTicket.costResponsibility,
          finalCostMinor: savedTicket.finalCostMinor ?? null,
        },
      });

      eventBus.emit('ticket.updated', {
        organizationId: actor.organizationId,
        entityId: ticket.id,
        actorId: actor.id,
        data: {
          number: ticket.number,
          costResponsibility: savedTicket.costResponsibility,
          finalCostMinor: savedTicket.finalCostMinor ?? null,
        },
      });

      return savedTicket;
    });
  },

  recordVendorPayment(
    actor: User,
    jobId: string,
    input: { reference: string; paidDate?: string }
  ): VendorJob {
    const job = vendorJobRepository.findById(jobId, actor.organizationId);
    if (!job) throw new TenantIsolationError('Vendor job not found.');
    const ticket = maintenanceTicketRepository.findById(job.ticketId, actor.organizationId);
    if (!ticket) throw new TenantIsolationError('Ticket not found.');
    assertActorCanAccessTicket(actor, ticket, 'staff_update');

    if (job.status !== 'DONE') {
      throw new ValidationError('Vendor payment can only be recorded after job completion.');
    }
    if (job.vendorPaidAt) {
      throw new ValidationError('Vendor payment has already been recorded for this job.');
    }
    if ((job.finalCostMinor ?? 0) <= 0) {
      throw new ValidationError('This job has zero final cost to pay.');
    }
    const reference = input.reference.trim();
    if (!reference) {
      throw new ValidationError('Payment reference number is required.');
    }

    const paidDate = input.paidDate || todayIsoDate();
    const paidIso = `${paidDate}T12:00:00.000Z`;

    return runAtomically(() => {
      ledgerService.postVendorPaymentRecorded({
        job,
        ticket,
        reference,
        date: paidDate,
      });

      const updated = vendorJobRepository.update(
        job.id,
        {
          vendorPaidAt: paidIso,
          vendorPaymentRef: reference,
          updatedAt: new Date().toISOString(),
        },
        actor.organizationId
      );

      appendTicketEvent({
        organizationId: actor.organizationId,
        ticketId: ticket.id,
        actorId: actor.id,
        actorRole: actor.role,
        type: 'VENDOR_PAID',
        payload: {
          jobId: job.id,
          amountMinor: job.finalCostMinor,
          reference,
          paidDate,
        },
      });

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'VENDOR_PAY',
        entity: 'VENDOR_JOB',
        entityId: job.id,
        before: { vendorPaidAt: null },
        after: {
          buildingId: ticket.buildingId,
          vendorPaidAt: paidIso,
          vendorPaymentRef: reference,
          amountMinor: job.finalCostMinor,
        },
      });

      eventBus.emit('vendor.payment_recorded', {
        organizationId: actor.organizationId,
        entityId: job.id,
        actorId: actor.id,
        data: {
          ticketId: ticket.id,
          ticketNumber: ticket.number,
          vendorId: job.vendorId,
          amountMinor: job.finalCostMinor,
          reference,
        },
      });

      const vendor = vendorRepository.findById(job.vendorId, actor.organizationId);
      if (vendor?.userId) {
        notificationService.notifyUsers({
          organizationId: actor.organizationId,
          actorId: actor.id,
          userIds: [vendor.userId],
          title: `Payment recorded for ${ticket.number}`,
          body: `Payout reference ${reference} recorded.`,
          link: '/portal',
          dedupeKey: `vnd_pay_${job.id}`,
        });
      }

      return updated;
    });
  },

  confirmAndCloseTicket(
    actor: User,
    ticketId: string,
    rating?: { stars: number; comment?: string }
  ): MaintenanceTicket {
    const ticket = maintenanceTicketRepository.findById(ticketId, actor.organizationId);
    if (!ticket) throw new TenantIsolationError('Ticket not found.');

    if (actor.role === 'TENANT') {
      assertActorCanAccessTicket(actor, ticket, 'view');
    } else {
      assertActorCanAccessTicket(actor, ticket, 'staff_update');
    }

    if ((ticket.finalCostMinor ?? 0) > 0 && ticket.costResponsibility === 'UNDETERMINED') {
      throw new ValidationError(
        'Cannot close ticket while cost responsibility is UNDETERMINED. Set Owner, Tenant, or Agency first.'
      );
    }

    if (rating) {
      if (!Number.isInteger(rating.stars) || rating.stars < 1 || rating.stars > 5) {
        throw new ValidationError('Rating must be an integer between 1 and 5 stars.');
      }
    }

    assertTicketTransition(ticket.status, 'CLOSED');
    const nowIso = new Date().toISOString();

    return runAtomically(() => {
      restoreUnitStatusIfUninhabitable(ticket, actor.id, actor.role);

      const saved = maintenanceTicketRepository.update(
        ticket.id,
        {
          status: 'CLOSED',
          closedAt: nowIso,
          rating: rating
            ? {
                stars: rating.stars,
                comment: rating.comment?.trim() || undefined,
                ratedAt: nowIso,
                ratedBy: actor.id,
              }
            : ticket.rating,
          updatedAt: nowIso,
        },
        actor.organizationId
      );

      if (ticket.vendorId && rating) {
        refreshVendorStoredStats(ticket.vendorId, actor.organizationId);
        appendTicketEvent({
          organizationId: actor.organizationId,
          ticketId: ticket.id,
          actorId: actor.id,
          actorRole: actor.role,
          type: 'RATED',
          payload: { stars: rating.stars, comment: rating.comment?.trim() },
          createdAt: nowIso,
        });
      }

      appendTicketEvent({
        organizationId: actor.organizationId,
        ticketId: ticket.id,
        actorId: actor.id,
        actorRole: actor.role,
        type: 'STATUS_CHANGED',
        payload: { from: ticket.status, to: 'CLOSED' },
        createdAt: nowIso,
      });

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'CLOSE',
        entity: 'MAINTENANCE_TICKET',
        entityId: ticket.id,
        before: { status: ticket.status },
        after: {
          buildingId: ticket.buildingId,
          status: 'CLOSED',
          stars: rating?.stars ?? null,
        },
      });

      eventBus.emit('ticket.closed', {
        organizationId: actor.organizationId,
        entityId: ticket.id,
        actorId: actor.id,
        data: { number: ticket.number, stars: rating?.stars ?? null },
      });

      return saved;
    });
  },

  reopenTicket(actor: User, ticketId: string, reason: string): MaintenanceTicket {
    if (!reason.trim()) {
      throw new ValidationError('Please explain why the issue needs to be reopened.');
    }
    const ticket = maintenanceTicketRepository.findById(ticketId, actor.organizationId);
    if (!ticket) throw new TenantIsolationError('Ticket not found.');

    if (actor.role === 'TENANT') {
      assertActorCanAccessTicket(actor, ticket, 'view');
    } else {
      assertActorCanAccessTicket(actor, ticket, 'staff_update');
    }

    assertTicketTransition(ticket.status, 'TRIAGED');
    const nowIso = new Date().toISOString();

    return runAtomically(() => {
      const saved = maintenanceTicketRepository.update(
        ticket.id,
        {
          status: 'TRIAGED',
          reopenCount: ticket.reopenCount + 1,
          reopenReason: reason.trim(),
          closedAt: undefined,
          updatedAt: nowIso,
        },
        actor.organizationId
      );

      appendTicketEvent({
        organizationId: actor.organizationId,
        ticketId: ticket.id,
        actorId: actor.id,
        actorRole: actor.role,
        type: 'REOPENED',
        payload: {
          from: ticket.status,
          to: 'TRIAGED',
          reason: reason.trim(),
          reopenCount: saved.reopenCount,
        },
        createdAt: nowIso,
      });

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'REOPEN',
        entity: 'MAINTENANCE_TICKET',
        entityId: ticket.id,
        before: { status: ticket.status, reopenCount: ticket.reopenCount },
        after: {
          buildingId: ticket.buildingId,
          status: 'TRIAGED',
          reopenCount: saved.reopenCount,
          reason: reason.trim(),
        },
      });

      eventBus.emit('ticket.reopened', {
        organizationId: actor.organizationId,
        entityId: ticket.id,
        actorId: actor.id,
        data: {
          number: ticket.number,
          reason: reason.trim(),
          reopenCount: saved.reopenCount,
        },
      });

      const staffIds = getBuildingStaffUserIds(actor.organizationId, ticket.buildingId);
      if (staffIds.length > 0) {
        notificationService.notifyUsers({
          organizationId: actor.organizationId,
          actorId: actor.id,
          userIds: staffIds,
          title: `Ticket reopened: ${ticket.number}`,
          body: `${reason.trim()}`,
          link: `/maintenance/${ticket.id}`,
        });
      }

      return saved;
    });
  },

  cancelOrRejectTicket(
    actor: User,
    ticketId: string,
    targetStatus: 'CANCELLED' | 'REJECTED',
    reason: string
  ): MaintenanceTicket {
    if (!reason.trim()) {
      throw new ValidationError('A reason is required.');
    }
    const ticket = maintenanceTicketRepository.findById(ticketId, actor.organizationId);
    if (!ticket) throw new TenantIsolationError('Ticket not found.');

    if (targetStatus === 'REJECTED') {
      assertActorCanAccessTicket(actor, ticket, 'staff_update');
    } else if (actor.role === 'TENANT') {
      assertActorCanAccessTicket(actor, ticket, 'view');
      if (
        ticket.status !== 'NEW' &&
        ticket.status !== 'TRIAGED' &&
        ticket.status !== 'AWAITING_APPROVAL'
      ) {
        throw new ValidationError('Tenants can only cancel tickets before technician dispatch.');
      }
    } else {
      assertActorCanAccessTicket(actor, ticket, 'staff_update');
    }

    assertTicketTransition(ticket.status, targetStatus);
    const nowIso = new Date().toISOString();
    const today = todayIsoDate();

    return runAtomically(() => {
      // Handle active jobs and reverse ledger costs if cancelling a completed job
      const jobs = vendorJobRepository.findByTicket(ticket.id, actor.organizationId);
      for (const job of jobs) {
        if (job.status === 'DONE') {
          if (job.vendorPaidAt) {
            throw new ValidationError(
              'Cannot cancel a ticket after the vendor payment has already been recorded.'
            );
          }
          if (ticket.maintenanceChargeInvoiceId) {
            const inv = invoiceRepository.findById(
              ticket.maintenanceChargeInvoiceId,
              actor.organizationId
            );
            if (inv && inv.status !== 'VOID') {
              if (inv.paidMinor > 0) {
                throw new ValidationError(
                  'Cannot cancel ticket because tenant has already paid the maintenance charge invoice.'
                );
              }
              invoiceRepository.update(
                inv.id,
                { status: 'VOID', balanceMinor: 0 },
                actor.organizationId
              );
              ledgerService.postInvoiceReversal(inv, 'VOID', reason.trim(), today);
            }
          }
          ledgerService.reverseMaintenanceJobEntries({
            organizationId: actor.organizationId,
            jobId: job.id,
            refTypes: ['VENDOR_JOB', 'MAINTENANCE_COST'],
            memoPrefix: `Ticket cancelled (${reason.trim()})`,
            date: today,
          });
          assertVendorJobTransition(job.status, 'CANCELLED');
          vendorJobRepository.update(
            job.id,
            { status: 'CANCELLED', updatedAt: nowIso },
            actor.organizationId
          );
        } else if (
          job.status === 'OFFERED' ||
          job.status === 'ACCEPTED' ||
          job.status === 'SCHEDULED' ||
          job.status === 'IN_PROGRESS'
        ) {
          assertVendorJobTransition(job.status, 'CANCELLED');
          vendorJobRepository.update(
            job.id,
            { status: 'CANCELLED', updatedAt: nowIso },
            actor.organizationId
          );
        }
      }

      // Expire/reject pending approvals
      const pendingApprovals = approvalRequestRepository
        .findByTicket(ticket.id, actor.organizationId)
        .filter((a) => a.status === 'PENDING');
      for (const apr of pendingApprovals) {
        approvalRequestRepository.update(
          apr.id,
          {
            status: targetStatus === 'REJECTED' ? 'REJECTED' : 'EXPIRED',
            reason: reason.trim(),
            respondedBy: actor.id,
            respondedAt: nowIso,
          },
          actor.organizationId
        );
      }

      restoreUnitStatusIfUninhabitable(ticket, actor.id, actor.role);

      const saved = maintenanceTicketRepository.update(
        ticket.id,
        {
          status: targetStatus,
          closedAt: nowIso,
          updatedAt: nowIso,
        },
        actor.organizationId
      );

      appendTicketEvent({
        organizationId: actor.organizationId,
        ticketId: ticket.id,
        actorId: actor.id,
        actorRole: actor.role,
        type: 'STATUS_CHANGED',
        payload: { from: ticket.status, to: targetStatus, reason: reason.trim() },
        createdAt: nowIso,
      });

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: targetStatus === 'REJECTED' ? 'REJECT' : 'CANCEL',
        entity: 'MAINTENANCE_TICKET',
        entityId: ticket.id,
        before: { status: ticket.status },
        after: {
          buildingId: ticket.buildingId,
          status: targetStatus,
          reason: reason.trim(),
        },
      });

      eventBus.emit(targetStatus === 'REJECTED' ? 'ticket.rejected' : 'ticket.cancelled', {
        organizationId: actor.organizationId,
        entityId: ticket.id,
        actorId: actor.id,
        data: { number: ticket.number, reason: reason.trim() },
      });

      return saved;
    });
  },

  addComment(
    actor: User,
    ticketId: string,
    input: {
      body: string;
      visibility: TicketCommentVisibility;
      attachments?: MaintenanceFileInput[];
    }
  ): TicketComment {
    const ticket = maintenanceTicketRepository.findById(ticketId, actor.organizationId);
    if (!ticket) throw new TenantIsolationError('Ticket not found.');
    assertActorCanAccessTicket(actor, ticket, 'view');

    const isStaff = actor.role === 'AGENCY_ADMIN' || actor.role === 'BUILDING_MANAGER';
    if (input.visibility === 'INTERNAL' && !isStaff) {
      throw new AuthorizationError('Only agency staff can post internal notes.');
    }

    const body = input.body.trim();
    if (!body) throw new ValidationError('Comment message cannot be empty.');

    const files = input.attachments ?? [];
    if (files.length > 3) {
      throw new ValidationError('Maximum 3 attachments per comment.');
    }
    for (const f of files) {
      validateMediaFile(f, true);
    }

    const nowIso = new Date().toISOString();

    return runAtomically(() => {
      const attachmentDocumentIds: string[] = [];
      for (const file of files) {
        const doc = documentRepository.create(
          {
            id: generateId('doc'),
            organizationId: actor.organizationId,
            entityType: 'MAINTENANCE_TICKET',
            entityId: ticket.id,
            name: file.name.trim(),
            mimeType: file.mimeType,
            sizeBytes: Math.round(file.sizeBytes),
            dataUrl: file.dataUrl,
            uploadedBy: actor.id,
            createdAt: nowIso,
          },
          actor.organizationId
        );
        attachmentDocumentIds.push(doc.id);
      }

      const comment = ticketCommentRepository.create(
        {
          id: generateId('tcm'),
          organizationId: actor.organizationId,
          ticketId: ticket.id,
          authorId: actor.id,
          authorRole: actor.role,
          visibility: input.visibility,
          body,
          attachmentDocumentIds,
          createdAt: nowIso,
        },
        actor.organizationId
      );

      appendTicketEvent({
        organizationId: actor.organizationId,
        ticketId: ticket.id,
        actorId: actor.id,
        actorRole: actor.role,
        type: 'COMMENT_ADDED',
        payload: {
          commentId: comment.id,
          visibility: comment.visibility,
          preview: comment.visibility === 'PUBLIC' ? body.slice(0, 80) : 'Internal staff note',
        },
        createdAt: nowIso,
      });

      eventBus.emit('ticket.comment_added', {
        organizationId: actor.organizationId,
        entityId: ticket.id,
        actorId: actor.id,
        data: {
          commentId: comment.id,
          visibility: comment.visibility,
          ticketNumber: ticket.number,
        },
      });

      return comment;
    });
  },

  exportTicketsCsv(actor: User, rows: EnrichedTicketRow[], currency: CurrencyCode): string {
    assertCan(actor, 'export', 'maintenance_ticket');
    const headers = [
      'Ticket #',
      'Building',
      'Unit',
      'Location',
      'Title',
      'Category',
      'Urgency',
      'Status',
      'Responsibility',
      `Estimate (${currency})`,
      `Final Cost (${currency})`,
      'Vendor',
      'Created At',
      'SLA Resolution Deadline',
    ];
    const data = rows.map((r) => [
      r.ticket.number,
      r.building?.name ?? '-',
      r.unit?.unitNumber ?? (r.ticket.location === 'common area' ? 'Common Area' : '-'),
      r.ticket.location,
      r.ticket.title,
      r.ticket.category,
      r.ticket.urgency,
      r.ticket.status,
      r.ticket.costResponsibility,
      r.ticket.estimatedCostMinor !== undefined
        ? fromMinorUnits(r.ticket.estimatedCostMinor, currency)
        : '-',
      r.ticket.finalCostMinor !== undefined
        ? fromMinorUnits(r.ticket.finalCostMinor, currency)
        : '-',
      r.vendor?.companyName ?? '-',
      r.ticket.createdAt.slice(0, 10),
      r.ticket.slaResolutionDeadline.slice(0, 16).replace('T', ' '),
    ]);
    return buildCsv(headers, data);
  },

  // =====================================
  // PREVENTIVE MAINTENANCE (RECURRING TASKS)
  // =====================================

  listRecurringTasks(actor: User): Array<{
    task: RecurringTask;
    building: Building | null;
    unit: Unit | null;
    vendor: VendorProfile | null;
  }> {
    assertCan(actor, 'view', 'recurring_task');
    const allowedBuildings =
      actor.role === 'BUILDING_MANAGER' ? new Set(actor.assignedBuildingIds) : null;

    const buildingMap = new Map(
      buildingRepository.findAll(actor.organizationId).map((b) => [b.id, b])
    );
    const unitMap = new Map(unitRepository.findAll(actor.organizationId).map((u) => [u.id, u]));
    const vendorMap = new Map(
      vendorRepository.findAll(actor.organizationId).map((v) => [v.id, v])
    );

    return recurringTaskRepository
      .findAll(actor.organizationId)
      .filter((t) => !allowedBuildings || allowedBuildings.has(t.buildingId))
      .map((task) => ({
        task,
        building: buildingMap.get(task.buildingId) ?? null,
        unit: task.unitId ? unitMap.get(task.unitId) ?? null : null,
        vendor: task.assignedVendorId ? vendorMap.get(task.assignedVendorId) ?? null : null,
      }));
  },

  createRecurringTask(
    actor: User,
    input: {
      buildingId: string;
      unitId?: string;
      title: string;
      description: string;
      category: TicketCategory;
      frequency: RecurringFrequency;
      nextDueDate: string;
      assignedVendorId?: string;
    }
  ): RecurringTask {
    assertCan(actor, 'create', 'recurring_task', input.buildingId);
    const building = buildingRepository.findById(input.buildingId, actor.organizationId);
    if (!building) throw new TenantIsolationError('Building not found.');

    if (input.unitId) {
      const u = unitRepository.findById(input.unitId, actor.organizationId);
      if (!u || u.buildingId !== building.id) {
        throw new ValidationError('Selected unit does not belong to this building.');
      }
    }
    if (!input.title.trim()) throw new ValidationError('Task title is required.');
    if (!input.nextDueDate) throw new ValidationError('Next due date is required.');

    const task = recurringTaskRepository.create(
      {
        id: generateId('rec_tsk'),
        organizationId: actor.organizationId,
        buildingId: building.id,
        unitId: input.unitId || undefined,
        title: input.title.trim(),
        description: input.description.trim() || input.title.trim(),
        category: input.category,
        frequency: input.frequency,
        nextDueDate: input.nextDueDate,
        assignedVendorId: input.assignedVendorId || undefined,
        active: true,
        createdAt: new Date().toISOString(),
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'CREATE',
      entity: 'RECURRING_TASK',
      entityId: task.id,
      before: null,
      after: {
        buildingId: task.buildingId,
        title: task.title,
        frequency: task.frequency,
        nextDueDate: task.nextDueDate,
      },
    });

    return task;
  },

  toggleRecurringTask(actor: User, taskId: string): RecurringTask {
    const existing = recurringTaskRepository.findById(taskId, actor.organizationId);
    if (!existing) throw new TenantIsolationError('Recurring task not found.');
    assertCan(actor, 'update', 'recurring_task', existing.buildingId);

    const updated = recurringTaskRepository.update(
      taskId,
      { active: !existing.active },
      actor.organizationId
    );
    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'RECURRING_TASK',
      entityId: taskId,
      before: { active: existing.active },
      after: { buildingId: existing.buildingId, active: updated.active },
    });
    return updated;
  },

  deleteRecurringTask(actor: User, taskId: string): void {
    const existing = recurringTaskRepository.findById(taskId, actor.organizationId);
    if (!existing) throw new TenantIsolationError('Recurring task not found.');
    assertCan(actor, 'delete', 'recurring_task', existing.buildingId);

    recurringTaskRepository.delete(taskId, actor.organizationId);
    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'DELETE',
      entity: 'RECURRING_TASK',
      entityId: taskId,
      before: { buildingId: existing.buildingId, title: existing.title },
      after: null,
    });
  },

  advanceRecurringDate(dateIso: string, frequency: RecurringFrequency): string {
    switch (frequency) {
      case 'WEEKLY':
        return addDaysIso(dateIso, 7);
      case 'MONTHLY':
        return addMonthsIso(dateIso, 1);
      case 'QUARTERLY':
        return addMonthsIso(dateIso, 3);
      case 'YEARLY':
        return addMonthsIso(dateIso, 12);
    }
  },

  // =====================================
  // MAINTENANCE COSTS REPORT
  // =====================================

  getMaintenanceCostsReport(
    actor: User,
    filter: {
      dateFrom?: string;
      dateTo?: string;
      buildingId?: string | 'ALL';
      responsibility?: CostResponsibility | 'ALL';
    } = {}
  ): MaintenanceCostReport {
    assertCan(actor, 'view', 'maintenance_report');
    const allowedBuildings =
      actor.role === 'BUILDING_MANAGER' ? new Set(actor.assignedBuildingIds) : null;

    const buildingMap = new Map(
      buildingRepository.findAll(actor.organizationId).map((b) => [b.id, b])
    );
    const unitMap = new Map(unitRepository.findAll(actor.organizationId).map((u) => [u.id, u]));
    const vendorMap = new Map(
      vendorRepository.findAll(actor.organizationId).map((v) => [v.id, v])
    );
    const jobs = vendorJobRepository.findAll(actor.organizationId);
    const jobMap = new Map(jobs.map((j) => [j.id, j]));

    const tickets = maintenanceTicketRepository
      .findAll(actor.organizationId)
      .filter((t) => {
        if (t.status === 'CANCELLED' || t.status === 'REJECTED') return false;
        if (allowedBuildings && !allowedBuildings.has(t.buildingId)) return false;
        if (filter.buildingId && filter.buildingId !== 'ALL' && t.buildingId !== filter.buildingId) {
          return false;
        }
        if (
          filter.responsibility &&
          filter.responsibility !== 'ALL' &&
          t.costResponsibility !== filter.responsibility
        ) {
          return false;
        }
        if ((t.finalCostMinor ?? 0) <= 0) return false;
        const job = t.activeJobId ? jobMap.get(t.activeJobId) : undefined;
        const compDate = (job?.completedAt ?? t.updatedAt).slice(0, 10);
        if (filter.dateFrom && compDate < filter.dateFrom) return false;
        if (filter.dateTo && compDate > filter.dateTo) return false;
        return true;
      });

    const rows: MaintenanceCostReportRow[] = tickets.map((t) => {
      const building = buildingMap.get(t.buildingId);
      const unit = t.unitId ? unitMap.get(t.unitId) : undefined;
      const job = t.activeJobId ? jobMap.get(t.activeJobId) : undefined;
      const vendor = t.vendorId ? vendorMap.get(t.vendorId) : undefined;
      const finalCostMinor = t.finalCostMinor ?? job?.finalCostMinor ?? 0;

      return {
        ticketId: t.id,
        ticketNumber: t.number,
        title: t.title,
        buildingId: t.buildingId,
        buildingName: building?.name ?? 'Building',
        unitId: t.unitId,
        unitNumber: unit?.unitNumber ?? (t.location === 'common area' ? 'Common Area' : '-'),
        category: t.category,
        vendorId: t.vendorId,
        vendorName: vendor?.companyName ?? 'Unassigned',
        costResponsibility: t.costResponsibility,
        finalCostMinor,
        labourMinor: job?.costBreakdown?.labourMinor ?? finalCostMinor,
        materialsMinor: job?.costBreakdown?.materialsMinor ?? 0,
        otherMinor: job?.costBreakdown?.otherMinor ?? 0,
        vendorPaid: Boolean(job?.vendorPaidAt),
        completedAt: (job?.completedAt ?? t.updatedAt).slice(0, 10),
      };
    });

    const totalSpendMinor = rows.reduce((s, r) => s + r.finalCostMinor, 0);
    const byResponsibility: Record<CostResponsibility, number> = {
      OWNER: 0,
      TENANT: 0,
      AGENCY: 0,
      UNDETERMINED: 0,
    };

    const catMap = new Map<TicketCategory, { totalMinor: number; count: number }>();
    const bldMap = new Map<string, { buildingName: string; totalMinor: number; count: number }>();
    const vndMap = new Map<
      string,
      { vendorName: string; totalMinor: number; count: number; unpaidMinor: number }
    >();
    const unitTotals = new Map<string, { unitLabel: string; totalMinor: number; count: number }>();

    for (const r of rows) {
      byResponsibility[r.costResponsibility] += r.finalCostMinor;

      const c = catMap.get(r.category) ?? { totalMinor: 0, count: 0 };
      c.totalMinor += r.finalCostMinor;
      c.count += 1;
      catMap.set(r.category, c);

      const b = bldMap.get(r.buildingId) ?? {
        buildingName: r.buildingName,
        totalMinor: 0,
        count: 0,
      };
      b.totalMinor += r.finalCostMinor;
      b.count += 1;
      bldMap.set(r.buildingId, b);

      const vKey = r.vendorId ?? 'unassigned';
      const v = vndMap.get(vKey) ?? {
        vendorName: r.vendorName,
        totalMinor: 0,
        count: 0,
        unpaidMinor: 0,
      };
      v.totalMinor += r.finalCostMinor;
      v.count += 1;
      if (!r.vendorPaid) v.unpaidMinor += r.finalCostMinor;
      vndMap.set(vKey, v);

      if (r.unitId) {
        const u = unitTotals.get(r.unitId) ?? {
          unitLabel: `${r.buildingName} · Unit ${r.unitNumber}`,
          totalMinor: 0,
          count: 0,
        };
        u.totalMinor += r.finalCostMinor;
        u.count += 1;
        unitTotals.set(r.unitId, u);
      }
    }

    return {
      rows,
      totalSpendMinor,
      byResponsibility,
      byCategory: Array.from(catMap.entries())
        .map(([category, v]) => ({ category, ...v }))
        .sort((a, b) => b.totalMinor - a.totalMinor),
      byBuilding: Array.from(bldMap.entries())
        .map(([buildingId, v]) => ({ buildingId, ...v }))
        .sort((a, b) => b.totalMinor - a.totalMinor),
      byVendor: Array.from(vndMap.entries())
        .map(([vendorId, v]) => ({ vendorId, ...v }))
        .sort((a, b) => b.totalMinor - a.totalMinor),
      topUnits: Array.from(unitTotals.entries())
        .map(([unitId, v]) => ({ unitId, ...v }))
        .sort((a, b) => b.totalMinor - a.totalMinor)
        .slice(0, 5),
    };
  },

  exportMaintenanceCostsCsv(
    actor: User,
    report: MaintenanceCostReport,
    currency: CurrencyCode
  ): string {
    assertCan(actor, 'export', 'maintenance_report');
    const headers = [
      'Ticket #',
      'Building',
      'Unit',
      'Title',
      'Category',
      'Vendor',
      'Responsibility',
      `Labour (${currency})`,
      `Materials (${currency})`,
      `Other (${currency})`,
      `Total Cost (${currency})`,
      'Vendor Paid',
      'Completed Date',
    ];
    const rows = report.rows.map((r) => [
      r.ticketNumber,
      r.buildingName,
      r.unitNumber,
      r.title,
      r.category,
      r.vendorName,
      r.costResponsibility,
      fromMinorUnits(r.labourMinor, currency),
      fromMinorUnits(r.materialsMinor, currency),
      fromMinorUnits(r.otherMinor, currency),
      fromMinorUnits(r.finalCostMinor, currency),
      r.vendorPaid ? 'Yes' : 'Unpaid',
      r.completedAt,
    ]);
    return buildCsv(headers, rows);
  },
};
