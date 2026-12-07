/**
 * Financial Integrity & Reconciliation Service (10 automated checks).
 * Verifies Trial Balance, AR, Deposits Held, Vendor Payable, Owner Payable,
 * Cash reconciliation, Statement snapshot hashes, Overpayments, 100% Ownership,
 * and per-transaction double-entry balance.
 */
import type {
  IntegrityCheckItem,
  IntegrityCheckRun,
  Organization,
  User,
} from '@/src/domain/types';
import { AuthorizationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import { formatMoney } from '@/src/lib/money';
import { computeStatementSnapshotHash } from '@/src/lib/snapshotHash';
import {
  chequeRepository,
  depositSettlementRepository,
  integrityCheckRepository,
  invoiceRepository,
  leaseRepository,
  ledgerRepository,
  organizationRepository,
  ownerAdjustmentRepository,
  ownerRepository,
  ownershipRepository,
  ownerStatementRepository,
  paymentRepository,
  payoutRepository,
  userRepository,
  vendorJobRepository,
} from '@/src/repositories';
import {
  readSimulatedCorruption,
  writeSimulatedCorruption,
} from '@/src/repositories/storageEngine';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { ledgerService } from './ledgerService';
import { notificationService } from './notificationService';
import { assertCan } from './permissionService';

function getAgencyAdminIds(orgId: string): string[] {
  return userRepository
    .findAll(orgId)
    .filter((u) => u.status === 'ACTIVE' && u.role === 'AGENCY_ADMIN')
    .map((u) => u.id);
}

export function evaluateIntegrityChecksForOrg(org: Organization): {
  checks: IntegrityCheckItem[];
  overallStatus: 'PASS' | 'FAIL';
  passedCount: number;
  failedCount: number;
  simulatedCorruptionActive: boolean;
} {
  const orgId = org.id;
  const currency = org.currency;
  const simulatedCorruption = readSimulatedCorruption();

  const entries = ledgerRepository.findAll(orgId);
  const invoices = invoiceRepository.findAll(orgId);
  const payments = paymentRepository.findAll(orgId);
  const cheques = chequeRepository.findAll(orgId);
  const vendorJobs = vendorJobRepository.findAll(orgId);
  const owners = ownerRepository.findAll(orgId);
  const ownerships = ownershipRepository.findAll(orgId);
  const leases = leaseRepository.findAll(orgId);
  const statements = ownerStatementRepository.findAll(orgId);
  const adjustments = ownerAdjustmentRepository.findAll(orgId);
  const payouts = payoutRepository.findAll(orgId);
  const settlements = depositSettlementRepository.findAll(orgId);

  const checks: IntegrityCheckItem[] = [];

  // 1. Trial Balance Debits === Credits
  const totalDebits = entries.reduce((s, e) => s + e.debitMinor, 0) + (simulatedCorruption ? 5000 : 0);
  const totalCredits = entries.reduce((s, e) => s + e.creditMinor, 0);
  checks.push({
    checkNumber: 1,
    code: 'TRIAL_BALANCE',
    name: 'Trial balance debits equal credits',
    status: totalDebits === totalCredits ? 'PASS' : 'FAIL',
    expected: formatMoney(totalCredits, currency),
    actual: formatMoney(totalDebits, currency),
    detail:
      totalDebits === totalCredits
        ? `All ${entries.length} ledger postings balance across accounts.`
        : simulatedCorruption
        ? 'Demo simulated corruption injected a synthetic debit/credit mismatch.'
        : `Trial balance discrepancy of ${formatMoney(Math.abs(totalDebits - totalCredits), currency)}.`,
    offendingIds: [],
    drilldownLink: '/accounting/ledger',
  });

  // 2. Unpaid non-void non-draft invoice balances === ACCOUNTS_RECEIVABLE
  const activeInvoices = invoices.filter((i) => i.status !== 'VOID' && i.status !== 'DRAFT');
  const expectedAr = activeInvoices.reduce((s, i) => s + i.balanceMinor, 0);
  const arAccount = ledgerService.getAccountBalanceSummary(orgId, 'ACCOUNTS_RECEIVABLE');
  const actualAr = arAccount.debitMinusCreditMinor;
  checks.push({
    checkNumber: 2,
    code: 'AR_RECONCILIATION',
    name: 'Open invoice balances reconcile to Accounts Receivable',
    status: expectedAr === actualAr ? 'PASS' : 'FAIL',
    expected: formatMoney(expectedAr, currency),
    actual: formatMoney(actualAr, currency),
    detail:
      expectedAr === actualAr
        ? `Sum of ${activeInvoices.length} non-void invoices equals AR ledger balance.`
        : `AR subledger (${formatMoney(expectedAr, currency)}) differs from ledger AR (${formatMoney(actualAr, currency)}).`,
    offendingIds: expectedAr === actualAr ? [] : activeInvoices.filter((i) => i.balanceMinor > 0).map((i) => i.id).slice(0, 10),
    drilldownLink: '/billing/invoices',
  });

  // 3. Deposits liability - completed settlements === DEPOSITS_HELD
  const depositInvoices = activeInvoices.filter((i) => i.type === 'DEPOSIT');
  const completedSettlements = settlements.filter((s) => s.status === 'COMPLETED');
  const expectedDepositsHeld =
    depositInvoices.reduce((s, i) => s + i.amountMinor, 0) -
    completedSettlements.reduce((s, st) => s + st.depositHeldMinor, 0);
  const actualDepositsHeld = ledgerService.getAccountBalanceSummary(
    orgId,
    'DEPOSITS_HELD'
  ).creditMinusDebitMinor;
  const paidDepositsCash =
    depositInvoices.reduce((s, i) => s + i.paidMinor, 0) -
    completedSettlements.reduce((s, st) => s + st.depositHeldMinor, 0);
  checks.push({
    checkNumber: 3,
    code: 'DEPOSITS_HELD_RECONCILIATION',
    name: 'Security deposits minus completed settlements match Deposits Held',
    status: expectedDepositsHeld === actualDepositsHeld ? 'PASS' : 'FAIL',
    expected: formatMoney(expectedDepositsHeld, currency),
    actual: formatMoney(actualDepositsHeld, currency),
    detail:
      expectedDepositsHeld === actualDepositsHeld
        ? `Deposits Held matches liability (${depositInvoices.length} deposit invoices, ${completedSettlements.length} settled; cash-backed: ${formatMoney(paidDepositsCash, currency)}).`
        : `Deposit liability mismatch between deposit invoices/settlements and DEPOSITS_HELD.`,
    offendingIds:
      expectedDepositsHeld === actualDepositsHeld
        ? []
        : completedSettlements.map((s) => s.id),
    drilldownLink: '/reports/deposits_held',
  });

  // 4. Unpaid completed vendor jobs === VENDOR_PAYABLE
  const unpaidDoneJobs = vendorJobs.filter(
    (j) => j.status === 'DONE' && (j.finalCostMinor ?? 0) > 0 && !j.vendorPaidAt
  );
  const expectedVendorPayable = unpaidDoneJobs.reduce(
    (s, j) => s + (j.finalCostMinor ?? 0),
    0
  );
  const actualVendorPayable = ledgerService.getAccountBalanceSummary(
    orgId,
    'VENDOR_PAYABLE'
  ).creditMinusDebitMinor;
  checks.push({
    checkNumber: 4,
    code: 'VENDOR_PAYABLE_RECONCILIATION',
    name: 'Unpaid completed vendor jobs reconcile to Vendor Payable',
    status: expectedVendorPayable === actualVendorPayable ? 'PASS' : 'FAIL',
    expected: formatMoney(expectedVendorPayable, currency),
    actual: formatMoney(actualVendorPayable, currency),
    detail:
      expectedVendorPayable === actualVendorPayable
        ? `${unpaidDoneJobs.length} unpaid completed job(s) match VENDOR_PAYABLE.`
        : `Unpaid completed jobs (${formatMoney(expectedVendorPayable, currency)}) disagree with VENDOR_PAYABLE (${formatMoney(actualVendorPayable, currency)}).`,
    offendingIds:
      expectedVendorPayable === actualVendorPayable
        ? []
        : unpaidDoneJobs.map((j) => j.id),
    drilldownLink: '/maintenance',
  });

  // 5. Last FINAL/PAID statement closing + subsequent owner ledger net === OWNER_PAYABLE per owner
  const ownerPayableOffenders: string[] = [];
  let expectedTotalOwnerPayable = 0;
  let actualTotalOwnerPayable = 0;

  const finalOrPaidStatements = statements.filter(
    (s) => s.status === 'FINAL' || s.status === 'PAID'
  );

  for (const owner of owners) {
    const ownerLedgerBalance = ledgerService.getOwnerPayableBalanceMinor(orgId, owner.id);
    const ownerFinals = finalOrPaidStatements
      .filter((s) => s.ownerId === owner.id)
      .sort((a, b) => {
        const cmp = b.periodMonth.localeCompare(a.periodMonth);
        return cmp !== 0 ? cmp : b.version - a.version;
      });
    const latestFinal = ownerFinals[0] ?? null;

    const includedEntryIds = new Set<string>();
    for (const stmt of ownerFinals) {
      for (const line of stmt.lines) {
        for (const entryId of line.ledgerEntryIds) {
          includedEntryIds.add(entryId);
        }
      }
    }

    const subsequentNet = entries
      .filter(
        (e) =>
          e.account === 'OWNER_PAYABLE' &&
          e.ownerId === owner.id &&
          !includedEntryIds.has(e.id)
      )
      .reduce((s, e) => s + (e.creditMinor - e.debitMinor), 0);

    const expectedOwnerBalance =
      (latestFinal ? latestFinal.closingBalanceMinor : 0) + subsequentNet;
    expectedTotalOwnerPayable += expectedOwnerBalance;
    actualTotalOwnerPayable += ownerLedgerBalance;

    if (expectedOwnerBalance !== ownerLedgerBalance) {
      ownerPayableOffenders.push(owner.id);
    }
  }

  // Also capture any unassigned-owner entries in OWNER_PAYABLE
  const unassignedOwnerBalance = entries
    .filter((e) => e.account === 'OWNER_PAYABLE' && !e.ownerId)
    .reduce((s, e) => s + (e.creditMinor - e.debitMinor), 0);
  expectedTotalOwnerPayable += unassignedOwnerBalance;
  actualTotalOwnerPayable += unassignedOwnerBalance;

  if (simulatedCorruption) {
    actualTotalOwnerPayable += 5000;
    if (owners[0] && !ownerPayableOffenders.includes(owners[0].id)) {
      ownerPayableOffenders.push(owners[0].id);
    }
  }

  checks.push({
    checkNumber: 5,
    code: 'OWNER_PAYABLE_RECONCILIATION',
    name: 'Final statements + subsequent activity match Owner Payable per owner',
    status: ownerPayableOffenders.length === 0 ? 'PASS' : 'FAIL',
    expected: formatMoney(expectedTotalOwnerPayable, currency),
    actual: formatMoney(actualTotalOwnerPayable, currency),
    detail:
      ownerPayableOffenders.length === 0
        ? `Verified across all ${owners.length} owner profile(s).`
        : `${ownerPayableOffenders.length} owner(s) show statement-to-ledger mismatch.`,
    offendingIds: ownerPayableOffenders,
    drilldownLink: '/statements',
  });

  // 6. Operational Cash Movements === CASH Ledger Account
  const bouncedPaymentIds = new Set(
    cheques.filter((c) => c.status === 'BOUNCED').map((c) => c.paymentId)
  );
  const netCollectedFromPayments = payments.reduce((sum, p) => {
    if (
      p.status !== 'SUCCEEDED' &&
      p.status !== 'PARTIALLY_REFUNDED' &&
      p.status !== 'REFUNDED' &&
      !bouncedPaymentIds.has(p.id)
    ) {
      return sum;
    }
    const bouncedDeduction = bouncedPaymentIds.has(p.id) ? p.amountMinor : 0;
    return sum + (p.amountMinor - p.refundedMinor - bouncedDeduction);
  }, 0);

  const ownerContributions = adjustments
    .filter((a) => a.type === 'OWNER_CONTRIBUTION')
    .reduce((s, a) => s + a.amountMinor, 0);
  const vendorCashPaid = vendorJobs
    .filter((j) => Boolean(j.vendorPaidAt) && (j.finalCostMinor ?? 0) > 0)
    .reduce((s, j) => s + (j.finalCostMinor ?? 0), 0);
  const ownerPayoutsNet = payouts
    .filter((p) => p.status === 'PAID')
    .reduce((s, p) => s + p.amountMinor, 0);
  const depositRefundsPaid = completedSettlements.reduce((s, st) => s + st.refundMinor, 0);

  const expectedCash =
    netCollectedFromPayments +
    ownerContributions -
    vendorCashPaid -
    ownerPayoutsNet -
    depositRefundsPaid;
  const actualCash = ledgerService.getAccountBalanceSummary(orgId, 'CASH').debitMinusCreditMinor;

  checks.push({
    checkNumber: 6,
    code: 'CASH_RECONCILIATION',
    name: 'Settled payments minus refunds, payouts & vendor cash match Cash ledger',
    status: expectedCash === actualCash ? 'PASS' : 'FAIL',
    expected: formatMoney(expectedCash, currency),
    actual: formatMoney(actualCash, currency),
    detail:
      expectedCash === actualCash
        ? `Payments net of refunds (${formatMoney(netCollectedFromPayments, currency)}) plus contributions minus payouts, vendor cash, and deposit refunds reconcile to CASH.`
        : `Cash subledger (${formatMoney(expectedCash, currency)}) disagrees with CASH ledger (${formatMoney(actualCash, currency)}).`,
    offendingIds: [],
    drilldownLink: '/billing/payments',
  });

  // 7. Every FINAL/PAID statement's snapshotHash recomputes identically
  const badHashStatements = finalOrPaidStatements.filter(
    (s) => !s.snapshotHash || s.snapshotHash !== computeStatementSnapshotHash(s)
  );
  checks.push({
    checkNumber: 7,
    code: 'STATEMENT_HASH_INTEGRITY',
    name: 'Finalized statement SHA-256 snapshot hashes verify',
    status: badHashStatements.length === 0 ? 'PASS' : 'FAIL',
    expected: `${finalOrPaidStatements.length} valid hash(es)`,
    actual: `${finalOrPaidStatements.length - badHashStatements.length} valid`,
    detail:
      badHashStatements.length === 0
        ? `All ${finalOrPaidStatements.length} FINAL/PAID statements passed cryptographic snapshot verification.`
        : `${badHashStatements.length} statement(s) failed SHA-256 hash verification.`,
    offendingIds: badHashStatements.map((s) => s.id),
    drilldownLink: '/statements',
  });

  // 8. No invoice has paidMinor > amountMinor (or invalid negative/balance drift)
  const badInvoices = invoices.filter(
    (inv) =>
      inv.paidMinor > inv.amountMinor ||
      inv.paidMinor < 0 ||
      inv.balanceMinor < 0 ||
      (inv.status !== 'VOID' && inv.balanceMinor !== inv.amountMinor - inv.paidMinor)
  );
  checks.push({
    checkNumber: 8,
    code: 'INVOICE_OVERPAYMENT_GUARD',
    name: 'No invoice exceeds paidMinor > amountMinor or has invalid balance',
    status: badInvoices.length === 0 ? 'PASS' : 'FAIL',
    expected: '0 invalid invoices',
    actual: `${badInvoices.length} invalid`,
    detail:
      badInvoices.length === 0
        ? `All ${invoices.length} invoices satisfy 0 <= paidMinor <= amountMinor.`
        : `${badInvoices.length} invoice(s) violate paid/balance bounds.`,
    offendingIds: badInvoices.map((i) => i.id),
    drilldownLink: '/billing/invoices',
  });

  // 9. Active leases have active unit ownerships summing to 100%
  const activeLeases = leases.filter((l) => l.status === 'ACTIVE' || l.status === 'EXPIRING');
  const badOwnershipLeases: string[] = [];
  for (const lease of activeLeases) {
    const unitOwners = ownerships.filter((o) => o.unitId === lease.unitId && !o.endDate);
    const totalPct = unitOwners.reduce((s, o) => s + o.sharePercent, 0);
    if (totalPct !== 100) {
      badOwnershipLeases.push(lease.id);
    }
  }
  checks.push({
    checkNumber: 9,
    code: 'ACTIVE_LEASE_OWNERSHIP_100',
    name: 'Active leases belong to units with 100% active ownership shares',
    status: badOwnershipLeases.length === 0 ? 'PASS' : 'FAIL',
    expected: `${activeLeases.length} lease(s) at 100%`,
    actual: `${activeLeases.length - badOwnershipLeases.length} at 100%`,
    detail:
      badOwnershipLeases.length === 0
        ? `Every active/expiring lease (${activeLeases.length}) has unit ownership shares totaling 100%.`
        : `${badOwnershipLeases.length} active lease(s) lack 100% active ownership allocation.`,
    offendingIds: badOwnershipLeases,
    drilldownLink: '/leases',
  });

  // 10. Every transactionId group has sum(debits) === sum(credits)
  const txGroups = new Map<string, { debit: number; credit: number }>();
  for (const e of entries) {
    const bucket = txGroups.get(e.transactionId) ?? { debit: 0, credit: 0 };
    bucket.debit += e.debitMinor;
    bucket.credit += e.creditMinor;
    txGroups.set(e.transactionId, bucket);
  }
  const unbalancedTxIds = Array.from(txGroups.entries())
    .filter(([, sums]) => sums.debit <= 0 || sums.debit !== sums.credit)
    .map(([txId]) => txId);
  if (simulatedCorruption && entries[0]) {
    unbalancedTxIds.push(entries[0].transactionId);
  }
  checks.push({
    checkNumber: 10,
    code: 'TRANSACTION_BALANCE',
    name: 'Every ledger transaction group balances debits to credits',
    status: unbalancedTxIds.length === 0 ? 'PASS' : 'FAIL',
    expected: `${txGroups.size} balanced transactions`,
    actual: `${txGroups.size - unbalancedTxIds.length} balanced`,
    detail:
      unbalancedTxIds.length === 0
        ? `All ${txGroups.size} transaction groups balance to the integer minor unit.`
        : `${unbalancedTxIds.length} transaction group(s) are unbalanced.`,
    offendingIds: unbalancedTxIds,
    drilldownLink: '/accounting/ledger',
  });

  const passedCount = checks.filter((c) => c.status === 'PASS').length;
  const failedCount = checks.length - passedCount;

  return {
    checks,
    overallStatus: failedCount === 0 ? 'PASS' : 'FAIL',
    passedCount,
    failedCount,
    simulatedCorruptionActive: simulatedCorruption,
  };
}

export const integrityService = {
  getSimulatedCorruptionState(actor: User): boolean {
    assertCan(actor, 'view', 'integrity_check');
    return readSimulatedCorruption();
  },

  setSimulatedCorruption(actor: User, enabled: boolean): IntegrityCheckRun {
    assertCan(actor, 'update', 'integrity_check');
    if (actor.role !== 'AGENCY_ADMIN' && actor.role !== 'SUPER_ADMIN') {
      throw new AuthorizationError('Only Agency Admins can toggle integrity demo checks.');
    }
    writeSimulatedCorruption(enabled);
    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'INTEGRITY_CHECK',
      entityId: actor.organizationId,
      before: { simulatedCorruptionActive: !enabled },
      after: { simulatedCorruptionActive: enabled },
    });
    return this.runAllChecks(actor);
  },

  getLatestRun(actor: User): IntegrityCheckRun | null {
    assertCan(actor, 'view', 'integrity_check');
    return integrityCheckRepository.findLatest(actor.organizationId);
  },

  listRuns(actor: User): IntegrityCheckRun[] {
    assertCan(actor, 'view', 'integrity_check');
    return integrityCheckRepository.findAll(actor.organizationId);
  },

  runAllChecks(actor: User): IntegrityCheckRun {
    assertCan(actor, 'view', 'integrity_check');
    return this.runChecksForOrganization(actor.organizationId, actor.id);
  },

  runChecksForOrganization(organizationId: string, triggeredBy: string): IntegrityCheckRun {
    const org = organizationRepository.findById(organizationId);
    if (!org) {
      throw new Error(`Organization ${organizationId} not found.`);
    }

    const evaluation = evaluateIntegrityChecksForOrg(org);
    const run = integrityCheckRepository.create(
      {
        id: generateId('icr'),
        organizationId,
        runAt: new Date().toISOString(),
        triggeredBy,
        overallStatus: evaluation.overallStatus,
        passedCount: evaluation.passedCount,
        failedCount: evaluation.failedCount,
        simulatedCorruptionActive: evaluation.simulatedCorruptionActive,
        checks: evaluation.checks,
      },
      organizationId
    );

    if (run.overallStatus === 'PASS') {
      eventBus.emit('integrity.passed', {
        organizationId,
        entityId: run.id,
        actorId: triggeredBy,
        data: { passedCount: run.passedCount, failedCount: run.failedCount },
      });
    } else {
      eventBus.emit('integrity.failed', {
        organizationId,
        entityId: run.id,
        actorId: triggeredBy,
        data: {
          passedCount: run.passedCount,
          failedCount: run.failedCount,
          failedCodes: run.checks.filter((c) => c.status === 'FAIL').map((c) => c.code),
        },
      });
      const adminIds = getAgencyAdminIds(organizationId);
      notificationService.notifyUsers({
        organizationId,
        actorId: triggeredBy,
        userIds: adminIds,
        title: `Financial Integrity Alert (${run.failedCount} check(s) failed)`,
        body: `Integrity check run ${run.id} detected ${run.failedCount} reconciliation failure(s). Review before closing periods.`,
        link: '/accounting/integrity',
        dedupeKey: `integrity_fail_${run.id}`,
      });
    }

    return run;
  },
};
