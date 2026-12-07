/**
 * Owner Payout & Batch Payout Service.
 * Validates positive payable balances, minimum payout thresholds, negative hold policies,
 * executes atomic single/batch payouts, posts Dr OWNER_PAYABLE / Cr CASH,
 * reverses failed/reversed payouts cleanly, and exports UTF-8 BOM bank CSV files.
 */
import type {
  CurrencyCode,
  LedgerEntry,
  OwnerProfile,
  OwnerStatement,
  Payout,
  PayoutMethod,
  PayoutStatus,
  User,
} from '@/src/domain/types';
import { buildCsv, formatCsvDecimal } from '@/src/lib/csv';
import { todayIsoDate } from '@/src/lib/date';
import { AuthorizationError, TenantIsolationError, ValidationError } from '@/src/lib/errors';
import { getOrgFinancialSettings } from '@/src/lib/financialSettings';
import { generateId } from '@/src/lib/id';
import { minorDecimals } from '@/src/lib/money';
import {
  organizationRepository,
  ownerRepository,
  ownerStatementRepository,
  payoutRepository,
} from '@/src/repositories';
import { runAtomically } from '@/src/repositories/storageEngine';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { ledgerService } from './ledgerService';
import { notificationService } from './notificationService';
import { assertCan } from './permissionService';

export interface PayoutOwnerSummary {
  owner: OwnerProfile;
  currentPayableMinor: number;
  latestStatement: OwnerStatement | null;
  eligibleForPayout: boolean;
  ineligibleReason: string | null;
}

export interface EnrichedPayoutRow {
  payout: Payout;
  owner: OwnerProfile | null;
  statement: OwnerStatement | null;
}

export interface CreatePayoutInput {
  ownerId: string;
  statementId?: string;
  amountMinor: number;
  method: PayoutMethod;
  reference?: string;
  scheduledDate?: string;
  payImmediately?: boolean;
  batchId?: string;
  clearFullBalance?: boolean;
}

