/**
 * Owner Monthly Narrative Service.
 * - Generates <= 180-word monthly executive summary (Performance, Maintenance, Things to watch, Next steps)
 *   in the owner's preferred language from statement ledger facts.
 * - Enforces guardNumbers + deterministic EN/AR template fallback.
 * - Editable only on DRAFT statements; FINAL statements remain frozen in snapshotHash.
 */
import {
  aiGateway,
  buildNarrativePrompt,
  NARRATIVE_JSON_SCHEMA,
  NARRATIVE_PROMPT_VERSION,
  narrativeAiSchema,
} from '@/src/ai';
import type { CurrencyCode, LanguageCode, OwnerStatement, User } from '@/src/domain/types';
import { addDaysIso, todayIsoDate } from '@/src/lib/date';
import { TenantIsolationError, ValidationError } from '@/src/lib/errors';
import { formatMoneyMinor, fromMinorUnits } from '@/src/lib/money';
import {
  leaseRepository,
  maintenanceTicketRepository,
  organizationRepository,
  ownerRepository,
  ownershipRepository,
  ownerStatementRepository,
  unitRepository,
  userRepository,
} from '@/src/repositories';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { assertCan } from './permissionService';

function buildDeterministicNarrative(params: {
  language: LanguageCode;
  ownerName: string;
  periodMonth: string;
  currency: CurrencyCode;
  grossRentMinor: number;
  commissionMinor: number;
  expensesMinor: number;
  netPayableMinor: number;
  unitCount: number;
  occupiedCount: number;
  openTicketsCount: number;
  expiringLeasesCount: number;
}): string {
  const fmt = (minor: number) =>
    `${fromMinorUnits(minor, params.currency).toLocaleString('en-US')} ${params.currency}`;

  if (params.language === 'ar') {
    return [
      `الأداء: خلال شهر ${params.periodMonth} بلغ إجمالي الإيجار المحصل ${fmt(params.grossRentMinor)} مع عمولة وكالة ${fmt(params.commissionMinor)} وصافي مستحق للمالك ${fmt(params.netPayableMinor)} عبر ${params.occupiedCount} من أصل ${params.unitCount} وحدات مؤجرة.`,
      `الصيانة: تم تسجيل مصروفات صيانة بقيمة ${fmt(params.expensesMinor)} خلال الفترة، ويوجد حالياً ${params.openTicketsCount} طلب/طلبات صيانة مفتوحة.`,
      `نقاط للمتابعة: يوجد ${params.expiringLeasesCount} عقد/عقود تقترب من الانتهاء خلال 60 يوماً وتحتاج إلى مراجعة التجديد.`,
      `الخطوات التالية: مراجعة بنود الكشف واعتماده للتحول إلى الصرف عند توفر الرصيد.`,
    ].join('\n\n');
  }

  return [
    `Performance: For ${params.periodMonth}, gross rent collected was ${fmt(params.grossRentMinor)}, agency commission was ${fmt(params.commissionMinor)}, and closing net payable is ${fmt(params.netPayableMinor)} across ${params.occupiedCount} occupied of ${params.unitCount} unit(s).`,
    `Maintenance: Maintenance expenses posted for the period totaled ${fmt(params.expensesMinor)}, with ${params.openTicketsCount} open maintenance ticket(s) currently active on your units.`,
    `Things to watch: ${params.expiringLeasesCount} active lease(s) are expiring within 60 days and should be reviewed for renewal terms.`,
    `Next steps: Review the itemized lines below and finalize the draft statement when ready for owner payout processing.`,
  ].join('\n\n');
}

