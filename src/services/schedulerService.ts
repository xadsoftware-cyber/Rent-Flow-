/**
 * Background Scheduler Service.
 * Runs idempotently on app load, every 60 seconds, or on manual trigger from /settings/scheduler.
 * Handles ledger backfill, lease status transitions, pure deriveInvoiceStatus overdue updates,
 * missing invoice backfill, automatic late fees, expired gateway sessions, quiet-hour-aware
 * due reminders, cheque due alerts, 90/60/30-day expiry notices, and auto-renewal drafts.
 */
import type {
  Invoice,
  SchedulerJobName,
  SchedulerJobRun,
  User,
} from '@/src/domain/types';
import { addDaysIso, addMonthsIso, currentYearMonth, diffDaysBetween, todayIsoDate } from '@/src/lib/date';
import { getOrgFinancialSettings } from '@/src/lib/financialSettings';
import { generateId } from '@/src/lib/id';
import { generateLeaseInvoiceSchedule } from '@/src/lib/invoiceSchedule';
import { deriveInvoiceStatus, getOrgBillingSettings } from '@/src/lib/invoiceStatus';
import {
  computeSlaDeadlines,
  getOrgMaintenanceSettings,
} from '@/src/lib/maintenanceSettings';
import {
  assertTicketTransition,
  assertVendorJobTransition,
} from '@/src/lib/maintenanceStateMachine';
import { fromMinorUnits } from '@/src/lib/money';
import {
  accountingPeriodRepository,
  aiSettingsRepository,
  approvalRequestRepository,
  buildingRepository,
  chequeRepository,
  extractionJobRepository,
  gatewaySessionRepository,
  insightRepository,
  integrityCheckRepository,
  invoiceRepository,
  leaseRepository,
  maintenanceTicketRepository,
  messageDraftRepository,
  organizationRepository,
  ownershipRepository,
  ownerRepository,
  ownerStatementRepository,
  paymentRepository,
  recurringTaskRepository,
  schedulerRepository,
  tenantRepository,
  ticketEventRepository,
  unitRepository,
  userRepository,
  vendorJobRepository,
  vendorRepository,
} from '@/src/repositories';
import { accountingPeriodService } from './accountingPeriodService';
import { aiService, getDefaultAiSettings } from './aiService';
import { assistantService } from './assistantService';
import { auditService } from './auditService';
import { calculatePolicyLateFeeMinor } from './billingService';
import { eventBus } from './eventBus';
import { insightService } from './insightService';
import { integrityService } from './integrityService';
import { ledgerService } from './ledgerService';
import { maintenanceService } from './maintenanceService';
import { notificationService } from './notificationService';
import { assertCan } from './permissionService';
import { statementService } from './statementService';

export interface SchedulerJobMetadata {
  jobName: SchedulerJobName;
  label: string;
  description: string;
  cadence: string;
}

export const SCHEDULER_JOBS: SchedulerJobMetadata[] = [
  {
    jobName: 'backfillLedger',
    label: 'Backfill General Ledger',
    description:
      'Idempotently posts missing double-entry AR/income entries for any issued invoice or settled payment lacking ledger lines.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'updateLeaseStatuses',
    label: 'Update Lease Statuses',
    description:
      'Marks ACTIVE leases with <= 60 days remaining as EXPIRING, and past-end ACTIVE/EXPIRING leases as EXPIRED (freeing vacant units).',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'markOverdueInvoices',
    label: 'Derive Overdue Invoice Statuses',
    description:
      'Evaluates unpaid non-void invoices with pure deriveInvoiceStatus(invoice, today, graceDays), emits invoice.overdue, and notifies managers & tenants.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'generateMissingInvoices',
    label: 'Generate Missing Invoices',
    description:
      'Backfills missing deposit or scheduled rent invoices for ACTIVE/EXPIRING leases and posts AR entries to the ledger.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'applyLateFees',
    label: 'Apply Policy Late Fees',
    description:
      'Assesses idempotent LATE_FEE child invoices (FLAT or PERCENT with cap) on overdue RENT invoices past policy grace days.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'expireSessions',
    label: 'Expire Stale Checkout Sessions',
    description:
      'Marks OPEN gateway checkout sessions whose 30-minute expiresAt timestamp has elapsed as EXPIRED.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'sendDueReminders',
    label: 'Send Due Payment Reminders',
    description:
      'Dispatches 7, 3, 1, and 0-day due reminders respecting tenant quiet hours (scheduling for end of quiet window when active).',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'confirmChequesDue',
    label: 'Alert Cheques Due for Deposit',
    description:
      'Alerts agency admins and assigned building managers when RECEIVED post-dated cheques reach their chequeDate.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'createExpiryNotifications',
    label: 'Create Expiry Notifications',
    description:
      'Dispatches one-time notifications at 90, 60, and 30 days prior to lease endDate without duplicate alerts.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'createAutoRenewals',
    label: 'Create Auto-Renewals',
    description:
      'Drafts renewal leases 30 days before expiry for ACTIVE/EXPIRING leases with autoRenew enabled when no renewal exists yet.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'slaWatch',
    label: 'Maintenance SLA Watch',
    description:
      'Flags open maintenance tickets that pass response or resolution SLA deadlines, records SLA_BREACHED events, and alerts managers.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'approvalReminders',
    label: 'Owner Approval Reminders & Escalation',
    description:
      'Sends 24h owner approval reminders and escalates unanswered requests past 48h to agency admins.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'expireApprovals',
    label: 'Expire Stale Owner Approvals',
    description:
      'Marks unanswered PENDING owner approval requests past their expiry window (default 120h) as EXPIRED and notifies staff.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'vendorOfferReminders',
    label: 'Vendor Offer Reminders',
    description:
      'Reminds vendors and notifies managers when OFFERED jobs wait past the configured reminder threshold.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'expireVendorOffers',
    label: 'Expire Unanswered Vendor Offers',
    description:
      'Expires OFFERED vendor jobs past offerExpiresAt and returns the ticket to TRIAGED for reassignment.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'autoCloseCompleted',
    label: 'Auto-Close Completed Tickets',
    description:
      'Closes COMPLETED maintenance tickets after 72h (configurable) unless cost responsibility is still UNDETERMINED.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'generateRecurringTickets',
    label: 'Generate Preventive Maintenance Tickets',
    description:
      'Creates maintenance tickets for active RecurringTasks on or after nextDueDate and advances the schedule cleanly.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'generateDraftStatements',
    label: 'Generate Draft Owner Statements',
    description:
      'Generates monthly DRAFT owner statements when auto-generation is enabled and statementDayOfMonth has been reached.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'statementFinalizationReminder',
    label: 'Statement Finalization Reminder',
    description:
      'Alerts Agency Admins when DRAFT owner statements remain unfinalized for review.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'payoutDueReminder',
    label: 'Owner Payout Due Reminder',
    description:
      'Notifies Agency Admins of owners holding positive OWNER_PAYABLE balances above minimum payout threshold.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'nightlyIntegrityCheck',
    label: 'Nightly Financial Integrity Check',
    description:
      'Runs all 10 automated general-ledger reconciliation checks and notifies admins on any failure.',
    cadence: 'Daily & on demand',
  },
  {
    jobName: 'periodCloseReminder',
    label: 'Accounting Period Close Reminder',
    description:
      'Reminds Agency Admins when prior-month accounting periods are still OPEN with zero pending drafts.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'computeInsights',
    label: 'Compute Portfolio Insights',
    description:
      'Runs 8 deterministic operational & financial anomaly detectors, deduplicates findings, and notifies staff on ALERTs.',
    cadence: 'On load & every 60s',
  },
  {
    jobName: 'dailyCollectionQueue',
    label: 'Daily Rent Collection Queue Scan',
    description:
      'Scans overdue invoices against collection escalation policy and alerts staff when collection drafts await review.',
    cadence: 'Daily & on load',
  },
  {
    jobName: 'aiBudgetMonthlyReset',
    label: 'AI Monthly Budget Reset',
    description:
      'Resets monthly AI budget alert flags cleanly when transitioning into a new calendar month.',
    cadence: 'Monthly & on load',
  },
  {
    jobName: 'cleanupAssistantConversations',
    label: 'Cleanup Expired Assistant History',
    description:
      'Deletes Tenant & Owner assistant conversations older than 30 days.',
    cadence: 'Daily & on demand',
  },
  {
    jobName: 'cleanupExtractionJobs',
    label: 'Cleanup Old Extraction Jobs',
    description:
      'Removes unconfirmed lease extraction jobs older than 30 days to keep storage lean.',
    cadence: 'Daily & on demand',
  },
  {
    jobName: 'aiHealthCheck',
    label: 'AI Provider Health Check',
    description:
      'Checks server-side Gemini availability and updates the admin AI status badge.',
    cadence: 'On load & every 60s',
  },
];

