/**
 * Owner Statement Service.
 * Golden Rule: Every figure is derived directly from OWNER_PAYABLE ledger entries
 * (and exact PAYMENT commission/rent allocations), verified against ledger balance.
 * Supports DRAFT -> FINAL (SHA-256 immutable snapshot) -> PAID lifecycle,
 * VOID & regenerate in open periods, prior-period late/rerouted adjustments,
 * owner adjustments, CSV export, and ledger entry drill-down.
 */
import type {
  CurrencyCode,
  LedgerEntry,
  Organization,
  OwnerAdjustment,
  OwnerAdjustmentType,
  OwnerProfile,
  OwnerStatement,
  StatementLine,
  StatementPerUnitSummary,
  StatementStatus,
  User,
} from '@/src/domain/types';
import { buildCsv, formatCsvDecimal } from '@/src/lib/csv';
import { todayIsoDate } from '@/src/lib/date';
import { AuthorizationError, TenantIsolationError, ValidationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import { minorDecimals } from '@/src/lib/money';
import { computeStatementSnapshotHash } from '@/src/lib/snapshotHash';
import {
  accountingPeriodRepository,
  buildingRepository,
  depositSettlementRepository,
  invoiceRepository,
  leaseRepository,
  ledgerRepository,
  maintenanceTicketRepository,
  organizationRepository,
  ownerAdjustmentRepository,
  ownerRepository,
  ownershipRepository,
  ownerStatementRepository,
  paymentRepository,
  tenantRepository,
  unitRepository,
  vendorJobRepository,
} from '@/src/repositories';
import { runAtomically } from '@/src/repositories/storageEngine';
import { accountingPeriodService } from './accountingPeriodService';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { ledgerService } from './ledgerService';
import { notificationService } from './notificationService';
import { assertCan } from './permissionService';

export interface StatementListFilter {
  periodMonth?: string | 'ALL';
  ownerId?: string | 'ALL';
  status?: StatementStatus | 'ALL';
}

export interface EnrichedStatementRow {
  statement: OwnerStatement;
  owner: OwnerProfile | null;
  liveLedgerBalanceAtPeriodEndMinor: number;
  liveReconciled: boolean;
}

export interface StatementDetailBundle {
  statement: OwnerStatement;
  owner: OwnerProfile;
  organization: Organization;
  adjustments: OwnerAdjustment[];
  liveLedgerBalanceAtPeriodEndMinor: number;
  liveReconciled: boolean;
  reconciliationDiffMinor: number;
}

export function maskTenantName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return 'Tenant';
  if (parts.length === 1) return parts[0];
  const first = parts[0];
  const lastInitial = parts[parts.length - 1][0]?.toUpperCase() ?? '';
  return lastInitial ? `${first} ${lastInitial}.` : first;
}

function getMonthBounds(periodMonth: string): { periodStart: string; periodEnd: string } {
  if (!/^\d{4}-\d{2}$/.test(periodMonth)) {
    throw new ValidationError('Period month must be YYYY-MM.');
  }
  const [yStr, mStr] = periodMonth.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    periodStart: `${periodMonth}-01`,
    periodEnd: `${periodMonth}-${String(lastDay).padStart(2, '0')}`,
  };
}

function daysBetweenInclusive(startIso: string, endIso: string): number {
  const s = new Date(`${startIso}T00:00:00Z`).getTime();
  const e = new Date(`${endIso}T00:00:00Z`).getTime();
  if (e < s) return 0;
  return Math.floor((e - s) / 86_400_000) + 1;
}

function derivePaymentRentAndCommissionForOwner(
  txEntries: LedgerEntry[],
  ownerEntry: LedgerEntry
): { grossMinor: number; commissionMinor: number; netMinor: number } {
  const totalComm = txEntries
    .filter((tx) => tx.account === 'AGENCY_COMMISSION')
    .reduce((s, tx) => s + tx.creditMinor - tx.debitMinor, 0);
  const ownerCreditLines = txEntries.filter(
    (tx) => tx.account === 'OWNER_PAYABLE' && tx.creditMinor > 0
  );
  const totalNetOwners = ownerCreditLines.reduce((s, l) => s + l.creditMinor, 0);
  const netMinor = ownerEntry.creditMinor - ownerEntry.debitMinor;

  if (ownerCreditLines.length <= 1 || totalNetOwners <= 0) {
    return {
      grossMinor: netMinor + totalComm,
      commissionMinor: totalComm,
      netMinor,
    };
  }

  let runningComm = 0;
  let ownerComm = 0;
  ownerCreditLines.forEach((line, idx) => {
    const isLast = idx === ownerCreditLines.length - 1;
    const shareComm = isLast
      ? totalComm - runningComm
      : Math.round((totalComm * line.creditMinor) / totalNetOwners);
    runningComm += shareComm;
    if (line.id === ownerEntry.id) {
      ownerComm = shareComm;
    }
  });

  return {
    grossMinor: netMinor + ownerComm,
    commissionMinor: ownerComm,
    netMinor,
  };
}

