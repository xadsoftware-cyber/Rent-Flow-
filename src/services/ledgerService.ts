/**
 * Double-Entry General Ledger Service (financial source of truth).
 * Strictly append-only: entries are never edited or deleted; corrections and
 * refunds always append balanced reversing entries linking reversalOfEntryId.
 * Every transaction enforces sum(debits) === sum(credits) inside runAtomically.
 */
import type {
  CostResponsibility,
  CurrencyCode,
  DepositSettlement,
  Invoice,
  LedgerAccount,
  LedgerEntry,
  LedgerRefType,
  MaintenanceTicket,
  Organization,
  OwnerAdjustmentType,
  Ownership,
  Payment,
  Payout,
  User,
  VendorJob,
} from '@/src/domain/types';
import { buildCsv } from '@/src/lib/csv';
import { todayIsoDate } from '@/src/lib/date';
import { ValidationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import { getOrgBillingSettings } from '@/src/lib/invoiceStatus';
import { fromMinorUnits } from '@/src/lib/money';
import {
  accountingPeriodRepository,
  invoiceRepository,
  ledgerRepository,
  organizationRepository,
  ownershipRepository,
  paymentRepository,
} from '@/src/repositories';
import { runAtomically } from '@/src/repositories/storageEngine';
import { assertCan } from './permissionService';

export const LEDGER_ACCOUNTS: LedgerAccount[] = [
  'CASH',
  'ACCOUNTS_RECEIVABLE',
  'RENT_CLEARING',
  'DEPOSITS_HELD',
  'LATE_FEE_INCOME',
  'AGENCY_COMMISSION',
  'OWNER_PAYABLE',
  'BOUNCE_FEE_INCOME',
  'MAINTENANCE_EXPENSE',
  'VENDOR_PAYABLE',
];

export const LEDGER_ACCOUNT_LABELS: Record<LedgerAccount, string> = {
  CASH: 'Cash',
  ACCOUNTS_RECEIVABLE: 'Accounts Receivable',
  RENT_CLEARING: 'Rent Clearing',
  DEPOSITS_HELD: 'Deposits Held',
  LATE_FEE_INCOME: 'Late Fee Income',
  AGENCY_COMMISSION: 'Agency Commission',
  OWNER_PAYABLE: 'Owner Payable',
  BOUNCE_FEE_INCOME: 'Bounce Fee Income',
  MAINTENANCE_EXPENSE: 'Maintenance Expense',
  VENDOR_PAYABLE: 'Vendor Payable',
};

export interface LedgerEntryDraft {
  account: LedgerAccount;
  debitMinor: number;
  creditMinor: number;
  ownerId?: string;
  memo: string;
  reversalOfEntryId?: string;
}

export interface LedgerTransactionGroup {
  transactionId: string;
  date: string;
  createdAt: string;
  refType: LedgerRefType;
  refId: string;
  entries: LedgerEntry[];
  totalDebitsMinor: number;
  totalCreditsMinor: number;
  balanced: boolean;
}

export interface TrialBalanceRow {
  account: LedgerAccount;
  label: string;
  debitMinor: number;
  creditMinor: number;
  netMinor: number;
}

export interface TrialBalanceReport {
  rows: TrialBalanceRow[];
  totalDebitsMinor: number;
  totalCreditsMinor: number;
  balanced: boolean;
}

export interface LedgerFilter {
  dateFrom?: string;
  dateTo?: string;
  account?: LedgerAccount | 'ALL';
  ownerId?: string | 'ALL';
  refSearch?: string;
}

function getCreditAccountForInvoice(type: Invoice['type']): LedgerAccount {
  switch (type) {
    case 'DEPOSIT':
      return 'DEPOSITS_HELD';
    case 'LATE_FEE':
      return 'LATE_FEE_INCOME';
    case 'BOUNCE_FEE':
      return 'BOUNCE_FEE_INCOME';
    case 'MAINTENANCE_CHARGE':
      return 'MAINTENANCE_EXPENSE';
    case 'RENT':
    case 'OTHER':
      return 'RENT_CLEARING';
  }
}

function nextYearMonth(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (m === 12) return `${y + 1}-01`;
  return `${y}-${String(m + 1).padStart(2, '0')}`;
}

function monthEndIso(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${ym}-${String(lastDay).padStart(2, '0')}`;
}

function resolveOpenPostingDate(
  organizationId: string,
  requestedDate: string
): { postDate: string; originalDate?: string; rerouteNote?: string } {
  const reqMonth = requestedDate.slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(reqMonth)) {
    return { postDate: requestedDate };
  }
  const period = accountingPeriodRepository.findByMonth(reqMonth, organizationId);
  if (!period || period.status !== 'CLOSED') {
    return { postDate: requestedDate };
  }

  const allPeriods = accountingPeriodRepository.findAll(organizationId);
  const openAfter = allPeriods
    .filter((p) => p.status === 'OPEN' && p.periodMonth > reqMonth)
    .sort((a, b) => a.periodMonth.localeCompare(b.periodMonth));

  let targetMonth: string;
  if (openAfter.length > 0) {
    targetMonth = openAfter[0].periodMonth;
  } else {
    let candidate = nextYearMonth(reqMonth);
    while (true) {
      const existing = accountingPeriodRepository.findByMonth(candidate, organizationId);
      if (!existing) {
        accountingPeriodRepository.upsert(
          {
            id: generateId('prd'),
            organizationId,
            periodMonth: candidate,
            startDate: `${candidate}-01`,
            endDate: monthEndIso(candidate),
            status: 'OPEN',
          },
          organizationId
        );
        targetMonth = candidate;
        break;
      }
      if (existing.status === 'OPEN') {
        targetMonth = candidate;
        break;
      }
      candidate = nextYearMonth(candidate);
    }
  }

  return {
    postDate: `${targetMonth}-01`,
    originalDate: requestedDate,
    rerouteNote: ` [Orig date ${requestedDate}, rerouted from closed period ${reqMonth}]`,
  };
}

export const ledgerService = {
  wasRerouted(entries: LedgerEntry[]): boolean {
    return entries.some((e) => Boolean(e.originalDate));
  },

  /**
   * Appends one atomic double-entry transaction.
   * Enforces accounting period lock (automatically rerouting entries dated in CLOSED
   * periods to the first day of the earliest OPEN period with originalDate recorded).
   * Throws ValidationError (and rolls back runAtomically) if debits != credits
   * or if any entry contains non-integer / negative / invalid amounts.
   */
  postTransaction(input: {
    organizationId: string;
    date: string;
    refType: LedgerRefType;
    refId: string;
    drafts: LedgerEntryDraft[];
    transactionId?: string;
  }): LedgerEntry[] {
    if (input.drafts.length < 2) {
      throw new ValidationError('A double-entry ledger transaction requires at least 2 entries.');
    }

    let totalDebits = 0;
    let totalCredits = 0;

    for (const line of input.drafts) {
      if (!Number.isInteger(line.debitMinor) || !Number.isInteger(line.creditMinor)) {
        throw new ValidationError('Ledger entry amounts must be whole integer minor units.');
      }
      if (line.debitMinor < 0 || line.creditMinor < 0) {
        throw new ValidationError('Ledger entry amounts cannot be negative.');
      }
      if (line.debitMinor > 0 && line.creditMinor > 0) {
        throw new ValidationError('A single ledger line cannot carry both a debit and a credit.');
      }
      if (line.debitMinor === 0 && line.creditMinor === 0) {
        throw new ValidationError('A ledger line must have a positive debit or credit.');
      }
      totalDebits += line.debitMinor;
      totalCredits += line.creditMinor;
    }

    if (totalDebits <= 0 || totalDebits !== totalCredits) {
      throw new ValidationError(
        `Unbalanced ledger transaction rejected: debits (${totalDebits}) != credits (${totalCredits}).`
      );
    }

    return runAtomically(() => {
      const resolved = resolveOpenPostingDate(input.organizationId, input.date);
      const txId = input.transactionId ?? generateId('txn');
      const nowIso = new Date().toISOString();
      const entries: LedgerEntry[] = input.drafts.map((d) => ({
        id: generateId('ldg'),
        organizationId: input.organizationId,
        transactionId: txId,
        date: resolved.postDate,
        originalDate: resolved.originalDate,
        account: d.account,
        debitMinor: d.debitMinor,
        creditMinor: d.creditMinor,
        ownerId: d.ownerId,
        refType: input.refType,
        refId: input.refId,
        memo: resolved.rerouteNote ? `${d.memo}${resolved.rerouteNote}` : d.memo,
        reversalOfEntryId: d.reversalOfEntryId,
        createdAt: nowIso,
      }));
      return ledgerRepository.appendMany(entries, input.organizationId);
    });
  },

  postInvoiceIssued(invoice: Invoice, dateOverride?: string): LedgerEntry[] {
    if (invoice.status === 'VOID' || invoice.status === 'DRAFT' || invoice.amountMinor <= 0) {
      return [];
    }
    const existing = ledgerRepository
      .findByRef('INVOICE', invoice.id, invoice.organizationId)
      .filter((e) => !e.reversalOfEntryId);
    if (existing.length > 0) {
      return existing;
    }

    const creditAccount = getCreditAccountForInvoice(invoice.type);
    const postDate = dateOverride || invoice.createdAt.slice(0, 10) || invoice.dueDate;

    return this.postTransaction({
      organizationId: invoice.organizationId,
      date: postDate,
      refType: 'INVOICE',
      refId: invoice.id,
      drafts: [
        {
          account: 'ACCOUNTS_RECEIVABLE',
          debitMinor: invoice.amountMinor,
          creditMinor: 0,
          memo: `Invoice ${invoice.number} (${invoice.type}) issued`,
        },
        {
          account: creditAccount,
          debitMinor: 0,
          creditMinor: invoice.amountMinor,
          memo: `Invoice ${invoice.number} (${invoice.type}) issued`,
        },
      ],
    });
  },

  postPaymentSucceeded(
    payment: Payment,
    invoice: Invoice,
    organization?: Organization | null
  ): LedgerEntry[] {
    if (payment.amountMinor <= 0) return [];
    const existing = ledgerRepository
      .findByRef('PAYMENT', payment.id, payment.organizationId)
      .filter((e) => !e.reversalOfEntryId);
    if (existing.length > 0) {
      return existing;
    }

    const org =
      organization ?? organizationRepository.findById(payment.organizationId);
    const settings = getOrgBillingSettings(org);
    const postDate = payment.receivedAt.slice(0, 10) || todayIsoDate();

    return runAtomically(() => {
      const created: LedgerEntry[] = [];

      // 1. Cash receipt: Dr Cash / Cr Accounts Receivable
      const cashEntries = this.postTransaction({
        organizationId: payment.organizationId,
        date: postDate,
        refType: 'PAYMENT',
        refId: payment.id,
        drafts: [
          {
            account: 'CASH',
            debitMinor: payment.amountMinor,
            creditMinor: 0,
            memo: `Payment ${payment.reference} (${payment.method}) for ${invoice.number}`,
          },
          {
            account: 'ACCOUNTS_RECEIVABLE',
            debitMinor: 0,
            creditMinor: payment.amountMinor,
            memo: `Settle AR for ${invoice.number}`,
          },
        ],
      });
      created.push(...cashEntries);

      // 2. Commission & Owner Payable allocation
      const shouldAllocateRent = invoice.type === 'RENT';
      const shouldAllocateLateFee =
        invoice.type === 'LATE_FEE' && settings.lateFeeIncomeSharedWithOwner;

      if (shouldAllocateRent || shouldAllocateLateFee) {
        const debitSource: LedgerAccount = shouldAllocateRent
          ? 'RENT_CLEARING'
          : 'LATE_FEE_INCOME';
        const commissionMinor = Math.round(
          (payment.amountMinor * settings.commissionPercent) / 100
        );
        const netOwnerMinor = payment.amountMinor - commissionMinor;

        const drafts: LedgerEntryDraft[] = [
          {
            account: debitSource,
            debitMinor: payment.amountMinor,
            creditMinor: 0,
            memo: `Allocate collected ${invoice.type.toLowerCase()} from ${invoice.number}`,
          },
        ];

        if (commissionMinor > 0) {
          drafts.push({
            account: 'AGENCY_COMMISSION',
            debitMinor: 0,
            creditMinor: commissionMinor,
            memo: `Agency commission (${settings.commissionPercent}%) on ${invoice.number}`,
          });
        }

        if (netOwnerMinor > 0) {
          const activeOwners = ownershipRepository.findAllByUnit(
            invoice.unitId,
            false,
            payment.organizationId
          );

          if (activeOwners.length === 0) {
            drafts.push({
              account: 'OWNER_PAYABLE',
              debitMinor: 0,
              creditMinor: netOwnerMinor,
              memo: `Owner rent share (unassigned owner) for ${invoice.number}`,
            });
          } else {
            let allocated = 0;
            activeOwners.forEach((ownership, idx) => {
              const isLast = idx === activeOwners.length - 1;
              const shareMinor = isLast
                ? netOwnerMinor - allocated
                : Math.round((netOwnerMinor * ownership.sharePercent) / 100);
              allocated += shareMinor;
              if (shareMinor > 0) {
                drafts.push({
                  account: 'OWNER_PAYABLE',
                  debitMinor: 0,
                  creditMinor: shareMinor,
                  ownerId: ownership.ownerId,
                  memo: `Owner share (${ownership.sharePercent}%) on ${invoice.number}`,
                });
              }
            });
          }
        }

        const allocEntries = this.postTransaction({
          organizationId: payment.organizationId,
          date: postDate,
          refType: 'PAYMENT',
          refId: payment.id,
          drafts,
        });
        created.push(...allocEntries);
      }

      return created;
    });
  },

  postPaymentReversal(input: {
    payment: Payment;
    reversalAmountMinor: number;
    priorReversedMinor: number;
    refType: 'REFUND' | 'CHEQUE_BOUNCE';
    refId: string;
    memoPrefix: string;
    date?: string;
  }): LedgerEntry[] {
    const {
      payment,
      reversalAmountMinor,
      priorReversedMinor,
      refType,
      refId,
      memoPrefix,
      date = todayIsoDate(),
    } = input;

    if (reversalAmountMinor <= 0) {
      throw new ValidationError('Reversal amount must be greater than zero.');
    }

    const originalEntries = ledgerRepository
      .findByRef('PAYMENT', payment.id, payment.organizationId)
      .filter((e) => !e.reversalOfEntryId);

    if (originalEntries.length === 0) {
      return [];
    }

    const allOrgEntries = ledgerRepository.findAll(payment.organizationId);
    const priorReversalsByOrigId = new Map<string, number>();
    for (const entry of allOrgEntries) {
      if (entry.reversalOfEntryId) {
        const prev = priorReversalsByOrigId.get(entry.reversalOfEntryId) ?? 0;
        priorReversalsByOrigId.set(
          entry.reversalOfEntryId,
          prev + entry.debitMinor + entry.creditMinor
        );
      }
    }

    const isFinalExhaustingReversal =
      priorReversedMinor + reversalAmountMinor === payment.amountMinor;

    // Group original entries by transactionId (typically 1 cash tx + 1 allocation tx)
    const txGroups = new Map<string, LedgerEntry[]>();
    for (const entry of originalEntries) {
      const list = txGroups.get(entry.transactionId) ?? [];
      list.push(entry);
      txGroups.set(entry.transactionId, list);
    }

    return runAtomically(() => {
      const created: LedgerEntry[] = [];

      for (const txEntries of txGroups.values()) {
        const debitLines = txEntries.filter((e) => e.debitMinor > 0);
        const creditLines = txEntries.filter((e) => e.creditMinor > 0);

        const drafts: LedgerEntryDraft[] = [];

        // Mirror debits -> credits
        let debitTargetRemaining = reversalAmountMinor;
        debitLines.forEach((orig, idx) => {
          const alreadyRev = priorReversalsByOrigId.get(orig.id) ?? 0;
          const remainingCapacity = Math.max(0, orig.debitMinor - alreadyRev);
          const isLast = idx === debitLines.length - 1;
          const amt = isFinalExhaustingReversal
            ? remainingCapacity
            : isLast
            ? debitTargetRemaining
            : Math.min(
                remainingCapacity,
                Math.round((orig.debitMinor * reversalAmountMinor) / payment.amountMinor)
              );
          debitTargetRemaining -= amt;
          if (amt > 0) {
            drafts.push({
              account: orig.account,
              debitMinor: 0,
              creditMinor: amt,
              ownerId: orig.ownerId,
              memo: `${memoPrefix}: ${orig.memo}`,
              reversalOfEntryId: orig.id,
            });
          }
        });

        // Mirror credits -> debits (exact remainder absorbed on final credit line)
        let creditTargetRemaining = reversalAmountMinor;
        creditLines.forEach((orig, idx) => {
          const alreadyRev = priorReversalsByOrigId.get(orig.id) ?? 0;
          const remainingCapacity = Math.max(0, orig.creditMinor - alreadyRev);
          const isLast = idx === creditLines.length - 1;
          const amt = isFinalExhaustingReversal
            ? remainingCapacity
            : isLast
            ? creditTargetRemaining
            : Math.min(
                remainingCapacity,
                Math.round((orig.creditMinor * reversalAmountMinor) / payment.amountMinor)
              );
          creditTargetRemaining -= amt;
          if (amt > 0) {
            drafts.push({
              account: orig.account,
              debitMinor: amt,
              creditMinor: 0,
              ownerId: orig.ownerId,
              memo: `${memoPrefix}: ${orig.memo}`,
              reversalOfEntryId: orig.id,
            });
          }
        });

        if (drafts.length >= 2) {
          created.push(
            ...this.postTransaction({
              organizationId: payment.organizationId,
              date,
              refType,
              refId,
              drafts,
            })
          );
        }
      }

      return created;
    });
  },

  postInvoiceReversal(
    invoice: Invoice,
    refType: 'VOID' | 'WAIVE',
    reason: string,
    date = todayIsoDate()
  ): LedgerEntry[] {
    const origEntries = ledgerRepository
      .findByRef('INVOICE', invoice.id, invoice.organizationId)
      .filter((e) => !e.reversalOfEntryId);
    if (origEntries.length === 0) return [];

    // Avoid double-reversing an invoice
    const existingVoidOrWaive = [
      ...ledgerRepository.findByRef('VOID', invoice.id, invoice.organizationId),
      ...ledgerRepository.findByRef('WAIVE', invoice.id, invoice.organizationId),
    ];
    if (existingVoidOrWaive.length > 0) {
      return existingVoidOrWaive;
    }

    const drafts: LedgerEntryDraft[] = origEntries.map((orig) => ({
      account: orig.account,
      debitMinor: orig.creditMinor,
      creditMinor: orig.debitMinor,
      ownerId: orig.ownerId,
      memo: `${refType === 'VOID' ? 'Voided' : 'Waived'} ${invoice.number}: ${reason}`,
      reversalOfEntryId: orig.id,
    }));

    return this.postTransaction({
      organizationId: invoice.organizationId,
      date,
      refType,
      refId: invoice.id,
      drafts,
    });
  },

  /**
   * Step 1 on VendorJob DONE: Dr MAINTENANCE_EXPENSE / Cr VENDOR_PAYABLE.
   */
  postVendorJobExpense(
    job: VendorJob,
    ticket: MaintenanceTicket,
    date = todayIsoDate()
  ): LedgerEntry[] {
    const amount = job.finalCostMinor ?? 0;
    if (amount <= 0) return [];

    const allOrgEntries = ledgerRepository.findAll(ticket.organizationId);
    const reversedIds = new Set(
      allOrgEntries.map((e) => e.reversalOfEntryId).filter((id): id is string => Boolean(id))
    );
    const activeExisting = ledgerRepository
      .findByRef('VENDOR_JOB', job.id, ticket.organizationId)
      .filter((e) => !e.reversalOfEntryId && !reversedIds.has(e.id));
    if (activeExisting.length > 0) {
      return activeExisting;
    }

    return this.postTransaction({
      organizationId: ticket.organizationId,
      date,
      refType: 'VENDOR_JOB',
      refId: job.id,
      drafts: [
        {
          account: 'MAINTENANCE_EXPENSE',
          debitMinor: amount,
          creditMinor: 0,
          memo: `Maintenance expense for ${ticket.number} (${ticket.title})`,
        },
        {
          account: 'VENDOR_PAYABLE',
          debitMinor: 0,
          creditMinor: amount,
          memo: `Vendor payable for ${ticket.number} (Job ${job.id})`,
        },
      ],
    });
  },

  /**
   * Step 2 on VendorJob DONE when costResponsibility === 'OWNER':
   * Dr OWNER_PAYABLE (split by active ownership sharePercent, last owner absorbs rounding)
   * Cr MAINTENANCE_EXPENSE
   */
  postOwnerMaintenanceRecharge(
    job: VendorJob,
    ticket: MaintenanceTicket,
    date = todayIsoDate()
  ): LedgerEntry[] {
    const amount = job.finalCostMinor ?? 0;
    if (amount <= 0 || ticket.costResponsibility !== 'OWNER') return [];

    const allOrgEntries = ledgerRepository.findAll(ticket.organizationId);
    const reversedIds = new Set(
      allOrgEntries.map((e) => e.reversalOfEntryId).filter((id): id is string => Boolean(id))
    );
    const activeExisting = ledgerRepository
      .findByRef('MAINTENANCE_COST', job.id, ticket.organizationId)
      .filter((e) => !e.reversalOfEntryId && !reversedIds.has(e.id));
    if (activeExisting.length > 0) {
      return activeExisting;
    }

    const activeOwners = ticket.unitId
      ? ownershipRepository.findAllByUnit(ticket.unitId, false, ticket.organizationId)
      : [];

    const drafts: LedgerEntryDraft[] = [];

    if (activeOwners.length === 0) {
      drafts.push({
        account: 'OWNER_PAYABLE',
        debitMinor: amount,
        creditMinor: 0,
        memo: `Owner maintenance recharge for ${ticket.number}`,
      });
    } else {
      let allocated = 0;
      activeOwners.forEach((ownership, idx) => {
        const isLast = idx === activeOwners.length - 1;
        const shareMinor = isLast
          ? amount - allocated
          : Math.round((amount * ownership.sharePercent) / 100);
        allocated += shareMinor;
        if (shareMinor > 0) {
          drafts.push({
            account: 'OWNER_PAYABLE',
            debitMinor: shareMinor,
            creditMinor: 0,
            ownerId: ownership.ownerId,
            memo: `Owner share (${ownership.sharePercent}%) maintenance on ${ticket.number}`,
          });
        }
      });
    }

    drafts.push({
      account: 'MAINTENANCE_EXPENSE',
      debitMinor: 0,
      creditMinor: amount,
      memo: `Recharge ${ticket.number} maintenance cost to owner`,
    });

    return this.postTransaction({
      organizationId: ticket.organizationId,
      date,
      refType: 'MAINTENANCE_COST',
      refId: job.id,
      drafts,
    });
  },

  /**
   * Reverses active (un-reversed) VENDOR_JOB and/or MAINTENANCE_COST entries
   * for a job (used when editing final cost, changing responsibility, or cancelling a completed job).
   */
  reverseMaintenanceJobEntries(input: {
    organizationId: string;
    jobId: string;
    refTypes: Array<'VENDOR_JOB' | 'MAINTENANCE_COST'>;
    memoPrefix: string;
    date?: string;
  }): LedgerEntry[] {
    const date = input.date ?? todayIsoDate();
    const allOrgEntries = ledgerRepository.findAll(input.organizationId);
    const reversedIds = new Set(
      allOrgEntries.map((e) => e.reversalOfEntryId).filter((id): id is string => Boolean(id))
    );

    return runAtomically(() => {
      const created: LedgerEntry[] = [];
      for (const refType of input.refTypes) {
        const active = ledgerRepository
          .findByRef(refType, input.jobId, input.organizationId)
          .filter((e) => !e.reversalOfEntryId && !reversedIds.has(e.id));

        if (active.length === 0) continue;

        const txGroups = new Map<string, LedgerEntry[]>();
        for (const e of active) {
          const list = txGroups.get(e.transactionId) ?? [];
          list.push(e);
          txGroups.set(e.transactionId, list);
        }

        for (const group of txGroups.values()) {
          const drafts: LedgerEntryDraft[] = group.map((orig) => ({
            account: orig.account,
            debitMinor: orig.creditMinor,
            creditMinor: orig.debitMinor,
            ownerId: orig.ownerId,
            memo: `${input.memoPrefix}: ${orig.memo}`,
            reversalOfEntryId: orig.id,
          }));
          if (drafts.length >= 2) {
            created.push(
              ...this.postTransaction({
                organizationId: input.organizationId,
                date,
                refType,
                refId: input.jobId,
                drafts,
              })
            );
          }
        }
      }
      return created;
    });
  },

  /**
   * Records settlement of Vendor Payable: Dr VENDOR_PAYABLE / Cr CASH.
   */
  postVendorPaymentRecorded(input: {
    job: VendorJob;
    ticket: MaintenanceTicket;
    reference: string;
    date?: string;
  }): LedgerEntry[] {
    const amount = input.job.finalCostMinor ?? 0;
    if (amount <= 0) {
      throw new ValidationError('Cannot pay a vendor job with zero final cost.');
    }

    const existing = ledgerRepository
      .findByRef('VENDOR_PAYMENT', input.job.id, input.ticket.organizationId)
      .filter((e) => !e.reversalOfEntryId);
    if (existing.length > 0) {
      return existing;
    }

    return this.postTransaction({
      organizationId: input.ticket.organizationId,
      date: input.date ?? todayIsoDate(),
      refType: 'VENDOR_PAYMENT',
      refId: input.job.id,
      drafts: [
        {
          account: 'VENDOR_PAYABLE',
          debitMinor: amount,
          creditMinor: 0,
          memo: `Vendor payout (${input.reference}) for ${input.ticket.number}`,
        },
        {
          account: 'CASH',
          debitMinor: 0,
          creditMinor: amount,
          memo: `Cash paid to vendor (${input.reference}) for ${input.ticket.number}`,
        },
      ],
    });
  },

  /**
   * Computes net active cost responsibility summary helper for ledger queries.
   */
  getVendorPayableBalanceMinor(
    organizationId: string,
    vendorJobIds: Set<string>
  ): number {
    const entries = ledgerRepository.findAll(organizationId);
    let balance = 0;
    for (const e of entries) {
      if (e.account !== 'VENDOR_PAYABLE') continue;
      if (vendorJobIds.has(e.refId)) {
        balance += e.creditMinor - e.debitMinor;
      }
    }
    return Math.max(0, balance);
  },

  getMaintenanceExpenseForResponsibility(
    _costResponsibility: CostResponsibility
  ): LedgerAccount {
    return 'MAINTENANCE_EXPENSE';
  },

  /**
   * Returns net OWNER_PAYABLE balance (credits - debits) for an owner, optionally up to asOfDate (inclusive).
   */
  getOwnerPayableBalanceMinor(
    organizationId: string,
    ownerId: string,
    asOfDate?: string
  ): number {
    const entries = ledgerRepository.findAll(organizationId);
    let balance = 0;
    for (const e of entries) {
      if (e.account !== 'OWNER_PAYABLE' || e.ownerId !== ownerId) continue;
      if (asOfDate && e.date > asOfDate) continue;
      balance += e.creditMinor - e.debitMinor;
    }
    return balance;
  },

  getAccountBalanceSummary(
    organizationId: string,
    account: LedgerAccount,
    asOfDate?: string
  ): {
    debitMinor: number;
    creditMinor: number;
    debitMinusCreditMinor: number;
    creditMinusDebitMinor: number;
  } {
    const entries = ledgerRepository.findAll(organizationId);
    let debitMinor = 0;
    let creditMinor = 0;
    for (const e of entries) {
      if (e.account !== account) continue;
      if (asOfDate && e.date > asOfDate) continue;
      debitMinor += e.debitMinor;
      creditMinor += e.creditMinor;
    }
    return {
      debitMinor,
      creditMinor,
      debitMinusCreditMinor: debitMinor - creditMinor,
      creditMinusDebitMinor: creditMinor - debitMinor,
    };
  },

  postOwnerAdjustment(input: {
    organizationId: string;
    adjustmentId: string;
    ownerId: string;
    type: OwnerAdjustmentType;
    amountMinor: number;
    date: string;
    reason: string;
    reference: string;
  }): LedgerEntry[] {
    if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw new ValidationError('Adjustment amount must be a positive whole minor-unit integer.');
    }
    const existing = ledgerRepository.findByRef(
      'OWNER_ADJUSTMENT',
      input.adjustmentId,
      input.organizationId
    );
    if (existing.length > 0) return existing;

    const memo = `Owner adjustment (${input.reference}): ${input.reason}`;
    let drafts: LedgerEntryDraft[];

    if (input.type === 'CREDIT_OWNER') {
      drafts = [
        {
          account: 'AGENCY_COMMISSION',
          debitMinor: input.amountMinor,
          creditMinor: 0,
          memo,
        },
        {
          account: 'OWNER_PAYABLE',
          debitMinor: 0,
          creditMinor: input.amountMinor,
          ownerId: input.ownerId,
          memo,
        },
      ];
    } else if (input.type === 'CHARGE_OWNER') {
      drafts = [
        {
          account: 'OWNER_PAYABLE',
          debitMinor: input.amountMinor,
          creditMinor: 0,
          ownerId: input.ownerId,
          memo,
        },
        {
          account: 'AGENCY_COMMISSION',
          debitMinor: 0,
          creditMinor: input.amountMinor,
          memo,
        },
      ];
    } else {
      // OWNER_CONTRIBUTION
      drafts = [
        {
          account: 'CASH',
          debitMinor: input.amountMinor,
          creditMinor: 0,
          memo,
        },
        {
          account: 'OWNER_PAYABLE',
          debitMinor: 0,
          creditMinor: input.amountMinor,
          ownerId: input.ownerId,
          memo,
        },
      ];
    }

    return this.postTransaction({
      organizationId: input.organizationId,
      date: input.date,
      refType: 'OWNER_ADJUSTMENT',
      refId: input.adjustmentId,
      drafts,
    });
  },

  postPayoutPaid(input: {
    organizationId: string;
    payout: Payout;
    date: string;
  }): LedgerEntry[] {
    if (input.payout.amountMinor <= 0) {
      throw new ValidationError('Payout amount must be greater than zero.');
    }
    const allOrgEntries = ledgerRepository.findAll(input.organizationId);
    const reversedIds = new Set(
      allOrgEntries.map((e) => e.reversalOfEntryId).filter((id): id is string => Boolean(id))
    );
    const active = ledgerRepository
      .findByRef('OWNER_PAYOUT', input.payout.id, input.organizationId)
      .filter((e) => !e.reversalOfEntryId && !reversedIds.has(e.id));
    if (active.length > 0) {
      return active;
    }

    return this.postTransaction({
      organizationId: input.organizationId,
      date: input.date,
      refType: 'OWNER_PAYOUT',
      refId: input.payout.id,
      drafts: [
        {
          account: 'OWNER_PAYABLE',
          debitMinor: input.payout.amountMinor,
          creditMinor: 0,
          ownerId: input.payout.ownerId,
          memo: `Owner payout (${input.payout.reference}, ${input.payout.method})`,
        },
        {
          account: 'CASH',
          debitMinor: 0,
          creditMinor: input.payout.amountMinor,
          memo: `Cash paid to owner (${input.payout.reference})`,
        },
      ],
    });
  },

  postPayoutReversed(input: {
    organizationId: string;
    payout: Payout;
    reason: string;
    date: string;
  }): LedgerEntry[] {
    const allOrgEntries = ledgerRepository.findAll(input.organizationId);
    const reversedIds = new Set(
      allOrgEntries.map((e) => e.reversalOfEntryId).filter((id): id is string => Boolean(id))
    );
    const active = ledgerRepository
      .findByRef('OWNER_PAYOUT', input.payout.id, input.organizationId)
      .filter((e) => !e.reversalOfEntryId && !reversedIds.has(e.id));
    if (active.length === 0) {
      return [];
    }

    const drafts: LedgerEntryDraft[] = active.map((orig) => ({
      account: orig.account,
      debitMinor: orig.creditMinor,
      creditMinor: orig.debitMinor,
      ownerId: orig.ownerId,
      memo: `Reversed payout (${input.payout.reference}): ${input.reason}`,
      reversalOfEntryId: orig.id,
    }));

    return this.postTransaction({
      organizationId: input.organizationId,
      date: input.date,
      refType: 'OWNER_PAYOUT',
      refId: input.payout.id,
      drafts,
    });
  },

  postDepositSettlement(input: {
    organizationId: string;
    settlement: DepositSettlement;
    unitOwners: Ownership[];
    leaseNumber?: string;
    tenantName?: string;
  }): LedgerEntry[] {
    const { settlement, unitOwners } = input;
    if (settlement.depositHeldMinor <= 0) {
      return [];
    }
    if (
      settlement.refundMinor + settlement.totalDeductionsMinor !==
      settlement.depositHeldMinor
    ) {
      throw new ValidationError(
        'Deposit settlement must satisfy refund + deductions === depositHeld.'
      );
    }

    const existing = ledgerRepository
      .findByRef('DEPOSIT_SETTLEMENT', settlement.id, input.organizationId)
      .filter((e) => !e.reversalOfEntryId);
    if (existing.length > 0) {
      return existing;
    }

    const label = input.leaseNumber ? `Lease ${input.leaseNumber}` : `Lease ${settlement.leaseId}`;
    const drafts: LedgerEntryDraft[] = [
      {
        account: 'DEPOSITS_HELD',
        debitMinor: settlement.depositHeldMinor,
        creditMinor: 0,
        memo: `Settle security deposit for ${label}`,
      },
    ];

    if (settlement.refundMinor > 0) {
      drafts.push({
        account: 'CASH',
        debitMinor: 0,
        creditMinor: settlement.refundMinor,
        memo: `Deposit refund to tenant${input.tenantName ? ` (${input.tenantName})` : ''} for ${label}`,
      });
    }

    if (settlement.totalDeductionsMinor > 0) {
      if (unitOwners.length === 0) {
        drafts.push({
          account: 'OWNER_PAYABLE',
          debitMinor: 0,
          creditMinor: settlement.totalDeductionsMinor,
          memo: `Deposit deductions retained (unassigned owner) for ${label}`,
        });
      } else {
        let allocated = 0;
        unitOwners.forEach((ownership, idx) => {
          const isLast = idx === unitOwners.length - 1;
          const shareMinor = isLast
            ? settlement.totalDeductionsMinor - allocated
            : Math.round((settlement.totalDeductionsMinor * ownership.sharePercent) / 100);
          allocated += shareMinor;
          if (shareMinor > 0) {
            drafts.push({
              account: 'OWNER_PAYABLE',
              debitMinor: 0,
              creditMinor: shareMinor,
              ownerId: ownership.ownerId,
              memo: `Deposit deduction credit (${ownership.sharePercent}% share, no commission) for ${label}`,
            });
          }
        });
      }
    }

    return this.postTransaction({
      organizationId: input.organizationId,
      date: settlement.settlementDate,
      refType: 'DEPOSIT_SETTLEMENT',
      refId: settlement.id,
      drafts,
    });
  },

  /**
   * Idempotent backfill: posts issue entries for any non-void, non-draft invoice
   * lacking an INVOICE ledger transaction (plus any succeeded payments if somehow missing).
   */
  backfillLedger(organizationId: string): number {
    const invoices = invoiceRepository.findAll(organizationId);
    const org = organizationRepository.findById(organizationId);
    const payments = paymentRepository.findAll(organizationId);
    const invoiceMap = new Map(invoices.map((i) => [i.id, i]));
    let processed = 0;

    for (const inv of invoices) {
      if (inv.status === 'VOID' || inv.status === 'DRAFT' || inv.amountMinor <= 0) continue;
      const existing = ledgerRepository
        .findByRef('INVOICE', inv.id, organizationId)
        .filter((e) => !e.reversalOfEntryId);
      if (existing.length === 0) {
        this.postInvoiceIssued(inv);
        processed += 1;
      }
    }

    for (const pay of payments) {
      if (
        pay.status !== 'SUCCEEDED' &&
        pay.status !== 'PARTIALLY_REFUNDED' &&
        pay.status !== 'REFUNDED'
      ) {
        continue;
      }
      const existingPay = ledgerRepository
        .findByRef('PAYMENT', pay.id, organizationId)
        .filter((e) => !e.reversalOfEntryId);
      if (existingPay.length === 0) {
        const inv = invoiceMap.get(pay.invoiceId);
        if (inv) {
          this.postPaymentSucceeded(pay, inv, org);
          processed += 1;
        }
      }
    }

    return processed;
  },

  listGroupedTransactions(actor: User, filter: LedgerFilter = {}): LedgerTransactionGroup[] {
    assertCan(actor, 'view', 'ledger');
    const entries = ledgerRepository.findAll(actor.organizationId);

    const groupsMap = new Map<string, LedgerEntry[]>();
    for (const e of entries) {
      const list = groupsMap.get(e.transactionId) ?? [];
      list.push(e);
      groupsMap.set(e.transactionId, list);
    }

    const groups: LedgerTransactionGroup[] = Array.from(groupsMap.entries()).map(
      ([transactionId, txEntries]) => {
        const totalDebitsMinor = txEntries.reduce((s, e) => s + e.debitMinor, 0);
        const totalCreditsMinor = txEntries.reduce((s, e) => s + e.creditMinor, 0);
        return {
          transactionId,
          date: txEntries[0].date,
          createdAt: txEntries[0].createdAt,
          refType: txEntries[0].refType,
          refId: txEntries[0].refId,
          entries: txEntries,
          totalDebitsMinor,
          totalCreditsMinor,
          balanced: totalDebitsMinor === totalCreditsMinor,
        };
      }
    );

    const refQuery = filter.refSearch?.trim().toLowerCase() ?? '';

    return groups
      .filter((g) => {
        if (filter.dateFrom && g.date < filter.dateFrom) return false;
        if (filter.dateTo && g.date > filter.dateTo) return false;
        if (filter.account && filter.account !== 'ALL') {
          if (!g.entries.some((e) => e.account === filter.account)) return false;
        }
        if (filter.ownerId && filter.ownerId !== 'ALL') {
          if (!g.entries.some((e) => e.ownerId === filter.ownerId)) return false;
        }
        if (refQuery) {
          const hay =
            `${g.transactionId} ${g.refType} ${g.refId} ${g.entries.map((e) => e.memo).join(' ')}`.toLowerCase();
          if (!hay.includes(refQuery)) return false;
        }
        return true;
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  },

  getTrialBalance(actor: User): TrialBalanceReport {
    assertCan(actor, 'view', 'ledger');
    const entries = ledgerRepository.findAll(actor.organizationId);
    const map = new Map<LedgerAccount, { debit: number; credit: number }>();
    for (const acc of LEDGER_ACCOUNTS) {
      map.set(acc, { debit: 0, credit: 0 });
    }
    for (const e of entries) {
      const bucket = map.get(e.account) ?? { debit: 0, credit: 0 };
      bucket.debit += e.debitMinor;
      bucket.credit += e.creditMinor;
      map.set(e.account, bucket);
    }

    const rows: TrialBalanceRow[] = LEDGER_ACCOUNTS.map((account) => {
      const bucket = map.get(account)!;
      return {
        account,
        label: LEDGER_ACCOUNT_LABELS[account],
        debitMinor: bucket.debit,
        creditMinor: bucket.credit,
        netMinor: bucket.debit - bucket.credit,
      };
    });

    const totalDebitsMinor = rows.reduce((s, r) => s + r.debitMinor, 0);
    const totalCreditsMinor = rows.reduce((s, r) => s + r.creditMinor, 0);

    return {
      rows,
      totalDebitsMinor,
      totalCreditsMinor,
      balanced: totalDebitsMinor === totalCreditsMinor,
    };
  },

  exportLedgerCsv(
    actor: User,
    groups: LedgerTransactionGroup[],
    currency: CurrencyCode,
    ownerMap: Map<string, string>
  ): string {
    assertCan(actor, 'export', 'ledger');
    const headers = [
      'Transaction ID',
      'Date',
      'Ref Type',
      'Ref ID',
      'Account',
      'Owner',
      `Debit (${currency})`,
      `Credit (${currency})`,
      'Memo',
      'Reversal Of',
    ];
    const rows: Array<Array<string | number>> = [];
    for (const g of groups) {
      for (const e of g.entries) {
        rows.push([
          g.transactionId,
          e.date,
          e.refType,
          e.refId,
          LEDGER_ACCOUNT_LABELS[e.account],
          e.ownerId ? ownerMap.get(e.ownerId) ?? e.ownerId : '-',
          fromMinorUnits(e.debitMinor, currency),
          fromMinorUnits(e.creditMinor, currency),
          e.memo,
          e.reversalOfEntryId ?? '-',
        ]);
      }
    }
    return buildCsv(headers, rows);
  },

  exportTrialBalanceCsv(
    actor: User,
    report: TrialBalanceReport,
    currency: CurrencyCode
  ): string {
    assertCan(actor, 'export', 'ledger');
    const headers = [
      'Account',
      `Total Debit (${currency})`,
      `Total Credit (${currency})`,
      `Net Balance (${currency})`,
    ];
    const rows: Array<Array<string | number>> = report.rows.map((r) => [
      r.label,
      fromMinorUnits(r.debitMinor, currency),
      fromMinorUnits(r.creditMinor, currency),
      fromMinorUnits(r.netMinor, currency),
    ]);
    rows.push([
      'TOTAL',
      fromMinorUnits(report.totalDebitsMinor, currency),
      fromMinorUnits(report.totalCreditsMinor, currency),
      fromMinorUnits(report.totalDebitsMinor - report.totalCreditsMinor, currency),
    ]);
    return buildCsv(headers, rows);
  },
};
