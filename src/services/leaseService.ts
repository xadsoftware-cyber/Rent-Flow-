/**
 * Lease and Invoice Schedule service.
 * Enforces date/term validation, zero unit overlap across DRAFT/ACTIVE/EXPIRING,
 * lease activation (unit OCCUPIED + deposit & rent invoice schedule generation),
 * renewals, early termination with proration and deposit settlement summary, and CSV export.
 */
import type {
  Building,
  CurrencyCode,
  DepositSettlementSummary,
  Document,
  Invoice,
  Lease,
  LeaseFrequency,
  LeaseStatus,
  TenantProfile,
  Unit,
  User,
} from '@/src/domain/types';
import { buildCsv } from '@/src/lib/csv';
import {
  addDaysIso,
  addMonthsIso,
  datesOverlap,
  diffDaysBetween,
  isValidIsoDate,
  todayIsoDate,
} from '@/src/lib/date';
import { AuthorizationError, TenantIsolationError, ValidationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import {
  calculateProratedAmountMinor,
  generateLeaseInvoiceSchedule,
  getAnnualRentMinor,
} from '@/src/lib/invoiceSchedule';
import { deriveInvoiceStatus } from '@/src/lib/invoiceStatus';
import { fromMinorUnits } from '@/src/lib/money';
import {
  buildingRepository,
  documentRepository,
  invoiceRepository,
  leaseRepository,
  ownershipRepository,
  ownerRepository,
  tenantRepository,
  unitRepository,
  userRepository,
} from '@/src/repositories';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { ledgerService } from './ledgerService';
import { notificationService } from './notificationService';
import { assertCan, can } from './permissionService';

export interface CreateDraftLeaseInput {
  unitId: string;
  tenantId: string;
  startDate: string;
  endDate: string;
  rentAmountMinor: number;
  frequency: LeaseFrequency;
  dueDay: number;
  securityDepositMinor: number;
  gracePeriodDays: number;
  autoRenew: boolean;
  notes: string;
}

export interface RenewLeaseInput {
  startDate?: string;
  endDate?: string;
  rentIncreasePercent?: number;
  notes?: string;
}

export interface EarlyTerminationInput {
  terminationDate: string;
  terminationReason: string;
  deductionsMinor: number;
  deductionNotes: string;
}

export interface EarlyTerminationPreview {
  terminationDate: string;
  invoicesToVoid: Invoice[];
  proratedFinalInvoice: {
    replacedInvoiceNumber: string;
    periodStart: string;
    periodEnd: string;
    amountMinor: number;
  } | null;
  depositSettlement: DepositSettlementSummary;
}

export interface EnrichedLeaseRow {
  lease: Lease;
  unit: Unit | null;
  building: Building | null;
  tenant: TenantProfile | null;
  invoiceCount: number;
  overdueCount: number;
  totalBilledMinor: number;
}

export interface LeaseDetailBundle {
  lease: Lease;
  unit: Unit | null;
  building: Building | null;
  tenant: TenantProfile | null;
  invoices: Invoice[];
  documents: Document[];
  renewalChild: Lease | null;
  renewalParent: Lease | null;
}

const OCCUPYING_STATUSES = new Set<LeaseStatus>(['DRAFT', 'ACTIVE', 'EXPIRING']);

function assertNoOverlappingLease(
  organizationId: string,
  unitId: string,
  startDate: string,
  endDate: string,
  excludeLeaseId?: string
): void {
  const existing = leaseRepository.findAllByUnit(unitId, organizationId);
  const conflict = existing.find(
    (l) =>
      l.id !== excludeLeaseId &&
      OCCUPYING_STATUSES.has(l.status) &&
      datesOverlap(startDate, endDate, l.startDate, l.endDate)
  );
  if (conflict) {
    throw new ValidationError(
      `This unit already has a ${conflict.status} lease (${conflict.startDate} to ${conflict.endDate}) overlapping those dates.`
    );
  }
}

function validateLeaseDatesAndTerms(input: {
  startDate: string;
  endDate: string;
  rentAmountMinor: number;
  dueDay: number;
  securityDepositMinor: number;
  gracePeriodDays: number;
}): void {
  if (!isValidIsoDate(input.startDate) || !isValidIsoDate(input.endDate)) {
    throw new ValidationError('Start date and end date must be valid YYYY-MM-DD dates.');
  }
  if (input.endDate <= input.startDate) {
    throw new ValidationError('Lease end date must be after start date.');
  }
  const minOneMonthEnd = addDaysIso(addMonthsIso(input.startDate, 1), -1);
  if (input.endDate < minOneMonthEnd) {
    throw new ValidationError('Minimum lease term is 1 full month.');
  }
  if (!Number.isInteger(input.dueDay) || input.dueDay < 1 || input.dueDay > 28) {
    throw new ValidationError('Invoice due day must be an integer between 1 and 28.');
  }
  if (!Number.isFinite(input.rentAmountMinor) || input.rentAmountMinor <= 0) {
    throw new ValidationError('Rent amount must be greater than zero.');
  }
  if (!Number.isFinite(input.securityDepositMinor) || input.securityDepositMinor < 0) {
    throw new ValidationError('Security deposit cannot be negative.');
  }
  if (!Number.isInteger(input.gracePeriodDays) || input.gracePeriodDays < 0 || input.gracePeriodDays > 60) {
    throw new ValidationError('Grace period must be between 0 and 60 days.');
  }
}

function collectInterestedUserIds(
  organizationId: string,
  unitId: string,
  buildingId: string,
  tenantId: string,
  excludeActorId?: string
): string[] {
  const ids: string[] = [];
  const tenant = tenantRepository.findById(tenantId, organizationId);
  if (tenant?.userId) ids.push(tenant.userId);

  const shares = ownershipRepository.findAllByUnit(unitId, false, organizationId);
  for (const sh of shares) {
    const owner = ownerRepository.findById(sh.ownerId, organizationId);
    if (owner?.userId) ids.push(owner.userId);
  }

  const staff = userRepository.findAll(organizationId).filter((u) => {
    if (u.status !== 'ACTIVE' || u.id === excludeActorId) return false;
    if (u.role === 'AGENCY_ADMIN') return true;
    if (u.role === 'BUILDING_MANAGER') return u.assignedBuildingIds.includes(buildingId);
    return false;
  });
  for (const member of staff) {
    ids.push(member.id);
  }
  return ids;
}

export const leaseService = {
  listLeases(actor: User): EnrichedLeaseRow[] {
    assertCan(actor, 'view', 'lease');

    const leases = leaseRepository.findAll(actor.organizationId);
    const units = unitRepository.findAll(actor.organizationId);
    const buildings = buildingRepository.findAll(actor.organizationId);
    const tenants = tenantRepository.findAll(actor.organizationId);
    const invoices = invoiceRepository.findAll(actor.organizationId);

    const unitMap = new Map(units.map((u) => [u.id, u]));
    const buildingMap = new Map(buildings.map((b) => [b.id, b]));
    const tenantMap = new Map(tenants.map((t) => [t.id, t]));

    const allowedBuildings =
      actor.role === 'BUILDING_MANAGER' ? new Set(actor.assignedBuildingIds) : null;

    return leases
      .filter((lease) => {
        if (!allowedBuildings) return true;
        const unit = unitMap.get(lease.unitId);
        return unit ? allowedBuildings.has(unit.buildingId) : false;
      })
      .map((lease) => {
        const unit = unitMap.get(lease.unitId) ?? null;
        const building = unit ? buildingMap.get(unit.buildingId) ?? null : null;
        const tenant = tenantMap.get(lease.tenantId) ?? null;
        const leaseInvoices = invoices.filter((inv) => inv.leaseId === lease.id);
        return {
          lease,
          unit,
          building,
          tenant,
          invoiceCount: leaseInvoices.filter((i) => i.status !== 'VOID').length,
          overdueCount: leaseInvoices.filter((i) => i.status === 'OVERDUE').length,
          totalBilledMinor: leaseInvoices
            .filter((i) => i.status !== 'VOID')
            .reduce((acc, i) => acc + i.amountMinor, 0),
        };
      })
      .sort((a, b) => b.lease.createdAt.localeCompare(a.lease.createdAt));
  },

  getLeaseDetail(actor: User, leaseId: string): LeaseDetailBundle {
    assertCan(actor, 'view', 'lease');
    const lease = leaseRepository.findById(leaseId, actor.organizationId);
    if (!lease) {
      throw new TenantIsolationError('Lease not found in your organization.');
    }

    const unit = unitRepository.findById(lease.unitId, actor.organizationId);
    if (unit && !can(actor, 'view', 'lease', unit.buildingId)) {
      throw new AuthorizationError('You do not have access to this building lease.');
    }

    const building = unit ? buildingRepository.findById(unit.buildingId, actor.organizationId) : null;
    const tenant = tenantRepository.findById(lease.tenantId, actor.organizationId);
    const invoices = invoiceRepository.findAllByLease(lease.id, actor.organizationId);
    const documents = documentRepository.findByEntity('LEASE', lease.id, actor.organizationId);

    const allLeases = leaseRepository.findAll(actor.organizationId);
    const renewalChild = allLeases.find((l) => l.renewalOfLeaseId === lease.id) ?? null;
    const renewalParent = lease.renewalOfLeaseId
      ? leaseRepository.findById(lease.renewalOfLeaseId, actor.organizationId)
      : null;

    return {
      lease,
      unit,
      building,
      tenant,
      invoices,
      documents,
      renewalChild,
      renewalParent,
    };
  },

  createDraftLease(actor: User, input: CreateDraftLeaseInput): Lease {
    const unit = unitRepository.findById(input.unitId, actor.organizationId);
    if (!unit) {
      throw new TenantIsolationError('Selected unit not found in your organization.');
    }
    assertCan(actor, 'create', 'lease', unit.buildingId);

    if (unit.archived) {
      throw new ValidationError('Cannot create a lease on an archived unit.');
    }
    if (unit.status !== 'VACANT' && unit.status !== 'RESERVED') {
      throw new ValidationError(
        `Unit ${unit.unitNumber} is currently ${unit.status}. Only VACANT or RESERVED units can be leased.`
      );
    }

    const tenant = tenantRepository.findById(input.tenantId, actor.organizationId);
    if (!tenant) {
      throw new TenantIsolationError('Selected tenant not found in your organization.');
    }
    if (tenant.status !== 'ACTIVE') {
      throw new ValidationError(`Tenant "${tenant.fullName}" is marked as FORMER and cannot sign a new lease.`);
    }

    validateLeaseDatesAndTerms(input);
    assertNoOverlappingLease(actor.organizationId, unit.id, input.startDate, input.endDate);

    const lease = leaseRepository.create(
      {
        id: generateId('lse'),
        organizationId: actor.organizationId,
        unitId: unit.id,
        tenantId: tenant.id,
        startDate: input.startDate,
        endDate: input.endDate,
        rentAmountMinor: Math.round(input.rentAmountMinor),
        frequency: input.frequency,
        dueDay: input.dueDay,
        securityDepositMinor: Math.round(input.securityDepositMinor),
        gracePeriodDays: input.gracePeriodDays,
        status: 'DRAFT',
        autoRenew: input.autoRenew,
        notes: input.notes.trim(),
        createdBy: actor.id,
        createdAt: new Date().toISOString(),
      },
      actor.organizationId
    );

    if (unit.status === 'VACANT') {
      unitRepository.update(unit.id, { status: 'RESERVED' }, actor.organizationId);
    }

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'CREATE',
      entity: 'LEASE',
      entityId: lease.id,
      before: null,
      after: {
        buildingId: unit.buildingId,
        unitId: unit.id,
        tenantId: tenant.id,
        startDate: lease.startDate,
        endDate: lease.endDate,
        rentAmountMinor: lease.rentAmountMinor,
        frequency: lease.frequency,
        status: lease.status,
      },
    });

    eventBus.emit('lease.created', {
      organizationId: actor.organizationId,
      entityId: lease.id,
      actorId: actor.id,
      data: {
        unitId: unit.id,
        unitNumber: unit.unitNumber,
        tenantId: tenant.id,
        tenantName: tenant.fullName,
        startDate: lease.startDate,
        endDate: lease.endDate,
        status: lease.status,
      },
    });

    return lease;
  },

  activateLease(actor: User, leaseId: string): { lease: Lease; invoicesCreated: Invoice[] } {
    const lease = leaseRepository.findById(leaseId, actor.organizationId);
    if (!lease) {
      throw new TenantIsolationError('Lease not found in your organization.');
    }
    const unit = unitRepository.findById(lease.unitId, actor.organizationId);
    if (!unit) {
      throw new TenantIsolationError('Associated unit not found.');
    }
    assertCan(actor, 'update', 'lease', unit.buildingId);

    if (lease.status !== 'DRAFT') {
      throw new ValidationError(`Only DRAFT leases can be activated (current status: ${lease.status}).`);
    }

    assertNoOverlappingLease(
      actor.organizationId,
      lease.unitId,
      lease.startDate,
      lease.endDate,
      lease.id
    );

    const today = todayIsoDate();
    const daysRemaining = diffDaysBetween(today, lease.endDate);
    let nextStatus: LeaseStatus = 'ACTIVE';
    if (daysRemaining < 0) {
      nextStatus = 'EXPIRED';
    } else if (daysRemaining <= 60) {
      nextStatus = 'EXPIRING';
    }

    const updatedLease = leaseRepository.update(
      lease.id,
      { status: nextStatus },
      actor.organizationId
    );

    if (nextStatus !== 'EXPIRED') {
      unitRepository.update(unit.id, { status: 'OCCUPIED' }, actor.organizationId);
    }

    const createdInvoices: Invoice[] = [];
    const nowIso = new Date().toISOString();

    // 1. Security deposit invoice (idempotent)
    if (lease.securityDepositMinor > 0) {
      const depKey = `lease_${lease.id}_deposit`;
      if (!invoiceRepository.findByIdempotencyKey(depKey, actor.organizationId)) {
        const depYear = Number(lease.startDate.slice(0, 4));
        const depDue = lease.startDate;
        const depStatus = deriveInvoiceStatus(
          {
            status: 'ISSUED',
            amountMinor: lease.securityDepositMinor,
            paidMinor: 0,
            dueDate: depDue,
          },
          today,
          lease.gracePeriodDays
        );
        const depInvoice = invoiceRepository.create(
          {
            id: generateId('inv'),
            organizationId: actor.organizationId,
            leaseId: lease.id,
            unitId: lease.unitId,
            tenantId: lease.tenantId,
            number: invoiceRepository.nextInvoiceNumber(depYear, actor.organizationId),
            type: 'DEPOSIT',
            periodStart: lease.startDate,
            periodEnd: lease.startDate,
            amountMinor: lease.securityDepositMinor,
            paidMinor: 0,
            balanceMinor: lease.securityDepositMinor,
            dueDate: depDue,
            status: depStatus,
            idempotencyKey: depKey,
            createdAt: nowIso,
          },
          actor.organizationId
        );
        ledgerService.postInvoiceIssued(depInvoice, depDue);
        createdInvoices.push(depInvoice);
      }
    }

    // 2. Rent schedule invoices (idempotent)
    const schedule = generateLeaseInvoiceSchedule({
      leaseId: lease.id,
      startDate: lease.startDate,
      endDate: lease.endDate,
      rentAmountMinor: lease.rentAmountMinor,
      frequency: lease.frequency,
      dueDay: lease.dueDay,
    });

    for (const item of schedule) {
      if (invoiceRepository.findByIdempotencyKey(item.idempotencyKey, actor.organizationId)) {
        continue;
      }
      const year = Number(item.dueDate.slice(0, 4));
      const invStatus = deriveInvoiceStatus(
        {
          status: 'ISSUED',
          amountMinor: item.amountMinor,
          paidMinor: 0,
          dueDate: item.dueDate,
        },
        today,
        lease.gracePeriodDays
      );
      const rentInvoice = invoiceRepository.create(
        {
          id: generateId('inv'),
          organizationId: actor.organizationId,
          leaseId: lease.id,
          unitId: lease.unitId,
          tenantId: lease.tenantId,
          number: invoiceRepository.nextInvoiceNumber(year, actor.organizationId),
          type: 'RENT',
          periodStart: item.periodStart,
          periodEnd: item.periodEnd,
          amountMinor: item.amountMinor,
          paidMinor: 0,
          balanceMinor: item.amountMinor,
          dueDate: item.dueDate,
          status: invStatus,
          idempotencyKey: item.idempotencyKey,
          createdAt: nowIso,
        },
        actor.organizationId
      );
      ledgerService.postInvoiceIssued(rentInvoice, item.dueDate);
      createdInvoices.push(rentInvoice);
    }

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'ACTIVATE',
      entity: 'LEASE',
      entityId: lease.id,
      before: { status: 'DRAFT', buildingId: unit.buildingId },
      after: {
        status: updatedLease.status,
        buildingId: unit.buildingId,
        invoicesGenerated: createdInvoices.length,
      },
    });

    eventBus.emit('lease.activated', {
      organizationId: actor.organizationId,
      entityId: lease.id,
      actorId: actor.id,
      data: {
        unitId: unit.id,
        unitNumber: unit.unitNumber,
        tenantId: lease.tenantId,
        status: updatedLease.status,
        invoicesGenerated: createdInvoices.length,
      },
    });

    for (const inv of createdInvoices) {
      eventBus.emit('invoice.generated', {
        organizationId: actor.organizationId,
        entityId: inv.id,
        actorId: actor.id,
        data: {
          leaseId: lease.id,
          number: inv.number,
          type: inv.type,
          amountMinor: inv.amountMinor,
          dueDate: inv.dueDate,
          status: inv.status,
        },
      });
    }

    const recipients = collectInterestedUserIds(
      actor.organizationId,
      unit.id,
      unit.buildingId,
      lease.tenantId,
      actor.id
    );
    if (recipients.length > 0) {
      notificationService.notifyUsers({
        organizationId: actor.organizationId,
        actorId: actor.id,
        userIds: recipients,
        title: `Lease activated for Unit ${unit.unitNumber}`,
        body: `${createdInvoices.length} invoice(s) generated for term ${lease.startDate} to ${lease.endDate}.`,
        link: `/leases/${lease.id}`,
      });
    }

    return { lease: updatedLease, invoicesCreated: createdInvoices };
  },

  renewLease(actor: User, leaseId: string, input: RenewLeaseInput = {}): Lease {
    const existing = leaseRepository.findById(leaseId, actor.organizationId);
    if (!existing) {
      throw new TenantIsolationError('Lease not found in your organization.');
    }
    const unit = unitRepository.findById(existing.unitId, actor.organizationId);
    if (!unit) {
      throw new TenantIsolationError('Associated unit not found.');
    }
    assertCan(actor, 'create', 'lease', unit.buildingId);

    if (
      existing.status !== 'ACTIVE' &&
      existing.status !== 'EXPIRING' &&
      existing.status !== 'EXPIRED'
    ) {
      throw new ValidationError(
        `Only ACTIVE, EXPIRING, or EXPIRED leases can be renewed (current: ${existing.status}).`
      );
    }

    const existingRenewal = leaseRepository
      .findAllByUnit(existing.unitId, actor.organizationId)
      .find((l) => l.renewalOfLeaseId === existing.id && l.status !== 'TERMINATED');
    if (existingRenewal) {
      throw new ValidationError('A renewal lease has already been drafted for this lease.');
    }

    const startDate = input.startDate || addDaysIso(existing.endDate, 1);
    const endDate = input.endDate || addDaysIso(addMonthsIso(startDate, 12), -1);
    const increasePct = input.rentIncreasePercent ?? 0;
    if (!Number.isFinite(increasePct) || increasePct < -50 || increasePct > 200) {
      throw new ValidationError('Rent adjustment percentage must be between -50% and 200%.');
    }

    const newRentMinor = Math.max(
      1,
      Math.round(existing.rentAmountMinor * (1 + increasePct / 100))
    );

    validateLeaseDatesAndTerms({
      startDate,
      endDate,
      rentAmountMinor: newRentMinor,
      dueDay: existing.dueDay,
      securityDepositMinor: existing.securityDepositMinor,
      gracePeriodDays: existing.gracePeriodDays,
    });

    assertNoOverlappingLease(actor.organizationId, existing.unitId, startDate, endDate, existing.id);

    const renewal = leaseRepository.create(
      {
        id: generateId('lse'),
        organizationId: actor.organizationId,
        unitId: existing.unitId,
        tenantId: existing.tenantId,
        startDate,
        endDate,
        rentAmountMinor: newRentMinor,
        frequency: existing.frequency,
        dueDay: existing.dueDay,
        securityDepositMinor: existing.securityDepositMinor,
        gracePeriodDays: existing.gracePeriodDays,
        status: 'DRAFT',
        autoRenew: existing.autoRenew,
        renewalOfLeaseId: existing.id,
        notes:
          input.notes?.trim() ||
          `Renewal of lease (${existing.startDate} to ${existing.endDate})${
            increasePct !== 0 ? ` with ${increasePct}% rent adjustment` : ''
          }.`,
        createdBy: actor.id,
        createdAt: new Date().toISOString(),
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'RENEW',
      entity: 'LEASE',
      entityId: renewal.id,
      before: { renewalOfLeaseId: existing.id, previousRentMinor: existing.rentAmountMinor },
      after: {
        buildingId: unit.buildingId,
        renewalId: renewal.id,
        startDate: renewal.startDate,
        endDate: renewal.endDate,
        rentAmountMinor: renewal.rentAmountMinor,
      },
    });

    eventBus.emit('lease.renewed', {
      organizationId: actor.organizationId,
      entityId: renewal.id,
      actorId: actor.id,
      data: {
        originalLeaseId: existing.id,
        unitId: unit.id,
        unitNumber: unit.unitNumber,
        startDate: renewal.startDate,
        endDate: renewal.endDate,
        rentAmountMinor: renewal.rentAmountMinor,
      },
    });

    return renewal;
  },

  previewEarlyTermination(
    actor: User,
    leaseId: string,
    terminationDate: string,
    deductionsMinor = 0
  ): EarlyTerminationPreview {
    const lease = leaseRepository.findById(leaseId, actor.organizationId);
    if (!lease) {
      throw new TenantIsolationError('Lease not found in your organization.');
    }
    const unit = unitRepository.findById(lease.unitId, actor.organizationId);
    if (!unit) {
      throw new TenantIsolationError('Unit not found.');
    }
    assertCan(actor, 'update', 'lease', unit.buildingId);

    if (lease.status !== 'ACTIVE' && lease.status !== 'EXPIRING') {
      throw new ValidationError('Only ACTIVE or EXPIRING leases can be terminated early.');
    }
    if (!isValidIsoDate(terminationDate)) {
      throw new ValidationError('Termination date must be a valid YYYY-MM-DD date.');
    }
    if (terminationDate < lease.startDate || terminationDate > lease.endDate) {
      throw new ValidationError(
        `Termination date must fall within the lease term (${lease.startDate} to ${lease.endDate}).`
      );
    }
    if (!Number.isFinite(deductionsMinor) || deductionsMinor < 0) {
      throw new ValidationError('Deposit deductions cannot be negative.');
    }
    if (deductionsMinor > lease.securityDepositMinor) {
      throw new ValidationError('Deductions cannot exceed the held security deposit.');
    }

    const invoices = invoiceRepository.findAllByLease(lease.id, actor.organizationId);
    const futureInvoices = invoices.filter(
      (i) =>
        i.type === 'RENT' &&
        i.paidMinor === 0 &&
        (i.status === 'ISSUED' || i.status === 'OVERDUE') &&
        i.periodStart > terminationDate
    );

    const spanning = invoices.find(
      (i) =>
        i.type === 'RENT' &&
        i.paidMinor === 0 &&
        i.status !== 'VOID' &&
        i.periodStart <= terminationDate &&
        i.periodEnd > terminationDate
    );

    const invoicesToVoid = spanning ? [...futureInvoices, spanning] : futureInvoices;
    const annualRentMinor = getAnnualRentMinor(lease.rentAmountMinor, lease.frequency);

    const proratedFinalInvoice = spanning
      ? {
          replacedInvoiceNumber: spanning.number,
          periodStart: spanning.periodStart,
          periodEnd: terminationDate,
          amountMinor: calculateProratedAmountMinor(
            annualRentMinor,
            spanning.periodStart,
            terminationDate
          ),
        }
      : null;

    const cleanDeductions = Math.round(deductionsMinor);
    const depositSettlement: DepositSettlementSummary = {
      depositHeldMinor: lease.securityDepositMinor,
      deductionsMinor: cleanDeductions,
      deductionNotes: '',
      amountToReturnMinor: Math.max(0, lease.securityDepositMinor - cleanDeductions),
      calculatedAt: new Date().toISOString(),
    };

    return {
      terminationDate,
      invoicesToVoid,
      proratedFinalInvoice,
      depositSettlement,
    };
  },

  terminateLeaseEarly(
    actor: User,
    leaseId: string,
    input: EarlyTerminationInput
  ): { lease: Lease; proratedInvoice: Invoice | null; voidedCount: number } {
    if (!input.terminationReason.trim()) {
      throw new ValidationError('Please provide a reason for early termination.');
    }

    const preview = this.previewEarlyTermination(
      actor,
      leaseId,
      input.terminationDate,
      input.deductionsMinor
    );
    const lease = leaseRepository.findById(leaseId, actor.organizationId)!;
    const unit = unitRepository.findById(lease.unitId, actor.organizationId)!;

    for (const inv of preview.invoicesToVoid) {
      invoiceRepository.update(
        inv.id,
        { status: 'VOID', balanceMinor: 0 },
        actor.organizationId
      );
      ledgerService.postInvoiceReversal(
        inv,
        'VOID',
        `Early termination (${input.terminationReason.trim()})`,
        todayIsoDate()
      );
      eventBus.emit('invoice.voided', {
        organizationId: actor.organizationId,
        entityId: inv.id,
        actorId: actor.id,
        data: { invoiceNumber: inv.number, reason: 'Early termination' },
      });
    }

    let proratedInvoice: Invoice | null = null;
    if (preview.proratedFinalInvoice) {
      const key = `lease_${lease.id}_term_${input.terminationDate}`;
      const existingProrated = invoiceRepository.findByIdempotencyKey(key, actor.organizationId);
      if (!existingProrated) {
        const today = todayIsoDate();
        const dueDate = preview.proratedFinalInvoice.periodStart;
        const status = deriveInvoiceStatus(
          {
            status: 'ISSUED',
            amountMinor: preview.proratedFinalInvoice.amountMinor,
            paidMinor: 0,
            dueDate,
          },
          today,
          lease.gracePeriodDays
        );
        proratedInvoice = invoiceRepository.create(
          {
            id: generateId('inv'),
            organizationId: actor.organizationId,
            leaseId: lease.id,
            unitId: lease.unitId,
            tenantId: lease.tenantId,
            number: invoiceRepository.nextInvoiceNumber(
              Number(dueDate.slice(0, 4)),
              actor.organizationId
            ),
            type: 'RENT',
            periodStart: preview.proratedFinalInvoice.periodStart,
            periodEnd: preview.proratedFinalInvoice.periodEnd,
            amountMinor: preview.proratedFinalInvoice.amountMinor,
            paidMinor: 0,
            balanceMinor: preview.proratedFinalInvoice.amountMinor,
            dueDate,
            status,
            idempotencyKey: key,
            createdAt: new Date().toISOString(),
          },
          actor.organizationId
        );
        ledgerService.postInvoiceIssued(proratedInvoice, dueDate);

        eventBus.emit('invoice.generated', {
          organizationId: actor.organizationId,
          entityId: proratedInvoice.id,
          actorId: actor.id,
          data: {
            leaseId: lease.id,
            number: proratedInvoice.number,
            type: proratedInvoice.type,
            amountMinor: proratedInvoice.amountMinor,
            proratedForTermination: true,
          },
        });
      }
    }

    const settlement: DepositSettlementSummary = {
      ...preview.depositSettlement,
      deductionNotes: input.deductionNotes.trim(),
    };

    const updatedLease = leaseRepository.update(
      lease.id,
      {
        status: 'TERMINATED',
        terminationDate: input.terminationDate,
        terminationReason: input.terminationReason.trim(),
        depositSettlement: settlement,
      },
      actor.organizationId
    );

    const otherOccupying = leaseRepository
      .findAllByUnit(unit.id, actor.organizationId)
      .some((l) => l.id !== lease.id && (l.status === 'ACTIVE' || l.status === 'EXPIRING'));

    if (!otherOccupying) {
      unitRepository.update(unit.id, { status: 'VACANT' }, actor.organizationId);
    }

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'TERMINATE',
      entity: 'LEASE',
      entityId: lease.id,
      before: { status: lease.status, buildingId: unit.buildingId },
      after: {
        status: 'TERMINATED',
        buildingId: unit.buildingId,
        terminationDate: input.terminationDate,
        voidedInvoices: preview.invoicesToVoid.length,
        proratedInvoiceId: proratedInvoice?.id ?? null,
        depositSettlement: settlement,
      },
    });

    eventBus.emit('lease.terminated', {
      organizationId: actor.organizationId,
      entityId: lease.id,
      actorId: actor.id,
      data: {
        unitId: unit.id,
        unitNumber: unit.unitNumber,
        tenantId: lease.tenantId,
        terminationDate: input.terminationDate,
        voidedInvoices: preview.invoicesToVoid.length,
      },
    });

    const recipients = collectInterestedUserIds(
      actor.organizationId,
      unit.id,
      unit.buildingId,
      lease.tenantId,
      actor.id
    );
    if (recipients.length > 0) {
      notificationService.notifyUsers({
        organizationId: actor.organizationId,
        actorId: actor.id,
        userIds: recipients,
        title: `Lease terminated for Unit ${unit.unitNumber}`,
        body: `Effective ${input.terminationDate}. ${preview.invoicesToVoid.length} invoice(s) voided.`,
        link: `/leases/${lease.id}`,
      });
    }

    return {
      lease: updatedLease,
      proratedInvoice,
      voidedCount: preview.invoicesToVoid.length,
    };
  },

  exportLeasesCsv(
    actor: User,
    rows: EnrichedLeaseRow[],
    currency: CurrencyCode
  ): string {
    assertCan(actor, 'export', 'lease');
    const headers = [
      'Lease ID',
      'Building',
      'Unit',
      'Tenant',
      'Start Date',
      'End Date',
      'Frequency',
      `Rent (${currency})`,
      `Security Deposit (${currency})`,
      'Due Day',
      'Grace Days',
      'Auto Renew',
      'Status',
      'Active Invoices',
      'Overdue Invoices',
    ];
    const data = rows.map((r) => [
      r.lease.id,
      r.building?.name ?? '-',
      r.unit?.unitNumber ?? '-',
      r.tenant?.fullName ?? '-',
      r.lease.startDate,
      r.lease.endDate,
      r.lease.frequency,
      fromMinorUnits(r.lease.rentAmountMinor, currency),
      fromMinorUnits(r.lease.securityDepositMinor, currency),
      r.lease.dueDay,
      r.lease.gracePeriodDays,
      r.lease.autoRenew ? 'Yes' : 'No',
      r.lease.status,
      r.invoiceCount,
      r.overdueCount,
    ]);
    return buildCsv(headers, data);
  },
};
