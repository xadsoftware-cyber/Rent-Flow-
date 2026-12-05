/**
 * Signed Webhook Handler Service.
 * Only channel through which MockGateway (or any PaymentGateway) updates
 * RentFlow payments, invoices, ledger, receipts, notifications, and events.
 * Guarantees signature verification, idempotency via ProcessedWebhook,
 * out-of-order resilience, amount validation, and atomic rollback on failure.
 */
import type { Invoice, Payment, Receipt } from '@/src/domain/types';
import { todayIsoDate } from '@/src/lib/date';
import { ValidationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import { computeBalanceMinor, deriveInvoiceStatus } from '@/src/lib/invoiceStatus';
import {
  gatewaySessionRepository,
  invoiceRepository,
  leaseRepository,
  organizationRepository,
  paymentRepository,
  processedWebhookRepository,
  receiptRepository,
  tenantRepository,
  unitRepository,
  userRepository,
} from '@/src/repositories';
import { runAtomically } from '@/src/repositories/storageEngine';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { ledgerService } from './ledgerService';
import type { MockWebhookPayload } from './mockGateway';
import { mockGateway } from './mockGateway';
import { notificationService } from './notificationService';

export interface WebhookHandleResult {
  accepted: boolean;
  duplicate?: boolean;
  ignoredOutOfOrder?: boolean;
  reason?: string;
}

function collectRecipientsForInvoice(
  orgId: string,
  invoice: Invoice
): { tenantUserId: string | null; staffUserIds: string[] } {
  const tenant = tenantRepository.findById(invoice.tenantId, orgId);
  const tenantUserId = tenant?.userId ?? null;

  const unit = unitRepository.findById(invoice.unitId, orgId);
  const staff = userRepository.findAll(orgId).filter((u) => {
    if (u.status !== 'ACTIVE') return false;
    if (u.role === 'AGENCY_ADMIN') return true;
    if (u.role === 'BUILDING_MANAGER' && unit) {
      return u.assignedBuildingIds.includes(unit.buildingId);
    }
    return false;
  });
  return {
    tenantUserId,
    staffUserIds: Array.from(new Set(staff.map((s) => s.id))),
  };
}

export const webhookHandlerService = {
  async handleWebhook(rawBody: string, signature: string): Promise<WebhookHandleResult> {
    let parsed: MockWebhookPayload;
    try {
      parsed = JSON.parse(rawBody) as MockWebhookPayload;
    } catch {
      return { accepted: false, reason: 'Malformed webhook JSON payload.' };
    }

    const validSignature = await mockGateway.verifyWebhookSignature(rawBody, signature);
    if (!validSignature) {
      const orgId =
        parsed?.data?.organizationId ??
        (parsed?.data?.sessionId
          ? gatewaySessionRepository.findByIdGlobal(parsed.data.sessionId)?.organizationId
          : undefined);

      if (orgId) {
        eventBus.emit('webhook.rejected', {
          organizationId: orgId,
          entityId: parsed?.data?.sessionId ?? parsed?.eventId ?? 'unknown',
          actorId: 'system_webhook',
          data: {
            eventId: parsed?.eventId ?? 'unknown',
            type: parsed?.type ?? 'unknown',
            reason: 'Invalid HMAC-SHA256 webhook signature',
          },
        });
      }
      return { accepted: false, reason: 'Invalid HMAC-SHA256 webhook signature.' };
    }

    if (!parsed.eventId || !parsed.type || !parsed.data) {
      return { accepted: false, reason: 'Incomplete webhook payload.' };
    }

    // Idempotency: ignore already-processed eventId
    if (processedWebhookRepository.findByEventId(parsed.eventId)) {
      return { accepted: true, duplicate: true, reason: 'Duplicate webhook event ignored.' };
    }

    return runAtomically<WebhookHandleResult>(() => {
      const nowIso = new Date().toISOString();
      const today = todayIsoDate();

      if (parsed.type === 'refund.completed') {
        const payment =
          (parsed.data.gatewayRef
            ? paymentRepository.findByGatewayRefGlobal(parsed.data.gatewayRef)
            : null) ?? null;

        if (!payment) {
          throw new ValidationError('Webhook refund target payment could not be located.');
        }

        const orgId = payment.organizationId;
        const refundAmount = parsed.data.amountMinor;
        const refundable = payment.amountMinor - payment.refundedMinor;
        if (refundAmount <= 0 || refundAmount > refundable) {
          throw new ValidationError('Webhook refund amount exceeds payment refundable balance.');
        }

        const invoice = invoiceRepository.findById(payment.invoiceId, orgId);
        if (!invoice) {
          throw new ValidationError('Target invoice for webhook refund not found.');
        }
        const lease = leaseRepository.findById(invoice.leaseId, orgId);
        const graceDays = lease?.gracePeriodDays ?? 0;

        const nextRefunded = payment.refundedMinor + refundAmount;
        const nextPaymentStatus =
          nextRefunded === payment.amountMinor ? 'REFUNDED' : 'PARTIALLY_REFUNDED';

        paymentRepository.update(
          payment.id,
          {
            refundedMinor: nextRefunded,
            status: nextPaymentStatus,
            refundReason: parsed.data.refundReason ?? payment.refundReason,
          },
          orgId
        );

        const nextPaidMinor = Math.max(0, invoice.paidMinor - refundAmount);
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
          orgId
        );

        ledgerService.postPaymentReversal({
          payment,
          reversalAmountMinor: refundAmount,
          priorReversedMinor: payment.refundedMinor,
          refType: 'REFUND',
          refId: payment.id,
          memoPrefix: `Refund (${parsed.data.refundReason ?? 'Gateway refund'})`,
          date: today,
        });

        auditService.record({
          organizationId: orgId,
          actorId: parsed.data.actorId ?? payment.recordedBy,
          action: 'REFUND',
          entity: 'PAYMENT',
          entityId: payment.id,
          before: { refundedMinor: payment.refundedMinor, status: payment.status },
          after: {
            refundedMinor: nextRefunded,
            status: nextPaymentStatus,
            refundId: parsed.data.refundId ?? null,
          },
        });

        eventBus.emit('payment.refunded', {
          organizationId: orgId,
          entityId: payment.id,
          actorId: parsed.data.actorId ?? payment.recordedBy,
          data: {
            invoiceId: invoice.id,
            amountMinor: refundAmount,
            totalRefundedMinor: nextRefunded,
            status: nextPaymentStatus,
          },
        });

        processedWebhookRepository.create({
          eventId: parsed.eventId,
          organizationId: orgId,
          eventType: parsed.type,
          processedAt: nowIso,
        });

        return { accepted: true };
      }

      // Checkout session events
      const session = gatewaySessionRepository.findByIdGlobal(parsed.data.sessionId);
      if (!session) {
        throw new ValidationError(`Gateway session ${parsed.data.sessionId} not found.`);
      }
      const orgId = session.organizationId;

      if (parsed.data.amountMinor !== session.amountMinor) {
        throw new ValidationError(
          `Webhook amount mismatch (${parsed.data.amountMinor} vs session ${session.amountMinor}).`
        );
      }

      // Out-of-order protection: never downgrade an already COMPLETED session
      if (
        session.status === 'COMPLETED' &&
        (parsed.type === 'checkout.pending' ||
          parsed.type === 'checkout.failed' ||
          parsed.type === 'checkout.expired')
      ) {
        processedWebhookRepository.create({
          eventId: parsed.eventId,
          organizationId: orgId,
          eventType: parsed.type,
          processedAt: nowIso,
        });
        return { accepted: true, ignoredOutOfOrder: true };
      }

      if (parsed.type === 'checkout.expired') {
        gatewaySessionRepository.update(session.id, { status: 'EXPIRED' }, orgId);
        processedWebhookRepository.create({
          eventId: parsed.eventId,
          organizationId: orgId,
          eventType: parsed.type,
          processedAt: nowIso,
        });
        return { accepted: true };
      }

      if (parsed.type === 'checkout.pending') {
        gatewaySessionRepository.update(
          session.id,
          { status: 'PENDING_CONFIRMATION', method: parsed.data.method },
          orgId
        );
        eventBus.emit('payment.pending', {
          organizationId: orgId,
          entityId: session.id,
          actorId: session.createdBy,
          data: {
            invoiceId: session.invoiceId,
            amountMinor: session.amountMinor,
            method: parsed.data.method,
          },
        });
        processedWebhookRepository.create({
          eventId: parsed.eventId,
          organizationId: orgId,
          eventType: parsed.type,
          processedAt: nowIso,
        });
        return { accepted: true };
      }

      const invoice = invoiceRepository.findById(session.invoiceId, orgId);
      if (!invoice) {
        throw new ValidationError('Target invoice no longer exists.');
      }

      if (parsed.type === 'checkout.failed') {
        const reason = parsed.data.failureReason ?? 'payment_declined';
        gatewaySessionRepository.update(
          session.id,
          { status: 'FAILED', failureReason: reason },
          orgId
        );

        const failIdemKey = `gateway_fail_${session.id}`;
        if (!paymentRepository.findByIdempotencyKey(failIdemKey, orgId)) {
          const failedPay = paymentRepository.create(
            {
              id: generateId('pay'),
              organizationId: orgId,
              invoiceId: invoice.id,
              leaseId: invoice.leaseId,
              tenantId: invoice.tenantId,
              unitId: invoice.unitId,
              amountMinor: session.amountMinor,
              method: parsed.data.method,
              status: 'FAILED',
              source: 'GATEWAY',
              gatewaySessionId: session.id,
              gatewayRef: parsed.data.gatewayRef,
              reference: parsed.data.reference ?? session.id,
              receivedAt: nowIso,
              recordedBy: session.createdBy,
              failureReason: reason,
              refundedMinor: 0,
              idempotencyKey: failIdemKey,
            },
            orgId
          );

          eventBus.emit('payment.failed', {
            organizationId: orgId,
            entityId: failedPay.id,
            actorId: session.createdBy,
            data: {
              invoiceId: invoice.id,
              invoiceNumber: invoice.number,
              amountMinor: session.amountMinor,
              reason,
            },
          });
        }

        processedWebhookRepository.create({
          eventId: parsed.eventId,
          organizationId: orgId,
          eventType: parsed.type,
          processedAt: nowIso,
        });
        return { accepted: true };
      }

      // checkout.completed
      const payIdemKey = `gateway_ok_${session.id}`;
      if (paymentRepository.findByIdempotencyKey(payIdemKey, orgId)) {
        gatewaySessionRepository.update(session.id, { status: 'COMPLETED' }, orgId);
        processedWebhookRepository.create({
          eventId: parsed.eventId,
          organizationId: orgId,
          eventType: parsed.type,
          processedAt: nowIso,
        });
        return { accepted: true, duplicate: true };
      }

      if (invoice.status === 'VOID') {
        throw new ValidationError('Cannot apply payment to a VOID invoice.');
      }
      if (invoice.balanceMinor < session.amountMinor) {
        throw new ValidationError(
          'Invoice balance is lower than the incoming payment amount.'
        );
      }

      const org = organizationRepository.findById(orgId);
      const lease = leaseRepository.findById(invoice.leaseId, orgId);
      const unit = unitRepository.findById(invoice.unitId, orgId);
      const graceDays = lease?.gracePeriodDays ?? 0;

      gatewaySessionRepository.update(
        session.id,
        { status: 'COMPLETED', method: parsed.data.method },
        orgId
      );

      const payment: Payment = paymentRepository.create(
        {
          id: generateId('pay'),
          organizationId: orgId,
          invoiceId: invoice.id,
          leaseId: invoice.leaseId,
          tenantId: invoice.tenantId,
          unitId: invoice.unitId,
          amountMinor: session.amountMinor,
          method: parsed.data.method,
          status: 'SUCCEEDED',
          source: 'GATEWAY',
          gatewaySessionId: session.id,
          gatewayRef: parsed.data.gatewayRef,
          reference: parsed.data.reference ?? parsed.data.gatewayRef ?? session.id,
          receivedAt: nowIso,
          recordedBy: session.createdBy,
          refundedMinor: 0,
          idempotencyKey: payIdemKey,
        },
        orgId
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
        orgId
      );

      ledgerService.postPaymentSucceeded(payment, invoice, org);

      const recYear = Number(today.slice(0, 4));
      const receipt: Receipt = receiptRepository.create(
        {
          id: generateId('rec'),
          organizationId: orgId,
          paymentId: payment.id,
          invoiceId: invoice.id,
          number: receiptRepository.nextReceiptNumber(recYear, orgId),
          amountMinor: payment.amountMinor,
          balanceAfterMinor: nextBalanceMinor,
          issuedAt: nowIso,
        },
        orgId
      );

      auditService.record({
        organizationId: orgId,
        actorId: session.createdBy,
        action: 'PAYMENT',
        entity: 'PAYMENT',
        entityId: payment.id,
        before: {
          invoiceNumber: invoice.number,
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
          balanceAfterMinor: nextBalanceMinor,
        },
      });

      eventBus.emit('payment.succeeded', {
        organizationId: orgId,
        entityId: payment.id,
        actorId: session.createdBy,
        data: {
          invoiceId: invoice.id,
          invoiceNumber: invoice.number,
          amountMinor: payment.amountMinor,
          method: payment.method,
          source: 'GATEWAY',
          gatewayRef: payment.gatewayRef,
        },
      });

      eventBus.emit('receipt.generated', {
        organizationId: orgId,
        entityId: receipt.id,
        actorId: session.createdBy,
        data: {
          receiptNumber: receipt.number,
          paymentId: payment.id,
          invoiceId: invoice.id,
          amountMinor: receipt.amountMinor,
        },
      });

      if (nextStatus === 'PAID') {
        eventBus.emit('invoice.paid', {
          organizationId: orgId,
          entityId: invoice.id,
          actorId: session.createdBy,
          data: { invoiceNumber: invoice.number, paidMinor: nextPaidMinor },
        });
      } else if (nextStatus === 'PARTIALLY_PAID') {
        eventBus.emit('invoice.partially_paid', {
          organizationId: orgId,
          entityId: invoice.id,
          actorId: session.createdBy,
          data: {
            invoiceNumber: invoice.number,
            paidMinor: nextPaidMinor,
            balanceMinor: nextBalanceMinor,
          },
        });
      }

      const { tenantUserId, staffUserIds } = collectRecipientsForInvoice(orgId, invoice);
      if (staffUserIds.length > 0) {
        notificationService.notifyUsers({
          organizationId: orgId,
          actorId: session.createdBy,
          userIds: staffUserIds,
          title: `Payment received for ${invoice.number}`,
          body: `Receipt ${receipt.number} issued (${payment.method}). ${nextBalanceMinor === 0 ? 'Paid in full.' : 'Partial balance remaining.'}`,
          link: `/billing/invoices/${invoice.id}`,
          dedupeKey: `pay_ok_${payment.id}`,
        });
      }
      if (tenantUserId && !staffUserIds.includes(tenantUserId)) {
        notificationService.notifyUsers({
          organizationId: orgId,
          actorId: session.createdBy,
          userIds: [tenantUserId],
          title: `Payment receipt ${receipt.number} issued`,
          body: `Your payment for ${invoice.number} (${payment.method}) succeeded.`,
          link: '/portal',
          dedupeKey: `pay_ok_${payment.id}`,
        });
      }

      processedWebhookRepository.create({
        eventId: parsed.eventId,
        organizationId: orgId,
        eventType: parsed.type,
        processedAt: nowIso,
      });

      return { accepted: true };
    });
  },
};
