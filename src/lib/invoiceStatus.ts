/**
 * Pure invoice status derivation & billing default helpers.
 * Used uniformly across Billing, Scheduler, WebhookHandler, Portal, and Dashboards.
 */
import type {
  BillingSettings,
  Invoice,
  InvoiceStatus,
  Organization,
} from '@/src/domain/types';
import { addDaysIso } from './date';

export const DEFAULT_COLLECTION_POLICY = {
  friendlyDaysAfterDue: 1,
  firmDaysAfterDue: 7,
  finalNoticeDaysAfterDue: 21,
  cooldownDays: 7,
};

export const DEFAULT_BILLING_SETTINGS: BillingSettings = {
  lateFeePolicy: {
    type: 'PERCENT',
    amountMinor: 15000,
    percent: 5,
    graceDays: 3,
    capMinor: 100000,
    appliesTo: 'RENT',
  },
  commissionPercent: 10,
  allowPartialPayments: true,
  minPartialPaymentMinor: 50000,
  enabledPaymentMethods: ['CARD', 'BANK_TRANSFER', 'CASH', 'CHEQUE'],
  chequeBounceFeeMinor: 50000,
  lateFeeIncomeSharedWithOwner: false,
  refundWaiveAdminThresholdMinor: 100000,
  collectionPolicy: DEFAULT_COLLECTION_POLICY,
};

export function getOrgBillingSettings(
  org: Partial<Organization> | null | undefined
): BillingSettings {
  return {
    lateFeePolicy: {
      ...DEFAULT_BILLING_SETTINGS.lateFeePolicy,
      ...(org?.lateFeePolicy ?? {}),
      appliesTo: 'RENT',
    },
    commissionPercent: org?.commissionPercent ?? DEFAULT_BILLING_SETTINGS.commissionPercent,
    allowPartialPayments:
      org?.allowPartialPayments ?? DEFAULT_BILLING_SETTINGS.allowPartialPayments,
    minPartialPaymentMinor:
      org?.minPartialPaymentMinor ?? DEFAULT_BILLING_SETTINGS.minPartialPaymentMinor,
    enabledPaymentMethods:
      org?.enabledPaymentMethods && org.enabledPaymentMethods.length > 0
        ? org.enabledPaymentMethods
        : DEFAULT_BILLING_SETTINGS.enabledPaymentMethods,
    chequeBounceFeeMinor:
      org?.chequeBounceFeeMinor ?? DEFAULT_BILLING_SETTINGS.chequeBounceFeeMinor,
    lateFeeIncomeSharedWithOwner:
      org?.lateFeeIncomeSharedWithOwner ??
      DEFAULT_BILLING_SETTINGS.lateFeeIncomeSharedWithOwner,
    refundWaiveAdminThresholdMinor:
      org?.refundWaiveAdminThresholdMinor ??
      DEFAULT_BILLING_SETTINGS.refundWaiveAdminThresholdMinor,
    collectionPolicy: {
      ...DEFAULT_COLLECTION_POLICY,
      ...(org?.collectionPolicy ?? {}),
    },
  };
}

/**
 * Pure status derivation function used everywhere:
 * - VOID stays VOID.
 * - DRAFT stays DRAFT.
 * - balance === 0 -> PAID.
 * - today > dueDate + graceDays and balance > 0 -> OVERDUE.
 * - paidMinor > 0 and not overdue -> PARTIALLY_PAID.
 * - otherwise -> ISSUED.
 */
export function deriveInvoiceStatus(
  invoice: Pick<Invoice, 'status' | 'amountMinor' | 'paidMinor' | 'dueDate'>,
  today: string,
  graceDays: number
): InvoiceStatus {
  if (invoice.status === 'VOID') return 'VOID';
  if (invoice.status === 'DRAFT') return 'DRAFT';

  const paid = Math.max(0, Math.round(invoice.paidMinor ?? 0));
  const balance = Math.max(0, invoice.amountMinor - paid);

  if (balance === 0) return 'PAID';

  const overdueAfter = addDaysIso(invoice.dueDate, Math.max(0, graceDays));
  if (today > overdueAfter) {
    return 'OVERDUE';
  }

  if (paid > 0) {
    return 'PARTIALLY_PAID';
  }

  return 'ISSUED';
}

export function computeBalanceMinor(amountMinor: number, paidMinor: number): number {
  return Math.max(0, amountMinor - Math.max(0, Math.round(paidMinor)));
}