export const payoutService = {
  listPayouts(actor: User, statusFilter?: PayoutStatus | 'ALL'): EnrichedPayoutRow[] {
    if (actor.role === 'OWNER') {
      const owner = ownerRepository.findByUserId(actor.id, actor.organizationId);
      if (!owner) return [];
      return payoutRepository
        .findByOwner(owner.id, actor.organizationId)
        .filter((p) => !statusFilter || statusFilter === 'ALL' || p.status === statusFilter)
        .map((payout) => ({
          payout,
          owner,
          statement: payout.statementId
            ? ownerStatementRepository.findById(payout.statementId, actor.organizationId)
            : null,
        }));
    }

    assertCan(actor, 'view', 'payout');
    const owners = ownerRepository.findAll(actor.organizationId);
    const ownerMap = new Map(owners.map((o) => [o.id, o]));
    const statements = ownerStatementRepository.findAll(actor.organizationId);
    const stmtMap = new Map(statements.map((s) => [s.id, s]));

    return payoutRepository
      .findAll(actor.organizationId)
      .filter((p) => !statusFilter || statusFilter === 'ALL' || p.status === statusFilter)
      .map((payout) => ({
        payout,
        owner: ownerMap.get(payout.ownerId) ?? null,
        statement: payout.statementId ? stmtMap.get(payout.statementId) ?? null : null,
      }));
  },

  listOwnerPayableBalances(actor: User): PayoutOwnerSummary[] {
    assertCan(actor, 'view', 'payout');
    const org = organizationRepository.findById(actor.organizationId);
    const settings = getOrgFinancialSettings(org);
    const owners = ownerRepository
      .findAll(actor.organizationId)
      .filter((o) => o.status === 'ACTIVE');
    const statements = ownerStatementRepository.findAll(actor.organizationId);

    return owners.map((owner) => {
      const currentPayableMinor = ledgerService.getOwnerPayableBalanceMinor(
        actor.organizationId,
        owner.id
      );
      const ownerFinals = statements
        .filter((s) => s.ownerId === owner.id && (s.status === 'FINAL' || s.status === 'PAID'))
        .sort((a, b) => b.periodMonth.localeCompare(a.periodMonth));
      const latestStatement = ownerFinals[0] ?? null;

      let eligibleForPayout = true;
      let ineligibleReason: string | null = null;
      if (currentPayableMinor <= 0) {
        eligibleForPayout = false;
        ineligibleReason =
          currentPayableMinor < 0
            ? 'Negative balance carried forward (payout held)'
            : 'Zero payable balance';
      } else if (
        settings.payoutHoldIfNegative &&
        latestStatement &&
        latestStatement.closingBalanceMinor < 0 &&
        currentPayableMinor <= 0
      ) {
        eligibleForPayout = false;
        ineligibleReason = 'Held due to negative statement balance';
      }

      return {
        owner,
        currentPayableMinor,
        latestStatement,
        eligibleForPayout,
        ineligibleReason,
      };
    });
  },

  createPayout(
    actor: User,
    input: CreatePayoutInput
  ): { payout: Payout; ledgerEntries: LedgerEntry[]; rerouted: boolean } {
    assertCan(actor, 'create', 'payout');
    return this.createPayoutForOrg(actor.organizationId, actor.id, input);
  },

  createPayoutForOrg(
    organizationId: string,
    actorId: string,
    input: CreatePayoutInput
  ): { payout: Payout; ledgerEntries: LedgerEntry[]; rerouted: boolean } {
    const owner = ownerRepository.findById(input.ownerId, organizationId);
    if (!owner) {
      throw new TenantIsolationError('Owner profile not found.');
    }

    const org = organizationRepository.findById(organizationId);
    const settings = getOrgFinancialSettings(org);

    if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw new ValidationError('Payout amount must be a positive integer minor unit.');
    }

    const availablePayable = ledgerService.getOwnerPayableBalanceMinor(
      organizationId,
      owner.id
    );
    if (availablePayable <= 0) {
      throw new ValidationError(
        settings.payoutHoldIfNegative && availablePayable < 0
          ? `Payout blocked: ${owner.fullName} carries a negative payable balance.`
          : `No positive payable balance available for ${owner.fullName}.`
      );
    }

    if (input.amountMinor > availablePayable) {
      throw new ValidationError(
        `Payout amount exceeds available Owner Payable balance (${availablePayable} minor units).`
      );
    }

    const clearsFullBalance =
      Boolean(input.clearFullBalance) || input.amountMinor === availablePayable;
    if (
      settings.minimumPayoutMinor > 0 &&
      input.amountMinor < settings.minimumPayoutMinor &&
      !clearsFullBalance
    ) {
      throw new ValidationError(
        `Minimum payout threshold is ${settings.minimumPayoutMinor} minor units unless clearing the full balance.`
      );
    }

    if (input.statementId) {
      const stmt = ownerStatementRepository.findById(input.statementId, organizationId);
      if (!stmt || stmt.ownerId !== owner.id || stmt.status === 'DRAFT' || stmt.status === 'VOID') {
        throw new ValidationError('Referenced statement must be FINAL or PAID for this owner.');
      }
    }

    const scheduledDate = input.scheduledDate || todayIsoDate();
    const reference =
      input.reference?.trim() ||
      `PO-${scheduledDate.replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;

    return runAtomically(() => {
      const payout = payoutRepository.create(
        {
          id: generateId('payo'),
          organizationId,
          ownerId: owner.id,
          statementId: input.statementId,
          amountMinor: input.amountMinor,
          method: input.method,
          reference,
          bankName: owner.bankName || 'On File',
          ibanOrAccount: owner.ibanOrAccount || 'On File',
          status: 'PENDING',
          scheduledDate,
          batchId: input.batchId,
          createdBy: actorId,
          createdAt: new Date().toISOString(),
        },
        organizationId
      );

      auditService.record({
        organizationId,
        actorId,
        action: 'CREATE',
        entity: 'PAYOUT',
        entityId: payout.id,
        before: null,
        after: {
          ownerId: owner.id,
          amountMinor: payout.amountMinor,
          method: payout.method,
          reference: payout.reference,
        },
      });

      eventBus.emit('payout.created', {
        organizationId,
        entityId: payout.id,
        actorId,
        data: {
          ownerId: owner.id,
          amountMinor: payout.amountMinor,
          method: payout.method,
        },
      });

      if (input.payImmediately) {
        const res = this.markPayoutPaidInternal(organizationId, actorId, payout.id, scheduledDate);
        return res;
      }

      return { payout, ledgerEntries: [], rerouted: false };
    });
  },

  markPayoutPaid(
    actor: User,
    payoutId: string,
    paidDate?: string
  ): { payout: Payout; ledgerEntries: LedgerEntry[]; rerouted: boolean } {
    assertCan(actor, 'update', 'payout');
    return this.markPayoutPaidInternal(
      actor.organizationId,
      actor.id,
      payoutId,
      paidDate || todayIsoDate()
    );
  },

  markPayoutPaidInternal(
    organizationId: string,
    actorId: string,
    payoutId: string,
    paidDate: string
  ): { payout: Payout; ledgerEntries: LedgerEntry[]; rerouted: boolean } {
    const payout = payoutRepository.findById(payoutId, organizationId);
    if (!payout) {
      throw new TenantIsolationError('Payout not found.');
    }
    if (payout.status !== 'PENDING') {
      throw new ValidationError('Only PENDING payouts can be marked PAID.');
    }

    const availablePayable = ledgerService.getOwnerPayableBalanceMinor(
      organizationId,
      payout.ownerId
    );
    if (payout.amountMinor > availablePayable) {
      throw new ValidationError('Payout amount now exceeds current Owner Payable balance.');
    }

    return runAtomically(() => {
      const ledgerEntries = ledgerService.postPayoutPaid({
        organizationId,
        payout,
        date: paidDate,
      });

      const now = new Date().toISOString();
      const updated = payoutRepository.update(
        payout.id,
        {
          status: 'PAID',
          paidAt: now,
          paidBy: actorId,
        },
        organizationId
      );

      // Update linked FINAL statement (or latest eligible FINAL statement) to PAID if balance is settled
      const remainingOwnerBalance = ledgerService.getOwnerPayableBalanceMinor(
        organizationId,
        payout.ownerId
      );
      if (payout.statementId) {
        const stmt = ownerStatementRepository.findById(payout.statementId, organizationId);
        if (stmt && stmt.status === 'FINAL' && remainingOwnerBalance <= 0) {
          ownerStatementRepository.update(
            stmt.id,
            { status: 'PAID', updatedAt: now },
            organizationId
          );
          eventBus.emit('statement.paid', {
            organizationId,
            entityId: stmt.id,
            actorId,
            data: { ownerId: stmt.ownerId, periodMonth: stmt.periodMonth, payoutId: updated.id },
          });
        }
      } else if (remainingOwnerBalance <= 0) {
        const ownerFinals = ownerStatementRepository
          .findByOwner(payout.ownerId, organizationId)
          .filter((s) => s.status === 'FINAL');
        for (const stmt of ownerFinals) {
          ownerStatementRepository.update(
            stmt.id,
            { status: 'PAID', updatedAt: now },
            organizationId
          );
          eventBus.emit('statement.paid', {
            organizationId,
            entityId: stmt.id,
            actorId,
            data: { ownerId: stmt.ownerId, periodMonth: stmt.periodMonth, payoutId: updated.id },
          });
        }
      }

      auditService.record({
        organizationId,
        actorId,
        action: 'PAYOUT',
        entity: 'PAYOUT',
        entityId: updated.id,
        before: { status: 'PENDING' },
        after: {
          status: 'PAID',
          amountMinor: updated.amountMinor,
          reference: updated.reference,
          paidDate,
        },
      });

      eventBus.emit('payout.paid', {
        organizationId,
        entityId: updated.id,
        actorId,
        data: {
          ownerId: updated.ownerId,
          amountMinor: updated.amountMinor,
          reference: updated.reference,
        },
      });

      const owner = ownerRepository.findById(updated.ownerId, organizationId);
      if (owner?.userId) {
        notificationService.notifyUsers({
          organizationId,
          actorId,
          userIds: [owner.userId],
          title: `Owner payout sent (${updated.reference})`,
          body: `Your payout of reference ${updated.reference} via ${updated.method} has been marked paid.`,
          link: '/portal',
          dedupeKey: `payout_paid_${updated.id}`,
        });
      }

      return {
        payout: updated,
        ledgerEntries,
        rerouted: ledgerService.wasRerouted(ledgerEntries),
      };
    });
  },

  markPayoutFailed(actor: User, payoutId: string, reason: string): Payout {
    assertCan(actor, 'update', 'payout');
    const cleanReason = reason.trim();
    if (!cleanReason) {
      throw new ValidationError('Failure reason is required.');
    }
    const payout = payoutRepository.findById(payoutId, actor.organizationId);
    if (!payout) {
      throw new TenantIsolationError('Payout not found.');
    }
    if (payout.status !== 'PENDING') {
      throw new ValidationError('Only PENDING payouts can be marked FAILED. Use Reverse for PAID payouts.');
    }

    const updated = payoutRepository.update(
      payout.id,
      { status: 'FAILED', failureReason: cleanReason },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'PAYOUT',
      entityId: updated.id,
      before: { status: 'PENDING' },
      after: { status: 'FAILED', failureReason: cleanReason },
    });

    eventBus.emit('payout.failed', {
      organizationId: actor.organizationId,
      entityId: updated.id,
      actorId: actor.id,
      data: { ownerId: updated.ownerId, reason: cleanReason },
    });

    return updated;
  },

  reversePayout(
    actor: User,
    payoutId: string,
    reason: string,
    date?: string
  ): { payout: Payout; ledgerEntries: LedgerEntry[]; rerouted: boolean } {
    assertCan(actor, 'update', 'payout');
    if (actor.role !== 'AGENCY_ADMIN' && actor.role !== 'SUPER_ADMIN') {
      throw new AuthorizationError('Only Agency Admins can reverse a paid payout.');
    }
    const cleanReason = reason.trim();
    if (!cleanReason) {
      throw new ValidationError('A reversal reason is required.');
    }

    const payout = payoutRepository.findById(payoutId, actor.organizationId);
    if (!payout) {
      throw new TenantIsolationError('Payout not found.');
    }
    if (payout.status !== 'PAID') {
      throw new ValidationError('Only PAID payouts can be reversed.');
    }

    const reversalDate = date || todayIsoDate();

    return runAtomically(() => {
      const ledgerEntries = ledgerService.postPayoutReversed({
        organizationId: actor.organizationId,
        payout,
        reason: cleanReason,
        date: reversalDate,
      });

      const now = new Date().toISOString();
      const updated = payoutRepository.update(
        payout.id,
        {
          status: 'REVERSED',
          reversalReason: cleanReason,
          reversedAt: now,
        },
        actor.organizationId
      );

      if (payout.statementId) {
        const stmt = ownerStatementRepository.findById(payout.statementId, actor.organizationId);
        if (stmt && stmt.status === 'PAID') {
          ownerStatementRepository.update(
            stmt.id,
            { status: 'FINAL', updatedAt: now },
            actor.organizationId
          );
        }
      }

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'REFUND',
        entity: 'PAYOUT',
        entityId: updated.id,
        before: { status: 'PAID' },
        after: { status: 'REVERSED', reversalReason: cleanReason, date: reversalDate },
      });

      eventBus.emit('payout.reversed', {
        organizationId: actor.organizationId,
        entityId: updated.id,
        actorId: actor.id,
        data: { ownerId: updated.ownerId, amountMinor: updated.amountMinor, reason: cleanReason },
      });

      return {
        payout: updated,
        ledgerEntries,
        rerouted: ledgerService.wasRerouted(ledgerEntries),
      };
    });
  },

  createBatchPayouts(
    actor: User,
    items: Array<{
      ownerId: string;
      amountMinor: number;
      method: PayoutMethod;
      reference?: string;
      statementId?: string;
    }>,
    payImmediately: boolean,
    scheduledDate?: string
  ): { batchId: string; payouts: Payout[]; rerouted: boolean } {
    assertCan(actor, 'create', 'payout');
    if (items.length === 0) {
      throw new ValidationError('Select at least one owner for batch payout.');
    }

    const batchId = generateId('bpo');
    const date = scheduledDate || todayIsoDate();

    return runAtomically(() => {
      const created: Payout[] = [];
      let anyRerouted = false;
      for (const item of items) {
        const res = this.createPayoutForOrg(actor.organizationId, actor.id, {
          ownerId: item.ownerId,
          statementId: item.statementId,
          amountMinor: item.amountMinor,
          method: item.method,
          reference: item.reference,
          scheduledDate: date,
          payImmediately,
          batchId,
          clearFullBalance: true,
        });
        created.push(res.payout);
        if (res.rerouted) anyRerouted = true;
      }
      return { batchId, payouts: created, rerouted: anyRerouted };
    });
  },

  exportPayoutsBankCsv(actor: User, payoutIds?: string[]): string {
    assertCan(actor, 'export', 'payout');
    const org = organizationRepository.findById(actor.organizationId);
    const currency: CurrencyCode = org?.currency ?? 'AED';
    const dec = minorDecimals(currency);
    const owners = ownerRepository.findAll(actor.organizationId);
    const ownerMap = new Map(owners.map((o) => [o.id, o]));

    let rows = payoutRepository.findAll(actor.organizationId);
    if (payoutIds && payoutIds.length > 0) {
      const idSet = new Set(payoutIds);
      rows = rows.filter((p) => idSet.has(p.id));
    }

    const headers = [
      'Payout ID',
      'Batch ID',
      'Scheduled Date',
      'Status',
      'Method',
      'Reference',
      'Owner Name',
      'Bank Name',
      'IBAN / Account',
      `Amount (${currency})`,
    ];

    return buildCsv(
      headers,
      rows.map((p) => [
        p.id,
        p.batchId ?? '',
        p.scheduledDate,
        p.status,
        p.method,
        p.reference,
        ownerMap.get(p.ownerId)?.fullName ?? p.ownerId,
        p.bankName,
        p.ibanOrAccount,
        formatCsvDecimal(p.amountMinor, dec),
      ])
    );
  },
};
