/**
 * Rent Collection Agent Service.
 * - Deterministic queue grouped by tenant, scoped by building permission
 * - Deterministic escalation stage (FRIENDLY | FIRM | FINAL_NOTICE) from org collectionPolicy
 * - Deterministic 3-part installment plan info when >= 2 overdue invoices
 * - Gemini EN/AR drafting guarded by guardNumbers with deterministic EN/AR template fallback
 * - Approval & Queueing ONLY (DRAFT -> APPROVED -> QUEUED), quiet hours intendedSendAt,
 *   same-day idempotency key collect_{tenantId}_{stage}_{YYYY-MM-DD}, NO external delivery.
 */
import {
  aiGateway,
  buildCollectionPrompt,
  collectionDraftAiSchema,
  COLLECTIONS_JSON_SCHEMA,
  COLLECTIONS_PROMPT_VERSION,
  redactText,
  unredactText,
} from '@/src/ai';
import type {
  CollectionStage,
  CurrencyCode,
  Invoice,
  LanguageCode,
  MessageChannel,
  MessageDraft,
  MessageLog,
  NotificationPreference,
  TenantProfile,
  User,
} from '@/src/domain/types';
import { diffDaysBetween, todayIsoDate } from '@/src/lib/date';
import { AuthorizationError, TenantIsolationError, ValidationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import { DEFAULT_COLLECTION_POLICY, getOrgBillingSettings } from '@/src/lib/invoiceStatus';
import { formatMoneyMinor, fromMinorUnits } from '@/src/lib/money';
import {
  buildingRepository,
  invoiceRepository,
  messageDraftRepository,
  messageLogRepository,
  organizationRepository,
  paymentRepository,
  tenantRepository,
  unitRepository,
  userRepository,
} from '@/src/repositories';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { notificationService } from './notificationService';
import { assertCan } from './permissionService';

export interface CollectionQueueItem {
  tenant: TenantProfile;
  buildingIds: string[];
  buildingNames: string[];
  unitNumbers: string[];
  overdueInvoices: Invoice[];
  totalOverdueMinor: number;
  oldestDueDate: string;
  maxDaysOverdue: number;
  stage: CollectionStage;
  paymentHistory: {
    totalSettled: number;
    onTimeCount: number;
    hasGoodHistory: boolean;
  };
  paymentPlan?: {
    eligible: boolean;
    installmentAmountsMinor: number[];
    summaryText: string;
  };
  latestDraft: MessageDraft | null;
  alreadyQueuedToday: boolean;
  preferredLanguage: LanguageCode;
  preferredChannel: MessageChannel;
}

export function determineCollectionStage(
  maxDaysOverdue: number,
  policy = DEFAULT_COLLECTION_POLICY
): CollectionStage {
  if (maxDaysOverdue >= policy.finalNoticeDaysAfterDue) return 'FINAL_NOTICE';
  if (maxDaysOverdue >= policy.firmDaysAfterDue) return 'FIRM';
  return 'FRIENDLY';
}

function buildInstallmentPlanMinor(totalMinor: number): number[] {
  const part1 = Math.floor(totalMinor / 3);
  const part2 = Math.floor(totalMinor / 3);
  const part3 = totalMinor - part1 - part2;
  return [part1, part2, part3];
}

function computeQuietHoursIntendedSendAt(
  nowDate: Date,
  pref: NotificationPreference | null
): string {
  if (!pref) return nowDate.toISOString();
  const [sh, sm] = pref.quietHoursStart.split(':').map(Number);
  const [eh, em] = pref.quietHoursEnd.split(':').map(Number);
  if (!Number.isFinite(sh) || !Number.isFinite(sm) || !Number.isFinite(eh) || !Number.isFinite(em)) {
    return nowDate.toISOString();
  }
  const nowMin = nowDate.getUTCHours() * 60 + nowDate.getUTCMinutes();
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  if (startMin === endMin) return nowDate.toISOString();

  const inQuiet =
    startMin < endMin
      ? nowMin >= startMin && nowMin < endMin
      : nowMin >= startMin || nowMin < endMin;

  if (!inQuiet) return nowDate.toISOString();

  const target = new Date(nowDate.getTime());
  target.setUTCHours(eh, em, 0, 0);
  if (startMin > endMin && nowMin >= startMin) {
    target.setUTCDate(target.getUTCDate() + 1);
  } else if (target.getTime() <= nowDate.getTime()) {
    target.setUTCDate(target.getUTCDate() + 1);
  }
  return target.toISOString();
}

function buildDeterministicTemplateDraft(params: {
  language: LanguageCode;
  channel: MessageChannel;
  stage: CollectionStage;
  tenantName: string;
  unitLabel: string;
  totalFormatted: string;
  oldestDueDate: string;
  daysOverdue: number;
  invoiceNumbers: string[];
  installmentFormatted?: string;
}): { subject: string; body: string } {
  const invList = params.invoiceNumbers.join(', ');
  if (params.language === 'ar') {
    if (params.channel === 'SMS') {
      const msg =
        params.stage === 'FINAL_NOTICE'
          ? `إشعار نهائي: مستحق ${params.totalFormatted} للوحدة ${params.unitLabel} (${invList}). يرجى السداد فوراً.`
          : params.stage === 'FIRM'
            ? `تذكير هام: فاتورة ${invList} للوحدة ${params.unitLabel} متأخرة ${params.daysOverdue} يوم بمبلغ ${params.totalFormatted}.`
            : `مرحباً ${params.tenantName}، تذكير ودي بمستحق ${params.totalFormatted} للوحدة ${params.unitLabel} (${invList}).`;
      return {
        subject: 'تذكير بسداد الإيجار',
        body: msg.slice(0, 160),
      };
    }
    const subjectMap: Record<CollectionStage, string> = {
      FRIENDLY: `تذكير ودي بسداد الإيجار - الوحدة ${params.unitLabel}`,
      FIRM: `إشعار تأخير سداد مستحق (${invList}) - الوحدة ${params.unitLabel}`,
      FINAL_NOTICE: `إشعار نهائي بسداد المتأخرات - الوحدة ${params.unitLabel}`,
    };
    const intro =
      params.stage === 'FINAL_NOTICE'
        ? `السيد/ة ${params.tenantName}، نحيطكم علماً بأن هذا إشعار نهائي بخصوص المبالغ المستحقة المتأخرة منذ ${params.daysOverdue} يوماً (أقدم تاريخ استحقاق ${params.oldestDueDate}).`
        : params.stage === 'FIRM'
          ? `السيد/ة ${params.tenantName}، نود تذكيركم بأن الفاتورة/الفواتير (${invList}) للوحدة ${params.unitLabel} متأخرة منذ ${params.daysOverdue} يوماً.`
          : `مرحباً ${params.tenantName}، هذا تذكير ودي بخصوص رصيد الإيجار المستحق للوحدة ${params.unitLabel}.`;
    const planLine = params.installmentFormatted
      ? `\nكما يمكننا ترتيب خطة سداد على 3 دفعات بقيمة تقريبية ${params.installmentFormatted} لكل دفعة بعد التواصل مع الإدارة.`
      : '';
    return {
      subject: subjectMap[params.stage],
      body: `${intro}\nإجمالي المبلغ المستحق: ${params.totalFormatted} (${invList}).${planLine}\nيرجى السداد عبر البوابة الإلكترونية أو التواصل معنا عند إتمام التحويل.`,
    };
  }

  if (params.channel === 'SMS') {
    const msg =
      params.stage === 'FINAL_NOTICE'
        ? `FINAL NOTICE: ${params.totalFormatted} overdue (${params.daysOverdue}d) for Unit ${params.unitLabel} [${invList}]. Pay via portal.`
        : params.stage === 'FIRM'
          ? `RentFlow Notice: ${params.totalFormatted} overdue ${params.daysOverdue}d on Unit ${params.unitLabel} (${invList}). Please settle.`
          : `Hi ${params.tenantName}, friendly reminder: ${params.totalFormatted} due (${params.oldestDueDate}) for Unit ${params.unitLabel}.`;
    return {
      subject: 'Rent Payment Reminder',
      body: msg.slice(0, 160),
    };
  }

  const subjectMap: Record<CollectionStage, string> = {
    FRIENDLY: `Friendly payment reminder — Unit ${params.unitLabel} (${invList})`,
    FIRM: `Overdue payment notice (${params.daysOverdue} days) — Unit ${params.unitLabel}`,
    FINAL_NOTICE: `FINAL NOTICE: Overdue balance of ${params.totalFormatted} — Unit ${params.unitLabel}`,
  };

  const bodyLines = [
    `Dear ${params.tenantName},`,
    '',
    params.stage === 'FINAL_NOTICE'
      ? `This is a final notice regarding your overdue balance of ${params.totalFormatted} on Unit ${params.unitLabel} (${invList}), originally due on ${params.oldestDueDate} (${params.daysOverdue} days overdue).`
      : params.stage === 'FIRM'
        ? `Our records show an overdue balance of ${params.totalFormatted} for Unit ${params.unitLabel} covering ${invList} (oldest due ${params.oldestDueDate}, ${params.daysOverdue} days overdue).`
        : `This is a friendly reminder that ${params.totalFormatted} for Unit ${params.unitLabel} (${invList}, due ${params.oldestDueDate}) remains open.`,
    params.installmentFormatted
      ? `If helpful, you may request a 3-installment payment plan starting at ${params.installmentFormatted} per installment.`
      : '',
    'Please settle via the tenant portal or reply with your payment reference.',
  ].filter(Boolean);

  return {
    subject: subjectMap[params.stage],
    body: bodyLines.join('\n'),
  };
}

export const collectionService = {
  getCollectionQueue(actor: User): CollectionQueueItem[] {
    assertCan(actor, 'view', 'collection_agent');
    const orgId = actor.organizationId;
    const org = organizationRepository.findById(orgId);
    const billingSettings = getOrgBillingSettings(org);
    const policy = billingSettings.collectionPolicy ?? DEFAULT_COLLECTION_POLICY;
    const currency: CurrencyCode = org?.currency ?? 'AED';
    const today = todayIsoDate();

    const allowedBuildings =
      actor.role === 'BUILDING_MANAGER' ? new Set(actor.assignedBuildingIds) : null;

    const units = unitRepository.findAll(orgId);
    const unitMap = new Map(units.map((u) => [u.id, u]));
    const buildings = buildingRepository.findAll(orgId);
    const buildingMap = new Map(buildings.map((b) => [b.id, b]));
    const tenants = tenantRepository.findAll(orgId);
    const tenantMap = new Map(tenants.map((t) => [t.id, t]));
    const users = userRepository.findAll(orgId);
    const userMap = new Map(users.map((u) => [u.id, u]));
    const allPayments = paymentRepository.findAll(orgId);
    const allDrafts = messageDraftRepository.findAll(orgId);
    const allLogs = messageLogRepository.findAll(orgId);

    const invoices = invoiceRepository.findAll(orgId).filter((inv) => {
      if (
        inv.status === 'VOID' ||
        inv.status === 'PAID' ||
        inv.status === 'DRAFT' ||
        inv.balanceMinor <= 0
      ) {
        return false;
      }
      if (inv.dueDate >= today) return false;
      const u = unitMap.get(inv.unitId);
      if (allowedBuildings && (!u || !allowedBuildings.has(u.buildingId))) {
        return false;
      }
      return true;
    });

    const grouped = new Map<string, Invoice[]>();
    for (const inv of invoices) {
      const list = grouped.get(inv.tenantId) ?? [];
      list.push(inv);
      grouped.set(inv.tenantId, list);
    }

    const queue: CollectionQueueItem[] = [];
    for (const [tenantId, invs] of grouped.entries()) {
      const tenant = tenantMap.get(tenantId);
      if (!tenant) continue;

      const sortedInvs = [...invs].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      const oldestDueDate = sortedInvs[0].dueDate;
      const maxDaysOverdue = Math.max(1, diffDaysBetween(oldestDueDate, today));
      const totalOverdueMinor = sortedInvs.reduce((s, i) => s + i.balanceMinor, 0);
      const stage = determineCollectionStage(maxDaysOverdue, policy);

      const bldIds = Array.from(
        new Set(
          sortedInvs
            .map((i) => unitMap.get(i.unitId)?.buildingId)
            .filter((x): x is string => Boolean(x))
        )
      );
      const buildingNames = bldIds.map((id) => buildingMap.get(id)?.name ?? id);
      const unitNumbers = Array.from(
        new Set(sortedInvs.map((i) => unitMap.get(i.unitId)?.unitNumber ?? i.unitId))
      );

      // Payment history
      const tenantInvoices = invoiceRepository.findAllByTenant(tenantId, orgId);
      const settledInvoices = tenantInvoices.filter((i) => i.status === 'PAID');
      let onTimeCount = 0;
      for (const si of settledInvoices) {
        const pay = allPayments.find(
          (p) => p.invoiceId === si.id && p.status === 'SUCCEEDED'
        );
        if (pay && pay.receivedAt.slice(0, 10) <= si.dueDate) {
          onTimeCount += 1;
        }
      }
      const hasGoodHistory =
        settledInvoices.length >= 2 && onTimeCount / settledInvoices.length >= 0.7;

      const paymentPlan =
        sortedInvs.length >= 2
          ? (() => {
              const parts = buildInstallmentPlanMinor(totalOverdueMinor);
              return {
                eligible: true,
                installmentAmountsMinor: parts,
                summaryText: `3 installments: ${parts.map((m) => formatMoneyMinor(m, currency, 'en-AE')).join(' / ')}`,
              };
            })()
          : undefined;

      const idKey = `collect_${tenantId}_${stage}_${today}`;
      const alreadyQueuedToday = Boolean(
        allLogs.find((l) => l.idempotencyKey === idKey) ||
          allDrafts.find((d) => d.idempotencyKey === idKey && (d.status === 'QUEUED' || d.status === 'APPROVED'))
      );

      const latestDraft =
        allDrafts.find((d) => d.tenantId === tenantId) ?? null;

      const linkedUser = tenant.userId ? userMap.get(tenant.userId) : undefined;
      const preferredLanguage: LanguageCode =
        linkedUser?.language ?? org?.defaultLanguage ?? 'en';

      queue.push({
        tenant,
        buildingIds: bldIds,
        buildingNames,
        unitNumbers,
        overdueInvoices: sortedInvs,
        totalOverdueMinor,
        oldestDueDate,
        maxDaysOverdue,
        stage,
        paymentHistory: {
          totalSettled: settledInvoices.length,
          onTimeCount,
          hasGoodHistory,
        },
        paymentPlan,
        latestDraft,
        alreadyQueuedToday,
        preferredLanguage,
        preferredChannel: 'EMAIL',
      });
    }

    return queue.sort((a, b) => b.totalOverdueMinor - a.totalOverdueMinor);
  },

  async generateDraft(
    actor: User,
    input: {
      tenantId: string;
      channel: MessageChannel;
      language?: LanguageCode;
      forceOffline?: boolean;
    }
  ): Promise<MessageDraft> {
    assertCan(actor, 'create', 'collection_agent');
    const queue = this.getCollectionQueue(actor);
    const item = queue.find((q) => q.tenant.id === input.tenantId);
    if (!item) {
      throw new ValidationError('No overdue invoices found for this tenant in your permitted buildings.');
    }

    const orgId = actor.organizationId;
    const org = organizationRepository.findById(orgId);
    const currency: CurrencyCode = org?.currency ?? 'AED';
    const lang: LanguageCode = input.language ?? item.preferredLanguage;
    const today = todayIsoDate();
    const idempotencyKey = `collect_${item.tenant.id}_${item.stage}_${today}`;

    const totalFormatted = `${fromMinorUnits(item.totalOverdueMinor, currency).toLocaleString('en-US')} ${currency}`;
    const installmentFormatted = item.paymentPlan
      ? `${fromMinorUnits(item.paymentPlan.installmentAmountsMinor[0], currency).toLocaleString('en-US')} ${currency}`
      : undefined;
    const invoiceNumbers = item.overdueInvoices.map((i) => i.number);
    const unitLabel = item.unitNumbers.join(', ');

    const redactedTenant = redactText(item.tenant.fullName, {
      tenantNames: [item.tenant.fullName],
      unitCodes: item.unitNumbers,
    });
    const tenantToken = Object.keys(redactedTenant.tokenMap)[0] || 'TENANT_1';
    const unitToken = 'UNIT_1';
    const tokenMap = {
      ...redactedTenant.tokenMap,
      [tenantToken]: item.tenant.fullName,
      [unitToken]: unitLabel,
    };

    const allowedFacts: Array<string | number> = [
      fromMinorUnits(item.totalOverdueMinor, currency),
      totalFormatted,
      item.oldestDueDate,
      item.maxDaysOverdue,
      ...invoiceNumbers,
      ...(item.paymentPlan
        ? [
            3,
            ...item.paymentPlan.installmentAmountsMinor.map((m) =>
              fromMinorUnits(m, currency)
            ),
          ]
        : []),
    ];

    const prompt = buildCollectionPrompt({
      language: lang,
      channel: input.channel,
      stage: item.stage,
      tenantToken,
      unitToken,
      currency,
      totalOverdueFormatted: totalFormatted,
      oldestDueDate: item.oldestDueDate,
      daysOverdue: item.maxDaysOverdue,
      invoiceNumbers,
      hasGoodHistory: item.paymentHistory.hasGoodHistory,
      paymentPlanInstallmentFormatted: installmentFormatted,
    });

    const aiRes = await aiGateway.runStructured({
      organizationId: orgId,
      actorId: actor.id,
      feature: 'collections',
      promptVersion: COLLECTIONS_PROMPT_VERSION,
      language: lang,
      redactedSummary: `Collection draft (${item.stage}/${input.channel}) for ${tenantToken}`,
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      responseJsonSchema: COLLECTIONS_JSON_SCHEMA,
      zodSchema: collectionDraftAiSchema,
      allowedFacts,
      extractTextForNumericGuard: (out) => [out.subject, out.body],
      idempotent: false,
      requireConsentPersonalization: true,
      personalizationConsented: actor.aiPersonalization ?? true,
      forceOffline: input.forceOffline,
    });

    let subject: string;
    let body: string;
    let generatedBy: MessageDraft['generatedBy'] = 'AI';

    if (aiRes.ok && aiRes.data) {
      subject = unredactText(aiRes.data.subject, tokenMap).trim();
      body = unredactText(aiRes.data.body, tokenMap).trim();
      if (input.channel === 'SMS' && body.length > 160) {
        body = `${body.slice(0, 157)}...`;
      }
    } else {
      generatedBy = 'TEMPLATE';
      const tpl = buildDeterministicTemplateDraft({
        language: lang,
        channel: input.channel,
        stage: item.stage,
        tenantName: item.tenant.fullName,
        unitLabel,
        totalFormatted,
        oldestDueDate: item.oldestDueDate,
        daysOverdue: item.maxDaysOverdue,
        invoiceNumbers,
        installmentFormatted,
      });
      subject = tpl.subject;
      body = tpl.body;
    }

    const draft = messageDraftRepository.create(
      {
        id: generateId('mdr'),
        organizationId: orgId,
        tenantId: item.tenant.id,
        invoiceIds: item.overdueInvoices.map((i) => i.id),
        stage: item.stage,
        channel: input.channel,
        language: lang,
        subject,
        body,
        status: 'DRAFT',
        generatedBy,
        wasEdited: false,
        idempotencyKey,
        createdAt: new Date().toISOString(),
      },
      orgId
    );

    eventBus.emit('ai.collection_drafted', {
      organizationId: orgId,
      entityId: draft.id,
      actorId: actor.id,
      data: {
        tenantId: item.tenant.id,
        stage: draft.stage,
        channel: draft.channel,
        generatedBy: draft.generatedBy,
      },
    });

    return draft;
  },

  async draftAllFriendly(
    actor: User,
    channel: MessageChannel = 'EMAIL',
    forceOffline?: boolean
  ): Promise<MessageDraft[]> {
    assertCan(actor, 'create', 'collection_agent');
    const queue = this.getCollectionQueue(actor).filter(
      (q) => q.stage === 'FRIENDLY' && !q.alreadyQueuedToday
    );
    const created: MessageDraft[] = [];
    for (const item of queue) {
      if (item.latestDraft && item.latestDraft.status === 'DRAFT' && item.latestDraft.idempotencyKey.endsWith(todayIsoDate())) {
        continue;
      }
      created.push(
        await this.generateDraft(actor, {
          tenantId: item.tenant.id,
          channel,
          language: item.preferredLanguage,
          forceOffline,
        })
      );
    }
    return created;
  },

  listDrafts(actor: User): MessageDraft[] {
    assertCan(actor, 'view', 'collection_agent');
    const all = messageDraftRepository.findAll(actor.organizationId);
    if (actor.role !== 'BUILDING_MANAGER') return all;
    const allowedBlds = new Set(actor.assignedBuildingIds);
    const invoices = invoiceRepository.findAll(actor.organizationId);
    const units = unitRepository.findAll(actor.organizationId);
    const unitMap = new Map(units.map((u) => [u.id, u]));
    const invMap = new Map(invoices.map((i) => [i.id, i]));
    return all.filter((d) =>
      d.invoiceIds.some((id) => {
        const inv = invMap.get(id);
        const u = inv ? unitMap.get(inv.unitId) : undefined;
        return u ? allowedBlds.has(u.buildingId) : false;
      })
    );
  },

  listMessageLogs(actor: User): MessageLog[] {
    assertCan(actor, 'view', 'collection_agent');
    return messageLogRepository.findAll(actor.organizationId);
  },

  updateDraft(
    actor: User,
    draftId: string,
    patch: { subject?: string; body?: string; channel?: MessageChannel; language?: LanguageCode }
  ): MessageDraft {
    assertCan(actor, 'update', 'collection_agent');
    const draft = messageDraftRepository.findById(draftId, actor.organizationId);
    if (!draft) {
      throw new TenantIsolationError('Message draft not found in active organization.');
    }
    if (draft.status !== 'DRAFT') {
      throw new ValidationError('Only DRAFT collection messages can be edited.');
    }
    const nextChannel = patch.channel ?? draft.channel;
    let nextBody = (patch.body ?? draft.body).trim();
    const nextSubject = (patch.subject ?? draft.subject).trim();
    if (!nextBody) throw new ValidationError('Message body cannot be empty.');
    if (nextChannel === 'SMS' && nextBody.length > 160) {
      nextBody = nextBody.slice(0, 160);
    }
    return messageDraftRepository.update(
      draft.id,
      {
        channel: nextChannel,
        language: patch.language ?? draft.language,
        subject: nextSubject,
        body: nextBody,
        wasEdited: true,
      },
      actor.organizationId
    );
  },

  approveAndQueueDraft(actor: User, draftId: string): { draft: MessageDraft; log: MessageLog } {
    assertCan(actor, 'approve', 'collection_agent');
    const orgId = actor.organizationId;
    const draft = messageDraftRepository.findById(draftId, orgId);
    if (!draft) {
      throw new TenantIsolationError('Message draft not found.');
    }
    if (draft.status === 'QUEUED') {
      throw new ValidationError('This message draft is already queued.');
    }
    if (draft.status === 'CANCELLED') {
      throw new ValidationError('Cancelled message drafts cannot be queued.');
    }

    // Same-day idempotency guard: collect_{tenantId}_{stage}_{YYYY-MM-DD}
    const existingLog = messageLogRepository.findByIdempotencyKey(draft.idempotencyKey, orgId);
    if (existingLog) {
      throw new ValidationError(
        `A ${draft.stage} collection message was already queued today for this tenant (key: ${draft.idempotencyKey}).`
      );
    }

    const tenant = tenantRepository.findById(draft.tenantId, orgId);
    if (!tenant) {
      throw new TenantIsolationError('Target tenant not found.');
    }

    if (actor.role === 'BUILDING_MANAGER') {
      const allowed = new Set(actor.assignedBuildingIds);
      const unitMap = new Map(unitRepository.findAll(orgId).map((u) => [u.id, u]));
      const invMap = new Map(invoiceRepository.findAll(orgId).map((i) => [i.id, i]));
      const hasAccess = draft.invoiceIds.some((id) => {
        const inv = invMap.get(id);
        const u = inv ? unitMap.get(inv.unitId) : undefined;
        return u ? allowed.has(u.buildingId) : false;
      });
      if (!hasAccess) {
        throw new AuthorizationError('You do not have permission to queue reminders for this tenant.');
      }
    }

    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    let pref: NotificationPreference | null = null;
    try {
      pref = notificationService.getPreference(actor, 'TENANT', tenant.id);
    } catch {
      pref = null;
    }
    const intendedSendAt = computeQuietHoursIntendedSendAt(nowDate, pref);

    // Transition DRAFT -> APPROVED -> QUEUED (no external delivery in Step 6)
    const updatedDraft = messageDraftRepository.update(
      draft.id,
      {
        status: 'QUEUED',
        approvedBy: actor.id,
        approvedAt: nowIso,
        queuedAt: nowIso,
        intendedSendAt,
      },
      orgId
    );

    const log = messageLogRepository.create(
      {
        id: generateId('mlog'),
        organizationId: orgId,
        draftId: updatedDraft.id,
        tenantId: tenant.id,
        channel: updatedDraft.channel,
        language: updatedDraft.language,
        subject: updatedDraft.subject,
        body: updatedDraft.body,
        status: 'QUEUED',
        intendedSendAt,
        queuedAt: nowIso,
        idempotencyKey: updatedDraft.idempotencyKey,
      },
      orgId
    );

    if (tenant.userId) {
      notificationService.notifyUsers({
        organizationId: orgId,
        actorId: actor.id,
        userIds: [tenant.userId],
        title: updatedDraft.subject,
        body: updatedDraft.body,
        link: '/portal',
        dedupeKey: `col_ntf_${updatedDraft.idempotencyKey}`,
        scheduledFor: intendedSendAt,
      });
    }

    auditService.record({
      organizationId: orgId,
      actorId: actor.id,
      action: 'QUEUE_MESSAGE',
      entity: 'MESSAGE_DRAFT',
      entityId: updatedDraft.id,
      before: { status: draft.status },
      after: {
        status: 'QUEUED',
        channel: updatedDraft.channel,
        stage: updatedDraft.stage,
        intendedSendAt,
      },
    });

    eventBus.emit('message.approved', {
      organizationId: orgId,
      entityId: updatedDraft.id,
      actorId: actor.id,
      data: { tenantId: tenant.id, stage: updatedDraft.stage, channel: updatedDraft.channel },
    });
    eventBus.emit('message.queued', {
      organizationId: orgId,
      entityId: log.id,
      actorId: actor.id,
      data: {
        draftId: updatedDraft.id,
        tenantId: tenant.id,
        channel: log.channel,
        intendedSendAt,
      },
    });

    return { draft: updatedDraft, log };
  },

  approveAllReviewed(
    actor: User,
    draftIds: string[]
  ): { queued: number; skipped: Array<{ draftId: string; reason: string }> } {
    assertCan(actor, 'approve', 'collection_agent');
    let queued = 0;
    const skipped: Array<{ draftId: string; reason: string }> = [];
    for (const id of draftIds) {
      try {
        this.approveAndQueueDraft(actor, id);
        queued += 1;
      } catch (err) {
        skipped.push({
          draftId: id,
          reason: err instanceof Error ? err.message : 'Skipped',
        });
      }
    }
    return { queued, skipped };
  },

  cancelDraft(actor: User, draftId: string): MessageDraft {
    assertCan(actor, 'update', 'collection_agent');
    const draft = messageDraftRepository.findById(draftId, actor.organizationId);
    if (!draft) {
      throw new TenantIsolationError('Message draft not found.');
    }
    if (draft.status === 'QUEUED') {
      throw new ValidationError('Queued messages cannot be cancelled.');
    }
    return messageDraftRepository.update(
      draft.id,
      { status: 'CANCELLED' },
      actor.organizationId
    );
  },
};
