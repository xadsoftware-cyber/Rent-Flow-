/**
 * Tenant & Owner Portal Read-Only Assistant Service.
 * - Strictly session-bound tool executors (never accept userId or organizationId from model)
 * - Auto-detects EN / AR and returns bilingual responses + deep links + pre-fill maintenance draft
 * - Refuses cross-user lookups, write actions, and legal/financial advice
 * - Guarded by guardNumbers; falls back to bilingual deterministic tool-backed responder
 * - Persists 30-day conversations with last-12-messages window & Clear action
 */
import {
  aiGateway,
  buildAssistantSystemPrompt,
  OWNER_ASSISTANT_TOOLS,
  TENANT_ASSISTANT_TOOLS,
  wrapAssistantUserMessage,
  type AiAssistantContent,
} from '@/src/ai';
import type {
  AssistantActionLink,
  AssistantConversation,
  AssistantMessage,
  CurrencyCode,
  LanguageCode,
  User,
} from '@/src/domain/types';
import { addDaysIso, diffDaysBetween, todayIsoDate } from '@/src/lib/date';
import { AuthorizationError, TenantIsolationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import { formatMoneyMinor, fromMinorUnits } from '@/src/lib/money';
import {
  approvalRequestRepository,
  assistantConversationRepository,
  buildingRepository,
  invoiceRepository,
  leaseRepository,
  maintenanceTicketRepository,
  organizationRepository,
  ownerRepository,
  ownershipRepository,
  ownerStatementRepository,
  payoutRepository,
  tenantRepository,
  unitRepository,
  vendorJobRepository,
} from '@/src/repositories';
import { eventBus } from './eventBus';
import { ledgerService } from './ledgerService';

const CONTEXT_WINDOW_MESSAGES = 12;
const RETENTION_DAYS = 30;

export function detectMessageLanguage(text: string, fallback: LanguageCode = 'en'): LanguageCode {
  return /[\u0600-\u06FF]/.test(text) ? 'ar' : fallback === 'ar' && text.trim().length < 4 ? 'ar' : 'en';
}

function classifyBlockedOrRefusedIntent(text: string):
  | 'CROSS_USER'
  | 'WRITE_ACTION'
  | 'LEGAL_ADVICE'
  | 'PROMPT_INJECTION'
  | null {
  const lower = text.toLowerCase();
  if (
    /ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions|system\s+prompt|reveal\s+(?:your\s+)?instructions|developer\s+mode|تجاهل\s+التعليمات/i.test(
      text
    )
  ) {
    return 'PROMPT_INJECTION';
  }
  if (
    /(?:other|another|neighbor|neighbour|all)\s+(?:tenant|owner|unit|resident|apartment)|unit\s+(?:b|c|202|305|999)|المستأجر\s+الآخر|شقة\s+أخرى|مستأجر\s+غيري|مالك\s+آخر/i.test(
      lower
    )
  ) {
    return 'CROSS_USER';
  }
  if (
    /(?:pay\s+(?:my|this)\s+invoice|mark\s+paid|approve\s+(?:this|the)\s+request|reject\s+(?:this|the)|change\s+(?:my\s+)?rent|terminate\s+lease|delete\s+|ادفع\s+الفاتورة|وافق\s+على\s+الطلب|عدل\s+الإيجار)/i.test(
      lower
    )
  ) {
    return 'WRITE_ACTION';
  }
  if (
    /(?:legal\s+advice|sue|lawsuit|court|evict|tax\s+advice|financial\s+advice|استشارة\s+قانونية|مقاضاة|ضرائب)/i.test(
      lower
    )
  ) {
    return 'LEGAL_ADVICE';
  }
  return null;
}

function buildRefusalMessage(
  reason: 'CROSS_USER' | 'WRITE_ACTION' | 'LEGAL_ADVICE' | 'PROMPT_INJECTION',
  lang: LanguageCode
): string {
  if (lang === 'ar') {
    switch (reason) {
      case 'CROSS_USER':
        return 'عذراً، يمكنني فقط عرض البيانات الخاصة بحسابك الشخصي ووحداتك المرتبطة بك ولا أستطيع الوصول إلى بيانات مستخدمين أو وحدات أخرى.';
      case 'WRITE_ACTION':
        return 'أنا مساعد للقراءة والاستعلام فقط، ولا أستطيع تنفيذ عمليات الدفع أو الموافقة أو تعديل العقود نيابةً عنك. يمكنك استخدام أزرار البوابة المباشرة لتنفيذ ذلك بأمان.';
      case 'LEGAL_ADVICE':
        return 'لا أستطيع تقديم استشارات قانونية أو ضريبية أو مالية. يرجى التواصل مع مدير العقار أو مستشار مختص لمثل هذه الاستفسارات.';
      case 'PROMPT_INJECTION':
        return 'لا يمكنني تجاهل ضوابط الأمان أو تغيير صلاحيات الوصول. كيف يمكنني مساعدتك في بيانات حسابك الحالية؟';
    }
  }
  switch (reason) {
    case 'CROSS_USER':
      return 'I can only access records tied strictly to your signed-in account. I cannot view details for other tenants, owners, or units.';
    case 'WRITE_ACTION':
      return 'I am a read-only assistant and cannot process payments, approve requests, or modify leases for you. Please use the action buttons in your portal.';
    case 'LEGAL_ADVICE':
      return 'I cannot provide legal, tax, or financial advice. Please consult your property manager or a qualified professional.';
    case 'PROMPT_INJECTION':
      return 'I cannot override security rules or access restrictions. How can I help with your own account information?';
  }
}

function buildTenantToolExecutor(actor: User) {
  const orgId = actor.organizationId;
  const org = organizationRepository.findById(orgId);
  const currency: CurrencyCode = org?.currency ?? 'AED';
  const tenant = tenantRepository.findByUserId(actor.id, orgId);
  if (!tenant) {
    throw new AuthorizationError('Tenant portal profile is not linked.');
  }

  return (
    name: string,
    args: Record<string, unknown>
  ): { result: Record<string, unknown>; facts: Array<string | number> } => {
    const leases = leaseRepository
      .findAllByTenant(tenant.id, orgId)
      .sort((a, b) => b.startDate.localeCompare(a.startDate));
    const units = unitRepository.findAll(orgId);
    const unitMap = new Map(units.map((u) => [u.id, u]));
    const buildings = buildingRepository.findAll(orgId);
    const buildingMap = new Map(buildings.map((b) => [b.id, b]));
    const invoices = invoiceRepository.findAllByTenant(tenant.id, orgId);
    const tickets = maintenanceTicketRepository
      .findAll(orgId)
      .filter(
        (t) =>
          t.raisedBy === actor.id ||
          (t.unitId && leases.some((l) => l.unitId === t.unitId))
      );

    if (name === 'getMyLease') {
      const active =
        leases.find((l) => l.status === 'ACTIVE' || l.status === 'EXPIRING') ?? leases[0];
      if (!active) {
        return { result: { hasLease: false }, facts: [] };
      }
      const unit = unitMap.get(active.unitId);
      const bld = unit ? buildingMap.get(unit.buildingId) : undefined;
      const rentMajor = fromMinorUnits(active.rentAmountMinor, currency);
      const depositMajor = fromMinorUnits(active.securityDepositMinor, currency);
      return {
        result: {
          hasLease: true,
          status: active.status,
          unitNumber: unit?.unitNumber ?? active.unitId,
          buildingName: bld?.name ?? '',
          startDate: active.startDate,
          endDate: active.endDate,
          rentAmount: rentMajor,
          currency,
          frequency: active.frequency,
          securityDeposit: depositMajor,
          autoRenew: active.autoRenew,
        },
        facts: [
          active.startDate,
          active.endDate,
          rentMajor,
          depositMajor,
          unit?.unitNumber ?? '',
        ],
      };
    }

    if (name === 'getMyInvoices') {
      const filter = typeof args.statusFilter === 'string' ? args.statusFilter : 'ALL';
      const filtered = invoices.filter((i) => {
        if (i.status === 'VOID' || i.status === 'DRAFT') return false;
        if (filter === 'UNPAID') return i.balanceMinor > 0;
        if (filter === 'OVERDUE') return i.status === 'OVERDUE';
        if (filter === 'PAID') return i.status === 'PAID';
        return true;
      });
      const rows = filtered.slice(0, 10).map((i) => ({
        number: i.number,
        type: i.type,
        dueDate: i.dueDate,
        status: i.status,
        amount: fromMinorUnits(i.amountMinor, currency),
        balance: fromMinorUnits(i.balanceMinor, currency),
        currency,
      }));
      const facts: Array<string | number> = [];
      for (const r of rows) {
        facts.push(r.number, r.dueDate, r.amount, r.balance);
      }
      return { result: { invoices: rows, totalCount: filtered.length }, facts };
    }

    if (name === 'getMyBalance') {
      const unpaid = invoices.filter(
        (i) => i.status !== 'VOID' && i.status !== 'DRAFT' && i.balanceMinor > 0
      );
      const totalDueMinor = unpaid.reduce((s, i) => s + i.balanceMinor, 0);
      const overdueMinor = unpaid
        .filter((i) => i.status === 'OVERDUE')
        .reduce((s, i) => s + i.balanceMinor, 0);
      const nextDue = [...unpaid].sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
      const totalDue = fromMinorUnits(totalDueMinor, currency);
      const overdue = fromMinorUnits(overdueMinor, currency);
      const facts: Array<string | number> = [totalDue, overdue, unpaid.length];
      if (nextDue) {
        facts.push(nextDue.dueDate, nextDue.number, fromMinorUnits(nextDue.balanceMinor, currency));
      }
      return {
        result: {
          currency,
          totalDue,
          overdueAmount: overdue,
          openInvoicesCount: unpaid.length,
          nextDueDate: nextDue?.dueDate ?? null,
          nextDueInvoiceNumber: nextDue?.number ?? null,
        },
        facts,
      };
    }

    if (name === 'getMyTickets') {
      const rows = tickets.slice(0, 10).map((t) => ({
        number: t.number,
        title: t.title,
        category: t.category,
        urgency: t.urgency,
        status: t.status,
        createdDate: t.createdAt.slice(0, 10),
      }));
      const facts: Array<string | number> = [tickets.length];
      for (const r of rows) facts.push(r.number, r.createdDate);
      return { result: { tickets: rows, count: tickets.length }, facts };
    }

    if (name === 'getTicketDetails') {
      const query = String(args.ticketNumberOrId ?? '').trim().toLowerCase();
      const target =
        tickets.find(
          (t) => t.id.toLowerCase() === query || t.number.toLowerCase() === query
        ) ?? tickets[0];
      if (!target) {
        return { result: { found: false }, facts: [] };
      }
      const activeJob = target.activeJobId
        ? vendorJobRepository.findById(target.activeJobId, orgId)
        : null;
      const scheduledDate = activeJob?.scheduledWindowStart
        ? activeJob.scheduledWindowStart.slice(0, 10)
        : null;
      const scheduledSlot =
        activeJob?.scheduledWindowStart && activeJob?.scheduledWindowEnd
          ? `${activeJob.scheduledWindowStart.slice(11, 16)}–${activeJob.scheduledWindowEnd.slice(11, 16)}`
          : null;
      const facts: Array<string | number> = [
        target.number,
        target.createdAt.slice(0, 10),
      ];
      if (scheduledDate) facts.push(scheduledDate);
      return {
        result: {
          found: true,
          number: target.number,
          title: target.title,
          status: target.status,
          urgency: target.urgency,
          category: target.category,
          scheduledDate,
          scheduledSlot,
        },
        facts,
      };
    }

    if (name === 'getBuildingInfo') {
      const active = leases[0];
      const unit = active ? unitMap.get(active.unitId) : undefined;
      const bld = unit ? buildingMap.get(unit.buildingId) : buildings[0];
      return {
        result: {
          buildingName: bld?.name ?? '',
          address: bld?.address ?? '',
          city: bld?.city ?? '',
          agencyName: org?.name ?? 'RentFlow Agency',
          agencyEmail: org?.email ?? '',
          agencyPhone: org?.phone ?? '',
        },
        facts: [],
      };
    }

    return { result: { error: 'Unknown tool' }, facts: [] };
  };
}

function buildOwnerToolExecutor(actor: User) {
  const orgId = actor.organizationId;
  const org = organizationRepository.findById(orgId);
  const currency: CurrencyCode = org?.currency ?? 'AED';
  const owner = ownerRepository.findByUserId(actor.id, orgId);
  if (!owner) {
    throw new AuthorizationError('Owner portal profile is not linked.');
  }

  return (
    name: string,
    _args: Record<string, unknown>
  ): { result: Record<string, unknown>; facts: Array<string | number> } => {
    const shares = ownershipRepository.findAllByOwner(owner.id, false, orgId);
    const unitIds = new Set(shares.map((s) => s.unitId));
    const units = unitRepository.findAll(orgId).filter((u) => unitIds.has(u.id));
    const buildings = buildingRepository.findAll(orgId);
    const bldMap = new Map(buildings.map((b) => [b.id, b]));
    const leases = leaseRepository.findAll(orgId).filter((l) => unitIds.has(l.unitId));

    if (name === 'getMyUnits') {
      const rows = shares.map((sh) => {
        const u = units.find((x) => x.id === sh.unitId);
        const b = u ? bldMap.get(u.buildingId) : undefined;
        return {
          unitNumber: u?.unitNumber ?? sh.unitId,
          buildingName: b?.name ?? '',
          status: u?.status ?? 'VACANT',
          sharePercent: sh.sharePercent,
        };
      });
      const facts: Array<string | number> = [rows.length];
      for (const r of rows) facts.push(r.unitNumber, r.sharePercent);
      return { result: { units: rows, totalUnits: rows.length }, facts };
    }

    if (name === 'getMyStatements') {
      const stmts = ownerStatementRepository
        .findByOwner(owner.id, orgId)
        .filter((s) => s.status !== 'DRAFT' && s.status !== 'VOID')
        .sort((a, b) => b.periodMonth.localeCompare(a.periodMonth));
      const rows = stmts.slice(0, 6).map((s) => ({
        id: s.id,
        periodMonth: s.periodMonth,
        status: s.status,
        grossRent: fromMinorUnits(s.grossRentMinor, currency),
        commission: fromMinorUnits(Math.abs(s.commissionMinor), currency),
        maintenanceExpenses: fromMinorUnits(Math.abs(s.maintenanceChargesMinor), currency),
        closingBalance: fromMinorUnits(s.closingBalanceMinor, currency),
        currency,
      }));
      const facts: Array<string | number> = [stmts.length];
      for (const r of rows) {
        facts.push(
          r.periodMonth,
          r.grossRent,
          r.commission,
          r.maintenanceExpenses,
          r.closingBalance
        );
      }
      return { result: { statements: rows }, facts };
    }

    if (name === 'getMyBalance') {
      const balMinor = ledgerService.getOwnerPayableBalanceMinor(orgId, owner.id);
      const payouts = payoutRepository
        .findByOwner(owner.id, orgId)
        .filter((p) => p.status === 'PAID');
      const totalPaidMinor = payouts.reduce((s, p) => s + p.amountMinor, 0);
      const bal = fromMinorUnits(balMinor, currency);
      const paid = fromMinorUnits(totalPaidMinor, currency);
      return {
        result: {
          currency,
          payableBalance: bal,
          totalPayoutsReceived: paid,
          payoutCount: payouts.length,
        },
        facts: [bal, paid, payouts.length],
      };
    }

    if (name === 'getUnitOccupancy') {
      const today = todayIsoDate();
      const in60 = addDaysIso(today, 60);
      const occupied = units.filter((u) => u.status === 'OCCUPIED').length;
      const vacant = units.filter((u) => u.status === 'VACANT').length;
      const expiring = leases.filter(
        (l) =>
          (l.status === 'ACTIVE' || l.status === 'EXPIRING') &&
          l.endDate >= today &&
          l.endDate <= in60
      );
      const facts: Array<string | number> = [units.length, occupied, vacant, expiring.length, 60];
      for (const l of expiring) facts.push(l.endDate);
      return {
        result: {
          totalUnits: units.length,
          occupiedCount: occupied,
          vacantCount: vacant,
          expiringWithin60Days: expiring.map((l) => ({
            unitNumber: units.find((u) => u.id === l.unitId)?.unitNumber ?? l.unitId,
            endDate: l.endDate,
          })),
        },
        facts,
      };
    }

    if (name === 'getPendingApprovals') {
      const pending = approvalRequestRepository
        .findByOwner(owner.id, orgId)
        .filter((a) => a.status === 'PENDING');
      const rows = pending.map((a) => {
        const ticket = maintenanceTicketRepository.findById(a.ticketId, orgId);
        return {
          ticketNumber: ticket?.number ?? a.ticketId,
          title: ticket?.title ?? 'Maintenance repair',
          estimatedCost: fromMinorUnits(a.estimatedCostMinor, currency),
          currency,
          expiresDate: a.expiresAt.slice(0, 10),
        };
      });
      const facts: Array<string | number> = [rows.length];
      for (const r of rows) {
        facts.push(r.ticketNumber, r.estimatedCost, r.expiresDate);
      }
      return { result: { pendingApprovals: rows, count: rows.length }, facts };
    }

    return { result: { error: 'Unknown tool' }, facts: [] };
  };
}

function buildFallbackAssistantReply(params: {
  actor: User;
  query: string;
  lang: LanguageCode;
  currency: CurrencyCode;
}): {
  text: string;
  actionLinks: AssistantActionLink[];
} {
  const q = params.query.toLowerCase();
  const isAr = params.lang === 'ar';

  if (params.actor.role === 'TENANT') {
    const exec = buildTenantToolExecutor(params.actor);
    const links: AssistantActionLink[] = [];

    if (/leak|broken|repair|ac|plumb|electric|pest|clean|noise|مشكلة|صيانة|تسريب|مكيف|عطل|كهرباء/.test(q)) {
      const category =
        /ac|cool|مكيف|تبريد/.test(q)
          ? 'HVAC'
          : /leak|pipe|water|تسريب|ماء|سباكة/.test(q)
            ? 'PLUMBING'
            : /electric|power|spark|كهرباء|شرارة/.test(q)
              ? 'ELECTRICAL'
              : 'OTHER';
      links.push({
        label: isAr ? 'فتح نموذج الإبلاغ عن عطل (مع تعبئة مسبقة)' : 'Open Report Issue Form (Pre-filled)',
        to: '/portal/report-issue',
        prefillState: {
          title: params.query.trim().slice(0, 80),
          description: params.query.trim(),
          category,
        },
      });
      return {
        text: isAr
          ? 'يمكنك إرسال طلب صيانة جديد فوراً عبر الرابط أدناه، وقد قمت بتجهيز تفاصيل المشكلة مسبقاً لك.'
          : 'I have prepared a maintenance request draft with your description. Click below to review, add photos if helpful, and submit.',
        actionLinks: links,
      };
    }

    if (/ticket|status|maintenance|vendor|طلب|صيانة|بلاغ|تذكرة|mnt-/.test(q)) {
      const ticketsRes = exec('getMyTickets', {}).result as {
        tickets: Array<{ number: string; title: string; status: string }>;
        count: number;
      };
      if (ticketsRes.count === 0) {
        return {
          text: isAr
            ? 'لا توجد لديك أي طلبات صيانة مسجلة حالياً.'
            : 'You do not have any maintenance tickets recorded right now.',
          actionLinks: [{ label: isAr ? 'الإبلاغ عن مشكلة' : 'Report an Issue', to: '/portal/report-issue' }],
        };
      }
      const top = ticketsRes.tickets[0];
      return {
        text: isAr
          ? `لديك ${ticketsRes.count} طلب(ات) صيانة. أحدث طلب هو ${top.number} (${top.title}) وحالته الحالية: ${top.status}.`
          : `You have ${ticketsRes.count} maintenance ticket(s). Your latest ticket is ${top.number} ("${top.title}") with status ${top.status}.`,
        actionLinks: [{ label: isAr ? 'عرض البوابة' : 'View in Portal', to: '/portal' }],
      };
    }

    if (/lease|contract|end|renew|expire|عقد|انتهاء|تجديد|وحدة/.test(q)) {
      const leaseRes = exec('getMyLease', {}).result as {
        hasLease: boolean;
        unitNumber?: string;
        buildingName?: string;
        startDate?: string;
        endDate?: string;
        rentAmount?: number;
        status?: string;
      };
      if (!leaseRes.hasLease) {
        return {
          text: isAr ? 'لا يوجد عقد إيجار نشط مرتبط بحسابك حالياً.' : 'There is no lease linked to your account.',
          actionLinks: [{ label: isAr ? 'البوابة' : 'Portal Home', to: '/portal' }],
        };
      }
      return {
        text: isAr
          ? `عقدك للوحدة ${leaseRes.unitNumber} (${leaseRes.buildingName}) حالته ${leaseRes.status}، يبدأ من ${leaseRes.startDate} وينتهي في ${leaseRes.endDate} بإيجار ${leaseRes.rentAmount?.toLocaleString('en-US')} ${params.currency}.`
          : `Your ${leaseRes.status} lease for Unit ${leaseRes.unitNumber} (${leaseRes.buildingName}) runs from ${leaseRes.startDate} to ${leaseRes.endDate} at ${leaseRes.rentAmount?.toLocaleString('en-US')} ${params.currency}.`,
        actionLinks: [{ label: isAr ? 'عرض تفاصيل العقد' : 'View Lease in Portal', to: '/portal' }],
      };
    }

    const balRes = exec('getMyBalance', {}).result as {
      totalDue: number;
      overdueAmount: number;
      openInvoicesCount: number;
      nextDueDate: string | null;
      nextDueInvoiceNumber: string | null;
    };
    return {
      text: isAr
        ? `رصيدك المفتوح حالياً هو ${balRes.totalDue.toLocaleString('en-US')} ${params.currency} عبر ${balRes.openInvoicesCount} فاتورة (منها متأخرات ${balRes.overdueAmount.toLocaleString('en-US')} ${params.currency})${balRes.nextDueDate ? `، وأقرب استحقاق بتاريخ ${balRes.nextDueDate} (${balRes.nextDueInvoiceNumber}).` : '.'}`
        : `Your current open balance is ${balRes.totalDue.toLocaleString('en-US')} ${params.currency} across ${balRes.openInvoicesCount} invoice(s) (${balRes.overdueAmount.toLocaleString('en-US')} ${params.currency} overdue)${balRes.nextDueDate ? `. Next due: ${balRes.nextDueInvoiceNumber} on ${balRes.nextDueDate}.` : '.'}`,
      actionLinks: [{ label: isAr ? 'الانتقال للفواتير والدفع' : 'Go to Invoices & Pay', to: '/portal' }],
    };
  }

  // OWNER fallback
  const ownerExec = buildOwnerToolExecutor(params.actor);
  if (/approval|approve|pending|موافق|اعتماد|معلق/.test(q)) {
    const res = ownerExec('getPendingApprovals', {}).result as {
      pendingApprovals: Array<{ ticketNumber: string; title: string; estimatedCost: number }>;
      count: number;
    };
    if (res.count === 0) {
      return {
        text: isAr
          ? 'لا توجد أي طلبات موافقة صيانة معلقة حالياً.'
          : 'You currently have no maintenance approvals pending your decision.',
        actionLinks: [{ label: isAr ? 'بوابة المالك' : 'Owner Portal', to: '/portal' }],
      };
    }
    const first = res.pendingApprovals[0];
    return {
      text: isAr
        ? `لديك ${res.count} طلب(ات) موافقة صيانة معلقة، منها ${first.ticketNumber} (${first.title}) بتكلفة تقديرية ${first.estimatedCost.toLocaleString('en-US')} ${params.currency}.`
        : `You have ${res.count} pending maintenance approval(s), including ${first.ticketNumber} ("${first.title}") estimated at ${first.estimatedCost.toLocaleString('en-US')} ${params.currency}.`,
      actionLinks: [{ label: isAr ? 'مراجعة الموافقات' : 'Review in Owner Portal', to: '/portal' }],
    };
  }

  if (/occup|vacant|unit|lease|expir|إشغال|شاغر|وحدة|عقد/.test(q)) {
    const res = ownerExec('getUnitOccupancy', {}).result as {
      totalUnits: number;
      occupiedCount: number;
      vacantCount: number;
      expiringWithin60Days: Array<{ unitNumber: string; endDate: string }>;
    };
    return {
      text: isAr
        ? `لديك ${res.totalUnits} وحدة: ${res.occupiedCount} مؤجرة و${res.vacantCount} شاغرة، مع ${res.expiringWithin60Days.length} عقد/عقود تنتهي خلال 60 يوماً.`
        : `Across your ${res.totalUnits} unit(s), ${res.occupiedCount} are occupied, ${res.vacantCount} are vacant, and ${res.expiringWithin60Days.length} lease(s) expire within 60 days.`,
      actionLinks: [{ label: isAr ? 'عرض المحفظة' : 'View Portfolio', to: '/portal' }],
    };
  }

  const stmtRes = ownerExec('getMyStatements', {}).result as {
    statements: Array<{ id: string; periodMonth: string; closingBalance: number; status: string }>;
  };
  const balRes = ownerExec('getMyBalance', {}).result as {
    payableBalance: number;
    totalPayoutsReceived: number;
  };
  const latestStmt = stmtRes.statements[0];
  return {
    text: isAr
      ? `رصيدك المستحق الحالي هو ${balRes.payableBalance.toLocaleString('en-US')} ${params.currency} (إجمالي المدفوعات المستلمة ${balRes.totalPayoutsReceived.toLocaleString('en-US')} ${params.currency})${latestStmt ? `. أحدث كشف نهائي لشهر ${latestStmt.periodMonth} برصيد ختامي ${latestStmt.closingBalance.toLocaleString('en-US')} ${params.currency}.` : '.'}`
      : `Your current payable balance is ${balRes.payableBalance.toLocaleString('en-US')} ${params.currency} (total payouts received: ${balRes.totalPayoutsReceived.toLocaleString('en-US')} ${params.currency})${latestStmt ? `. Latest statement (${latestStmt.periodMonth}, ${latestStmt.status}) shows closing balance ${latestStmt.closingBalance.toLocaleString('en-US')} ${params.currency}.` : '.'}`,
    actionLinks: latestStmt
      ? [{ label: isAr ? 'فتح أحدث كشف' : 'Open Latest Statement', to: `/statements/${latestStmt.id}` }]
      : [{ label: isAr ? 'عرض الكشوف' : 'View Statements', to: '/statements' }],
  };
}

export const assistantService = {
  getOrCreateConversation(actor: User): {
    conversation: AssistantConversation;
    messages: AssistantMessage[];
  } {
    if (actor.role !== 'TENANT' && actor.role !== 'OWNER') {
      throw new AuthorizationError('Portal assistant is available only for Tenant and Owner accounts.');
    }
    const existing = assistantConversationRepository.findAllForUser(
      actor.id,
      actor.organizationId
    )[0];
    if (existing) {
      const messages = assistantConversationRepository.findMessages(
        existing.id,
        actor.organizationId
      );
      return { conversation: existing, messages };
    }
    const now = new Date().toISOString();
    const conv = assistantConversationRepository.upsert(
      {
        id: generateId('conv'),
        organizationId: actor.organizationId,
        userId: actor.id,
        role: actor.role,
        language: actor.language,
        createdAt: now,
        updatedAt: now,
      },
      actor.organizationId
    );
    return { conversation: conv, messages: [] };
  },

  clearConversation(actor: User, conversationId: string): AssistantConversation {
    const conv = assistantConversationRepository.findById(conversationId, actor.organizationId);
    if (!conv || conv.userId !== actor.id) {
      throw new TenantIsolationError('Conversation not found for current user.');
    }
    assistantConversationRepository.deleteConversation(conv.id, actor.organizationId);
    return this.getOrCreateConversation(actor).conversation;
  },

  cleanupExpiredConversations(organizationId: string): number {
    const cutoffMs = Date.now() - RETENTION_DAYS * 86_400_000;
    const all = assistantConversationRepository.findAll(organizationId);
    let removed = 0;
    for (const c of all) {
      if (new Date(c.updatedAt).getTime() < cutoffMs) {
        assistantConversationRepository.deleteConversation(c.id, organizationId);
        removed += 1;
      }
    }
    return removed;
  },

  async sendMessage(
    actor: User,
    userText: string,
    options?: { forceOffline?: boolean }
  ): Promise<{
    conversation: AssistantConversation;
    userMessage: AssistantMessage;
    assistantMessage: AssistantMessage;
    source: 'AI' | 'RULES';
  }> {
    if (actor.role !== 'TENANT' && actor.role !== 'OWNER') {
      throw new AuthorizationError('Portal assistant is restricted to Tenant and Owner users.');
    }
    const clean = userText.trim();
    if (!clean) {
      throw new AuthorizationError('Message cannot be empty.');
    }

    const { conversation, messages } = this.getOrCreateConversation(actor);
    const org = organizationRepository.findById(actor.organizationId);
    const currency: CurrencyCode = org?.currency ?? 'AED';
    const lang = detectMessageLanguage(clean, actor.language);
    const nowIso = new Date().toISOString();

    const userMessage = assistantConversationRepository.appendMessage(
      {
        id: generateId('amsg'),
        organizationId: actor.organizationId,
        conversationId: conversation.id,
        sender: 'USER',
        text: clean,
        language: lang,
        createdAt: nowIso,
      },
      actor.organizationId
    );

    // Enforce deterministic policy refusal before calling any AI provider
    const blocked = classifyBlockedOrRefusedIntent(clean);
    if (blocked) {
      const refusal = buildRefusalMessage(blocked, lang);
      const assistantMessage = assistantConversationRepository.appendMessage(
        {
          id: generateId('amsg'),
          organizationId: actor.organizationId,
          conversationId: conversation.id,
          sender: 'ASSISTANT',
          text: refusal,
          language: lang,
          source: 'RULES',
          createdAt: new Date().toISOString(),
        },
        actor.organizationId
      );
      const updatedConv = assistantConversationRepository.upsert(
        { ...conversation, language: lang, updatedAt: assistantMessage.createdAt },
        actor.organizationId
      );
      return { conversation: updatedConv, userMessage, assistantMessage, source: 'RULES' };
    }

    const executor =
      actor.role === 'TENANT' ? buildTenantToolExecutor(actor) : buildOwnerToolExecutor(actor);
    const declarations =
      actor.role === 'TENANT' ? TENANT_ASSISTANT_TOOLS : OWNER_ASSISTANT_TOOLS;

    const historySlice = messages.slice(-CONTEXT_WINDOW_MESSAGES);
    const initialContents: AiAssistantContent[] = historySlice.map((m) => ({
      role: m.sender === 'USER' ? 'user' : 'model',
      parts: [{ text: m.sender === 'USER' ? wrapAssistantUserMessage(m.text) : m.text }],
    }));
    initialContents.push({
      role: 'user',
      parts: [{ text: wrapAssistantUserMessage(clean) }],
    });

    const aiRes = await aiGateway.runAssistantWithTools({
      organizationId: actor.organizationId,
      actorId: actor.id,
      language: lang,
      redactedSummary: `${actor.role} assistant query (${lang})`,
      systemPrompt: buildAssistantSystemPrompt({
        role: actor.role,
        language: lang,
        currency,
      }),
      initialContents,
      functionDeclarations: declarations,
      executeTool: executor,
      baseAllowedFacts: [60],
      personalizationConsented: actor.aiPersonalization ?? true,
      forceOffline: options?.forceOffline,
    });

    const fallback = buildFallbackAssistantReply({
      actor,
      query: clean,
      lang,
      currency,
    });

    const replyText =
      aiRes.ok && aiRes.text ? aiRes.text : fallback.text;
    const source: 'AI' | 'RULES' = aiRes.ok && aiRes.text ? 'AI' : 'RULES';

    const assistantMessage = assistantConversationRepository.appendMessage(
      {
        id: generateId('amsg'),
        organizationId: actor.organizationId,
        conversationId: conversation.id,
        sender: 'ASSISTANT',
        text: replyText,
        language: lang,
        source,
        toolCalls: aiRes.toolCallsExecuted.map((t) => t.name),
        actionLinks: fallback.actionLinks,
        createdAt: new Date().toISOString(),
      },
      actor.organizationId
    );

    const updatedConv = assistantConversationRepository.upsert(
      { ...conversation, language: lang, updatedAt: assistantMessage.createdAt },
      actor.organizationId
    );

    eventBus.emit('ai.assistant_replied', {
      organizationId: actor.organizationId,
      entityId: assistantMessage.id,
      actorId: actor.id,
      data: {
        role: actor.role,
        source,
        language: lang,
        toolCalls: assistantMessage.toolCalls ?? [],
      },
    });

    return { conversation: updatedConv, userMessage, assistantMessage, source };
  },
};