function buildStatementComputation(
  orgId: string,
  owner: OwnerProfile,
  periodMonth: string,
  supersedesStatementId?: string,
  version = 1
): Omit<
  OwnerStatement,
  'id' | 'status' | 'snapshotHash' | 'finalizedAt' | 'finalizedBy' | 'voidedAt' | 'voidReason' | 'createdAt' | 'updatedAt'
> {
  const { periodStart, periodEnd } = getMonthBounds(periodMonth);
  const allOrgStatements = ownerStatementRepository.findByOwner(owner.id, orgId);
  const priorFinalOrPaid = allOrgStatements
    .filter((s) => (s.status === 'FINAL' || s.status === 'PAID') && s.periodMonth < periodMonth)
    .sort((a, b) => {
      const cmp = b.periodMonth.localeCompare(a.periodMonth);
      return cmp !== 0 ? cmp : b.version - a.version;
    });

  const prevFinalStmt = priorFinalOrPaid[0] ?? null;
  const openingBalanceMinor = prevFinalStmt ? prevFinalStmt.closingBalanceMinor : 0;

  const capturedPriorEntryIds = new Set<string>();
  for (const stmt of priorFinalOrPaid) {
    for (const line of stmt.lines) {
      for (const entryId of line.ledgerEntryIds) {
        capturedPriorEntryIds.add(entryId);
      }
    }
  }

  const allEntries = ledgerRepository.findAll(orgId);
  const txGroups = new Map<string, LedgerEntry[]>();
  for (const e of allEntries) {
    const list = txGroups.get(e.transactionId) ?? [];
    list.push(e);
    txGroups.set(e.transactionId, list);
  }

  const ownerEntriesUpToPeriodEnd = allEntries
    .filter(
      (e) =>
        e.account === 'OWNER_PAYABLE' &&
        e.ownerId === owner.id &&
        e.date <= periodEnd &&
        !capturedPriorEntryIds.has(e.id)
    )
    .sort((a, b) => {
      const dateCmp = a.date.localeCompare(b.date);
      if (dateCmp !== 0) return dateCmp;
      return a.createdAt.localeCompare(b.createdAt);
    });

  const units = unitRepository.findAll(orgId);
  const unitMap = new Map(units.map((u) => [u.id, u]));
  const buildings = buildingRepository.findAll(orgId);
  const buildingMap = new Map(buildings.map((b) => [b.id, b]));
  const ownerships = ownershipRepository.findAllByOwner(owner.id, true, orgId);
  const leases = leaseRepository.findAll(orgId);
  const tenants = tenantRepository.findAll(orgId);
  const tenantMap = new Map(tenants.map((t) => [t.id, t]));
  const payments = paymentRepository.findAll(orgId);
  const paymentMap = new Map(payments.map((p) => [p.id, p]));
  const invoices = invoiceRepository.findAll(orgId);
  const invoiceMap = new Map(invoices.map((i) => [i.id, i]));
  const vendorJobs = vendorJobRepository.findAll(orgId);
  const jobMap = new Map(vendorJobs.map((j) => [j.id, j]));
  const tickets = maintenanceTicketRepository.findAll(orgId);
  const ticketMap = new Map(tickets.map((t) => [t.id, t]));
  const settlements = depositSettlementRepository.findAll(orgId);
  const settlementMap = new Map(settlements.map((s) => [s.id, s]));

  const lines: StatementLine[] = [];

  for (const entry of ownerEntriesUpToPeriodEnd) {
    const netMinor = entry.creditMinor - entry.debitMinor;
    const isPriorPeriod = Boolean(
      (entry.originalDate && entry.originalDate < periodStart) || entry.date < periodStart
    );

    let unitId: string | undefined;
    let unitNumber: string | undefined;
    let invNumber: string | undefined;

    if (entry.refType === 'PAYMENT' || entry.refType === 'REFUND' || entry.refType === 'CHEQUE_BOUNCE') {
      let payment = paymentMap.get(entry.refId);
      if (!payment && entry.reversalOfEntryId) {
        const orig = allEntries.find((x) => x.id === entry.reversalOfEntryId);
        if (orig) payment = paymentMap.get(orig.refId);
      }
      if (payment) {
        unitId = payment.unitId;
        unitNumber = unitMap.get(payment.unitId)?.unitNumber;
        invNumber = invoiceMap.get(payment.invoiceId)?.number;
      }
    } else if (entry.refType === 'MAINTENANCE_COST') {
      const job = jobMap.get(entry.refId);
      const ticket = job ? ticketMap.get(job.ticketId) : undefined;
      if (ticket?.unitId) {
        unitId = ticket.unitId;
        unitNumber = unitMap.get(ticket.unitId)?.unitNumber;
      }
    } else if (entry.refType === 'DEPOSIT_SETTLEMENT') {
      const settlement = settlementMap.get(entry.refId);
      if (settlement) {
        unitId = settlement.unitId;
        unitNumber = unitMap.get(settlement.unitId)?.unitNumber;
      }
    }

    if (isPriorPeriod) {
      lines.push({
        id: generateId('stl'),
        date: entry.date,
        originalDate: entry.originalDate ?? entry.date,
        type: 'PRIOR_PERIOD_ADJUSTMENT',
        unitId,
        unitNumber,
        description: `Prior-period entry (${entry.originalDate ?? entry.date}): ${entry.memo}`,
        amountMinor: netMinor,
        ledgerEntryIds: [entry.id],
        referenceType: entry.refType,
        referenceId: entry.refId,
      });
      continue;
    }

    if (entry.refType === 'PAYMENT' && !entry.reversalOfEntryId && entry.creditMinor > 0) {
      const txEntries = txGroups.get(entry.transactionId) ?? [entry];
      const split = derivePaymentRentAndCommissionForOwner(txEntries, entry);
      const unitLabel = unitNumber ? `Unit ${unitNumber}` : 'Unit';
      const invLabel = invNumber ? ` (${invNumber})` : '';

      lines.push({
        id: generateId('stl'),
        date: entry.date,
        type: 'RENT_GROSS',
        unitId,
        unitNumber,
        description: `Gross rent share — ${unitLabel}${invLabel}`,
        amountMinor: split.grossMinor,
        ledgerEntryIds: [entry.id],
        referenceType: entry.refType,
        referenceId: entry.refId,
      });

      if (split.commissionMinor !== 0) {
        lines.push({
          id: generateId('stl'),
          date: entry.date,
          type: 'COMMISSION',
          unitId,
          unitNumber,
          description: `Agency management commission — ${unitLabel}${invLabel}`,
          amountMinor: -split.commissionMinor,
          ledgerEntryIds: [entry.id],
          referenceType: entry.refType,
          referenceId: entry.refId,
        });
      }
      continue;
    }

    if (entry.refType === 'MAINTENANCE_COST' && !entry.reversalOfEntryId) {
      lines.push({
        id: generateId('stl'),
        date: entry.date,
        type: 'MAINTENANCE_RECHARGE',
        unitId,
        unitNumber,
        description: entry.memo,
        amountMinor: netMinor, // negative debit
        ledgerEntryIds: [entry.id],
        referenceType: entry.refType,
        referenceId: entry.refId,
      });
      continue;
    }

    if (entry.refType === 'DEPOSIT_SETTLEMENT') {
      lines.push({
        id: generateId('stl'),
        date: entry.date,
        type: 'DEPOSIT_DEDUCTION',
        unitId,
        unitNumber,
        description: entry.memo,
        amountMinor: netMinor, // positive credit, no commission
        ledgerEntryIds: [entry.id],
        referenceType: entry.refType,
        referenceId: entry.refId,
      });
      continue;
    }

    if (entry.refType === 'OWNER_ADJUSTMENT') {
      lines.push({
        id: generateId('stl'),
        date: entry.date,
        type: 'ADJUSTMENT',
        unitId,
        unitNumber,
        description: entry.memo,
        amountMinor: netMinor,
        ledgerEntryIds: [entry.id],
        referenceType: entry.refType,
        referenceId: entry.refId,
      });
      continue;
    }

    if (entry.refType === 'OWNER_PAYOUT' && !entry.reversalOfEntryId) {
      lines.push({
        id: generateId('stl'),
        date: entry.date,
        type: 'PAYOUT',
        unitId,
        unitNumber,
        description: entry.memo,
        amountMinor: netMinor, // negative debit
        ledgerEntryIds: [entry.id],
        referenceType: entry.refType,
        referenceId: entry.refId,
      });
      continue;
    }

    // Reversals (REFUND, CHEQUE_BOUNCE, reversed MAINTENANCE_COST, reversed OWNER_PAYOUT)
    lines.push({
      id: generateId('stl'),
      date: entry.date,
      type: 'REFUND_OR_REVERSAL',
      unitId,
      unitNumber,
      description: entry.memo,
      amountMinor: netMinor,
      ledgerEntryIds: [entry.id],
      referenceType: entry.refType,
      referenceId: entry.refId,
    });
  }

  // Compute summary totals strictly from lines
  let grossRentMinor = 0;
  let commissionMinor = 0;
  let maintenanceChargesMinor = 0;
  let depositDeductionsMinor = 0;
  let reversalsMinor = 0;
  let adjustmentsMinor = 0;
  let payoutsMinor = 0;

  for (const line of lines) {
    switch (line.type) {
      case 'RENT_GROSS':
        grossRentMinor += line.amountMinor;
        break;
      case 'COMMISSION':
        commissionMinor += line.amountMinor;
        break;
      case 'MAINTENANCE_RECHARGE':
        maintenanceChargesMinor += line.amountMinor;
        break;
      case 'DEPOSIT_DEDUCTION':
        depositDeductionsMinor += line.amountMinor;
        break;
      case 'REFUND_OR_REVERSAL':
        reversalsMinor += line.amountMinor;
        break;
      case 'ADJUSTMENT':
      case 'PRIOR_PERIOD_ADJUSTMENT':
        adjustmentsMinor += line.amountMinor;
        break;
      case 'PAYOUT':
        payoutsMinor += line.amountMinor;
        break;
    }
  }

  const netPeriodActivityMinor =
    grossRentMinor +
    commissionMinor +
    maintenanceChargesMinor +
    depositDeductionsMinor +
    reversalsMinor +
    adjustmentsMinor +
    payoutsMinor;

  const closingBalanceMinor = openingBalanceMinor + netPeriodActivityMinor;
  const ledgerBalanceAtPeriodEndMinor = ledgerService.getOwnerPayableBalanceMinor(
    orgId,
    owner.id,
    periodEnd
  );
  const ledgerReconciled = closingBalanceMinor === ledgerBalanceAtPeriodEndMinor;

  // Per-unit summary across owned units + any unit touched by lines
  const relevantUnitIds = new Set<string>();
  for (const own of ownerships) {
    if (!own.endDate || own.endDate >= periodStart) {
      relevantUnitIds.add(own.unitId);
    }
  }
  for (const l of lines) {
    if (l.unitId) relevantUnitIds.add(l.unitId);
  }

  const perUnitSummary: StatementPerUnitSummary[] = Array.from(relevantUnitIds)
    .map((uId) => {
      const unit = unitMap.get(uId);
      const building = unit ? buildingMap.get(unit.buildingId) : undefined;
      const own =
        ownerships.find((o) => o.unitId === uId && !o.endDate) ??
        ownerships.find((o) => o.unitId === uId);

      // Compute occupancy days and masked tenant name from leases overlapping [periodStart, periodEnd]
      const unitLeases = leases.filter(
        (l) =>
          l.unitId === uId &&
          (l.status === 'ACTIVE' ||
            l.status === 'EXPIRING' ||
            l.status === 'EXPIRED' ||
            l.status === 'TERMINATED')
      );

      let occupancyDays = 0;
      let tenantNameMasked = 'Vacant';
      const maxDaysInMonth = daysBetweenInclusive(periodStart, periodEnd);

      for (const l of unitLeases) {
        const effStart = l.startDate > periodStart ? l.startDate : periodStart;
        const leaseEnd = l.terminationDate ?? l.endDate;
        const effEnd = leaseEnd < periodEnd ? leaseEnd : periodEnd;
        const overlap = daysBetweenInclusive(effStart, effEnd);
        if (overlap > 0) {
          occupancyDays = Math.min(maxDaysInMonth, occupancyDays + overlap);
          const tenant = tenantMap.get(l.tenantId);
          if (tenant) {
            tenantNameMasked = maskTenantName(tenant.fullName);
          }
        }
      }

      const unitLines = lines.filter((l) => l.unitId === uId);
      const unitGross = unitLines
        .filter((l) => l.type === 'RENT_GROSS')
        .reduce((s, l) => s + l.amountMinor, 0);
      const unitComm = Math.abs(
        unitLines
          .filter((l) => l.type === 'COMMISSION')
          .reduce((s, l) => s + l.amountMinor, 0)
      );
      const unitMaint = Math.abs(
        unitLines
          .filter((l) => l.type === 'MAINTENANCE_RECHARGE')
          .reduce((s, l) => s + l.amountMinor, 0)
      );
      const unitOther = unitLines
        .filter(
          (l) =>
            l.type !== 'RENT_GROSS' &&
            l.type !== 'COMMISSION' &&
            l.type !== 'MAINTENANCE_RECHARGE' &&
            l.type !== 'PAYOUT'
        )
        .reduce((s, l) => s + l.amountMinor, 0);

      return {
        unitId: uId,
        unitNumber: unit?.unitNumber ?? uId,
        buildingName: building?.name ?? 'Building',
        sharePercent: own?.sharePercent ?? 0,
        occupancyDays,
        tenantNameMasked,
        grossRentMinor: unitGross,
        commissionMinor: unitComm,
        maintenanceMinor: unitMaint,
        netMinor: unitGross - unitComm - unitMaint + unitOther,
      };
    })
    .sort((a, b) => a.unitNumber.localeCompare(b.unitNumber));

  return {
    organizationId: orgId,
    ownerId: owner.id,
    periodMonth,
    version,
    supersedesStatementId,
    openingBalanceMinor,
    grossRentMinor,
    commissionMinor,
    maintenanceChargesMinor,
    depositDeductionsMinor,
    reversalsMinor,
    adjustmentsMinor,
    payoutsMinor,
    closingBalanceMinor,
    perUnitSummary,
    lines,
    ledgerReconciled,
    ledgerBalanceAtPeriodEndMinor,
    narrative: '', // Reserved for Step 6 AI monthly narrative
  };
}

