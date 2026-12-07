/**
 * Billing, Payments, Cheques, Receipts, Late Fees, Refunds, and Gateway Orchestration Service.
 * All mutations enforce organization scoping, role/building permissions, integer minor-unit math,
 * pure deriveInvoiceStatus derivation, and balanced double-entry ledger transactions.
 */
import type {
  BillingSettings,
  Building,
  Cheque,
  ChequeStatus,
  CurrencyCode,
  Document,
  GatewaySession,
  Invoice,
  InvoiceStatus,
  InvoiceType,
  Lease,
  LedgerEntry,
  Organization,
  Payment,
  PaymentMethod,
  PaymentStatus,
  Receipt,
  TenantProfile,
  Unit,
  User,
} from '@/src/domain/types';
import { buildCsv } from '@/src/lib/csv';
import { todayIsoDate } from '@/src/lib/date';
import { AuthorizationError, TenantIsolationError, ValidationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import {
  computeBalanceMinor,
  DEFAULT_BILLING_SETTINGS,
  deriveInvoiceStatus,
  getOrgBillingSettings,
} from '@/src/lib/invoiceStatus';
import { fromMinorUnits } from '@/src/lib/money';
import {
  buildingRepository,
  chequeRepository,
  documentRepository,
  gatewaySessionRepository,
  invoiceRepository,
  leaseRepository,
  ledgerRepository,
  organizationRepository,
  paymentRepository,
  receiptRepository,
  tenantRepository,
  unitRepository,
  userRepository,
} from '@/src/repositories';
import { runAtomically } from '@/src/repositories/storageEngine';
import { auditService } from './auditService';
import { ALLOWED_DOCUMENT_MIME_TYPES, MAX_DOCUMENT_BYTES } from './documentService';
import { eventBus } from './eventBus';
import { ledgerService } from './ledgerService';
import { mockGateway } from './mockGateway';
import { notificationService } from './notificationService';
import { assertCan } from './permissionService';

export interface EnrichedInvoiceRow {
  invoice: Invoice;
  unit: Unit | null;
  building: Building | null;
  tenant: TenantProfile | null;
  lease: Lease | null;
  lateFeeChild: Invoice | null;
}

export interface EnrichedPaymentRow {
  payment: Payment;
  invoice: Invoice | null;
  unit: Unit | null;
  building: Building | null;
  tenant: TenantProfile | null;
  receipt: Receipt | null;
  cheque: Cheque | null;
  proofDocument: Document | null;
}

export interface EnrichedChequeRow {
  cheque: Cheque;
  payment: Payment | null;
  invoice: Invoice | null;
  unit: Unit | null;
  building: Building | null;
  tenant: TenantProfile | null;
}

export interface InvoiceDetailBundle {
  invoice: Invoice;
  unit: Unit | null;
  building: Building | null;
  tenant: TenantProfile | null;
  lease: Lease | null;
  payments: Array<{
    payment: Payment;
    receipt: Receipt | null;
    cheque: Cheque | null;
    proofDocument: Document | null;
  }>;
  receipts: Receipt[];
  ledgerEntries: LedgerEntry[];
  childInvoices: Invoice[];
  parentInvoice: Invoice | null;
  activeGatewaySession: GatewaySession | null;
}

export interface PrintableInvoiceBundle {
  organization: Organization;
  invoice: Invoice;
  unit: Unit | null;
  building: Building | null;
  tenant: TenantProfile | null;
  lease: Lease | null;
  payments: Payment[];
}

export interface PrintableReceiptBundle {
  organization: Organization;
  receipt: Receipt;
  payment: Payment;
  invoice: Invoice;
  unit: Unit | null;
  building: Building | null;
  tenant: TenantProfile | null;
}

export interface ProofFileUploadInput {
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
}

export interface RecordManualPaymentInput {
  invoiceId: string;
  amountMinor: number;
  method: 'CASH' | 'BANK_TRANSFER' | 'CHEQUE';
  reference: string;
  receivedDate?: string;
  chequeNumber?: string;
  bankName?: string;
  chequeDate?: string;
  proofFile?: ProofFileUploadInput;
}

export interface InvoiceListFilter {
  status?: InvoiceStatus | 'ALL';
  type?: InvoiceType | 'ALL';
  search?: string;
}

export interface PaymentListFilter {
  status?: PaymentStatus | 'ALL';
  method?: PaymentMethod | 'ALL';
  search?: string;
}

export function calculatePolicyLateFeeMinor(
  invoice: Invoice,
  org: Organization | null | undefined
): number {
  const settings = getOrgBillingSettings(org);
  const policy = settings.lateFeePolicy;
  if (
    policy.type === 'NONE' ||
    invoice.type !== 'RENT' ||
    invoice.status === 'VOID' ||
    invoice.status === 'PAID' ||
    invoice.status === 'DRAFT' ||
    invoice.balanceMinor <= 0
  ) {
    return 0;
  }

  let fee = 0;
  if (policy.type === 'FLAT') {
    fee = policy.amountMinor;
  } else if (policy.type === 'PERCENT') {
    fee = Math.round((invoice.amountMinor * policy.percent) / 100);
  }
  if (policy.capMinor > 0) {
    fee = Math.min(fee, policy.capMinor);
  }
  return Math.max(0, fee);
}

function validateProofFile(proof: ProofFileUploadInput): void {
  if (!proof.name.trim()) {
    throw new ValidationError('Proof document file name is required.');
  }
  if (!ALLOWED_DOCUMENT_MIME_TYPES.has(proof.mimeType)) {
    throw new ValidationError('Proof must be a PDF, JPG, or PNG file.');
  }
  if (!Number.isFinite(proof.sizeBytes) || proof.sizeBytes <= 0) {
    throw new ValidationError('Proof file appears to be empty.');
  }
  if (proof.sizeBytes > MAX_DOCUMENT_BYTES) {
    throw new ValidationError('Proof file exceeds the 5 MB limit.');
  }
  if (!proof.dataUrl.startsWith('data:')) {
    throw new ValidationError('Invalid proof file payload.');
  }
}

function getBuildingStaffIds(orgId: string, buildingId?: string): string[] {
  return userRepository
    .findAll(orgId)
    .filter((u) => {
      if (u.status !== 'ACTIVE') return false;
      if (u.role === 'AGENCY_ADMIN') return true;
      if (u.role === 'BUILDING_MANAGER' && buildingId) {
        return u.assignedBuildingIds.includes(buildingId);
      }
      return false;
    })
    .map((u) => u.id);
}

function assertActorCanViewInvoice(actor: User, invoice: Invoice, unit: Unit | null): void {
  if (actor.role === 'TENANT') {
    const tenant = tenantRepository.findByUserId(actor.id, actor.organizationId);
    if (!tenant || tenant.id !== invoice.tenantId) {
      throw new AuthorizationError('You do not have access to this invoice.');
    }
    return;
  }
  assertCan(actor, 'view', 'invoice', unit?.buildingId);
}

export const billingService = {
  getBillingSettings(actor: User): BillingSettings {
    if (!actor) throw new AuthorizationError('Authentication required.');
    if (actor.role === 'SUPER_ADMIN') {
      return DEFAULT_BILLING_SETTINGS;
    }
    const org = organizationRepository.findById(actor.organizationId);
    return getOrgBillingSettings(org);
  },

  updateBillingSettings(actor: User, input: BillingSettings): BillingSettings {
    assertCan(actor, 'update', 'billing_settings');
    const org = organizationRepository.findById(actor.organizationId);
    if (!org) {
      throw new TenantIsolationError('Organization not found.');
    }

    if (!Number.isFinite(input.commissionPercent) || input.commissionPercent < 0 || input.commissionPercent > 50) {
      throw new ValidationError('Agency commission percentage must be between 0% and 50%.');
    }
    if (!Number.isInteger(input.lateFeePolicy.amountMinor) || input.lateFeePolicy.amountMinor < 0) {
      throw new ValidationError('Flat late fee amount must be a whole non-negative minor unit integer.');
    }
    if (!Number.isFinite(input.lateFeePolicy.percent) || input.lateFeePolicy.percent < 0 || input.lateFeePolicy.percent > 50) {
      throw new ValidationError('Late fee percentage must be between 0% and 50%.');
    }
    if (!Number.isInteger(input.lateFeePolicy.graceDays) || input.lateFeePolicy.graceDays < 0 || input.lateFeePolicy.graceDays > 60) {
      throw new ValidationError('Late fee grace days must be between 0 and 60.');
    }
    if (!Number.isInteger(input.lateFeePolicy.capMinor) || input.lateFeePolicy.capMinor < 0) {
      throw new ValidationError('Late fee cap must be a whole non-negative minor unit integer.');
    }
    if (!Number.isInteger(input.minPartialPaymentMinor) || input.minPartialPaymentMinor < 0) {
      throw new ValidationError('Minimum partial payment must be a whole non-negative minor unit integer.');
    }
    if (!Number.isInteger(input.chequeBounceFeeMinor) || input.chequeBounceFeeMinor < 0) {
      throw new ValidationError('Cheque bounce fee must be a whole non-negative minor unit integer.');
    }
    if (!Number.isInteger(input.refundWaiveAdminThresholdMinor) || input.refundWaiveAdminThresholdMinor < 0) {
      throw new ValidationError('Dual-approval threshold must be a whole non-negative minor unit integer.');
    }
    if (!input.enabledPaymentMethods || input.enabledPaymentMethods.length === 0) {
      throw new ValidationError('At least one payment method must remain enabled.');
    }

    const before = getOrgBillingSettings(org);
    const cleanCollectionPolicy = input.collectionPolicy ?? before.collectionPolicy;
    const clean: BillingSettings = {
      lateFeePolicy: {
        type: input.lateFeePolicy.type,
        amountMinor: Math.round(input.lateFeePolicy.amountMinor),
        percent: Number(input.lateFeePolicy.percent),
        graceDays: Math.round(input.lateFeePolicy.graceDays),
        capMinor: Math.round(input.lateFeePolicy.capMinor),
        appliesTo: 'RENT',
      },
      commissionPercent: Number(input.commissionPercent),
      allowPartialPayments: Boolean(input.allowPartialPayments),
      minPartialPaymentMinor: Math.round(input.minPartialPaymentMinor),
      enabledPaymentMethods: Array.from(new Set(input.enabledPaymentMethods)),
      chequeBounceFeeMinor: Math.round(input.chequeBounceFeeMinor),
      lateFeeIncomeSharedWithOwner: Boolean(input.lateFeeIncomeSharedWithOwner),
      refundWaiveAdminThresholdMinor: Math.round(input.refundWaiveAdminThresholdMinor),
      collectionPolicy: cleanCollectionPolicy
        ? {
            friendlyDaysAfterDue: Math.max(1, Math.round(cleanCollectionPolicy.friendlyDaysAfterDue)),
            firmDaysAfterDue: Math.max(2, Math.round(cleanCollectionPolicy.firmDaysAfterDue)),
            finalNoticeDaysAfterDue: Math.max(
              3,
              Math.round(cleanCollectionPolicy.finalNoticeDaysAfterDue)
            ),
            cooldownDays: Math.max(1, Math.round(cleanCollectionPolicy.cooldownDays)),
          }
        : undefined,
    };

    organizationRepository.update(org.id, clean);

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'ORGANIZATION',
      entityId: org.id,
      before: { billingSettings: before },
      after: { billingSettings: clean },
    });

    eventBus.emit('organization.updated', {
      organizationId: actor.organizationId,
      entityId: org.id,
      actorId: actor.id,
      data: { updatedSection: 'billingSettings' },
    });

    return clean;
  },

  listInvoices(actor: User, filter: InvoiceListFilter = {}): EnrichedInvoiceRow[] {
    assertCan(actor, 'view', 'invoice');

    const invoices = invoiceRepository.findAll(actor.organizationId);
    const units = unitRepository.findAll(actor.organizationId);
    const buildings = buildingRepository.findAll(actor.organizationId);
    const tenants = tenantRepository.findAll(actor.organizationId);
    const leases = leaseRepository.findAll(actor.organizationId);

    const unitMap = new Map(units.map((u) => [u.id, u]));
    const buildingMap = new Map(buildings.map((b) => [b.id, b]));
    const tenantMap = new Map(tenants.map((t) => [t.id, t]));
    const leaseMap = new Map(leases.map((l) => [l.id, l]));
    const lateFeeByParent = new Map<string, Invoice>();
    for (const inv of invoices) {
      if (inv.type === 'LATE_FEE' && inv.parentInvoiceId && inv.status !== 'VOID') {
        lateFeeByParent.set(inv.parentInvoiceId, inv);
      }
    }

    const allowedBuildings =
      actor.role === 'BUILDING_MANAGER' ? new Set(actor.assignedBuildingIds) : null;
    const search = filter.search?.trim().toLowerCase() ?? '';

    return invoices
      .filter((inv) => {
        const unit = unitMap.get(inv.unitId);
        if (allowedBuildings && (!unit || !allowedBuildings.has(unit.buildingId))) {
          return false;
        }
        if (filter.status && filter.status !== 'ALL' && inv.status !== filter.status) {
          return false;
        }
        if (filter.type && filter.type !== 'ALL' && inv.type !== filter.type) {
          return false;
        }
        if (search) {
          const tenant = tenantMap.get(inv.tenantId);
          const building = unit ? buildingMap.get(unit.buildingId) : undefined;
          const hay =
            `${inv.number} ${inv.type} ${unit?.unitNumber ?? ''} ${building?.name ?? ''} ${tenant?.fullName ?? ''}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .map((invoice) => {
        const unit = unitMap.get(invoice.unitId) ?? null;
        const building = unit ? buildingMap.get(unit.buildingId) ?? null : null;
        const tenant = tenantMap.get(invoice.tenantId) ?? null;
        const lease = leaseMap.get(invoice.leaseId) ?? null;
        return {
          invoice,
          unit,
          building,
          tenant,
          lease,
          lateFeeChild: lateFeeByParent.get(invoice.id) ?? null,
        };
      })
      .sort((a, b) => b.invoice.dueDate.localeCompare(a.invoice.dueDate));
  },

  getInvoiceDetailBundle(actor: User, invoiceId: string): InvoiceDetailBundle {
    const invoice = invoiceRepository.findById(invoiceId, actor.organizationId);
    if (!invoice) {
      throw new TenantIsolationError('Invoice not found in your organization.');
    }
    const unit = unitRepository.findById(invoice.unitId, actor.organizationId);
    assertActorCanViewInvoice(actor, invoice, unit);

    const building = unit
      ? buildingRepository.findById(unit.buildingId, actor.organizationId)
      : null;
    const tenant = tenantRepository.findById(invoice.tenantId, actor.organizationId);
    const lease = leaseRepository.findById(invoice.leaseId, actor.organizationId);

    const payments = paymentRepository
      .findAllByInvoice(invoice.id, actor.organizationId)
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
    const receipts = receiptRepository
      .findAllByInvoice(invoice.id, actor.organizationId)
      .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
    const cheques = chequeRepository.findAll(actor.organizationId);
    const chequeByPayment = new Map(cheques.map((c) => [c.paymentId, c]));
    const receiptByPayment = new Map(receipts.map((r) => [r.paymentId, r]));

    const enrichedPayments = payments.map((p) => ({
      payment: p,
      receipt: receiptByPayment.get(p.id) ?? null,
      cheque: chequeByPayment.get(p.id) ?? null,
      proofDocument: p.proofDocumentId
        ? documentRepository.findById(p.proofDocumentId, actor.organizationId)
        : null,
    }));

    const paymentIds = new Set(payments.map((p) => p.id));
    const chequeIds = new Set(
      enrichedPayments.map((ep) => ep.cheque?.id).filter((id): id is string => Boolean(id))
    );
    const ledgerEntries = ledgerRepository
      .findAll(actor.organizationId)
      .filter(
        (e) =>
          e.refId === invoice.id ||
          (e.refType === 'PAYMENT' && paymentIds.has(e.refId)) ||
          (e.refType === 'REFUND' && paymentIds.has(e.refId)) ||
          (e.refType === 'CHEQUE_BOUNCE' && chequeIds.has(e.refId))
      );

    const allInvoices = invoiceRepository.findAll(actor.organizationId);
    const childInvoices = allInvoices.filter((i) => i.parentInvoiceId === invoice.id);
    const parentInvoice = invoice.parentInvoiceId
      ? invoiceRepository.findById(invoice.parentInvoiceId, actor.organizationId)
      : null;

    const nowIso = new Date().toISOString();
    const activeGatewaySession =
      gatewaySessionRepository
        .findByInvoiceId(invoice.id, actor.organizationId)
        .find(
          (s) =>
            (s.status === 'OPEN' && s.expiresAt > nowIso) ||
            s.status === 'PENDING_CONFIRMATION'
        ) ?? null;

    return {
      invoice,
      unit,
      building,
      tenant,
      lease,
      payments: enrichedPayments,
      receipts,
      ledgerEntries,
      childInvoices,
      parentInvoice,
      activeGatewaySession,
    };
  },

  voidInvoice(actor: User, invoiceId: string, reason: string): Invoice {
    const invoice = invoiceRepository.findById(invoiceId, actor.organizationId);
    if (!invoice) {
      throw new TenantIsolationError('Invoice not found in your organization.');
    }
    const unit = unitRepository.findById(invoice.unitId, actor.organizationId);
    assertCan(actor, 'update', 'invoice', unit?.buildingId);

    if (!reason.trim()) {
      throw new ValidationError('Please provide a reason for voiding this invoice.');
    }
    if (invoice.status === 'VOID') {
      throw new ValidationError('This invoice is already void.');
    }
    if (invoice.paidMinor > 0) {
      throw new ValidationError(
        'Invoices with recorded payments cannot be voided. Issue a refund on the payment instead.'
      );
    }

    return runAtomically(() => {
      const updated = invoiceRepository.update(
        invoice.id,
        { status: 'VOID', balanceMinor: 0 },
        actor.organizationId
      );

      ledgerService.postInvoiceReversal(
        invoice,
        'VOID',
        reason.trim(),
        todayIsoDate()
      );

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'VOID',
        entity: 'INVOICE',
        entityId: invoice.id,
        before: { status: invoice.status, balanceMinor: invoice.balanceMinor },
        after: {
          buildingId: unit?.buildingId,
          status: 'VOID',
          balanceMinor: 0,
          reason: reason.trim(),
        },
      });

      eventBus.emit('invoice.voided', {
        organizationId: actor.organizationId,
        entityId: invoice.id,
        actorId: actor.id,
        data: {
          invoiceNumber: invoice.number,
          type: invoice.type,
          reason: reason.trim(),
        },
      });

      return updated;
    });
  },

  sendInvoiceReminder(actor: User, invoiceId: string): { notified: boolean } {
    const invoice = invoiceRepository.findById(invoiceId, actor.organizationId);
    if (!invoice) {
      throw new TenantIsolationError('Invoice not found in your organization.');
    }
    const unit = unitRepository.findById(invoice.unitId, actor.organizationId);
    assertCan(actor, 'update', 'invoice', unit?.buildingId);

    if (invoice.status === 'VOID' || invoice.status === 'PAID') {
      throw new ValidationError('Reminders cannot be sent for VOID or PAID invoices.');
    }

    const tenant = tenantRepository.findById(invoice.tenantId, actor.organizationId);
    const org = organizationRepository.findById(actor.organizationId);
    const currency = org?.currency ?? 'AED';
    const locale = org?.locale ?? 'en-AE';

    let notified = false;
    if (tenant?.userId) {
      notificationService.notifyUsers({
        organizationId: actor.organizationId,
        actorId: actor.id,
        userIds: [tenant.userId],
        title: `Payment reminder: ${invoice.number}`,
        body: `Balance of ${fromMinorUnits(invoice.balanceMinor, currency).toLocaleString(locale)} ${currency} is due on ${invoice.dueDate}.`,
        link: '/portal',
      });
      notified = true;
    }

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'REMINDER',
      entity: 'INVOICE',
      entityId: invoice.id,
      before: null,
      after: {
        buildingId: unit?.buildingId,
        invoiceNumber: invoice.number,
        tenantId: invoice.tenantId,
        notified,
      },
    });

    eventBus.emit('reminder.sent', {
      organizationId: actor.organizationId,
      entityId: invoice.id,
      actorId: actor.id,
      data: {
        invoiceNumber: invoice.number,
        tenantId: invoice.tenantId,
        dueDate: invoice.dueDate,
        balanceMinor: invoice.balanceMinor,
        manual: true,
      },
    });

    return { notified };
  },

  applyLateFee(actor: User, invoiceId: string, customAmountMinor?: number): Invoice {
    const invoice = invoiceRepository.findById(invoiceId, actor.organizationId);
    if (!invoice) {
      throw new TenantIsolationError('Invoice not found in your organization.');
    }
    const unit = unitRepository.findById(invoice.unitId, actor.organizationId);
    assertCan(actor, 'update', 'invoice', unit?.buildingId);

    if (invoice.type !== 'RENT') {
      throw new ValidationError('Late fees can only be applied to RENT invoices.');
    }
    if (invoice.status === 'VOID' || invoice.status === 'PAID' || invoice.status === 'DRAFT') {
      throw new ValidationError(`Late fee cannot be applied to a ${invoice.status} invoice.`);
    }
    if (invoice.balanceMinor <= 0) {
      throw new ValidationError('Invoice has no unpaid balance.');
    }

    const idemKey = `latefee_${invoice.id}`;
    if (invoiceRepository.findByIdempotencyKey(idemKey, actor.organizationId)) {
      throw new ValidationError('A late fee has already been assessed on this invoice.');
    }

    const org = organizationRepository.findById(actor.organizationId);
    const feeMinor =
      customAmountMinor !== undefined
        ? Math.round(customAmountMinor)
        : calculatePolicyLateFeeMinor(invoice, org);

    if (!Number.isInteger(feeMinor) || feeMinor <= 0) {
      throw new ValidationError(
        'Configured late fee policy calculates 0. Update Billing Rules or provide a valid fee amount.'
      );
    }

    return runAtomically(() => {
      const today = todayIsoDate();
      const feeInvoice = invoiceRepository.create(
        {
          id: generateId('inv'),
          organizationId: actor.organizationId,
          leaseId: invoice.leaseId,
          unitId: invoice.unitId,
          tenantId: invoice.tenantId,
          number: invoiceRepository.nextInvoiceNumber(Number(today.slice(0, 4)), actor.organizationId),
          type: 'LATE_FEE',
          periodStart: today,
          periodEnd: today,
          amountMinor: feeMinor,
          paidMinor: 0,
          balanceMinor: feeMinor,
          parentInvoiceId: invoice.id,
          dueDate: today,
          status: 'ISSUED',
          idempotencyKey: idemKey,
          createdAt: new Date().toISOString(),
        },
        actor.organizationId
      );

      ledgerService.postInvoiceIssued(feeInvoice, today);

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'CREATE',
        entity: 'INVOICE',
        entityId: feeInvoice.id,
        before: null,
        after: {
          buildingId: unit?.buildingId,
          number: feeInvoice.number,
          type: 'LATE_FEE',
          parentInvoiceId: invoice.id,
          amountMinor: feeMinor,
        },
      });

      eventBus.emit('latefee.applied', {
        organizationId: actor.organizationId,
        entityId: feeInvoice.id,
        actorId: actor.id,
        data: {
          parentInvoiceId: invoice.id,
          parentInvoiceNumber: invoice.number,
          lateFeeInvoiceNumber: feeInvoice.number,
          amountMinor: feeMinor,
        },
      });

      eventBus.emit('invoice.generated', {
        organizationId: actor.organizationId,
        entityId: feeInvoice.id,
        actorId: actor.id,
        data: {
          leaseId: feeInvoice.leaseId,
          number: feeInvoice.number,
          type: feeInvoice.type,
          amountMinor: feeMinor,
        },
      });

      const tenant = tenantRepository.findById(invoice.tenantId, actor.organizationId);
      if (tenant?.userId) {
        notificationService.notifyUsers({
          organizationId: actor.organizationId,
          actorId: actor.id,
          userIds: [tenant.userId],
          title: `Late fee ${feeInvoice.number} applied`,
          body: `A late fee was issued for overdue invoice ${invoice.number}.`,
          link: '/portal',
          dedupeKey: `latefee_ntf_${feeInvoice.id}`,
        });
      }

      return feeInvoice;
    });
  },

  waiveLateFee(actor: User, lateFeeInvoiceId: string, reason: string): Invoice {
    const invoice = invoiceRepository.findById(lateFeeInvoiceId, actor.organizationId);
    if (!invoice) {
      throw new TenantIsolationError('Invoice not found in your organization.');
    }
    const unit = unitRepository.findById(invoice.unitId, actor.organizationId);
    assertCan(actor, 'update', 'invoice', unit?.buildingId);

    if (invoice.type !== 'LATE_FEE') {
      throw new ValidationError('Only LATE_FEE invoices can be waived.');
    }
    if (invoice.status === 'VOID') {
      throw new ValidationError('Late fee invoice is already void/waived.');
    }
    if (invoice.paidMinor > 0) {
      throw new ValidationError('Cannot waive a late fee that has already received payments.');
    }
    if (!reason.trim()) {
      throw new ValidationError('Please provide a reason for waiving the late fee.');
    }

    const org = organizationRepository.findById(actor.organizationId);
    const settings = getOrgBillingSettings(org);
    if (
      invoice.amountMinor > settings.refundWaiveAdminThresholdMinor &&
      actor.role !== 'AGENCY_ADMIN'
    ) {
      throw new AuthorizationError(
        'Waiving a late fee above your agency threshold requires an Agency Admin.'
      );
    }

    return runAtomically(() => {
      const updated = invoiceRepository.update(
        invoice.id,
        { status: 'VOID', balanceMinor: 0 },
        actor.organizationId
      );

      ledgerService.postInvoiceReversal(
        invoice,
        'WAIVE',
        reason.trim(),
        todayIsoDate()
      );

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'WAIVE',
        entity: 'INVOICE',
        entityId: invoice.id,
        before: { status: invoice.status, amountMinor: invoice.amountMinor },
        after: {
          buildingId: unit?.buildingId,
          status: 'VOID',
          reason: reason.trim(),
        },
      });

      eventBus.emit('latefee.waived', {
        organizationId: actor.organizationId,
        entityId: invoice.id,
        actorId: actor.id,
        data: {
          invoiceNumber: invoice.number,
          parentInvoiceId: invoice.parentInvoiceId ?? null,
          amountMinor: invoice.amountMinor,
          reason: reason.trim(),
        },
      });

      return updated;
    });
  },

  recordManualPayment(
    actor: User,
    input: RecordManualPaymentInput
  ): { payment: Payment; receipt: Receipt | null; cheque: Cheque | null } {
    const invoice = invoiceRepository.findById(input.invoiceId, actor.organizationId);
    if (!invoice) {
      throw new TenantIsolationError('Invoice not found in your organization.');
    }
    const unit = unitRepository.findById(invoice.unitId, actor.organizationId);
    assertCan(actor, 'create', 'payment', unit?.buildingId);

    if (invoice.status === 'VOID' || invoice.status === 'DRAFT' || invoice.status === 'PAID') {
      throw new ValidationError(`Cannot record payment for a ${invoice.status} invoice.`);
    }
    if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw new ValidationError('Payment amount must be a positive integer.');
    }
    if (input.amountMinor > invoice.balanceMinor) {
      throw new ValidationError('Payment amount cannot exceed remaining invoice balance.');
    }
    if (!input.reference.trim()) {
      throw new ValidationError('Payment reference number or note is required.');
    }

    const org = organizationRepository.findById(actor.organizationId);
    const settings = getOrgBillingSettings(org);

    if (!settings.enabledPaymentMethods.includes(input.method)) {
      throw new ValidationError(
        `${input.method} payments are currently disabled in Billing Rules.`
      );
    }

    if (input.amountMinor < invoice.balanceMinor) {
      if (!settings.allowPartialPayments) {
        throw new ValidationError('Partial payments are disabled by agency billing policy.');
      }
      if (
        settings.minPartialPaymentMinor > 0 &&
        input.amountMinor < settings.minPartialPaymentMinor
      ) {
        throw new ValidationError('Amount is below the minimum allowed partial payment.');
      }
    }

    if (input.method === 'CHEQUE') {
      if (!input.chequeNumber?.trim() || !input.bankName?.trim() || !input.chequeDate?.trim()) {
        throw new ValidationError('Cheque number, bank name, and cheque date are required.');
      }
    }

    if (input.proofFile) {
      validateProofFile(input.proofFile);
    }

    const lease = leaseRepository.findById(invoice.leaseId, actor.organizationId);
    const graceDays = lease?.gracePeriodDays ?? 0;
    const today = todayIsoDate();
    const receivedIso = input.receivedDate
      ? `${input.receivedDate}T12:00:00.000Z`
      : new Date().toISOString();

    return runAtomically(() => {
      const paymentId = generateId('pay');
      let proofDocumentId: string | undefined;

      if (input.proofFile) {
        const doc = documentRepository.create(
          {
            id: generateId('doc'),
            organizationId: actor.organizationId,
            entityType: 'PAYMENT',
            entityId: paymentId,
            name: input.proofFile.name.trim(),
            mimeType: input.proofFile.mimeType,
            sizeBytes: Math.round(input.proofFile.sizeBytes),
            dataUrl: input.proofFile.dataUrl,
            uploadedBy: actor.id,
            createdAt: new Date().toISOString(),
          },
          actor.organizationId
        );
        proofDocumentId = doc.id;
      }

      if (input.method === 'CHEQUE') {
        const payment = paymentRepository.create(
          {
            id: paymentId,
            organizationId: actor.organizationId,
            invoiceId: invoice.id,
            leaseId: invoice.leaseId,
            tenantId: invoice.tenantId,
            unitId: invoice.unitId,
            amountMinor: input.amountMinor,
            method: 'CHEQUE',
            status: 'PENDING',
            source: 'MANUAL',
            reference: input.reference.trim(),
            proofDocumentId,
            receivedAt: receivedIso,
            recordedBy: actor.id,
            refundedMinor: 0,
            idempotencyKey: `manual_${paymentId}`,
          },
          actor.organizationId
        );

        const cheque = chequeRepository.create(
          {
            id: generateId('chq'),
            organizationId: actor.organizationId,
            paymentId: payment.id,
            chequeNumber: input.chequeNumber!.trim(),
            bankName: input.bankName!.trim(),
            chequeDate: input.chequeDate!.trim(),
            status: 'RECEIVED',
            updatedAt: new Date().toISOString(),
          },
          actor.organizationId
        );

        auditService.record({
          organizationId: actor.organizationId,
          actorId: actor.id,
          action: 'CREATE',
          entity: 'CHEQUE',
          entityId: cheque.id,
          before: null,
          after: {
            buildingId: unit?.buildingId,
            chequeNumber: cheque.chequeNumber,
            bankName: cheque.bankName,
            chequeDate: cheque.chequeDate,
            amountMinor: payment.amountMinor,
            invoiceNumber: invoice.number,
          },
        });

        eventBus.emit('cheque.received', {
          organizationId: actor.organizationId,
          entityId: cheque.id,
          actorId: actor.id,
          data: {
            paymentId: payment.id,
            invoiceId: invoice.id,
            invoiceNumber: invoice.number,
            chequeNumber: cheque.chequeNumber,
            chequeDate: cheque.chequeDate,
            amountMinor: payment.amountMinor,
          },
        });

        return { payment, receipt: null, cheque };
      }

      // Immediate settlement for CASH or manual BANK_TRANSFER
      const payment = paymentRepository.create(
        {
          id: paymentId,
          organizationId: actor.organizationId,
          invoiceId: invoice.id,
          leaseId: invoice.leaseId,
          tenantId: invoice.tenantId,
          unitId: invoice.unitId,
          amountMinor: input.amountMinor,
          method: input.method,
          status: 'SUCCEEDED',
          source: 'MANUAL',
          reference: input.reference.trim(),
          proofDocumentId,
          receivedAt: receivedIso,
          recordedBy: actor.id,
          refundedMinor: 0,
          idempotencyKey: `manual_${paymentId}`,
        },
        actor.organizationId
      );

      const nextPaidMinor = invoice.paidMinor + payment.amountMinor;
      const nextBalanceMinor = computeBalanceMinor(invoice.amountMinor, nextPaidMinor);
      const nextStatus = deriveInvoiceStatus(
        {
          status: invoice.status,
          amountMinor: invoice.amountMinor,
          paidMinor: nextPaidMinor,
          dueDate: invoice.dueDate,
        },
        today,
        graceDays
      );

      invoiceRepository.update(
        invoice.id,
        {
          paidMinor: nextPaidMinor,
          balanceMinor: nextBalanceMinor,
          status: nextStatus,
        },
        actor.organizationId
      );

      ledgerService.postPaymentSucceeded(payment, invoice, org);

      const receipt = receiptRepository.create(
        {
          id: generateId('rec'),
          organizationId: actor.organizationId,
          paymentId: payment.id,
          invoiceId: invoice.id,
          number: receiptRepository.nextReceiptNumber(
            Number(receivedIso.slice(0, 4)),
            actor.organizationId
          ),
          amountMinor: payment.amountMinor,
          balanceAfterMinor: nextBalanceMinor,
          issuedAt: new Date().toISOString(),
        },
        actor.organizationId
      );

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'PAYMENT',
        entity: 'PAYMENT',
        entityId: payment.id,
        before: {
          paidMinor: invoice.paidMinor,
          balanceMinor: invoice.balanceMinor,
          status: invoice.status,
        },
        after: {
          buildingId: unit?.buildingId,
          amountMinor: payment.amountMinor,
          method: payment.method,
          receiptNumber: receipt.number,
          invoiceStatus: nextStatus,
        },
      });

      eventBus.emit('payment.succeeded', {
        organizationId: actor.organizationId,
        entityId: payment.id,
        actorId: actor.id,
        data: {
          invoiceId: invoice.id,
          invoiceNumber: invoice.number,
          amountMinor: payment.amountMinor,
          method: payment.method,
          source: 'MANUAL',
        },
      });

      eventBus.emit('receipt.generated', {
        organizationId: actor.organizationId,
        entityId: receipt.id,
        actorId: actor.id,
        data: {
          receiptNumber: receipt.number,
          paymentId: payment.id,
          invoiceId: invoice.id,
          amountMinor: receipt.amountMinor,
        },
      });

      if (nextStatus === 'PAID') {
        eventBus.emit('invoice.paid', {
          organizationId: actor.organizationId,
          entityId: invoice.id,
          actorId: actor.id,
          data: { invoiceNumber: invoice.number, paidMinor: nextPaidMinor },
        });
      } else if (nextStatus === 'PARTIALLY_PAID') {
        eventBus.emit('invoice.partially_paid', {
          organizationId: actor.organizationId,
          entityId: invoice.id,
          actorId: actor.id,
          data: {
            invoiceNumber: invoice.number,
            paidMinor: nextPaidMinor,
            balanceMinor: nextBalanceMinor,
          },
        });
      }

      const tenant = tenantRepository.findById(invoice.tenantId, actor.organizationId);
      if (tenant?.userId) {
        notificationService.notifyUsers({
          organizationId: actor.organizationId,
          actorId: actor.id,
          userIds: [tenant.userId],
          title: `Payment receipt ${receipt.number} issued`,
          body: `Manual payment recorded for ${invoice.number} (${payment.method}).`,
          link: '/portal',
          dedupeKey: `pay_ok_${payment.id}`,
        });
      }

      return { payment, receipt, cheque: null };
    });
  },

  listCheques(actor: User, statusFilter: ChequeStatus | 'ALL' = 'ALL'): EnrichedChequeRow[] {
    assertCan(actor, 'view', 'cheque');

    const cheques = chequeRepository.findAll(actor.organizationId);
    const payments = new Map(
      paymentRepository.findAll(actor.organizationId).map((p) => [p.id, p])
    );
    const invoices = new Map(
      invoiceRepository.findAll(actor.organizationId).map((i) => [i.id, i])
    );
    const units = new Map(unitRepository.findAll(actor.organizationId).map((u) => [u.id, u]));
    const buildings = new Map(
      buildingRepository.findAll(actor.organizationId).map((b) => [b.id, b])
    );
    const tenants = new Map(
      tenantRepository.findAll(actor.organizationId).map((t) => [t.id, t])
    );

    const allowedBuildings =
      actor.role === 'BUILDING_MANAGER' ? new Set(actor.assignedBuildingIds) : null;

    return cheques
      .map((cheque) => {
        const payment = payments.get(cheque.paymentId) ?? null;
        const invoice = payment ? invoices.get(payment.invoiceId) ?? null : null;
        const unit = payment ? units.get(payment.unitId) ?? null : null;
        const building = unit ? buildings.get(unit.buildingId) ?? null : null;
        const tenant = payment ? tenants.get(payment.tenantId) ?? null : null;
        return { cheque, payment, invoice, unit, building, tenant };
      })
      .filter((row) => {
        if (
          allowedBuildings &&
          (!row.unit || !allowedBuildings.has(row.unit.buildingId))
        ) {
          return false;
        }
        if (statusFilter !== 'ALL' && row.cheque.status !== statusFilter) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.cheque.chequeDate.localeCompare(b.cheque.chequeDate));
  },

  depositCheque(actor: User, chequeId: string): Cheque {
    const cheque = chequeRepository.findById(chequeId, actor.organizationId);
    if (!cheque) {
      throw new TenantIsolationError('Cheque not found in your organization.');
    }
    const payment = paymentRepository.findById(cheque.paymentId, actor.organizationId);
    const unit = payment ? unitRepository.findById(payment.unitId, actor.organizationId) : null;
    assertCan(actor, 'update', 'cheque', unit?.buildingId);

    if (cheque.status !== 'RECEIVED') {
      throw new ValidationError('Only RECEIVED cheques can be marked as DEPOSITED.');
    }

    const updated = chequeRepository.update(
      cheque.id,
      { status: 'DEPOSITED', updatedAt: new Date().toISOString() },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'CHEQUE',
      entityId: cheque.id,
      before: { status: cheque.status },
      after: {
        buildingId: unit?.buildingId,
        status: 'DEPOSITED',
        chequeNumber: cheque.chequeNumber,
      },
    });

    return updated;
  },

  clearCheque(actor: User, chequeId: string): { cheque: Cheque; receipt: Receipt } {
    const cheque = chequeRepository.findById(chequeId, actor.organizationId);
    if (!cheque) {
      throw new TenantIsolationError('Cheque not found in your organization.');
    }
    const payment = paymentRepository.findById(cheque.paymentId, actor.organizationId);
    if (!payment) {
      throw new ValidationError('Associated payment record not found.');
    }
    const unit = unitRepository.findById(payment.unitId, actor.organizationId);
    assertCan(actor, 'update', 'cheque', unit?.buildingId);

    if (cheque.status !== 'RECEIVED' && cheque.status !== 'DEPOSITED') {
      throw new ValidationError(`Cannot clear a cheque with status ${cheque.status}.`);
    }

    const invoice = invoiceRepository.findById(payment.invoiceId, actor.organizationId);
    if (!invoice || invoice.status === 'VOID') {
      throw new ValidationError('Target invoice is missing or VOID.');
    }
    if (payment.amountMinor > invoice.balanceMinor) {
      throw new ValidationError(
        'Invoice remaining balance is smaller than the cheque amount.'
      );
    }

    const org = organizationRepository.findById(actor.organizationId);
    const lease = leaseRepository.findById(invoice.leaseId, actor.organizationId);
    const graceDays = lease?.gracePeriodDays ?? 0;
    const today = todayIsoDate();
    const nowIso = new Date().toISOString();

    return runAtomically(() => {
      const updatedCheque = chequeRepository.update(
        cheque.id,
        { status: 'CLEARED', updatedAt: nowIso },
        actor.organizationId
      );
      const updatedPayment = paymentRepository.update(
        payment.id,
        { status: 'SUCCEEDED', receivedAt: nowIso },
        actor.organizationId
      );

      const nextPaidMinor = invoice.paidMinor + updatedPayment.amountMinor;
      const nextBalanceMinor = computeBalanceMinor(invoice.amountMinor, nextPaidMinor);
      const nextStatus = deriveInvoiceStatus(
        {
          status: invoice.status,
          amountMinor: invoice.amountMinor,
          paidMinor: nextPaidMinor,
          dueDate: invoice.dueDate,
        },
        today,
        graceDays
      );

      invoiceRepository.update(
        invoice.id,
        {
          paidMinor: nextPaidMinor,
          balanceMinor: nextBalanceMinor,
          status: nextStatus,
        },
        actor.organizationId
      );

      ledgerService.postPaymentSucceeded(updatedPayment, invoice, org);

      const receipt = receiptRepository.create(
        {
          id: generateId('rec'),
          organizationId: actor.organizationId,
          paymentId: updatedPayment.id,
          invoiceId: invoice.id,
          number: receiptRepository.nextReceiptNumber(
            Number(today.slice(0, 4)),
            actor.organizationId
          ),
          amountMinor: updatedPayment.amountMinor,
          balanceAfterMinor: nextBalanceMinor,
          issuedAt: nowIso,
        },
        actor.organizationId
      );

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'PAYMENT',
        entity: 'CHEQUE',
        entityId: cheque.id,
        before: { status: cheque.status },
        after: {
          buildingId: unit?.buildingId,
          status: 'CLEARED',
          chequeNumber: cheque.chequeNumber,
          receiptNumber: receipt.number,
          invoiceStatus: nextStatus,
        },
      });

      eventBus.emit('cheque.cleared', {
        organizationId: actor.organizationId,
        entityId: cheque.id,
        actorId: actor.id,
        data: {
          paymentId: updatedPayment.id,
          invoiceId: invoice.id,
          invoiceNumber: invoice.number,
          chequeNumber: cheque.chequeNumber,
          amountMinor: updatedPayment.amountMinor,
        },
      });

      eventBus.emit('payment.succeeded', {
        organizationId: actor.organizationId,
        entityId: updatedPayment.id,
        actorId: actor.id,
        data: {
          invoiceId: invoice.id,
          invoiceNumber: invoice.number,
          amountMinor: updatedPayment.amountMinor,
          method: 'CHEQUE',
          source: 'MANUAL',
        },
      });

      eventBus.emit('receipt.generated', {
        organizationId: actor.organizationId,
        entityId: receipt.id,
        actorId: actor.id,
        data: {
          receiptNumber: receipt.number,
          paymentId: updatedPayment.id,
          invoiceId: invoice.id,
          amountMinor: receipt.amountMinor,
        },
      });

      if (nextStatus === 'PAID') {
        eventBus.emit('invoice.paid', {
          organizationId: actor.organizationId,
          entityId: invoice.id,
          actorId: actor.id,
          data: { invoiceNumber: invoice.number, paidMinor: nextPaidMinor },
        });
      } else if (nextStatus === 'PARTIALLY_PAID') {
        eventBus.emit('invoice.partially_paid', {
          organizationId: actor.organizationId,
          entityId: invoice.id,
          actorId: actor.id,
          data: {
            invoiceNumber: invoice.number,
            paidMinor: nextPaidMinor,
            balanceMinor: nextBalanceMinor,
          },
        });
      }

      const tenant = tenantRepository.findById(invoice.tenantId, actor.organizationId);
      if (tenant?.userId) {
        notificationService.notifyUsers({
          organizationId: actor.organizationId,
          actorId: actor.id,
          userIds: [tenant.userId],
          title: `Cheque ${cheque.chequeNumber} cleared`,
          body: `Receipt ${receipt.number} issued for ${invoice.number}.`,
          link: '/portal',
          dedupeKey: `chq_clear_${cheque.id}`,
        });
      }

      return { cheque: updatedCheque, receipt };
    });
  },

  bounceCheque(
    actor: User,
    chequeId: string,
    reason: string
  ): { cheque: Cheque; bounceFeeInvoice: Invoice | null } {
    const cheque = chequeRepository.findById(chequeId, actor.organizationId);
    if (!cheque) {
      throw new TenantIsolationError('Cheque not found in your organization.');
    }
    const payment = paymentRepository.findById(cheque.paymentId, actor.organizationId);
    if (!payment) {
      throw new ValidationError('Associated payment record not found.');
    }
    const unit = unitRepository.findById(payment.unitId, actor.organizationId);
    assertCan(actor, 'update', 'cheque', unit?.buildingId);

    if (cheque.status === 'BOUNCED') {
      throw new ValidationError('This cheque is already marked as BOUNCED.');
    }
    if (!reason.trim()) {
      throw new ValidationError('Please enter a bounce reason (e.g. NSF / signature mismatch).');
    }

    const invoice = invoiceRepository.findById(payment.invoiceId, actor.organizationId);
    if (!invoice) {
      throw new ValidationError('Target invoice not found.');
    }

    const org = organizationRepository.findById(actor.organizationId);
    const settings = getOrgBillingSettings(org);
    const lease = leaseRepository.findById(invoice.leaseId, actor.organizationId);
    const graceDays = lease?.gracePeriodDays ?? 0;
    const today = todayIsoDate();
    const nowIso = new Date().toISOString();

    return runAtomically(() => {
      const wasCleared = cheque.status === 'CLEARED';
      const updatedCheque = chequeRepository.update(
        cheque.id,
        {
          status: 'BOUNCED',
          bounceReason: reason.trim(),
          updatedAt: nowIso,
        },
        actor.organizationId
      );

      paymentRepository.update(
        payment.id,
        {
          status: 'FAILED',
          failureReason: `Cheque bounced: ${reason.trim()}`,
        },
        actor.organizationId
      );

      if (wasCleared) {
        const netToReverse = Math.max(0, payment.amountMinor - payment.refundedMinor);
        if (netToReverse > 0) {
          ledgerService.postPaymentReversal({
            payment,
            reversalAmountMinor: netToReverse,
            priorReversedMinor: payment.refundedMinor,
            refType: 'CHEQUE_BOUNCE',
            refId: cheque.id,
            memoPrefix: `Cheque ${cheque.chequeNumber} bounced (${reason.trim()})`,
            date: today,
          });
        }

        const nextPaidMinor = Math.max(0, invoice.paidMinor - netToReverse);
        const nextBalanceMinor = computeBalanceMinor(invoice.amountMinor, nextPaidMinor);
        const nextStatus = deriveInvoiceStatus(
          {
            status: invoice.status === 'PAID' ? 'ISSUED' : invoice.status,
            amountMinor: invoice.amountMinor,
            paidMinor: nextPaidMinor,
            dueDate: invoice.dueDate,
          },
          today,
          graceDays
        );

        invoiceRepository.update(
          invoice.id,
          {
            paidMinor: nextPaidMinor,
            balanceMinor: nextBalanceMinor,
            status: nextStatus,
          },
          actor.organizationId
        );
      }

      let bounceFeeInvoice: Invoice | null = null;
      if (settings.chequeBounceFeeMinor > 0) {
        const idemKey = `bouncefee_${cheque.id}`;
        if (!invoiceRepository.findByIdempotencyKey(idemKey, actor.organizationId)) {
          bounceFeeInvoice = invoiceRepository.create(
            {
              id: generateId('inv'),
              organizationId: actor.organizationId,
              leaseId: invoice.leaseId,
              unitId: invoice.unitId,
              tenantId: invoice.tenantId,
              number: invoiceRepository.nextInvoiceNumber(
                Number(today.slice(0, 4)),
                actor.organizationId
              ),
              type: 'BOUNCE_FEE',
              periodStart: today,
              periodEnd: today,
              amountMinor: settings.chequeBounceFeeMinor,
              paidMinor: 0,
              balanceMinor: settings.chequeBounceFeeMinor,
              parentInvoiceId: invoice.id,
              dueDate: today,
              status: 'ISSUED',
              idempotencyKey: idemKey,
              createdAt: nowIso,
            },
            actor.organizationId
          );

          ledgerService.postInvoiceIssued(bounceFeeInvoice, today);

          eventBus.emit('invoice.generated', {
            organizationId: actor.organizationId,
            entityId: bounceFeeInvoice.id,
            actorId: actor.id,
            data: {
              leaseId: bounceFeeInvoice.leaseId,
              number: bounceFeeInvoice.number,
              type: bounceFeeInvoice.type,
              amountMinor: bounceFeeInvoice.amountMinor,
              parentInvoiceId: invoice.id,
            },
          });
        }
      }

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'BOUNCE',
        entity: 'CHEQUE',
        entityId: cheque.id,
        before: { status: cheque.status },
        after: {
          buildingId: unit?.buildingId,
          status: 'BOUNCED',
          chequeNumber: cheque.chequeNumber,
          bounceReason: reason.trim(),
          wasCleared,
          bounceFeeInvoiceId: bounceFeeInvoice?.id ?? null,
        },
      });

      eventBus.emit('cheque.bounced', {
        organizationId: actor.organizationId,
        entityId: cheque.id,
        actorId: actor.id,
        data: {
          paymentId: payment.id,
          invoiceId: invoice.id,
          invoiceNumber: invoice.number,
          chequeNumber: cheque.chequeNumber,
          reason: reason.trim(),
          bounceFeeInvoiceId: bounceFeeInvoice?.id ?? null,
        },
      });

      const tenant = tenantRepository.findById(invoice.tenantId, actor.organizationId);
      if (tenant?.userId) {
        notificationService.notifyUsers({
          organizationId: actor.organizationId,
          actorId: actor.id,
          userIds: [tenant.userId],
          title: `Cheque ${cheque.chequeNumber} bounced`,
          body: `Cheque for ${invoice.number} returned (${reason.trim()}).${bounceFeeInvoice ? ` Bounce fee ${bounceFeeInvoice.number} issued.` : ''}`,
          link: '/portal',
          dedupeKey: `chq_bounce_t_${cheque.id}`,
        });
      }

      const staffIds = getBuildingStaffIds(actor.organizationId, unit?.buildingId);
      if (staffIds.length > 0) {
        notificationService.notifyUsers({
          organizationId: actor.organizationId,
          actorId: actor.id,
          userIds: staffIds,
          title: `Cheque ${cheque.chequeNumber} bounced`,
          body: `Cheque for ${invoice.number} marked BOUNCED: ${reason.trim()}.`,
          link: `/billing/invoices/${invoice.id}`,
          dedupeKey: `chq_bounce_s_${cheque.id}`,
        });
      }

      return { cheque: updatedCheque, bounceFeeInvoice };
    });
  },

  listPayments(actor: User, filter: PaymentListFilter = {}): EnrichedPaymentRow[] {
    assertCan(actor, 'view', 'payment');

    const payments = paymentRepository.findAll(actor.organizationId);
    const invoices = new Map(
      invoiceRepository.findAll(actor.organizationId).map((i) => [i.id, i])
    );
    const units = new Map(unitRepository.findAll(actor.organizationId).map((u) => [u.id, u]));
    const buildings = new Map(
      buildingRepository.findAll(actor.organizationId).map((b) => [b.id, b])
    );
    const tenants = new Map(
      tenantRepository.findAll(actor.organizationId).map((t) => [t.id, t])
    );
    const receiptsByPayment = new Map(
      receiptRepository.findAll(actor.organizationId).map((r) => [r.paymentId, r])
    );
    const chequesByPayment = new Map(
      chequeRepository.findAll(actor.organizationId).map((c) => [c.paymentId, c])
    );

    const allowedBuildings =
      actor.role === 'BUILDING_MANAGER' ? new Set(actor.assignedBuildingIds) : null;
    const search = filter.search?.trim().toLowerCase() ?? '';

    return payments
      .map((payment) => {
        const invoice = invoices.get(payment.invoiceId) ?? null;
        const unit = units.get(payment.unitId) ?? null;
        const building = unit ? buildings.get(unit.buildingId) ?? null : null;
        const tenant = tenants.get(payment.tenantId) ?? null;
        const receipt = receiptsByPayment.get(payment.id) ?? null;
        const cheque = chequesByPayment.get(payment.id) ?? null;
        const proofDocument = payment.proofDocumentId
          ? documentRepository.findById(payment.proofDocumentId, actor.organizationId)
          : null;
        return { payment, invoice, unit, building, tenant, receipt, cheque, proofDocument };
      })
      .filter((row) => {
        if (
          allowedBuildings &&
          (!row.unit || !allowedBuildings.has(row.unit.buildingId))
        ) {
          return false;
        }
        if (filter.status && filter.status !== 'ALL' && row.payment.status !== filter.status) {
          return false;
        }
        if (filter.method && filter.method !== 'ALL' && row.payment.method !== filter.method) {
          return false;
        }
        if (search) {
          const hay =
            `${row.payment.reference} ${row.receipt?.number ?? ''} ${row.invoice?.number ?? ''} ${row.tenant?.fullName ?? ''} ${row.unit?.unitNumber ?? ''}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .sort((a, b) => b.payment.receivedAt.localeCompare(a.payment.receivedAt));
  },

  async refundPayment(
    actor: User,
    paymentId: string,
    amountMinor: number,
    reason: string
  ): Promise<Payment> {
    const payment = paymentRepository.findById(paymentId, actor.organizationId);
    if (!payment) {
      throw new TenantIsolationError('Payment not found in your organization.');
    }
    const unit = unitRepository.findById(payment.unitId, actor.organizationId);
    assertCan(actor, 'update', 'payment', unit?.buildingId);

    if (payment.status !== 'SUCCEEDED' && payment.status !== 'PARTIALLY_REFUNDED') {
      throw new ValidationError('Only SUCCEEDED or PARTIALLY_REFUNDED payments can be refunded.');
    }
    if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
      throw new ValidationError('Refund amount must be a positive integer.');
    }
    const refundable = payment.amountMinor - payment.refundedMinor;
    if (amountMinor > refundable) {
      throw new ValidationError('Refund amount exceeds remaining refundable payment balance.');
    }
    if (!reason.trim()) {
      throw new ValidationError('Please provide a reason for the refund.');
    }

    const org = organizationRepository.findById(actor.organizationId);
    const settings = getOrgBillingSettings(org);
    if (
      amountMinor > settings.refundWaiveAdminThresholdMinor &&
      actor.role !== 'AGENCY_ADMIN'
    ) {
      throw new AuthorizationError(
        'Refunding above your agency threshold requires an Agency Admin.'
      );
    }

    if (payment.source === 'GATEWAY' && payment.gatewayRef) {
      await mockGateway.refund(payment.gatewayRef, amountMinor, reason.trim());
      return paymentRepository.findById(payment.id, actor.organizationId)!;
    }

    return runAtomically(() => {
      const invoice = invoiceRepository.findById(payment.invoiceId, actor.organizationId);
      if (!invoice) {
        throw new ValidationError('Target invoice not found.');
      }
      const lease = leaseRepository.findById(invoice.leaseId, actor.organizationId);
      const graceDays = lease?.gracePeriodDays ?? 0;
      const today = todayIsoDate();

      const nextRefunded = payment.refundedMinor + amountMinor;
      const nextStatus: PaymentStatus =
        nextRefunded === payment.amountMinor ? 'REFUNDED' : 'PARTIALLY_REFUNDED';

      const updatedPayment = paymentRepository.update(
        payment.id,
        {
          refundedMinor: nextRefunded,
          status: nextStatus,
          refundReason: reason.trim(),
        },
        actor.organizationId
      );

      const nextPaidMinor = Math.max(0, invoice.paidMinor - amountMinor);
      const nextBalanceMinor = computeBalanceMinor(invoice.amountMinor, nextPaidMinor);
      const nextInvStatus = deriveInvoiceStatus(
        {
          status: invoice.status,
          amountMinor: invoice.amountMinor,
          paidMinor: nextPaidMinor,
          dueDate: invoice.dueDate,
        },
        today,
        graceDays
      );

      invoiceRepository.update(
        invoice.id,
        {
          paidMinor: nextPaidMinor,
          balanceMinor: nextBalanceMinor,
          status: nextInvStatus,
        },
        actor.organizationId
      );

      ledgerService.postPaymentReversal({
        payment,
        reversalAmountMinor: amountMinor,
        priorReversedMinor: payment.refundedMinor,
        refType: 'REFUND',
        refId: payment.id,
        memoPrefix: `Manual refund (${reason.trim()})`,
        date: today,
      });

      auditService.record({
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'REFUND',
        entity: 'PAYMENT',
        entityId: payment.id,
        before: { refundedMinor: payment.refundedMinor, status: payment.status },
        after: {
          buildingId: unit?.buildingId,
          refundedMinor: nextRefunded,
          status: nextStatus,
          reason: reason.trim(),
        },
      });

      eventBus.emit('payment.refunded', {
        organizationId: actor.organizationId,
        entityId: payment.id,
        actorId: actor.id,
        data: {
          invoiceId: invoice.id,
          amountMinor,
          totalRefundedMinor: nextRefunded,
          status: nextStatus,
        },
      });

      return updatedPayment;
    });
  },

  async initiateTenantCheckout(
    actor: User,
    invoiceId: string,
    amountMinor: number,
    method: 'CARD' | 'BANK_TRANSFER'
  ): Promise<{ session: GatewaySession; checkoutUrl: string }> {
    const invoice = invoiceRepository.findById(invoiceId, actor.organizationId);
    if (!invoice) {
      throw new TenantIsolationError('Invoice not found in your organization.');
    }
    const unit = unitRepository.findById(invoice.unitId, actor.organizationId);

    if (actor.role === 'TENANT') {
      const tenant = tenantRepository.findByUserId(actor.id, actor.organizationId);
      if (!tenant || tenant.id !== invoice.tenantId) {
        throw new AuthorizationError('Tenants can only pay their own invoices.');
      }
    } else {
      assertCan(actor, 'create', 'payment', unit?.buildingId);
    }

    if (invoice.status === 'VOID' || invoice.status === 'DRAFT' || invoice.status === 'PAID') {
      throw new ValidationError(`Invoice ${invoice.number} cannot be paid (${invoice.status}).`);
    }
    if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
      throw new ValidationError('Payment amount must be greater than zero.');
    }
    if (amountMinor > invoice.balanceMinor) {
      throw new ValidationError('Payment amount cannot exceed remaining invoice balance.');
    }

    const org = organizationRepository.findById(actor.organizationId);
    const settings = getOrgBillingSettings(org);
    if (!settings.enabledPaymentMethods.includes(method)) {
      throw new ValidationError(`${method} checkout is currently disabled by your agency.`);
    }

    if (amountMinor < invoice.balanceMinor) {
      if (!settings.allowPartialPayments) {
        throw new ValidationError('Partial payments are disabled for this agency.');
      }
      if (
        settings.minPartialPaymentMinor > 0 &&
        amountMinor < settings.minPartialPaymentMinor
      ) {
        throw new ValidationError('Partial payment is below the minimum allowed amount.');
      }
    }

    // Expire any stale OPEN sessions before checking active lock
    const nowIso = new Date().toISOString();
    const existingSessions = gatewaySessionRepository.findByInvoiceId(
      invoice.id,
      actor.organizationId
    );
    for (const sess of existingSessions) {
      if (sess.status === 'OPEN' && sess.expiresAt <= nowIso) {
        gatewaySessionRepository.update(
          sess.id,
          { status: 'EXPIRED' },
          actor.organizationId
        );
      }
    }

    const active = gatewaySessionRepository
      .findByInvoiceId(invoice.id, actor.organizationId)
      .find((s) => s.status === 'OPEN' || s.status === 'PENDING_CONFIRMATION');

    if (active) {
      throw new ValidationError(
        `An active checkout session (${active.id}) is already ${active.status.toLowerCase()} for this invoice. Resume or cancel it first.`
      );
    }

    const sessionId = generateId('gws');
    const nowIso2 = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 30 * 60_000).toISOString();

    const session = gatewaySessionRepository.create(
      {
        id: sessionId,
        organizationId: actor.organizationId,
        invoiceId: invoice.id,
        amountMinor,
        method,
        status: 'OPEN',
        expiresAt,
        createdBy: actor.id,
        createdAt: nowIso2,
      },
      actor.organizationId
    );

    const providerSession = await mockGateway.createCheckoutSession({
      sessionId: session.id,
      organizationId: actor.organizationId,
      organizationName: org?.name ?? 'RentFlow Agency',
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      amountMinor,
      currency: org?.currency ?? 'AED',
      method,
      expiresAt,
    });

    eventBus.emit('payment.initiated', {
      organizationId: actor.organizationId,
      entityId: session.id,
      actorId: actor.id,
      data: {
        invoiceId: invoice.id,
        invoiceNumber: invoice.number,
        amountMinor,
        method,
      },
    });

    return { session, checkoutUrl: providerSession.checkoutUrl };
  },

  async cancelOpenGatewaySession(actor: User, sessionId: string): Promise<GatewaySession> {
    const session = gatewaySessionRepository.findById(sessionId, actor.organizationId);
    if (!session) {
      throw new TenantIsolationError('Checkout session not found.');
    }
    const invoice = invoiceRepository.findById(session.invoiceId, actor.organizationId);
    if (!invoice) {
      throw new TenantIsolationError('Invoice not found.');
    }
    const unit = unitRepository.findById(invoice.unitId, actor.organizationId);
    assertActorCanViewInvoice(actor, invoice, unit);

    if (session.status !== 'OPEN') {
      throw new ValidationError('Only OPEN checkout sessions can be cancelled.');
    }
    const updated = gatewaySessionRepository.update(
      session.id,
      { status: 'EXPIRED', failureReason: 'Cancelled by user' },
      actor.organizationId
    );
    await mockGateway.getSession(session.id).then(async (ps) => {
      if (ps && ps.status === 'OPEN') {
        const { mockGatewayActions } = await import('./mockGateway');
        await mockGatewayActions.cancelOrExpireSession(session.id);
      }
    });
    return updated;
  },

  getPrintableInvoiceBundle(actor: User, invoiceId: string): PrintableInvoiceBundle {
    const invoice = invoiceRepository.findById(invoiceId, actor.organizationId);
    if (!invoice) {
      throw new TenantIsolationError('Invoice not found.');
    }
    const unit = unitRepository.findById(invoice.unitId, actor.organizationId);
    assertActorCanViewInvoice(actor, invoice, unit);

    const org = organizationRepository.findById(actor.organizationId);
    if (!org) throw new TenantIsolationError('Organization not found.');

    const building = unit
      ? buildingRepository.findById(unit.buildingId, actor.organizationId)
      : null;
    const tenant = tenantRepository.findById(invoice.tenantId, actor.organizationId);
    const lease = leaseRepository.findById(invoice.leaseId, actor.organizationId);
    const payments = paymentRepository
      .findAllByInvoice(invoice.id, actor.organizationId)
      .filter(
        (p) =>
          p.status === 'SUCCEEDED' ||
          p.status === 'PARTIALLY_REFUNDED' ||
          p.status === 'REFUNDED'
      );

    return { organization: org, invoice, unit, building, tenant, lease, payments };
  },

  getPrintableReceiptBundle(actor: User, receiptId: string): PrintableReceiptBundle {
    const receipt = receiptRepository.findById(receiptId, actor.organizationId);
    if (!receipt) {
      throw new TenantIsolationError('Receipt not found.');
    }
    const payment = paymentRepository.findById(receipt.paymentId, actor.organizationId);
    const invoice = invoiceRepository.findById(receipt.invoiceId, actor.organizationId);
    if (!payment || !invoice) {
      throw new TenantIsolationError('Receipt payment or invoice record not found.');
    }
    const unit = unitRepository.findById(invoice.unitId, actor.organizationId);
    assertActorCanViewInvoice(actor, invoice, unit);

    const org = organizationRepository.findById(actor.organizationId);
    if (!org) throw new TenantIsolationError('Organization not found.');

    const building = unit
      ? buildingRepository.findById(unit.buildingId, actor.organizationId)
      : null;
    const tenant = tenantRepository.findById(invoice.tenantId, actor.organizationId);

    return { organization: org, receipt, payment, invoice, unit, building, tenant };
  },

  exportInvoicesCsv(
    actor: User,
    rows: EnrichedInvoiceRow[],
    currency: CurrencyCode
  ): string {
    assertCan(actor, 'export', 'invoice');
    const headers = [
      'Invoice #',
      'Type',
      'Building',
      'Unit',
      'Tenant',
      'Due Date',
      `Amount (${currency})`,
      `Paid (${currency})`,
      `Balance (${currency})`,
      'Status',
    ];
    const data = rows.map((r) => [
      r.invoice.number,
      r.invoice.type,
      r.building?.name ?? '-',
      r.unit?.unitNumber ?? '-',
      r.tenant?.fullName ?? '-',
      r.invoice.dueDate,
      fromMinorUnits(r.invoice.amountMinor, currency),
      fromMinorUnits(r.invoice.paidMinor, currency),
      fromMinorUnits(r.invoice.balanceMinor, currency),
      r.invoice.status,
    ]);
    return buildCsv(headers, data);
  },

  exportPaymentsCsv(
    actor: User,
    rows: EnrichedPaymentRow[],
    currency: CurrencyCode
  ): string {
    assertCan(actor, 'export', 'payment');
    const headers = [
      'Receipt #',
      'Invoice #',
      'Tenant',
      'Unit',
      'Method',
      'Source',
      `Amount (${currency})`,
      `Refunded (${currency})`,
      'Status',
      'Reference',
      'Received At',
    ];
    const data = rows.map((r) => [
      r.receipt?.number ?? '-',
      r.invoice?.number ?? '-',
      r.tenant?.fullName ?? '-',
      r.unit?.unitNumber ?? '-',
      r.payment.method,
      r.payment.source,
      fromMinorUnits(r.payment.amountMinor, currency),
      fromMinorUnits(r.payment.refundedMinor, currency),
      r.payment.status,
      r.payment.reference,
      r.payment.receivedAt,
    ]);
    return buildCsv(headers, data);
  },

  exportChequesCsv(
    actor: User,
    rows: EnrichedChequeRow[],
    currency: CurrencyCode
  ): string {
    assertCan(actor, 'export', 'cheque');
    const headers = [
      'Cheque #',
      'Bank Name',
      'Cheque Date',
      'Tenant',
      'Unit',
      'Invoice #',
      `Amount (${currency})`,
      'Status',
      'Bounce Reason',
    ];
    const data = rows.map((r) => [
      r.cheque.chequeNumber,
      r.cheque.bankName,
      r.cheque.chequeDate,
      r.tenant?.fullName ?? '-',
      r.unit?.unitNumber ?? '-',
      r.invoice?.number ?? '-',
      r.payment ? fromMinorUnits(r.payment.amountMinor, currency) : 0,
      r.cheque.status,
      r.cheque.bounceReason ?? '-',
    ]);
    return buildCsv(headers, data);
  },
};