function getOrgRecipientsForLease(
  orgId: string,
  unitId: string,
  buildingId: string,
  tenantId: string,
  includeTenantAndOwner: boolean
): string[] {
  const ids: string[] = [];

  const staff = userRepository.findAll(orgId).filter((u) => {
    if (u.status !== 'ACTIVE') return false;
    if (u.role === 'AGENCY_ADMIN') return true;
    if (u.role === 'BUILDING_MANAGER') return u.assignedBuildingIds.includes(buildingId);
    return false;
  });
  for (const s of staff) ids.push(s.id);

  if (includeTenantAndOwner) {
    const tenant = tenantRepository.findById(tenantId, orgId);
    if (tenant?.userId) ids.push(tenant.userId);

    const shares = ownershipRepository.findAllByUnit(unitId, false, orgId);
    for (const sh of shares) {
      const owner = ownerRepository.findById(sh.ownerId, orgId);
      if (owner?.userId) ids.push(owner.userId);
    }
  }

  return Array.from(new Set(ids));
}

function getStaffRecipientsForBuilding(orgId: string, buildingId: string): string[] {
  return userRepository
    .findAll(orgId)
    .filter(
      (u) =>
        u.status === 'ACTIVE' &&
        (u.role === 'AGENCY_ADMIN' ||
          (u.role === 'BUILDING_MANAGER' && u.assignedBuildingIds.includes(buildingId)))
    )
    .map((u) => u.id);
}

function computeQuietHoursScheduledFor(
  nowDate: Date,
  quietStart: string,
  quietEnd: string
): string | undefined {
  const [sh, sm] = quietStart.split(':').map(Number);
  const [eh, em] = quietEnd.split(':').map(Number);
  if (
    !Number.isFinite(sh) ||
    !Number.isFinite(sm) ||
    !Number.isFinite(eh) ||
    !Number.isFinite(em)
  ) {
    return undefined;
  }

  const nowMin = nowDate.getUTCHours() * 60 + nowDate.getUTCMinutes();
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  if (startMin === endMin) return undefined;

  const inQuietHours =
    startMin < endMin
      ? nowMin >= startMin && nowMin < endMin
      : nowMin >= startMin || nowMin < endMin;

  if (!inQuietHours) return undefined;

  const target = new Date(nowDate.getTime());
  target.setUTCHours(eh, em, 0, 0);
  if (startMin > endMin && nowMin >= startMin) {
    target.setUTCDate(target.getUTCDate() + 1);
  } else if (target.getTime() <= nowDate.getTime()) {
    target.setUTCDate(target.getUTCDate() + 1);
  }
  return target.toISOString();
}