export const statementService = {
  listStatements(actor: User, filter: StatementListFilter = {}): EnrichedStatementRow[] {
    if (actor.role === 'OWNER') {
      const owner = ownerRepository.findByUserId(actor.id, actor.organizationId);
      if (!owner) return [];
      const rows = ownerStatementRepository
        .findByOwner(owner.id, actor.organizationId)
        .filter((s) => s.status === 'FINAL' || s.status === 'PAID');
      return rows.map((statement) => {
        const { periodEnd } = getMonthBounds(statement.periodMonth);
        const liveBal = ledgerService.getOwnerPayableBalanceMinor(
          actor.organizationId,
          owner.id,
          periodEnd
        );
        return {
          statement,
          owner,
          liveLedgerBalanceAtPeriodEndMinor: liveBal,
          liveReconciled:
            statement.closingBalanceMinor === liveBal && statement.ledgerReconciled,
        };
      });
    }

    assertCan(actor, 'view', 'statement');
    const all = ownerStatementRepository.findAll(actor.organizationId);
    const owners = ownerRepository.findAll(actor.organizationId);
    const ownerMap = new Map(owners.map((o) => [o.id, o]));

    return all
      .filter((s) => {
        if (filter.periodMonth && filter.periodMonth !== 'ALL' && s.periodMonth !== filter.periodMonth) {
          return false;
        }
        if (filter.ownerId && filter.ownerId !== 'ALL' && s.ownerId !== filter.ownerId) {
          return false;
        }
        if (filter.status && filter.status !== 'ALL' && s.status !== filter.status) {
          return false;
        }
        return true;
      })
      .map((statement) => {
        const { periodEnd } = getMonthBounds(statement.periodMonth);
        const liveBal = ledgerService.getOwnerPayableBalanceMinor(
          actor.organizationId,
          statement.ownerId,
          periodEnd
        );
        return {
          statement,
          owner: ownerMap.get(statement.ownerId) ?? null,
          liveLedgerBalanceAtPeriodEndMinor: liveBal,
          liveReconciled:
            statement.closingBalanceMinor === liveBal && statement.ledgerReconciled,
        };
      });
  },

  getStatementDetail(actor: User, statementId: string): StatementDetailBundle {
    const statement = ownerStatementRepository.findById(statementId, actor.organizationId);
    if (!statement) {
      throw new TenantIsolationError('Statement not found in active organization.');
    }

    if (actor.role === 'OWNER') {
      const ownerProfile = ownerRepository.findByUserId(actor.id, actor.organizationId);
      if (!ownerProfile || ownerProfile.id !== statement.ownerId) {
        throw new AuthorizationError('You do not have access to this statement.');
      }
      if (statement.status === 'DRAFT') {
        throw new AuthorizationError('Draft statements are not visible until finalized.');
      }
    } else {
      assertCan(actor, 'view', 'statement');
    }

    const owner = ownerRepository.findById(statement.ownerId, actor.organizationId);
    if (!owner) {
      throw new TenantIsolationError('Owner profile not found.');
    }
    const organization = organizationRepository.findById(actor.organizationId);
    if (!organization) {
      throw new TenantIsolationError('Organization not found.');
    }

    const { periodEnd } = getMonthBounds(statement.periodMonth);
    const liveBal = ledgerService.getOwnerPayableBalanceMinor(
      actor.organizationId,
      owner.id,
      periodEnd
    );
    const adjustments = ownerAdjustmentRepository
      .findByOwner(owner.id, actor.organizationId)
      .filter((a) => a.date.slice(0, 7) === statement.periodMonth);

    return {
      statement,
      owner,
      organization,
      adjustments,
      liveLedgerBalanceAtPeriodEndMinor: liveBal,
      liveReconciled: statement.closingBalanceMinor === liveBal && statement.ledgerReconciled,
      reconciliationDiffMinor: statement.closingBalanceMinor - liveBal,
    };
  },

  getLineLedgerEntries(actor: User, statementId: string, lineId: string): LedgerEntry[] {
    const detail = this.getStatementDetail(actor, statementId);
    const line = detail.statement.lines.find((l) => l.id === lineId);
    if (!line) {
      throw new ValidationError('Statement line not found.');
    }
    const idSet = new Set(line.ledgerEntryIds);
    return ledgerRepository
      .findAll(actor.organizationId)
      .filter((e) => idSet.has(e.id));
  },

  generateDraftStatement(
    actor: User,
    ownerId: string,
    periodMonth: string
  ): OwnerStatement {
    assertCan(actor, 'create', 'statement');
    return this.generateDraftForOwnerInOrg(actor.organizationId, actor.id, ownerId, periodMonth);
  },

  generateDraftForOwnerInOrg(
    organizationId: string,
    actorId: string,
    ownerId: string,
    periodMonth: string
  ): OwnerStatement {
    const owner = ownerRepository.findById(ownerId, organizationId);
    if (!owner) {
      throw new TenantIsolationError('Owner profile not found.');
    }

    accountingPeriodService.ensurePeriod(organizationId, periodMonth);
    const period = accountingPeriodRepository.findByMonth(periodMonth, organizationId);
    if (period?.status === 'CLOSED') {
      throw new ValidationError(`Cannot generate statement: period ${periodMonth} is CLOSED.`);
    }

    const existingForMonth = ownerStatementRepository
      .findByOwner(ownerId, organizationId)
      .filter((s) => s.periodMonth === periodMonth);

    const activeFinal = existingForMonth.find(
      (s) => s.status === 'FINAL' || s.status === 'PAID'
    );
    if (activeFinal) {
      throw new ValidationError(
        `Owner already has a ${activeFinal.status} statement (v${activeFinal.version}) for ${periodMonth}. Void it before regenerating.`
      );
    }

    const existingDraft = existingForMonth.find((s) => s.status === 'DRAFT');
    const lastVoid = existingForMonth
      .filter((s) => s.status === 'VOID')
      .sort((a, b) => b.version - a.version)[0];
    const maxVersion = existingForMonth.reduce((m, s) => Math.max(m, s.version), 0);

    const computed = buildStatementComputation(
      organizationId,
      owner,
      periodMonth,
      existingDraft ? existingDraft.supersedesStatementId : lastVoid?.id,
      existingDraft ? existingDraft.version : maxVersion + 1
    );

    if (!computed.ledgerReconciled) {
      throw new ValidationError(
        `Ledger reconciliation failed for ${owner.fullName} (${periodMonth}): closing (${computed.closingBalanceMinor}) != ledger (${computed.ledgerBalanceAtPeriodEndMinor}).`
      );
    }

    const now = new Date().toISOString();
    let statement: OwnerStatement;

    if (existingDraft) {
      statement = ownerStatementRepository.update(
        existingDraft.id,
        {
          ...computed,
          narrative: existingDraft.narrative,
          narrativeGeneratedBy: existingDraft.narrativeGeneratedBy,
          narrativeUpdatedAt: existingDraft.narrativeUpdatedAt,
          updatedAt: now,
        },
        organizationId
      );
    } else {
      statement = ownerStatementRepository.create(
        {
          id: generateId('stm'),
          ...computed,
          status: 'DRAFT',
          createdAt: now,
          updatedAt: now,
        },
        organizationId
      );

      auditService.record({
        organizationId,
        actorId,
        action: 'CREATE',
        entity: 'OWNER_STATEMENT',
        entityId: statement.id,
        before: null,
        after: {
          ownerId: owner.id,
          periodMonth,
          version: statement.version,
          closingBalanceMinor: statement.closingBalanceMinor,
        },
      });

      eventBus.emit('statement.generated', {
        organizationId,
        entityId: statement.id,
        actorId,
        data: {
          ownerId: owner.id,
          periodMonth,
          version: statement.version,
          closingBalanceMinor: statement.closingBalanceMinor,
        },
      });
    }

    return statement;
  },

  generateStatementsForMonth(actor: User, periodMonth: string): OwnerStatement[] {
    assertCan(actor, 'create', 'statement');
    const owners = ownerRepository
      .findAll(actor.organizationId)
      .filter((o) => o.status === 'ACTIVE');

    const createdOrUpdated: OwnerStatement[] = [];
    for (const owner of owners) {
      const existingFinal = ownerStatementRepository
        .findByOwner(owner.id, actor.organizationId)
        .find(
          (s) =>
            s.periodMonth === periodMonth && (s.status === 'FINAL' || s.status === 'PAID')
        );
      if (existingFinal) continue;
      createdOrUpdated.push(
        this.generateDraftForOwnerInOrg(actor.organizationId, actor.id, owner.id, periodMonth)
      );
    }
    return createdOrUpdated;
  },

  finalizeStatement(actor: User, statementId: string): OwnerStatement {
    assertCan(actor, 'update', 'statement');
    const statement = ownerStatementRepository.findById(statementId, actor.organizationId);
    if (!statement) {
      throw new TenantIsolationError('Statement not found.');
    }
    if (statement.status !== 'DRAFT') {
      throw new ValidationError('Only DRAFT statements can be finalized.');
    }

    // Re-run computation immediately before locking snapshot to ensure fresh ledger match
    const owner = ownerRepository.findById(statement.ownerId, actor.organizationId);
    if (!owner) {
      throw new TenantIsolationError('Owner profile not found.');
    }

    const { periodEnd } = getMonthBounds(statement.periodMonth);
    const liveLedger = ledgerService.getOwnerPayableBalanceMinor(
      actor.organizationId,
      owner.id,
      periodEnd
    );
    if (statement.closingBalanceMinor !== liveLedger) {
      throw new ValidationError(
        `Statement closing balance (${statement.closingBalanceMinor}) disagrees with current ledger (${liveLedger}). Regenerate the draft before finalizing.`
      );
    }

    const now = new Date().toISOString();
    const candidate: OwnerStatement = {
      ...statement,
      status: 'FINAL',
      ledgerReconciled: true,
      ledgerBalanceAtPeriodEndMinor: liveLedger,
      finalizedAt: now,
      finalizedBy: actor.id,
      updatedAt: now,
    };
    const snapshotHash = computeStatementSnapshotHash(candidate);

    const finalized = ownerStatementRepository.update(
      statement.id,
      {
        status: 'FINAL',
        ledgerReconciled: true,
        ledgerBalanceAtPeriodEndMinor: liveLedger,
        snapshotHash,
        finalizedAt: now,
        finalizedBy: actor.id,
        updatedAt: now,
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'FINALIZE',
      entity: 'OWNER_STATEMENT',
      entityId: finalized.id,
      before: { status: 'DRAFT' },
      after: {
        status: 'FINAL',
        snapshotHash,
        closingBalanceMinor: finalized.closingBalanceMinor,
      },
    });

    eventBus.emit('statement.finalized', {
      organizationId: actor.organizationId,
      entityId: finalized.id,
      actorId: actor.id,
      data: {
        ownerId: owner.id,
        periodMonth: finalized.periodMonth,
        closingBalanceMinor: finalized.closingBalanceMinor,
        snapshotHash,
      },
    });

    if (owner.userId) {
      notificationService.notifyUsers({
        organizationId: actor.organizationId,
        actorId: actor.id,
        userIds: [owner.userId],
        title: `Owner statement ready for ${finalized.periodMonth}`,
        body: `Your monthly owner statement (${finalized.periodMonth}, v${finalized.version}) has been finalized and is ready in your portal.`,
        link: `/statements/${finalized.id}`,
        dedupeKey: `stmt_final_${finalized.id}`,
      });
    }

    return finalized;
  },

  voidAndRegenerateStatement(
    actor: User,
    statementId: string,
    reason: string
  ): { voided: OwnerStatement; regenerated: OwnerStatement } {
    assertCan(actor, 'update', 'statement');
    const cleanReason = reason.trim();
    if (!cleanReason) {
      throw new ValidationError('A void reason is required.');
    }

    const statement = ownerStatementRepository.findById(statementId, actor.organizationId);
    if (!statement) {
      throw new TenantIsolationError('Statement not found.');
    }
    if (statement.status === 'VOID') {
      throw new ValidationError('Statement is already VOID.');
    }
    if (statement.status === 'PAID') {
      throw new ValidationError('Cannot void a PAID statement. Reverse the payout first.');
    }

    const period = accountingPeriodRepository.findByMonth(
      statement.periodMonth,
      actor.organizationId
    );
    if (period?.status === 'CLOSED') {
      throw new ValidationError(
        `Cannot void a statement in CLOSED period ${statement.periodMonth}. Reopen the period first.`
      );
    }

    return runAtomically(() => {
      const now = new Date().toISOString();
      const voided = ownerStatementRepository.update(
        statement.id,
        {
          status: 'VOID',
          voidedAt: now,
          voidReason: cleanReason,
          updatedAt: now,
        },
        actor.organizationId
      );

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'VOID',
        entity: 'OWNER_STATEMENT',
        entityId: voided.id,
        before: { status: statement.status },
        after: { status: 'VOID', voidReason: cleanReason },
      });

      eventBus.emit('statement.voided', {
        organizationId: actor.organizationId,
        entityId: voided.id,
        actorId: actor.id,
        data: { ownerId: voided.ownerId, periodMonth: voided.periodMonth, reason: cleanReason },
      });

      const regenerated = this.generateDraftForOwnerInOrg(
        actor.organizationId,
        actor.id,
        voided.ownerId,
        voided.periodMonth
      );

      return { voided, regenerated };
    });
  },

  recordAdjustment(
    actor: User,
    input: {
      ownerId: string;
      unitId?: string;
      date?: string;
      type: OwnerAdjustmentType;
      amountMinor: number;
      reason: string;
      reference?: string;
    }
  ): { adjustment: OwnerAdjustment; ledgerEntries: LedgerEntry[]; rerouted: boolean } {
    assertCan(actor, 'update', 'statement');
    const owner = ownerRepository.findById(input.ownerId, actor.organizationId);
    if (!owner) {
      throw new TenantIsolationError('Owner profile not found.');
    }
    if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw new ValidationError('Adjustment amount must be a positive integer minor unit.');
    }
    const cleanReason = input.reason.trim();
    if (!cleanReason) {
      throw new ValidationError('Adjustment reason is required.');
    }
    if (input.type === 'CHARGE_OWNER' && actor.role !== 'AGENCY_ADMIN' && actor.role !== 'SUPER_ADMIN') {
      throw new AuthorizationError('Only Agency Admins can charge an owner adjustment.');
    }

    const requestedDate = input.date || todayIsoDate();
    const reference =
      input.reference?.trim() || `ADJ-${requestedDate.replace(/-/g, '')}-${Math.floor(100 + Math.random() * 900)}`;

    return runAtomically(() => {
      const adjId = generateId('oad');
      const ledgerEntries = ledgerService.postOwnerAdjustment({
        organizationId: actor.organizationId,
        adjustmentId: adjId,
        ownerId: owner.id,
        type: input.type,
        amountMinor: input.amountMinor,
        date: requestedDate,
        reason: cleanReason,
        reference,
      });

      const postedDate = ledgerEntries[0]?.date ?? requestedDate;
      const originalDate = ledgerEntries[0]?.originalDate;

      const adjustment = ownerAdjustmentRepository.create(
        {
          id: adjId,
          organizationId: actor.organizationId,
          ownerId: owner.id,
          unitId: input.unitId,
          date: postedDate,
          originalDate,
          type: input.type,
          amountMinor: input.amountMinor,
          reason: cleanReason,
          reference,
          createdBy: actor.id,
          createdAt: new Date().toISOString(),
          ledgerTransactionId: ledgerEntries[0]?.transactionId ?? '',
        },
        actor.organizationId
      );

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'ADJUST',
        entity: 'OWNER_ADJUSTMENT',
        entityId: adjustment.id,
        before: null,
        after: {
          ownerId: owner.id,
          type: adjustment.type,
          amountMinor: adjustment.amountMinor,
          date: adjustment.date,
          originalDate: adjustment.originalDate ?? null,
          reason: cleanReason,
        },
      });

      eventBus.emit('owner.adjustment_recorded', {
        organizationId: actor.organizationId,
        entityId: adjustment.id,
        actorId: actor.id,
        data: {
          ownerId: owner.id,
          type: adjustment.type,
          amountMinor: adjustment.amountMinor,
          date: adjustment.date,
        },
      });

      return {
        adjustment,
        ledgerEntries,
        rerouted: ledgerService.wasRerouted(ledgerEntries),
      };
    });
  },

  exportStatementCsv(actor: User, statementId: string): string {
    const detail = this.getStatementDetail(actor, statementId);
    const currency: CurrencyCode = detail.organization.currency;
    const dec = minorDecimals(currency);
    const headers = [
      'Date',
      'Original Date',
      'Line Type',
      'Unit',
      'Description',
      'Reference Type',
      'Reference ID',
      `Amount (${currency})`,
      'Ledger Entry IDs',
    ];

    const rows: Array<Array<string | number>> = detail.statement.lines.map((l) => [
      l.date,
      l.originalDate ?? '',
      l.type,
      l.unitNumber ?? '',
      l.description,
      l.referenceType,
      l.referenceId,
      formatCsvDecimal(l.amountMinor, dec),
      l.ledgerEntryIds.join(';'),
    ]);

    rows.push([
      detail.statement.periodMonth,
      '',
      'OPENING_BALANCE',
      '',
      'Opening Balance',
      '',
      '',
      formatCsvDecimal(detail.statement.openingBalanceMinor, dec),
      '',
    ]);
    rows.push([
      detail.statement.periodMonth,
      '',
      'CLOSING_BALANCE',
      '',
      'Closing Balance',
      '',
      '',
      formatCsvDecimal(detail.statement.closingBalanceMinor, dec),
      '',
    ]);

    return buildCsv(headers, rows);
  },
};
