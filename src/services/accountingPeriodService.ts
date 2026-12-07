/**
 * Accounting Period & Period-Locking Service.
 * Ensures monthly periods exist, enforces closing prerequisites (0 DRAFT statements,
 * balanced transactions, PASS integrity check), and audits any admin reopening.
 */
import type { AccountingPeriod, User } from '@/src/domain/types';
import { currentYearMonth } from '@/src/lib/date';
import { AuthorizationError, ValidationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import {
  accountingPeriodRepository,
  ledgerRepository,
  ownerRepository,
  ownerStatementRepository,
} from '@/src/repositories';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { integrityService } from './integrityService';
import { notificationService } from './notificationService';
import { assertCan } from './permissionService';

function getMonthRange(periodMonth: string): { startDate: string; endDate: string } {
  if (!/^\d{4}-\d{2}$/.test(periodMonth)) {
    throw new ValidationError('Period month must be formatted as YYYY-MM.');
  }
  const [yStr, mStr] = periodMonth.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (month < 1 || month > 12) {
    throw new ValidationError('Period month must be between 01 and 12.');
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    startDate: `${periodMonth}-01`,
    endDate: `${periodMonth}-${String(lastDay).padStart(2, '0')}`,
  };
}

function addMonthsYm(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split('-');
  const dt = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

export interface PeriodSummaryRow {
  period: AccountingPeriod;
  ledgerEntryCount: number;
  draftStatementCount: number;
  finalStatementCount: number;
  paidStatementCount: number;
  canClose: boolean;
  closeBlockerReason: string | null;
}

export const accountingPeriodService = {
  ensurePeriodsForOrganization(organizationId: string): AccountingPeriod[] {
    const entries = ledgerRepository.findAll(organizationId);
    const statements = ownerStatementRepository.findAll(organizationId);
    const curMonth = currentYearMonth();

    const months = new Set<string>([
      curMonth,
      addMonthsYm(curMonth, -1),
      addMonthsYm(curMonth, -2),
    ]);
    for (const e of entries) {
      const m = e.date.slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(m)) months.add(m);
    }
    for (const s of statements) {
      if (/^\d{4}-\d{2}$/.test(s.periodMonth)) months.add(s.periodMonth);
    }

    for (const ym of months) {
      const existing = accountingPeriodRepository.findByMonth(ym, organizationId);
      if (!existing) {
        const range = getMonthRange(ym);
        accountingPeriodRepository.upsert(
          {
            id: generateId('prd'),
            organizationId,
            periodMonth: ym,
            startDate: range.startDate,
            endDate: range.endDate,
            status: 'OPEN',
          },
          organizationId
        );
      }
    }

    return accountingPeriodRepository.findAll(organizationId);
  },

  ensurePeriod(organizationId: string, periodMonth: string): AccountingPeriod {
    const existing = accountingPeriodRepository.findByMonth(periodMonth, organizationId);
    if (existing) return existing;
    const range = getMonthRange(periodMonth);
    return accountingPeriodRepository.upsert(
      {
        id: generateId('prd'),
        organizationId,
        periodMonth,
        startDate: range.startDate,
        endDate: range.endDate,
        status: 'OPEN',
      },
      organizationId
    );
  },

  listPeriods(actor: User): PeriodSummaryRow[] {
    assertCan(actor, 'view', 'accounting_period');
    const periods = this.ensurePeriodsForOrganization(actor.organizationId);
    const entries = ledgerRepository.findAll(actor.organizationId);
    const statements = ownerStatementRepository.findAll(actor.organizationId);

    return periods.map((period) => {
      const monthEntries = entries.filter((e) => e.date.slice(0, 7) === period.periodMonth);
      const monthStatements = statements.filter((s) => s.periodMonth === period.periodMonth);
      const draftCount = monthStatements.filter((s) => s.status === 'DRAFT').length;
      const finalCount = monthStatements.filter((s) => s.status === 'FINAL').length;
      const paidCount = monthStatements.filter((s) => s.status === 'PAID').length;

      let closeBlockerReason: string | null = null;
      if (period.status === 'CLOSED') {
        closeBlockerReason = 'Already closed.';
      } else if (draftCount > 0) {
        closeBlockerReason = `${draftCount} DRAFT statement(s) must be finalized or voided first.`;
      }

      return {
        period,
        ledgerEntryCount: monthEntries.length,
        draftStatementCount: draftCount,
        finalStatementCount: finalCount,
        paidStatementCount: paidCount,
        canClose: period.status === 'OPEN' && draftCount === 0,
        closeBlockerReason,
      };
    });
  },

  isDateInClosedPeriod(organizationId: string, isoDate: string): boolean {
    const ym = isoDate.slice(0, 7);
    const period = accountingPeriodRepository.findByMonth(ym, organizationId);
    return Boolean(period && period.status === 'CLOSED');
  },

  closePeriod(actor: User, periodMonth: string): AccountingPeriod {
    assertCan(actor, 'update', 'accounting_period');
    if (actor.role !== 'AGENCY_ADMIN' && actor.role !== 'SUPER_ADMIN') {
      throw new AuthorizationError('Only Agency Admins can close accounting periods.');
    }

    const period = this.ensurePeriod(actor.organizationId, periodMonth);
    if (period.status === 'CLOSED') {
      throw new ValidationError(`Period ${periodMonth} is already closed.`);
    }

    // 1. Ensure 0 DRAFT statements in this month
    const draftStatements = ownerStatementRepository
      .findByMonth(periodMonth, actor.organizationId)
      .filter((s) => s.status === 'DRAFT');
    if (draftStatements.length > 0) {
      throw new ValidationError(
        `Cannot close ${periodMonth}: ${draftStatements.length} DRAFT statement(s) exist. Finalize or void them first.`
      );
    }

    // 2. Verify no unbalanced transactions in this period
    const monthEntries = ledgerRepository
      .findAll(actor.organizationId)
      .filter((e) => e.date.slice(0, 7) === periodMonth);
    const txMap = new Map<string, { d: number; c: number }>();
    for (const e of monthEntries) {
      const b = txMap.get(e.transactionId) ?? { d: 0, c: 0 };
      b.d += e.debitMinor;
      b.c += e.creditMinor;
      txMap.set(e.transactionId, b);
    }
    for (const [txId, sums] of txMap.entries()) {
      if (sums.d !== sums.c) {
        throw new ValidationError(
          `Cannot close ${periodMonth}: transaction ${txId} is unbalanced.`
        );
      }
    }

    // 3. Run full Integrity Check and require PASS
    const integrityRun = integrityService.runChecksForOrganization(
      actor.organizationId,
      actor.id
    );
    if (integrityRun.overallStatus !== 'PASS') {
      const failedNames = integrityRun.checks
        .filter((c) => c.status === 'FAIL')
        .map((c) => c.name)
        .join('; ');
      throw new ValidationError(
        `Cannot close ${periodMonth}: financial integrity check failed (${failedNames}).`
      );
    }

    const updated = accountingPeriodRepository.upsert(
      {
        ...period,
        status: 'CLOSED',
        closedBy: actor.id,
        closedAt: new Date().toISOString(),
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'CLOSE',
      entity: 'ACCOUNTING_PERIOD',
      entityId: updated.id,
      before: { periodMonth, status: 'OPEN' },
      after: { periodMonth, status: 'CLOSED', integrityRunId: integrityRun.id },
    });

    eventBus.emit('period.closed', {
      organizationId: actor.organizationId,
      entityId: updated.id,
      actorId: actor.id,
      data: { periodMonth, closedAt: updated.closedAt },
    });

    return updated;
  },

  reopenPeriod(actor: User, periodMonth: string, reason: string): AccountingPeriod {
    assertCan(actor, 'update', 'accounting_period');
    if (actor.role !== 'AGENCY_ADMIN' && actor.role !== 'SUPER_ADMIN') {
      throw new AuthorizationError('Only Agency Admins can reopen closed periods.');
    }

    const cleanReason = reason.trim();
    if (!cleanReason) {
      throw new ValidationError('A clear reason is required to reopen a closed accounting period.');
    }

    const period = accountingPeriodRepository.findByMonth(periodMonth, actor.organizationId);
    if (!period) {
      throw new ValidationError(`Accounting period ${periodMonth} not found.`);
    }
    if (period.status === 'OPEN') {
      throw new ValidationError(`Accounting period ${periodMonth} is already OPEN.`);
    }

    const updated = accountingPeriodRepository.upsert(
      {
        ...period,
        status: 'OPEN',
        reopenReason: cleanReason,
        reopenedBy: actor.id,
        reopenedAt: new Date().toISOString(),
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'REOPEN',
      entity: 'ACCOUNTING_PERIOD',
      entityId: updated.id,
      before: { periodMonth, status: 'CLOSED' },
      after: { periodMonth, status: 'OPEN', reason: cleanReason, ownerVisible: true },
    });

    eventBus.emit('period.reopened', {
      organizationId: actor.organizationId,
      entityId: updated.id,
      actorId: actor.id,
      data: { periodMonth, reason: cleanReason },
    });

    // Notify linked owners for full audit transparency
    const ownerUserIds = ownerRepository
      .findAll(actor.organizationId)
      .map((o) => o.userId)
      .filter((id): id is string => Boolean(id));
    if (ownerUserIds.length > 0) {
      notificationService.notifyUsers({
        organizationId: actor.organizationId,
        actorId: actor.id,
        userIds: ownerUserIds,
        title: `Accounting period ${periodMonth} reopened`,
        body: `An Agency Admin reopened accounting period ${periodMonth}. Reason: ${cleanReason}`,
        link: '/portal',
      });
    }

    return updated;
  },
};
