/**
 * Security Deposit Settlement Service.
 * Replaces informational deposit notes with full DRAFT -> COMPLETED / CANCELLED lifecycle.
 * Enforces refundMinor + totalDeductionsMinor === depositHeldMinor, posts balanced ledger
 * entries (Dr DEPOSITS_HELD / Cr CASH + Cr OWNER_PAYABLE split by active share % with NO commission),
 * and syncs lease.depositSettlement summary.
 */
import type {
  DepositDeductionItem,
  DepositSettlement,
  LedgerEntry,
  User,
} from '@/src/domain/types';
import { todayIsoDate } from '@/src/lib/date';
import { AuthorizationError, TenantIsolationError, ValidationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import {
  depositSettlementRepository,
  invoiceRepository,
  leaseRepository,
  ownershipRepository,
  tenantRepository,
  unitRepository,
} from '@/src/repositories';
import { runAtomically } from '@/src/repositories/storageEngine';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { ledgerService } from './ledgerService';
import { notificationService } from './notificationService';
import { assertCan } from './permissionService';

export interface SaveDepositSettlementInput {
  leaseId: string;
  settlementId?: string;
  settlementDate?: string;
  deductions: Array<{
    id?: string;
    category: DepositDeductionItem['category'];
    description: string;
    amountMinor: number;
  }>;
  notes?: string;
}

export const depositSettlementService = {
  listByLease(actor: User, leaseId: string): DepositSettlement[] {
    const lease = leaseRepository.findById(leaseId, actor.organizationId);
    if (!lease) {
      throw new TenantIsolationError('Lease not found.');
    }
    if (actor.role === 'TENANT') {
      const tenant = tenantRepository.findByUserId(actor.id, actor.organizationId);
      if (!tenant || tenant.id !== lease.tenantId) {
        throw new AuthorizationError('You do not have access to this lease.');
      }
    } else if (actor.role !== 'OWNER') {
      const unit = unitRepository.findById(lease.unitId, actor.organizationId);
      assertCan(actor, 'view', 'deposit_settlement', unit?.buildingId);
    }
    return depositSettlementRepository.findByLease(leaseId, actor.organizationId);
  },

  getDepositHeldForLeaseMinor(organizationId: string, leaseId: string): number {
    const lease = leaseRepository.findById(leaseId, organizationId);
    if (!lease) return 0;
    const depositInvoices = invoiceRepository
      .findAllByLease(leaseId, organizationId)
      .filter((i) => i.type === 'DEPOSIT' && i.status !== 'VOID' && i.status !== 'DRAFT');
    if (depositInvoices.length > 0) {
      return depositInvoices.reduce((s, i) => s + i.amountMinor, 0);
    }
    return lease.securityDepositMinor;
  },

  saveDraft(actor: User, input: SaveDepositSettlementInput): DepositSettlement {
    const lease = leaseRepository.findById(input.leaseId, actor.organizationId);
    if (!lease) {
      throw new TenantIsolationError('Lease not found.');
    }
    const unit = unitRepository.findById(lease.unitId, actor.organizationId);
    assertCan(actor, 'create', 'deposit_settlement', unit?.buildingId);

    const existingCompleted = depositSettlementRepository
      .findByLease(lease.id, actor.organizationId)
      .find((s) => s.status === 'COMPLETED');
    if (existingCompleted) {
      throw new ValidationError('This lease already has a completed deposit settlement.');
    }

    const depositHeldMinor = this.getDepositHeldForLeaseMinor(actor.organizationId, lease.id);
    const cleanDeductions: DepositDeductionItem[] = input.deductions.map((d) => {
      if (!Number.isInteger(d.amountMinor) || d.amountMinor < 0) {
        throw new ValidationError('Deduction amounts must be non-negative whole minor units.');
      }
      if (!d.description.trim()) {
        throw new ValidationError('Each deduction item requires a description.');
      }
      return {
        id: d.id || generateId('ddi'),
        category: d.category,
        description: d.description.trim(),
        amountMinor: d.amountMinor,
      };
    });

    const totalDeductionsMinor = cleanDeductions.reduce((s, d) => s + d.amountMinor, 0);
    if (totalDeductionsMinor > depositHeldMinor) {
      throw new ValidationError('Total deductions cannot exceed the security deposit held.');
    }
    const refundMinor = depositHeldMinor - totalDeductionsMinor;
    const settlementDate = input.settlementDate || todayIsoDate();

    if (input.settlementId) {
      const existing = depositSettlementRepository.findById(
        input.settlementId,
        actor.organizationId
      );
      if (!existing || existing.leaseId !== lease.id) {
        throw new TenantIsolationError('Deposit settlement draft not found.');
      }
      if (existing.status !== 'DRAFT') {
        throw new ValidationError('Only DRAFT deposit settlements can be modified.');
      }
      return depositSettlementRepository.update(
        existing.id,
        {
          depositHeldMinor,
          deductions: cleanDeductions,
          totalDeductionsMinor,
          refundMinor,
          settlementDate,
          notes: input.notes?.trim() ?? '',
        },
        actor.organizationId
      );
    }

    return depositSettlementRepository.create(
      {
        id: generateId('dps'),
        organizationId: actor.organizationId,
        leaseId: lease.id,
        unitId: lease.unitId,
        tenantId: lease.tenantId,
        depositHeldMinor,
        deductions: cleanDeductions,
        totalDeductionsMinor,
        refundMinor,
        status: 'DRAFT',
        settlementDate,
        notes: input.notes?.trim() ?? '',
        createdBy: actor.id,
        createdAt: new Date().toISOString(),
      },
      actor.organizationId
    );
  },

  completeSettlement(
    actor: User,
    settlementId: string
  ): { settlement: DepositSettlement; ledgerEntries: LedgerEntry[]; rerouted: boolean } {
    const settlement = depositSettlementRepository.findById(settlementId, actor.organizationId);
    if (!settlement) {
      throw new TenantIsolationError('Deposit settlement not found.');
    }
    const unit = unitRepository.findById(settlement.unitId, actor.organizationId);
    assertCan(actor, 'update', 'deposit_settlement', unit?.buildingId);

    if (settlement.status !== 'DRAFT') {
      throw new ValidationError('Only DRAFT deposit settlements can be completed.');
    }
    if (
      settlement.refundMinor + settlement.totalDeductionsMinor !==
      settlement.depositHeldMinor
    ) {
      throw new ValidationError(
        'Deposit settlement balance invalid: refund + deductions must equal depositHeld.'
      );
    }

    const lease = leaseRepository.findById(settlement.leaseId, actor.organizationId);
    if (!lease) {
      throw new TenantIsolationError('Lease not found.');
    }

    const activeOwners = ownershipRepository.findAllByUnit(
      settlement.unitId,
      false,
      actor.organizationId
    );
    const tenant = tenantRepository.findById(settlement.tenantId, actor.organizationId);

    return runAtomically(() => {
      const ledgerEntries = ledgerService.postDepositSettlement({
        organizationId: actor.organizationId,
        settlement,
        unitOwners: activeOwners,
        leaseNumber: lease.id,
        tenantName: tenant?.fullName,
      });

      const now = new Date().toISOString();
      const updated = depositSettlementRepository.update(
        settlement.id,
        {
          status: 'COMPLETED',
          completedBy: actor.id,
          completedAt: now,
        },
        actor.organizationId
      );

      leaseRepository.update(
        lease.id,
        {
          depositSettlement: {
            depositHeldMinor: updated.depositHeldMinor,
            deductionsMinor: updated.totalDeductionsMinor,
            deductionNotes:
              updated.deductions.map((d) => `${d.category}: ${d.description}`).join('; ') ||
              'Full deposit refund',
            amountToReturnMinor: updated.refundMinor,
            calculatedAt: now,
          },
        },
        actor.organizationId
      );

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'SETTLE',
        entity: 'DEPOSIT_SETTLEMENT',
        entityId: updated.id,
        before: { status: 'DRAFT' },
        after: {
          status: 'COMPLETED',
          leaseId: updated.leaseId,
          buildingId: unit?.buildingId,
          depositHeldMinor: updated.depositHeldMinor,
          totalDeductionsMinor: updated.totalDeductionsMinor,
          refundMinor: updated.refundMinor,
        },
      });

      eventBus.emit('deposit.settled', {
        organizationId: actor.organizationId,
        entityId: updated.id,
        actorId: actor.id,
        data: {
          leaseId: updated.leaseId,
          unitId: updated.unitId,
          tenantId: updated.tenantId,
          depositHeldMinor: updated.depositHeldMinor,
          totalDeductionsMinor: updated.totalDeductionsMinor,
          refundMinor: updated.refundMinor,
        },
      });

      if (tenant?.userId) {
        notificationService.notifyUsers({
          organizationId: actor.organizationId,
          actorId: actor.id,
          userIds: [tenant.userId],
          title: 'Security deposit settled',
          body: `Your deposit settlement for Unit ${unit?.unitNumber ?? updated.unitId} is complete.`,
          link: '/portal',
          dedupeKey: `dep_settled_${updated.id}`,
        });
      }

      return {
        settlement: updated,
        ledgerEntries,
        rerouted: ledgerService.wasRerouted(ledgerEntries),
      };
    });
  },

  cancelSettlement(actor: User, settlementId: string): DepositSettlement {
    const settlement = depositSettlementRepository.findById(settlementId, actor.organizationId);
    if (!settlement) {
      throw new TenantIsolationError('Deposit settlement not found.');
    }
    const unit = unitRepository.findById(settlement.unitId, actor.organizationId);
    assertCan(actor, 'update', 'deposit_settlement', unit?.buildingId);

    if (settlement.status !== 'DRAFT') {
      throw new ValidationError('Only DRAFT deposit settlements can be cancelled.');
    }

    const updated = depositSettlementRepository.update(
      settlement.id,
      {
        status: 'CANCELLED',
        cancelledBy: actor.id,
        cancelledAt: new Date().toISOString(),
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'CANCEL',
      entity: 'DEPOSIT_SETTLEMENT',
      entityId: updated.id,
      before: { status: 'DRAFT' },
      after: { status: 'CANCELLED', buildingId: unit?.buildingId },
    });

    eventBus.emit('deposit.cancelled', {
      organizationId: actor.organizationId,
      entityId: updated.id,
      actorId: actor.id,
      data: { leaseId: updated.leaseId },
    });

    return updated;
  },
};