function executeJob(actor: User, jobName: SchedulerJobName): SchedulerJobRun {
  const orgId = actor.organizationId;
  const today = todayIsoDate();
  const nowDate = new Date();
  const nowIso = nowDate.toISOString();
  let itemsProcessed = 0;
  let errorCount = 0;
  let lastError: string | null = null;

  try {
    if (jobName === 'backfillLedger') {
      itemsProcessed = ledgerService.backfillLedger(orgId);
    } else if (jobName === 'updateLeaseStatuses') {
      const leases = leaseRepository.findAll(orgId);
      for (const lease of leases) {
        if (lease.status !== 'ACTIVE' && lease.status !== 'EXPIRING') continue;
        const unit = unitRepository.findById(lease.unitId, orgId);

        if (lease.endDate < today) {
          leaseRepository.update(lease.id, { status: 'EXPIRED' }, orgId);
          itemsProcessed += 1;

          const hasOtherActive = leaseRepository
            .findAllByUnit(lease.unitId, orgId)
            .some(
              (other) =>
                other.id !== lease.id &&
                (other.status === 'ACTIVE' || other.status === 'EXPIRING')
            );
          if (unit && !hasOtherActive && unit.status === 'OCCUPIED') {
            unitRepository.update(unit.id, { status: 'VACANT' }, orgId);
          }

          eventBus.emit('lease.expired', {
            organizationId: orgId,
            entityId: lease.id,
            actorId: actor.id,
            data: { unitId: lease.unitId, endDate: lease.endDate },
          });
        } else if (lease.status === 'ACTIVE') {
          const daysLeft = diffDaysBetween(today, lease.endDate);
          if (daysLeft <= 60) {
            leaseRepository.update(lease.id, { status: 'EXPIRING' }, orgId);
            itemsProcessed += 1;
            eventBus.emit('lease.expiring', {
              organizationId: orgId,
              entityId: lease.id,
              actorId: actor.id,
              data: { unitId: lease.unitId, endDate: lease.endDate, daysRemaining: daysLeft },
            });
          }
        }
      }
    } else if (jobName === 'markOverdueInvoices') {
      const invoices = invoiceRepository.findAll(orgId);
      const leaseMap = new Map(leaseRepository.findAll(orgId).map((l) => [l.id, l]));
      const unitMap = new Map(unitRepository.findAll(orgId).map((u) => [u.id, u]));

      for (const inv of invoices) {
        if (inv.status === 'VOID' || inv.status === 'DRAFT' || inv.status === 'PAID') continue;
        const lease = leaseMap.get(inv.leaseId);
        const graceDays = lease?.gracePeriodDays ?? 0;
        const derivedStatus = deriveInvoiceStatus(inv, today, graceDays);

        if (derivedStatus !== inv.status) {
          invoiceRepository.update(inv.id, { status: derivedStatus }, orgId);
          itemsProcessed += 1;

          if (derivedStatus === 'OVERDUE') {
            eventBus.emit('invoice.overdue', {
              organizationId: orgId,
              entityId: inv.id,
              actorId: actor.id,
              data: {
                invoiceNumber: inv.number,
                leaseId: inv.leaseId,
                dueDate: inv.dueDate,
                balanceMinor: inv.balanceMinor,
              },
            });

            const unit = unitMap.get(inv.unitId);
            if (unit) {
              const staffIds = getStaffRecipientsForBuilding(orgId, unit.buildingId);
              if (staffIds.length > 0) {
                notificationService.notifyUsers({
                  organizationId: orgId,
                  actorId: actor.id,
                  userIds: staffIds,
                  title: `Invoice ${inv.number} is overdue`,
                  body: `Unit ${unit.unitNumber} invoice due on ${inv.dueDate} passed its grace period.`,
                  link: `/billing/invoices/${inv.id}`,
                  dedupeKey: `overdue_${inv.id}`,
                });
              }
              const tenant = tenantRepository.findById(inv.tenantId, orgId);
              if (tenant?.userId && !staffIds.includes(tenant.userId)) {
                notificationService.notifyUsers({
                  organizationId: orgId,
                  actorId: actor.id,
                  userIds: [tenant.userId],
                  title: `Invoice ${inv.number} is overdue`,
                  body: `Your invoice for Unit ${unit.unitNumber} due on ${inv.dueDate} is now overdue.`,
                  link: '/portal',
                  dedupeKey: `overdue_${inv.id}`,
                });
              }
            }
          }
        }
      }
    } else if (jobName === 'generateMissingInvoices') {
      const leases = leaseRepository
        .findAll(orgId)
        .filter((l) => l.status === 'ACTIVE' || l.status === 'EXPIRING');

      for (const lease of leases) {
        if (lease.securityDepositMinor > 0) {
          const depKey = `lease_${lease.id}_deposit`;
          if (!invoiceRepository.findByIdempotencyKey(depKey, orgId)) {
            const depDue = lease.startDate;
            const status = deriveInvoiceStatus(
              {
                status: 'ISSUED',
                amountMinor: lease.securityDepositMinor,
                paidMinor: 0,
                dueDate: depDue,
              },
              today,
              lease.gracePeriodDays
            );
            const inv: Invoice = invoiceRepository.create(
              {
                id: generateId('inv'),
                organizationId: orgId,
                leaseId: lease.id,
                unitId: lease.unitId,
                tenantId: lease.tenantId,
                number: invoiceRepository.nextInvoiceNumber(
                  Number(depDue.slice(0, 4)),
                  orgId
                ),
                type: 'DEPOSIT',
                periodStart: lease.startDate,
                periodEnd: lease.startDate,
                amountMinor: lease.securityDepositMinor,
                paidMinor: 0,
                balanceMinor: lease.securityDepositMinor,
                dueDate: depDue,
                status,
                idempotencyKey: depKey,
                createdAt: nowIso,
              },
              orgId
            );
            ledgerService.postInvoiceIssued(inv, depDue);
            itemsProcessed += 1;
            eventBus.emit('invoice.generated', {
              organizationId: orgId,
              entityId: inv.id,
              actorId: actor.id,
              data: { leaseId: lease.id, number: inv.number, type: inv.type },
            });
          }
        }

        const schedule = generateLeaseInvoiceSchedule({
          leaseId: lease.id,
          startDate: lease.startDate,
          endDate: lease.endDate,
          rentAmountMinor: lease.rentAmountMinor,
          frequency: lease.frequency,
          dueDay: lease.dueDay,
        });

        for (const item of schedule) {
          if (invoiceRepository.findByIdempotencyKey(item.idempotencyKey, orgId)) continue;
          const status = deriveInvoiceStatus(
            {
              status: 'ISSUED',
              amountMinor: item.amountMinor,
              paidMinor: 0,
              dueDate: item.dueDate,
            },
            today,
            lease.gracePeriodDays
          );
          const inv: Invoice = invoiceRepository.create(
            {
              id: generateId('inv'),
              organizationId: orgId,
              leaseId: lease.id,
              unitId: lease.unitId,
              tenantId: lease.tenantId,
              number: invoiceRepository.nextInvoiceNumber(Number(item.dueDate.slice(0, 4)), orgId),
              type: 'RENT',
              periodStart: item.periodStart,
              periodEnd: item.periodEnd,
              amountMinor: item.amountMinor,
              paidMinor: 0,
              balanceMinor: item.amountMinor,
              dueDate: item.dueDate,
              status,
              idempotencyKey: item.idempotencyKey,
              createdAt: nowIso,
            },
            orgId
          );
          ledgerService.postInvoiceIssued(inv, item.dueDate);
          itemsProcessed += 1;
          eventBus.emit('invoice.generated', {
            organizationId: orgId,
            entityId: inv.id,
            actorId: actor.id,
            data: { leaseId: lease.id, number: inv.number, type: inv.type },
          });
        }
      }
    } else if (jobName === 'applyLateFees') {
      const org = organizationRepository.findById(orgId);
      const settings = getOrgBillingSettings(org);
      if (settings.lateFeePolicy.type !== 'NONE') {
        const invoices = invoiceRepository.findAll(orgId);
        const unitMap = new Map(unitRepository.findAll(orgId).map((u) => [u.id, u]));

        for (const inv of invoices) {
          if (
            inv.type !== 'RENT' ||
            inv.status === 'VOID' ||
            inv.status === 'PAID' ||
            inv.status === 'DRAFT' ||
            inv.balanceMinor <= 0
          ) {
            continue;
          }

          const policyCutoff = addDaysIso(inv.dueDate, settings.lateFeePolicy.graceDays);
          if (policyCutoff >= today) continue;

          const idemKey = `latefee_${inv.id}`;
          if (invoiceRepository.findByIdempotencyKey(idemKey, orgId)) continue;

          const feeMinor = calculatePolicyLateFeeMinor(inv, org);
          if (feeMinor <= 0) continue;

          const feeInv = invoiceRepository.create(
            {
              id: generateId('inv'),
              organizationId: orgId,
              leaseId: inv.leaseId,
              unitId: inv.unitId,
              tenantId: inv.tenantId,
              number: invoiceRepository.nextInvoiceNumber(Number(today.slice(0, 4)), orgId),
              type: 'LATE_FEE',
              periodStart: today,
              periodEnd: today,
              amountMinor: feeMinor,
              paidMinor: 0,
              balanceMinor: feeMinor,
              parentInvoiceId: inv.id,
              dueDate: today,
              status: 'ISSUED',
              idempotencyKey: idemKey,
              createdAt: nowIso,
            },
            orgId
          );

          ledgerService.postInvoiceIssued(feeInv, today);
          itemsProcessed += 1;

          const unit = unitMap.get(inv.unitId);
          auditService.record({
            organizationId: orgId,
            actorId: actor.id,
            action: 'CREATE',
            entity: 'INVOICE',
            entityId: feeInv.id,
            before: null,
            after: {
              buildingId: unit?.buildingId,
              number: feeInv.number,
              type: 'LATE_FEE',
              parentInvoiceId: inv.id,
              amountMinor: feeMinor,
              autoApplied: true,
            },
          });

          eventBus.emit('latefee.applied', {
            organizationId: orgId,
            entityId: feeInv.id,
            actorId: actor.id,
            data: {
              parentInvoiceId: inv.id,
              parentInvoiceNumber: inv.number,
              lateFeeInvoiceNumber: feeInv.number,
              amountMinor: feeMinor,
            },
          });

          eventBus.emit('invoice.generated', {
            organizationId: orgId,
            entityId: feeInv.id,
            actorId: actor.id,
            data: {
              leaseId: feeInv.leaseId,
              number: feeInv.number,
              type: feeInv.type,
              amountMinor: feeMinor,
            },
          });

          const tenant = tenantRepository.findById(inv.tenantId, orgId);
          if (tenant?.userId) {
            notificationService.notifyUsers({
              organizationId: orgId,
              actorId: actor.id,
              userIds: [tenant.userId],
              title: `Late fee ${feeInv.number} assessed`,
              body: `A late fee was automatically added for overdue invoice ${inv.number}.`,
              link: '/portal',
              dedupeKey: `latefee_ntf_${feeInv.id}`,
            });
          }
        }
      }
    } else if (jobName === 'expireSessions') {
      const sessions = gatewaySessionRepository.findAll(orgId);
      for (const sess of sessions) {
        if (sess.status === 'OPEN' && sess.expiresAt <= nowIso) {
          gatewaySessionRepository.update(
            sess.id,
            { status: 'EXPIRED', failureReason: 'Session timed out after 30 minutes' },
            orgId
          );
          itemsProcessed += 1;
        }
      }
    } else if (jobName === 'sendDueReminders') {
      const org = organizationRepository.findById(orgId);
      const currency = org?.currency ?? 'AED';
      const locale = org?.locale ?? 'en-AE';
      const invoices = invoiceRepository.findAll(orgId);
      const reminderDays = new Set([0, 1, 3, 7]);

      for (const inv of invoices) {
        if (
          inv.status === 'VOID' ||
          inv.status === 'PAID' ||
          inv.status === 'DRAFT' ||
          inv.balanceMinor <= 0
        ) {
          continue;
        }
        const daysUntil = diffDaysBetween(today, inv.dueDate);
        if (!reminderDays.has(daysUntil)) continue;

        const tenant = tenantRepository.findById(inv.tenantId, orgId);
        if (!tenant?.userId) continue;

        let scheduledFor: string | undefined;
        try {
          const pref = notificationService.getPreference(actor, 'TENANT', tenant.id);
          scheduledFor = computeQuietHoursScheduledFor(
            nowDate,
            pref.quietHoursStart,
            pref.quietHoursEnd
          );
        } catch {
          scheduledFor = undefined;
        }

        const dedupeKey = `reminder_${inv.id}_${daysUntil}`;
        const created = notificationService.notifyUsers({
          organizationId: orgId,
          actorId: actor.id,
          userIds: [tenant.userId],
          title:
            daysUntil === 0
              ? `Invoice ${inv.number} is due today`
              : `Reminder: ${inv.number} due in ${daysUntil} day(s)`,
          body: `Remaining balance: ${fromMinorUnits(inv.balanceMinor, currency).toLocaleString(locale)} ${currency}. Due ${inv.dueDate}.`,
          link: '/portal',
          dedupeKey,
          scheduledFor,
        });

        if (created.length > 0) {
          itemsProcessed += created.length;
          eventBus.emit('reminder.sent', {
            organizationId: orgId,
            entityId: inv.id,
            actorId: actor.id,
            data: {
              invoiceNumber: inv.number,
              tenantId: tenant.id,
              daysUntilDue: daysUntil,
              scheduledFor: scheduledFor ?? null,
            },
          });
        }
      }
    } else if (jobName === 'confirmChequesDue') {
      const cheques = chequeRepository.findAll(orgId);
      const paymentsMap = new Map(
        paymentRepository.findAll(orgId).map((p) => [p.id, p])
      );
      const invoicesMap = new Map(
        invoiceRepository.findAll(orgId).map((i) => [i.id, i])
      );
      const unitMap = new Map(unitRepository.findAll(orgId).map((u) => [u.id, u]));

      for (const chq of cheques) {
        if (chq.status !== 'RECEIVED') continue;
        if (chq.chequeDate > today) continue;

        const payment = paymentsMap.get(chq.paymentId);
        if (!payment) continue;
        const unit = unitMap.get(payment.unitId);
        const invoice = invoicesMap.get(payment.invoiceId);
        if (!unit) continue;

        const staffIds = getStaffRecipientsForBuilding(orgId, unit.buildingId);
        if (staffIds.length === 0) continue;

        const created = notificationService.notifyUsers({
          organizationId: orgId,
          actorId: actor.id,
          userIds: staffIds,
          title: `Cheque ${chq.chequeNumber} ready for deposit`,
          body: `Post-dated cheque (${chq.bankName}, due ${chq.chequeDate}) for ${invoice?.number ?? 'invoice'} can now be deposited.`,
          link: '/billing/cheques',
          dedupeKey: `cheque_due_${chq.id}`,
        });
        itemsProcessed += created.length;
      }
    } else if (jobName === 'createExpiryNotifications') {
      const leases = leaseRepository
        .findAll(orgId)
        .filter((l) => l.status === 'ACTIVE' || l.status === 'EXPIRING');
      const unitMap = new Map(unitRepository.findAll(orgId).map((u) => [u.id, u]));
      const buildingMap = new Map(buildingRepository.findAll(orgId).map((b) => [b.id, b]));
      const thresholds = [30, 60, 90] as const;

      for (const lease of leases) {
        const daysLeft = diffDaysBetween(today, lease.endDate);
        if (daysLeft < 0 || daysLeft > 90) continue;

        const matchingThreshold = thresholds.find((t) => daysLeft <= t);
        if (!matchingThreshold) continue;

        const unit = unitMap.get(lease.unitId);
        if (!unit) continue;
        const building = buildingMap.get(unit.buildingId);
        const recipients = getOrgRecipientsForLease(
          orgId,
          unit.id,
          unit.buildingId,
          lease.tenantId,
          true
        );

        const created = notificationService.notifyUsers({
          organizationId: orgId,
          actorId: actor.id,
          userIds: recipients,
          title: `Lease expiring within ${matchingThreshold} days`,
          body: `${building?.name ?? 'Building'} Unit ${unit.unitNumber} lease ends on ${lease.endDate} (${daysLeft}d left).`,
          link: `/leases/${lease.id}`,
          dedupeKey: `expiry_${lease.id}_${matchingThreshold}`,
        });
        itemsProcessed += created.length;
      }
    } else if (jobName === 'createAutoRenewals') {
      const allLeases = leaseRepository.findAll(orgId);
      const unitMap = new Map(unitRepository.findAll(orgId).map((u) => [u.id, u]));

      for (const lease of allLeases) {
        if (!lease.autoRenew) continue;
        if (lease.status !== 'ACTIVE' && lease.status !== 'EXPIRING') continue;

        const daysLeft = diffDaysBetween(today, lease.endDate);
        if (daysLeft < 0 || daysLeft > 30) continue;

        const alreadyRenewed = allLeases.some(
          (l) => l.renewalOfLeaseId === lease.id && l.status !== 'TERMINATED'
        );
        if (alreadyRenewed) continue;

        const newStart = addDaysIso(lease.endDate, 1);
        const newEnd = addDaysIso(addMonthsIso(newStart, 12), -1);

        const renewal = leaseRepository.create(
          {
            id: generateId('lse'),
            organizationId: orgId,
            unitId: lease.unitId,
            tenantId: lease.tenantId,
            startDate: newStart,
            endDate: newEnd,
            rentAmountMinor: lease.rentAmountMinor,
            frequency: lease.frequency,
            dueDay: lease.dueDay,
            securityDepositMinor: lease.securityDepositMinor,
            gracePeriodDays: lease.gracePeriodDays,
            status: 'DRAFT',
            autoRenew: lease.autoRenew,
            renewalOfLeaseId: lease.id,
            notes: `Auto-generated renewal draft for lease ending ${lease.endDate}.`,
            createdBy: actor.id,
            createdAt: nowIso,
          },
          orgId
        );
        itemsProcessed += 1;

        const unit = unitMap.get(lease.unitId);
        if (unit) {
          auditService.record({
            organizationId: orgId,
            actorId: actor.id,
            action: 'RENEW',
            entity: 'LEASE',
            entityId: renewal.id,
            before: { sourceLeaseId: lease.id },
            after: {
              buildingId: unit.buildingId,
              startDate: renewal.startDate,
              endDate: renewal.endDate,
              autoGenerated: true,
            },
          });

          eventBus.emit('lease.renewed', {
            organizationId: orgId,
            entityId: renewal.id,
            actorId: actor.id,
            data: {
              originalLeaseId: lease.id,
              unitId: unit.id,
              unitNumber: unit.unitNumber,
              autoGenerated: true,
            },
          });

          const staffIds = getOrgRecipientsForLease(
            orgId,
            unit.id,
            unit.buildingId,
            lease.tenantId,
            false
          );
          notificationService.notifyUsers({
            organizationId: orgId,
            actorId: actor.id,
            userIds: staffIds,
            title: `Auto-renewal drafted for Unit ${unit.unitNumber}`,
            body: `Draft lease created for ${newStart} to ${newEnd}. Review and activate when signed.`,
            link: `/leases/${renewal.id}`,
            dedupeKey: `autorenew_${lease.id}`,
          });
        }
      }
    } else if (jobName === 'slaWatch') {
      const tickets = maintenanceTicketRepository.findAll(orgId);
      for (const t of tickets) {
        if (t.status === 'CLOSED' || t.status === 'CANCELLED' || t.status === 'REJECTED') {
          continue;
        }
        const responseJustBreached =
          !t.firstRespondedAt &&
          !t.slaResponseBreached &&
          t.slaResponseDeadline < nowIso;
        const resolutionJustBreached =
          t.status !== 'COMPLETED' &&
          !t.slaResolutionBreached &&
          t.slaResolutionDeadline < nowIso;

        if (!responseJustBreached && !resolutionJustBreached) continue;

        maintenanceTicketRepository.update(
          t.id,
          {
            slaResponseBreached: t.slaResponseBreached || responseJustBreached,
            slaResolutionBreached: t.slaResolutionBreached || resolutionJustBreached,
            updatedAt: nowIso,
          },
          orgId
        );
        itemsProcessed += 1;

        ticketEventRepository.create(
          {
            id: generateId('tev'),
            organizationId: orgId,
            ticketId: t.id,
            actorId: actor.id,
            actorRole: actor.role,
            type: 'SLA_BREACHED',
            payload: {
              responseBreached: responseJustBreached,
              resolutionBreached: resolutionJustBreached,
              slaResponseDeadline: t.slaResponseDeadline,
              slaResolutionDeadline: t.slaResolutionDeadline,
            },
            createdAt: nowIso,
          },
          orgId
        );

        eventBus.emit('ticket.sla_breached', {
          organizationId: orgId,
          entityId: t.id,
          actorId: actor.id,
          data: {
            number: t.number,
            urgency: t.urgency,
            responseBreached: responseJustBreached,
            resolutionBreached: resolutionJustBreached,
          },
        });

        const staffIds = getStaffRecipientsForBuilding(orgId, t.buildingId);
        if (staffIds.length > 0) {
          notificationService.notifyUsers({
            organizationId: orgId,
            actorId: actor.id,
            userIds: staffIds,
            title: `SLA breached on ${t.number}`,
            body: `${t.title} (${t.urgency}) exceeded its ${
              resolutionJustBreached ? 'resolution' : 'first-response'
            } SLA deadline.`,
            link: `/maintenance/${t.id}`,
            dedupeKey: `sla_${t.id}_${responseJustBreached ? 'r' : ''}${resolutionJustBreached ? 'res' : ''}`,
          });
        }
      }
    } else if (jobName === 'approvalReminders') {
      const org = organizationRepository.findById(orgId);
      const settings = getOrgMaintenanceSettings(org);
      const approvals = approvalRequestRepository.findAll(orgId);
      const adminIds = userRepository
        .findAll(orgId)
        .filter((u) => u.status === 'ACTIVE' && u.role === 'AGENCY_ADMIN')
        .map((u) => u.id);

      for (const appr of approvals) {
        if (appr.status !== 'PENDING') continue;
        const ageHours = (nowDate.getTime() - new Date(appr.createdAt).getTime()) / 3_600_000;
        const ticket = maintenanceTicketRepository.findById(appr.ticketId, orgId);
        const owner = ownerRepository.findById(appr.ownerId, orgId);

        if (!appr.reminderSentAt && ageHours >= settings.approvalReminderHours) {
          approvalRequestRepository.update(appr.id, { reminderSentAt: nowIso }, orgId);
          itemsProcessed += 1;
          if (owner?.userId && ticket) {
            notificationService.notifyUsers({
              organizationId: orgId,
              actorId: actor.id,
              userIds: [owner.userId],
              title: `Reminder: Owner approval needed for ${ticket.number}`,
              body: `"${ticket.title}" awaits your decision.`,
              link: '/portal',
              dedupeKey: `appr_rem_${appr.id}`,
            });
          }
          eventBus.emit('approval.reminded', {
            organizationId: orgId,
            entityId: appr.id,
            actorId: actor.id,
            data: { ticketId: appr.ticketId, ownerId: appr.ownerId },
          });
        }

        if (!appr.escalatedAt && ageHours >= settings.approvalEscalationHours) {
          approvalRequestRepository.update(appr.id, { escalatedAt: nowIso }, orgId);
          itemsProcessed += 1;
          if (adminIds.length > 0 && ticket) {
            notificationService.notifyUsers({
              organizationId: orgId,
              actorId: actor.id,
              userIds: adminIds,
              title: `Escalation: Unanswered approval on ${ticket.number}`,
              body: `Owner approval request has waited over ${settings.approvalEscalationHours}h.`,
              link: `/maintenance/${ticket.id}`,
              dedupeKey: `appr_esc_${appr.id}`,
            });
          }
          eventBus.emit('approval.escalated', {
            organizationId: orgId,
            entityId: appr.id,
            actorId: actor.id,
            data: { ticketId: appr.ticketId, ownerId: appr.ownerId },
          });
        }
      }
    } else if (jobName === 'expireApprovals') {
      const approvals = approvalRequestRepository.findAll(orgId);
      for (const appr of approvals) {
        if (appr.status !== 'PENDING' || appr.expiresAt > nowIso) continue;

        approvalRequestRepository.update(appr.id, { status: 'EXPIRED' }, orgId);
        itemsProcessed += 1;

        const ticket = maintenanceTicketRepository.findById(appr.ticketId, orgId);
        if (ticket) {
          ticketEventRepository.create(
            {
              id: generateId('tev'),
              organizationId: orgId,
              ticketId: ticket.id,
              actorId: actor.id,
              actorRole: actor.role,
              type: 'APPROVAL_EXPIRED',
              payload: {
                approvalId: appr.id,
                estimatedCostMinor: appr.estimatedCostMinor,
              },
              createdAt: nowIso,
            },
            orgId
          );

          auditService.record({
            organizationId: orgId,
            actorId: actor.id,
            action: 'UPDATE',
            entity: 'APPROVAL_REQUEST',
            entityId: appr.id,
            before: { status: 'PENDING' },
            after: { buildingId: ticket.buildingId, status: 'EXPIRED' },
          });

          const staffIds = getStaffRecipientsForBuilding(orgId, ticket.buildingId);
          if (staffIds.length > 0) {
            notificationService.notifyUsers({
              organizationId: orgId,
              actorId: actor.id,
              userIds: staffIds,
              title: `Owner approval expired for ${ticket.number}`,
              body: `Approval window elapsed. Follow up with owner or review next steps.`,
              link: `/maintenance/${ticket.id}`,
              dedupeKey: `appr_exp_${appr.id}`,
            });
          }
        }

        eventBus.emit('approval.expired', {
          organizationId: orgId,
          entityId: appr.id,
          actorId: actor.id,
          data: { ticketId: appr.ticketId, ownerId: appr.ownerId },
        });
      }
    } else if (jobName === 'vendorOfferReminders') {
      const org = organizationRepository.findById(orgId);
      const settings = getOrgMaintenanceSettings(org);
      const jobs = vendorJobRepository.findAll(orgId);

      for (const job of jobs) {
        if (job.status !== 'OFFERED' || job.offerReminderSentAt || job.offerExpiresAt <= nowIso) {
          continue;
        }
        const ageHours = (nowDate.getTime() - new Date(job.offeredAt).getTime()) / 3_600_000;
        if (ageHours < settings.vendorOfferReminderHours) continue;

        vendorJobRepository.update(job.id, { offerReminderSentAt: nowIso }, orgId);
        itemsProcessed += 1;

        const ticket = maintenanceTicketRepository.findById(job.ticketId, orgId);
        const vendor = vendorRepository.findById(job.vendorId, orgId);
        if (ticket) {
          if (vendor?.userId) {
            notificationService.notifyUsers({
              organizationId: orgId,
              actorId: actor.id,
              userIds: [vendor.userId],
              title: `Reminder: Job offer pending for ${ticket.number}`,
              body: `Please accept or decline "${ticket.title}" before the offer expires.`,
              link: '/portal',
              dedupeKey: `vnd_rem_${job.id}`,
            });
          }
          const staffIds = getStaffRecipientsForBuilding(orgId, ticket.buildingId);
          if (staffIds.length > 0) {
            notificationService.notifyUsers({
              organizationId: orgId,
              actorId: actor.id,
              userIds: staffIds,
              title: `Vendor offer awaiting response (${ticket.number})`,
              body: `${vendor?.companyName ?? 'Vendor'} has not responded yet.`,
              link: `/maintenance/${ticket.id}`,
              dedupeKey: `vnd_rem_staff_${job.id}`,
            });
          }
        }
      }
    } else if (jobName === 'expireVendorOffers') {
      const jobs = vendorJobRepository.findAll(orgId);
      for (const job of jobs) {
        if (job.status !== 'OFFERED' || job.offerExpiresAt > nowIso) continue;

        assertVendorJobTransition(job.status, 'EXPIRED');
        vendorJobRepository.update(
          job.id,
          { status: 'EXPIRED', updatedAt: nowIso },
          orgId
        );
        itemsProcessed += 1;

        const ticket = maintenanceTicketRepository.findById(job.ticketId, orgId);
        if (ticket) {
          if (ticket.activeJobId === job.id && ticket.status === 'ASSIGNED') {
            assertTicketTransition('ASSIGNED', 'TRIAGED');
            maintenanceTicketRepository.update(
              ticket.id,
              {
                status: 'TRIAGED',
                vendorId: undefined,
                activeJobId: undefined,
                updatedAt: nowIso,
              },
              orgId
            );
            ticketEventRepository.create(
              {
                id: generateId('tev'),
                organizationId: orgId,
                ticketId: ticket.id,
                actorId: actor.id,
                actorRole: actor.role,
                type: 'STATUS_CHANGED',
                payload: { from: 'ASSIGNED', to: 'TRIAGED', reason: 'Vendor offer expired' },
                createdAt: nowIso,
              },
              orgId
            );
          }

          ticketEventRepository.create(
            {
              id: generateId('tev'),
              organizationId: orgId,
              ticketId: ticket.id,
              actorId: actor.id,
              actorRole: actor.role,
              type: 'VENDOR_OFFER_EXPIRED',
              payload: { jobId: job.id, vendorId: job.vendorId },
              createdAt: nowIso,
            },
            orgId
          );

          const staffIds = getStaffRecipientsForBuilding(orgId, ticket.buildingId);
          if (staffIds.length > 0) {
            notificationService.notifyUsers({
              organizationId: orgId,
              actorId: actor.id,
              userIds: staffIds,
              title: `Vendor offer expired on ${ticket.number}`,
              body: `Offer timed out and ticket returned to TRIAGED for reassignment.`,
              link: `/maintenance/${ticket.id}`,
              dedupeKey: `vnd_exp_${job.id}`,
            });
          }
        }

        eventBus.emit('vendor.offer_expired', {
          organizationId: orgId,
          entityId: job.id,
          actorId: actor.id,
          data: { ticketId: job.ticketId, vendorId: job.vendorId },
        });
      }
    } else if (jobName === 'autoCloseCompleted') {
      const org = organizationRepository.findById(orgId);
      const settings = getOrgMaintenanceSettings(org);
      const tickets = maintenanceTicketRepository.findAll(orgId);

      for (const t of tickets) {
        if (t.status !== 'COMPLETED') continue;
        if ((t.finalCostMinor ?? 0) > 0 && t.costResponsibility === 'UNDETERMINED') {
          continue;
        }
        const activeJob = t.activeJobId
          ? vendorJobRepository.findById(t.activeJobId, orgId)
          : null;
        const completedAt = activeJob?.completedAt ?? t.updatedAt;
        const hoursSince = (nowDate.getTime() - new Date(completedAt).getTime()) / 3_600_000;
        if (hoursSince < settings.autoCloseCompletedHours) continue;

        assertTicketTransition(t.status, 'CLOSED');

        if (t.unitUninhabitable && t.unitId && t.previousUnitStatus) {
          const unit = unitRepository.findById(t.unitId, orgId);
          if (unit && unit.status === 'MAINTENANCE') {
            unitRepository.update(unit.id, { status: t.previousUnitStatus }, orgId);
            ticketEventRepository.create(
              {
                id: generateId('tev'),
                organizationId: orgId,
                ticketId: t.id,
                actorId: actor.id,
                actorRole: actor.role,
                type: 'UNIT_STATUS_CHANGED',
                payload: {
                  unitId: unit.id,
                  from: 'MAINTENANCE',
                  to: t.previousUnitStatus,
                  reason: 'Restored on automatic ticket close',
                },
                createdAt: nowIso,
              },
              orgId
            );
          }
        }

        maintenanceTicketRepository.update(
          t.id,
          { status: 'CLOSED', closedAt: nowIso, updatedAt: nowIso },
          orgId
        );
        itemsProcessed += 1;

        ticketEventRepository.create(
          {
            id: generateId('tev'),
            organizationId: orgId,
            ticketId: t.id,
            actorId: actor.id,
            actorRole: actor.role,
            type: 'STATUS_CHANGED',
            payload: { from: 'COMPLETED', to: 'CLOSED', autoClosed: true },
            createdAt: nowIso,
          },
          orgId
        );

        auditService.record({
          organizationId: orgId,
          actorId: actor.id,
          action: 'CLOSE',
          entity: 'MAINTENANCE_TICKET',
          entityId: t.id,
          before: { status: 'COMPLETED' },
          after: { buildingId: t.buildingId, status: 'CLOSED', autoClosed: true },
        });

        eventBus.emit('ticket.closed', {
          organizationId: orgId,
          entityId: t.id,
          actorId: actor.id,
          data: { number: t.number, autoClosed: true },
        });
      }
    } else if (jobName === 'generateRecurringTickets') {
      const org = organizationRepository.findById(orgId);
      const settings = getOrgMaintenanceSettings(org);
      const tasks = recurringTaskRepository.findAll(orgId);

      for (const task of tasks) {
        if (!task.active || task.nextDueDate > today) continue;

        // Advance nextDueDate strictly past today so immediate re-runs are idempotent
        let nextDate = maintenanceService.advanceRecurringDate(task.nextDueDate, task.frequency);
        let guard = 0;
        while (nextDate <= today && guard < 60) {
          nextDate = maintenanceService.advanceRecurringDate(nextDate, task.frequency);
          guard += 1;
        }

        const deadlines = computeSlaDeadlines(nowIso, 'MEDIUM', settings);
        const ticketId = generateId('mnt');
        const year = nowDate.getUTCFullYear();
        const number = maintenanceTicketRepository.nextTicketNumber(year, orgId);

        const vendor = task.assignedVendorId
          ? vendorRepository.findById(task.assignedVendorId, orgId)
          : null;
        const canAutoAssign = Boolean(vendor && vendor.status === 'ACTIVE');

        const ticket = maintenanceTicketRepository.create(
          {
            id: ticketId,
            organizationId: orgId,
            number,
            unitId: task.unitId,
            buildingId: task.buildingId,
            raisedBy: actor.id,
            raisedByRole: actor.role,
            title: task.title,
            description: `${task.description} (Scheduled preventive maintenance due ${task.nextDueDate})`,
            category: task.category,
            urgency: 'MEDIUM',
            status: 'NEW',
            location: task.unitId ? 'inside unit' : 'common area',
            photoDocumentIds: [],
            preferredTimeSlots: [],
            permissionToEnter: true,
            accessInstructions: 'Scheduled preventive maintenance task.',
            costResponsibility: 'OWNER',
            unitUninhabitable: false,
            source: 'SCHEDULED',
            recurringTaskId: task.id,
            reopenCount: 0,
            slaResponseDeadline: deadlines.slaResponseDeadline,
            slaResolutionDeadline: deadlines.slaResolutionDeadline,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          orgId
        );

        ticketEventRepository.create(
          {
            id: generateId('tev'),
            organizationId: orgId,
            ticketId: ticket.id,
            actorId: actor.id,
            actorRole: actor.role,
            type: 'CREATED',
            payload: {
              number: ticket.number,
              source: 'SCHEDULED',
              recurringTaskId: task.id,
              dueDate: task.nextDueDate,
            },
            createdAt: nowIso,
          },
          orgId
        );

        if (canAutoAssign && vendor) {
          assertTicketTransition('NEW', 'TRIAGED');
          assertTicketTransition('TRIAGED', 'ASSIGNED');
          const jobId = generateId('vjob');
          const offerExpiresAt = new Date(
            nowDate.getTime() + settings.vendorOfferExpiryHours * 3_600_000
          ).toISOString();
          vendorJobRepository.create(
            {
              id: jobId,
              organizationId: orgId,
              ticketId: ticket.id,
              vendorId: vendor.id,
              status: 'OFFERED',
              offeredAt: nowIso,
              offerExpiresAt,
              beforePhotoIds: [],
              afterPhotoIds: [],
              createdAt: nowIso,
              updatedAt: nowIso,
            },
            orgId
          );
          maintenanceTicketRepository.update(
            ticket.id,
            {
              status: 'ASSIGNED',
              vendorId: vendor.id,
              activeJobId: jobId,
              firstRespondedAt: nowIso,
              updatedAt: nowIso,
            },
            orgId
          );
          ticketEventRepository.create(
            {
              id: generateId('tev'),
              organizationId: orgId,
              ticketId: ticket.id,
              actorId: actor.id,
              actorRole: actor.role,
              type: 'VENDOR_OFFERED',
              payload: { vendorId: vendor.id, jobId, autoAssigned: true },
              createdAt: nowIso,
            },
            orgId
          );
          if (vendor.userId) {
            notificationService.notifyUsers({
              organizationId: orgId,
              actorId: actor.id,
              userIds: [vendor.userId],
              title: `Scheduled job offer: ${ticket.number}`,
              body: `${ticket.title} (Preventive maintenance)`,
              link: '/portal',
              dedupeKey: `sch_job_${jobId}`,
            });
          }
          eventBus.emit('vendor.offered', {
            organizationId: orgId,
            entityId: jobId,
            actorId: actor.id,
            data: { ticketId: ticket.id, vendorId: vendor.id, autoAssigned: true },
          });
        }

        recurringTaskRepository.update(
          task.id,
          {
            nextDueDate: nextDate,
            lastGeneratedAt: nowIso,
          },
          orgId
        );
        itemsProcessed += 1;

        eventBus.emit('ticket.created', {
          organizationId: orgId,
          entityId: ticket.id,
          actorId: actor.id,
          data: {
            number: ticket.number,
            source: 'SCHEDULED',
            recurringTaskId: task.id,
            nextDueDate: nextDate,
          },
        });

        const staffIds = getStaffRecipientsForBuilding(orgId, task.buildingId);
        if (staffIds.length > 0) {
          notificationService.notifyUsers({
            organizationId: orgId,
            actorId: actor.id,
            userIds: staffIds,
            title: `Preventive ticket ${ticket.number} created`,
            body: `${task.title} — next due ${nextDate}.`,
            link: `/maintenance/${ticket.id}`,
            dedupeKey: `rec_mnt_${ticket.id}`,
          });
        }
      }
    } else if (jobName === 'generateDraftStatements') {
      const org = organizationRepository.findById(orgId);
      const finSettings = getOrgFinancialSettings(org);
      const dayOfMonth = Number(today.slice(8, 10));
      if (finSettings.autoGenerateDraftStatements && dayOfMonth >= finSettings.statementDayOfMonth) {
        const curYm = currentYearMonth();
        const period = accountingPeriodService.ensurePeriod(orgId, curYm);
        if (period.status === 'OPEN') {
          const owners = ownerRepository.findAll(orgId).filter((o) => o.status === 'ACTIVE');
          for (const owner of owners) {
            const existing = ownerStatementRepository
              .findByOwner(owner.id, orgId)
              .find((s) => s.periodMonth === curYm && s.status !== 'VOID');
            if (!existing) {
              statementService.generateDraftForOwnerInOrg(orgId, actor.id, owner.id, curYm);
              itemsProcessed += 1;
            }
          }
        }
      }
    } else if (jobName === 'statementFinalizationReminder') {
      const drafts = ownerStatementRepository
        .findAll(orgId)
        .filter((s) => s.status === 'DRAFT');
      if (drafts.length > 0) {
        const adminIds = userRepository
          .findAll(orgId)
          .filter((u) => u.status === 'ACTIVE' && u.role === 'AGENCY_ADMIN')
          .map((u) => u.id);
        const months = Array.from(new Set(drafts.map((d) => d.periodMonth))).sort().join(', ');
        const created = notificationService.notifyUsers({
          organizationId: orgId,
          actorId: actor.id,
          userIds: adminIds,
          title: `${drafts.length} draft owner statement(s) pending finalization`,
          body: `Draft statements for ${months} are ready to review and finalize.`,
          link: '/statements',
          dedupeKey: `stmt_fin_rem_${today}`,
        });
        itemsProcessed += created.length;
      }
    } else if (jobName === 'payoutDueReminder') {
      const org = organizationRepository.findById(orgId);
      const finSettings = getOrgFinancialSettings(org);
      const owners = ownerRepository.findAll(orgId).filter((o) => o.status === 'ACTIVE');
      const eligible = owners.filter((o) => {
        const bal = ledgerService.getOwnerPayableBalanceMinor(orgId, o.id);
        return bal > 0 && (bal >= finSettings.minimumPayoutMinor || finSettings.minimumPayoutMinor === 0);
      });
      if (eligible.length > 0) {
        const adminIds = userRepository
          .findAll(orgId)
          .filter((u) => u.status === 'ACTIVE' && u.role === 'AGENCY_ADMIN')
          .map((u) => u.id);
        const created = notificationService.notifyUsers({
          organizationId: orgId,
          actorId: actor.id,
          userIds: adminIds,
          title: `${eligible.length} owner(s) due for payout`,
          body: `Review eligible OWNER_PAYABLE balances and initiate batch or single payouts.`,
          link: '/payouts',
          dedupeKey: `payout_due_rem_${today}`,
        });
        itemsProcessed += created.length;
      }
    } else if (jobName === 'nightlyIntegrityCheck') {
      const latest = integrityCheckRepository.findLatest(orgId);
      if (!latest || latest.runAt.slice(0, 10) !== today) {
        integrityService.runChecksForOrganization(orgId, actor.id);
        itemsProcessed += 1;
      }
    } else if (jobName === 'periodCloseReminder') {
      const curYm = currentYearMonth();
      const periods = accountingPeriodService.ensurePeriodsForOrganization(orgId);
      const openPastPeriods = periods.filter(
        (p) => p.status === 'OPEN' && p.periodMonth < curYm
      );
      if (openPastPeriods.length > 0) {
        const adminIds = userRepository
          .findAll(orgId)
          .filter((u) => u.status === 'ACTIVE' && u.role === 'AGENCY_ADMIN')
          .map((u) => u.id);
        for (const p of openPastPeriods) {
          const created = notificationService.notifyUsers({
            organizationId: orgId,
            actorId: actor.id,
            userIds: adminIds,
            title: `Prior period ${p.periodMonth} is still OPEN`,
            body: `Finalize statements and close accounting period ${p.periodMonth} to lock historical postings.`,
            link: '/accounting/periods',
            dedupeKey: `period_close_rem_${p.periodMonth}`,
          });
          itemsProcessed += created.length;
        }
      }
    } else if (jobName === 'computeInsights') {
      const candidates = insightService.detectCandidates(orgId);
      for (const cand of candidates) {
        if (insightRepository.findByDedupeKey(cand.dedupeKey, orgId)) continue;
        const created = insightRepository.create(
          {
            id: generateId('ins'),
            organizationId: orgId,
            type: cand.type,
            severity: cand.severity,
            buildingId: cand.buildingId,
            unitId: cand.unitId,
            adminOnly: cand.adminOnly,
            headline: cand.headline,
            summary: cand.summary,
            aiSuggestion: cand.deterministicSuggestion,
            evidenceLinks: cand.evidenceLinks,
            status: 'ACTIVE',
            dedupeKey: cand.dedupeKey,
            detectedAt: nowIso,
          },
          orgId
        );
        itemsProcessed += 1;
        eventBus.emit('insight.detected', {
          organizationId: orgId,
          entityId: created.id,
          actorId: actor.id,
          data: { type: created.type, severity: created.severity, buildingId: created.buildingId ?? null },
        });
        if (created.severity === 'ALERT') {
          const staffIds = userRepository
            .findAll(orgId)
            .filter((u) => {
              if (u.status !== 'ACTIVE') return false;
              if (u.role === 'AGENCY_ADMIN') return true;
              if (
                u.role === 'BUILDING_MANAGER' &&
                !created.adminOnly &&
                (!created.buildingId || u.assignedBuildingIds.includes(created.buildingId))
              ) {
                return true;
              }
              return false;
            })
            .map((u) => u.id);
          if (staffIds.length > 0) {
            notificationService.notifyUsers({
              organizationId: orgId,
              actorId: actor.id,
              userIds: staffIds,
              title: `Alert insight: ${created.headline}`,
              body: created.summary,
              link: '/insights',
              dedupeKey: `ins_alert_${created.id}`,
            });
          }
        }
      }
    } else if (jobName === 'dailyCollectionQueue') {
      const overdueCount = invoiceRepository
        .findAll(orgId)
        .filter((i) => i.status === 'OVERDUE' && i.balanceMinor > 0).length;
      const pendingDrafts = messageDraftRepository
        .findAll(orgId)
        .filter((d) => d.status === 'DRAFT').length;
      if (overdueCount > 0 || pendingDrafts > 0) {
        const staffIds = userRepository
          .findAll(orgId)
          .filter(
            (u) =>
              u.status === 'ACTIVE' &&
              (u.role === 'AGENCY_ADMIN' || u.role === 'BUILDING_MANAGER')
          )
          .map((u) => u.id);
        if (staffIds.length > 0) {
          const sent = notificationService.notifyUsers({
            organizationId: orgId,
            actorId: actor.id,
            userIds: staffIds,
            title: `Collection queue ready (${overdueCount} overdue, ${pendingDrafts} draft)`,
            body: 'Review and approve overdue tenant reminder drafts in the Collections Queue.',
            link: '/collections',
            dedupeKey: `col_daily_${today}`,
          });
          itemsProcessed += sent.length;
        }
      }
    } else if (jobName === 'aiBudgetMonthlyReset') {
      const curYm = currentYearMonth();
      const settings = aiSettingsRepository.findByOrg(orgId) ?? getDefaultAiSettings(orgId);
      const needsReset =
        (settings.budgetWarningSentMonth && settings.budgetWarningSentMonth < curYm) ||
        (settings.budgetExhaustedSentMonth && settings.budgetExhaustedSentMonth < curYm);
      if (needsReset) {
        aiSettingsRepository.upsert(
          {
            ...settings,
            budgetWarningSentMonth:
              settings.budgetWarningSentMonth && settings.budgetWarningSentMonth >= curYm
                ? settings.budgetWarningSentMonth
                : undefined,
            budgetExhaustedSentMonth:
              settings.budgetExhaustedSentMonth && settings.budgetExhaustedSentMonth >= curYm
                ? settings.budgetExhaustedSentMonth
                : undefined,
            updatedAt: nowIso,
          },
          orgId
        );
        itemsProcessed += 1;
      }
    } else if (jobName === 'cleanupAssistantConversations') {
      itemsProcessed = assistantService.cleanupExpiredConversations(orgId);
    } else if (jobName === 'cleanupExtractionJobs') {
      const cutoffMs = Date.now() - 30 * 86_400_000;
      const jobs = extractionJobRepository.findAll(orgId);
      for (const j of jobs) {
        if (j.status !== 'CONFIRMED' && new Date(j.createdAt).getTime() < cutoffMs) {
          extractionJobRepository.delete(j.id, orgId);
          itemsProcessed += 1;
        }
      }
    } else if (jobName === 'aiHealthCheck') {
      if (typeof fetch === 'function' && typeof window !== 'undefined') {
        void aiService.checkHealth(orgId, { probe: false, actorId: actor.id });
      }
      itemsProcessed = 1;
    }
  } catch (err) {
    errorCount += 1;
    lastError = err instanceof Error ? err.message : 'Unexpected scheduler failure.';
  }

  return schedulerRepository.upsert(
    {
      id: `sch_${orgId}_${jobName}`,
      organizationId: orgId,
      jobName,
      lastRunAt: nowIso,
      itemsProcessed,
      errorCount,
      lastError,
    },
    orgId
  );
}

export const schedulerService = {
  listJobRuns(actor: User): SchedulerJobRun[] {
    assertCan(actor, 'view', 'scheduler');
    return schedulerRepository.findAll(actor.organizationId);
  },

  runJob(actor: User, jobName: SchedulerJobName, requirePermission = true): SchedulerJobRun {
    if (requirePermission) {
      assertCan(actor, 'update', 'scheduler');
    }
    if (!actor || actor.status !== 'ACTIVE' || actor.role === 'SUPER_ADMIN') {
      throw new Error('Scheduler cannot run without an active organization user.');
    }
    return executeJob(actor, jobName);
  },

  runAllJobs(
    actor: User | null | undefined,
    requirePermission = false
  ): { runs: SchedulerJobRun[]; totalProcessed: number } {
    if (!actor || actor.status !== 'ACTIVE' || actor.role === 'SUPER_ADMIN') {
      return { runs: [], totalProcessed: 0 };
    }
    if (requirePermission) {
      assertCan(actor, 'update', 'scheduler');
    }
    const runs = SCHEDULER_JOBS.map((meta) => executeJob(actor, meta.jobName));
    const totalProcessed = runs.reduce((acc, r) => acc + r.itemsProcessed, 0);
    return { runs, totalProcessed };
  },
};