export const narrativeService = {
  buildNarrativeForStatementData(params: {
    organizationId: string;
    statement: OwnerStatement;
    ownerName: string;
    language: LanguageCode;
  }): {
    factsText: string;
    allowedFacts: Array<string | number>;
    templateNarrative: string;
  } {
    const org = organizationRepository.findById(params.organizationId);
    const currency: CurrencyCode = org?.currency ?? 'AED';
    const shares = ownershipRepository.findAllByOwner(
      params.statement.ownerId,
      false,
      params.organizationId
    );
    const unitIds = new Set(shares.map((s) => s.unitId));
    const units = unitRepository
      .findAll(params.organizationId)
      .filter((u) => unitIds.has(u.id));
    const occupiedCount = units.filter((u) => u.status === 'OCCUPIED').length;

    const openTickets = maintenanceTicketRepository
      .findAll(params.organizationId)
      .filter(
        (t) =>
          t.unitId &&
          unitIds.has(t.unitId) &&
          t.status !== 'CLOSED' &&
          t.status !== 'CANCELLED' &&
          t.status !== 'REJECTED'
      );

    const today = todayIsoDate();
    const in60Days = addDaysIso(today, 60);
    const expiringLeases = leaseRepository
      .findAll(params.organizationId)
      .filter(
        (l) =>
          unitIds.has(l.unitId) &&
          (l.status === 'ACTIVE' || l.status === 'EXPIRING') &&
          l.endDate >= today &&
          l.endDate <= in60Days
      );

    const s = params.statement;
    const fmt = (minor: number) =>
      `${fromMinorUnits(minor, currency).toLocaleString('en-US')} ${currency}`;

    const factsText = [
      `Period: ${s.periodMonth}`,
      `Opening Balance: ${fmt(s.openingBalanceMinor)}`,
      `Gross Rent Collected: ${fmt(s.grossRentMinor)}`,
      `Agency Commission: ${fmt(Math.abs(s.commissionMinor))}`,
      `Maintenance Expenses: ${fmt(Math.abs(s.maintenanceChargesMinor))}`,
      `Owner Adjustments: ${fmt(s.adjustmentsMinor)}`,
      `Payouts Paid: ${fmt(Math.abs(s.payoutsMinor))}`,
      `Closing Balance Payable: ${fmt(s.closingBalanceMinor)}`,
      `Units Owned: ${units.length}`,
      `Units Occupied: ${occupiedCount}`,
      `Open Maintenance Tickets: ${openTickets.length}`,
      `Leases Expiring Within 60 Days: ${expiringLeases.length}`,
    ].join('\n');

    const allowedFacts: Array<string | number> = [
      s.periodMonth,
      60,
      units.length,
      occupiedCount,
      openTickets.length,
      expiringLeases.length,
      fromMinorUnits(s.openingBalanceMinor, currency),
      fromMinorUnits(s.grossRentMinor, currency),
      fromMinorUnits(Math.abs(s.commissionMinor), currency),
      fromMinorUnits(Math.abs(s.maintenanceChargesMinor), currency),
      fromMinorUnits(s.adjustmentsMinor, currency),
      fromMinorUnits(Math.abs(s.payoutsMinor), currency),
      fromMinorUnits(s.closingBalanceMinor, currency),
      formatMoneyMinor(s.closingBalanceMinor, currency, 'en-AE'),
    ];

    const templateNarrative = buildDeterministicNarrative({
      language: params.language,
      ownerName: params.ownerName,
      periodMonth: s.periodMonth,
      currency,
      grossRentMinor: s.grossRentMinor,
      commissionMinor: Math.abs(s.commissionMinor),
      expensesMinor: Math.abs(s.maintenanceChargesMinor),
      netPayableMinor: s.closingBalanceMinor,
      unitCount: units.length,
      occupiedCount,
      openTicketsCount: openTickets.length,
      expiringLeasesCount: expiringLeases.length,
    });

    return { factsText, allowedFacts, templateNarrative };
  },

  async generateNarrative(
    actor: User,
    statementId: string,
    options?: { language?: LanguageCode; forceOffline?: boolean }
  ): Promise<OwnerStatement> {
    assertCan(actor, 'update', 'statement');
    const orgId = actor.organizationId;
    const stmt = ownerStatementRepository.findById(statementId, orgId);
    if (!stmt) {
      throw new TenantIsolationError('Statement not found in active organization.');
    }
    if (stmt.status !== 'DRAFT') {
      throw new ValidationError('Narratives can only be generated or edited on DRAFT statements.');
    }

    const owner = ownerRepository.findById(stmt.ownerId, orgId);
    if (!owner) {
      throw new TenantIsolationError('Owner profile not found.');
    }
    const org = organizationRepository.findById(orgId);
    const ownerUser = owner.userId ? userRepository.findById(owner.userId, orgId) : null;
    const targetLang: LanguageCode =
      options?.language ?? ownerUser?.language ?? org?.defaultLanguage ?? 'en';

    const { factsText, allowedFacts, templateNarrative } = this.buildNarrativeForStatementData({
      organizationId: orgId,
      statement: stmt,
      ownerName: owner.fullName,
      language: targetLang,
    });

    const prompt = buildNarrativePrompt({
      language: targetLang,
      periodMonth: stmt.periodMonth,
      currency: org?.currency ?? 'AED',
      factsText,
    });

    const aiRes = await aiGateway.runStructured({
      organizationId: orgId,
      actorId: actor.id,
      feature: 'narrative',
      promptVersion: NARRATIVE_PROMPT_VERSION,
      language: targetLang,
      redactedSummary: `Statement narrative ${stmt.periodMonth} (${targetLang})`,
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      responseJsonSchema: NARRATIVE_JSON_SCHEMA,
      zodSchema: narrativeAiSchema,
      allowedFacts,
      extractTextForNumericGuard: (out) => [out.narrative],
      idempotent: true,
      requireConsentPersonalization: true,
      personalizationConsented: actor.aiPersonalization ?? true,
      forceOffline: options?.forceOffline,
    });

    const nowIso = new Date().toISOString();
    const narrativeText =
      aiRes.ok && aiRes.data ? aiRes.data.narrative.trim() : templateNarrative;
    const generatedBy: OwnerStatement['narrativeGeneratedBy'] =
      aiRes.ok && aiRes.data ? 'AI' : 'TEMPLATE';

    const updated = ownerStatementRepository.update(
      stmt.id,
      {
        narrative: narrativeText,
        narrativeGeneratedBy: generatedBy,
        narrativeUpdatedAt: nowIso,
        updatedAt: nowIso,
      },
      orgId
    );

    eventBus.emit('ai.narrative_generated', {
      organizationId: orgId,
      entityId: updated.id,
      actorId: actor.id,
      data: {
        periodMonth: updated.periodMonth,
        ownerId: updated.ownerId,
        generatedBy,
        language: targetLang,
      },
    });

    return updated;
  },

  updateDraftNarrative(actor: User, statementId: string, narrativeText: string): OwnerStatement {
    assertCan(actor, 'update', 'statement');
    const orgId = actor.organizationId;
    const stmt = ownerStatementRepository.findById(statementId, orgId);
    if (!stmt) {
      throw new TenantIsolationError('Statement not found.');
    }
    if (stmt.status !== 'DRAFT') {
      throw new ValidationError('Narratives on finalized or paid statements are immutable.');
    }
    const clean = narrativeText.trim();
    const nowIso = new Date().toISOString();
    const updated = ownerStatementRepository.update(
      stmt.id,
      {
        narrative: clean || undefined,
        narrativeGeneratedBy: clean ? 'MANUAL' : undefined,
        narrativeUpdatedAt: nowIso,
        updatedAt: nowIso,
      },
      orgId
    );

    auditService.record({
      organizationId: orgId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'OWNER_STATEMENT',
      entityId: updated.id,
      before: { narrative: stmt.narrative },
      after: { narrativeUpdatedAt: nowIso, narrativeGeneratedBy: updated.narrativeGeneratedBy },
    });

    return updated;
  },
};
