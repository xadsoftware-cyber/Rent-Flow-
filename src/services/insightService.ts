/**
 * Manager Insights Service.
 * 8 deterministic rule-based detectors:
 * 1. REPEATED_TICKETS       (>=3 tickets same unit+category in 90d)
 * 2. SLOW_VENDORS           (avg resolution > 2x trade median or > 72h)
 * 3. LATE_PAYMENT_PATTERN   (>=3 late payments by same tenant in 6mo)
 * 4. COST_HOTSPOTS          (top-spending unit/building > 2x avg)
 * 5. EXPIRING_NO_RENEWAL    (ACTIVE/EXPIRING lease <= 45d with no DRAFT renewal)
 * 6. COLLECTION_RATE_DROP   (current month < prior month by >= 10%)
 * 7. LONG_VACANT_UNITS      (VACANT unit >= 45 days)
 * 8. SLA_BREACH_TREND       (>=2 SLA breaches in last 30d in org/building)
 * Optional AI 1-2 sentence suggestion guarded by guardNumbers.
 */
import {
  aiGateway,
  buildInsightPrompt,
  INSIGHTS_JSON_SCHEMA,
  INSIGHTS_PROMPT_VERSION,
  insightSuggestionAiSchema,
} from '@/src/ai';
import type {
  Insight,
  InsightSeverity,
  InsightType,
  LanguageCode,
  User,
} from '@/src/domain/types';
import { addDaysIso, diffDaysBetween, todayIsoDate } from '@/src/lib/date';
import { AuthorizationError, TenantIsolationError, ValidationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import { fromMinorUnits } from '@/src/lib/money';
import {
  buildingRepository,
  insightRepository,
  invoiceRepository,
  leaseRepository,
  maintenanceTicketRepository,
  organizationRepository,
  paymentRepository,
  tenantRepository,
  unitRepository,
  vendorJobRepository,
  vendorRepository,
} from '@/src/repositories';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { assertCan } from './permissionService';

interface DetectorCandidate {
  type: InsightType;
  severity: InsightSeverity;
  buildingId?: string;
  unitId?: string;
  adminOnly: boolean;
  headline: string;
  summary: string;
  deterministicSuggestion: string;
  evidenceLinks: Array<{ label: string; to: string }>;
  factsLines: string[];
  allowedFacts: Array<string | number>;
  dedupeKey: string;
}

export const insightService = {
  detectCandidates(organizationId: string): DetectorCandidate[] {
    const today = todayIsoDate();
    const org = organizationRepository.findById(organizationId);
    const currency = org?.currency ?? 'AED';
    const buildings = buildingRepository.findAll(organizationId);
    const bldMap = new Map(buildings.map((b) => [b.id, b]));
    const units = unitRepository.findAll(organizationId);
    const unitMap = new Map(units.map((u) => [u.id, u]));
    const tenants = tenantRepository.findAll(organizationId);
    const tenantMap = new Map(tenants.map((t) => [t.id, t]));
    const leases = leaseRepository.findAll(organizationId);
    const invoices = invoiceRepository.findAll(organizationId);
    const payments = paymentRepository.findAll(organizationId);
    const tickets = maintenanceTicketRepository.findAll(organizationId);
    const vendors = vendorRepository.findAll(organizationId);
    const vendorJobs = vendorJobRepository.findAll(organizationId);

    const candidates: DetectorCandidate[] = [];
    const monthBucket = today.slice(0, 7);

    // 1. REPEATED_TICKETS (>= 3 tickets same unit + category in 90 days)
    const ninetyDaysAgo = addDaysIso(today, -90);
    const unitCatGroups = new Map<string, typeof tickets>();
    for (const t of tickets) {
      if (!t.unitId || t.createdAt.slice(0, 10) < ninetyDaysAgo) continue;
      const key = `${t.unitId}:${t.category}`;
      const list = unitCatGroups.get(key) ?? [];
      list.push(t);
      unitCatGroups.set(key, list);
    }
    for (const [key, list] of unitCatGroups.entries()) {
      if (list.length < 3) continue;
      const unit = unitMap.get(list[0].unitId!);
      const bld = unit ? bldMap.get(unit.buildingId) : undefined;
      candidates.push({
        type: 'REPEATED_TICKETS',
        severity: list.length >= 4 ? 'ALERT' : 'WARN',
        buildingId: unit?.buildingId,
        unitId: unit?.id,
        adminOnly: false,
        headline: `Repeated ${list[0].category} issues on Unit ${unit?.unitNumber ?? list[0].unitId}`,
        summary: `${list.length} ${list[0].category} tickets were opened on Unit ${unit?.unitNumber ?? ''} (${bld?.name ?? ''}) in the last 90 days.`,
        deterministicSuggestion: `Schedule a root-cause inspection for Unit ${unit?.unitNumber ?? ''} (${list[0].category}) rather than piecemeal fixes.`,
        evidenceLinks: list.slice(0, 3).map((t) => ({
          label: t.number,
          to: `/maintenance/${t.id}`,
        })),
        factsLines: [
          `Unit: ${unit?.unitNumber ?? ''}`,
          `Category: ${list[0].category}`,
          `Tickets in 90 days: ${list.length}`,
        ],
        allowedFacts: [list.length, 90, unit?.unitNumber ?? ''],
        dedupeKey: `ins_rep_${key}_${monthBucket}`,
      });
    }

    // 2. SLOW_VENDORS (avg resolution hours > 48h and >= 2 completed jobs, or > 2x org avg)
    const vendorHoursList: Array<{ vendor: (typeof vendors)[number]; avgHours: number; jobsCount: number }> = [];
    for (const v of vendors) {
      const done = vendorJobs.filter(
        (j) => j.vendorId === v.id && j.status === 'DONE' && j.completedAt
      );
      if (done.length < 2) continue;
      const avgHours =
        done.reduce(
          (sum, j) =>
            sum +
            Math.max(1, (new Date(j.completedAt!).getTime() - new Date(j.offeredAt).getTime()) / 3_600_000),
          0
        ) / done.length;
      vendorHoursList.push({ vendor: v, avgHours: Math.round(avgHours), jobsCount: done.length });
    }
    const medianHours =
      vendorHoursList.length > 0
        ? [...vendorHoursList].sort((a, b) => a.avgHours - b.avgHours)[
            Math.floor(vendorHoursList.length / 2)
          ].avgHours
        : 24;
    for (const vh of vendorHoursList) {
      if (vh.avgHours > Math.max(48, medianHours * 2)) {
        candidates.push({
          type: 'SLOW_VENDORS',
          severity: 'WARN',
          adminOnly: false,
          headline: `Slow vendor turnaround: ${vh.vendor.companyName}`,
          summary: `${vh.vendor.companyName} averages ${vh.avgHours}h resolution across ${vh.jobsCount} completed jobs (benchmark ${medianHours}h).`,
          deterministicSuggestion: `Review SLA expectations with ${vh.vendor.companyName} or route urgent jobs to backup contractors.`,
          evidenceLinks: [{ label: vh.vendor.companyName, to: `/people/vendors/${vh.vendor.id}` }],
          factsLines: [
            `Vendor: ${vh.vendor.companyName}`,
            `Avg resolution hours: ${vh.avgHours}`,
            `Completed jobs: ${vh.jobsCount}`,
            `Benchmark hours: ${medianHours}`,
          ],
          allowedFacts: [vh.avgHours, vh.jobsCount, medianHours],
          dedupeKey: `ins_slow_${vh.vendor.id}_${monthBucket}`,
        });
      }
    }

    // 3. LATE_PAYMENT_PATTERN (>= 2 late/overdue invoices for same tenant in last 180 days)
    const sixMoAgo = addDaysIso(today, -180);
    const lateByTenant = new Map<string, number>();
    for (const inv of invoices) {
      if (inv.status === 'VOID' || inv.status === 'DRAFT' || inv.dueDate < sixMoAgo) continue;
      const paidPayment = payments.find(
        (p) => p.invoiceId === inv.id && p.status === 'SUCCEEDED'
      );
      const isLate =
        inv.status === 'OVERDUE' ||
        (paidPayment && paidPayment.receivedAt.slice(0, 10) > inv.dueDate);
      if (isLate) {
        lateByTenant.set(inv.tenantId, (lateByTenant.get(inv.tenantId) ?? 0) + 1);
      }
    }
    for (const [tenantId, count] of lateByTenant.entries()) {
      if (count < 2) continue;
      const tenant = tenantMap.get(tenantId);
      if (!tenant) continue;
      const tenantLease = leases.find((l) => l.tenantId === tenantId);
      const unit = tenantLease ? unitMap.get(tenantLease.unitId) : undefined;
      candidates.push({
        type: 'LATE_PAYMENT_PATTERN',
        severity: count >= 3 ? 'ALERT' : 'WARN',
        buildingId: unit?.buildingId,
        unitId: unit?.id,
        adminOnly: false,
        headline: `Recurring late payments: ${tenant.fullName}`,
        summary: `${tenant.fullName} has ${count} overdue or late-settled invoices over the last 180 days.`,
        deterministicSuggestion: `Proactively enroll ${tenant.fullName} in friendly pre-due reminders or review payment schedule.`,
        evidenceLinks: [{ label: tenant.fullName, to: `/people/tenants/${tenant.id}` }],
        factsLines: [`Late invoices in 180d: ${count}`],
        allowedFacts: [count, 180],
        dedupeKey: `ins_late_${tenant.id}_${monthBucket}`,
      });
    }

    // 4. COST_HOTSPOTS (unit maintenance spend > 2x org average unit spend)
    const spendByUnit = new Map<string, number>();
    for (const t of tickets) {
      if (!t.unitId || !t.finalCostMinor || t.finalCostMinor <= 0) continue;
      spendByUnit.set(t.unitId, (spendByUnit.get(t.unitId) ?? 0) + t.finalCostMinor);
    }
    const unitSpends = Array.from(spendByUnit.values());
    const avgUnitSpend =
      unitSpends.length > 0
        ? unitSpends.reduce((a, b) => a + b, 0) / unitSpends.length
        : 0;
    if (avgUnitSpend > 0) {
      for (const [unitId, totalMinor] of spendByUnit.entries()) {
        if (totalMinor > avgUnitSpend * 2) {
          const unit = unitMap.get(unitId);
          const major = fromMinorUnits(totalMinor, currency);
          candidates.push({
            type: 'COST_HOTSPOTS',
            severity: 'WARN',
            buildingId: unit?.buildingId,
            unitId,
            adminOnly: false,
            headline: `Maintenance cost hotspot: Unit ${unit?.unitNumber ?? unitId}`,
            summary: `Unit ${unit?.unitNumber ?? unitId} maintenance spend (${major.toLocaleString('en-US')} ${currency}) is more than 2x portfolio average.`,
            deterministicSuggestion: `Inspect Unit ${unit?.unitNumber ?? unitId} systems to assess preventative replacement vs. repeated repairs.`,
            evidenceLinks: [{ label: `Unit ${unit?.unitNumber ?? unitId}`, to: `/units/${unitId}` }],
            factsLines: [`Total maintenance spend: ${major} ${currency}`],
            allowedFacts: [major, 2, unit?.unitNumber ?? ''],
            dedupeKey: `ins_cost_${unitId}_${monthBucket}`,
          });
        }
      }
    }

    // 5. EXPIRING_NO_RENEWAL (<= 45 days remaining and no DRAFT renewal)
    for (const l of leases) {
      if (l.status !== 'ACTIVE' && l.status !== 'EXPIRING') continue;
      const daysLeft = diffDaysBetween(today, l.endDate);
      if (daysLeft < 0 || daysLeft > 45) continue;
      const hasRenewal = leases.some(
        (other) => other.renewalOfLeaseId === l.id && other.status !== 'TERMINATED'
      );
      if (hasRenewal) continue;
      const unit = unitMap.get(l.unitId);
      const tenant = tenantMap.get(l.tenantId);
      candidates.push({
        type: 'EXPIRING_NO_RENEWAL',
        severity: daysLeft <= 21 ? 'ALERT' : 'WARN',
        buildingId: unit?.buildingId,
        unitId: unit?.id,
        adminOnly: false,
        headline: `Expiring lease without renewal: Unit ${unit?.unitNumber ?? l.unitId}`,
        summary: `${tenant?.fullName ?? 'Tenant'} lease ends on ${l.endDate} (${daysLeft} days left) and no renewal draft exists.`,
        deterministicSuggestion: `Draft a renewal lease or begin remarketing Unit ${unit?.unitNumber ?? ''} before ${l.endDate}.`,
        evidenceLinks: [{ label: `Lease ${l.startDate}`, to: `/leases/${l.id}` }],
        factsLines: [`End date: ${l.endDate}`, `Days remaining: ${daysLeft}`],
        allowedFacts: [l.endDate, daysLeft, unit?.unitNumber ?? ''],
        dedupeKey: `ins_exp_${l.id}_${monthBucket}`,
      });
    }

    // 6. COLLECTION_RATE_DROP (adminOnly financial insight: current month collected ratio vs prior month)
    const curYm = today.slice(0, 7);
    const prevDate = addDaysIso(`${curYm}-01`, -5);
    const prevYm = prevDate.slice(0, 7);
    const curInvs = invoices.filter(
      (i) => i.status !== 'VOID' && i.status !== 'DRAFT' && i.dueDate.startsWith(curYm)
    );
    const prevInvs = invoices.filter(
      (i) => i.status !== 'VOID' && i.status !== 'DRAFT' && i.dueDate.startsWith(prevYm)
    );
    if (curInvs.length > 0 && prevInvs.length > 0) {
      const curRate = Math.round(
        (curInvs.reduce((s, i) => s + i.paidMinor, 0) /
          Math.max(1, curInvs.reduce((s, i) => s + i.amountMinor, 0))) *
          100
      );
      const prevRate = Math.round(
        (prevInvs.reduce((s, i) => s + i.paidMinor, 0) /
          Math.max(1, prevInvs.reduce((s, i) => s + i.amountMinor, 0))) *
          100
      );
      if (prevRate - curRate >= 10) {
        candidates.push({
          type: 'COLLECTION_RATE_DROP',
          severity: 'ALERT',
          adminOnly: true,
          headline: `Portfolio collection rate dropped to ${curRate}%`,
          summary: `Current month (${curYm}) collection rate is ${curRate}%, down from ${prevRate}% in ${prevYm}.`,
          deterministicSuggestion: `Review the Rent Collection Queue and dispatch friendly/firm reminders for overdue invoices.`,
          evidenceLinks: [{ label: 'Collections Queue', to: '/collections' }],
          factsLines: [`Current month (${curYm}) rate: ${curRate}%`, `Prior month (${prevYm}) rate: ${prevRate}%`],
          allowedFacts: [curRate, prevRate, curYm, prevYm],
          dedupeKey: `ins_col_${curYm}`,
        });
      }
    }

    // 7. LONG_VACANT_UNITS (VACANT >= 45 days since last lease end or creation)
    for (const u of units) {
      if (u.archived || u.status !== 'VACANT') continue;
      const unitLeases = leases
        .filter((l) => l.unitId === u.id)
        .sort((a, b) => b.endDate.localeCompare(a.endDate));
      const lastEnded = unitLeases[0]?.endDate ?? u.createdAt.slice(0, 10);
      const vacantDays = diffDaysBetween(lastEnded, today);
      if (vacantDays >= 45) {
        const bld = bldMap.get(u.buildingId);
        candidates.push({
          type: 'LONG_VACANT_UNITS',
          severity: vacantDays >= 90 ? 'ALERT' : 'INFO',
          buildingId: u.buildingId,
          unitId: u.id,
          adminOnly: false,
          headline: `Unit ${u.unitNumber} vacant for ${vacantDays} days`,
          summary: `Unit ${u.unitNumber} in ${bld?.name ?? ''} has been vacant since ${lastEnded} (${vacantDays} days).`,
          deterministicSuggestion: `Review asking rent against building comparables and verify unit readiness for showings.`,
          evidenceLinks: [{ label: `Unit ${u.unitNumber}`, to: `/units/${u.id}` }],
          factsLines: [`Vacant days: ${vacantDays}`, `Vacant since: ${lastEnded}`],
          allowedFacts: [vacantDays, lastEnded, u.unitNumber],
          dedupeKey: `ins_vac_${u.id}_${monthBucket}`,
        });
      }
    }

    // 8. SLA_BREACH_TREND (>= 2 SLA-breached tickets in last 30 days)
    const thirtyDaysAgo = addDaysIso(today, -30);
    const breached = tickets.filter(
      (t) =>
        t.createdAt.slice(0, 10) >= thirtyDaysAgo &&
        (t.slaResponseBreached || t.slaResolutionBreached)
    );
    if (breached.length >= 2) {
      candidates.push({
        type: 'SLA_BREACH_TREND',
        severity: 'ALERT',
        buildingId: breached[0].buildingId,
        adminOnly: false,
        headline: `${breached.length} SLA breaches detected in last 30 days`,
        summary: `${breached.length} maintenance ticket(s) missed response or resolution SLA deadlines over the past 30 days.`,
        deterministicSuggestion: `Review vendor assignment turnaround and enable backup trade vendors for urgent tickets.`,
        evidenceLinks: breached.slice(0, 3).map((t) => ({
          label: t.number,
          to: `/maintenance/${t.id}`,
        })),
        factsLines: [`SLA breaches in 30d: ${breached.length}`],
        allowedFacts: [breached.length, 30],
        dedupeKey: `ins_sla_${monthBucket}`,
      });
    }

    return candidates;
  },

  async computeInsightsForOrg(
    actor: User,
    options?: { forceOffline?: boolean; useAiPhrasing?: boolean }
  ): Promise<Insight[]> {
    const orgId = actor.organizationId;
    const candidates = this.detectCandidates(orgId);
    const created: Insight[] = [];
    const nowIso = new Date().toISOString();
    const lang: LanguageCode = actor.language;

    for (const cand of candidates) {
      const existing = insightRepository.findByDedupeKey(cand.dedupeKey, orgId);
      if (existing) continue;

      let aiSuggestion = cand.deterministicSuggestion;
      if (options?.useAiPhrasing !== false) {
        const prompt = buildInsightPrompt({
          language: lang,
          insightType: cand.type,
          severity: cand.severity,
          headline: cand.headline,
          summary: cand.summary,
          factsLines: cand.factsLines,
        });
        const aiRes = await aiGateway.runStructured({
          organizationId: orgId,
          actorId: actor.id,
          feature: 'insights',
          promptVersion: INSIGHTS_PROMPT_VERSION,
          language: lang,
          redactedSummary: `Insight phrasing: ${cand.type}`,
          systemPrompt: prompt.systemPrompt,
          userPrompt: prompt.userPrompt,
          responseJsonSchema: INSIGHTS_JSON_SCHEMA,
          zodSchema: insightSuggestionAiSchema,
          allowedFacts: cand.allowedFacts,
          extractTextForNumericGuard: (o) => [o.aiSuggestion],
          idempotent: true,
          requireConsentPersonalization: true,
          personalizationConsented: actor.aiPersonalization ?? true,
          forceOffline: options?.forceOffline,
        });
        if (aiRes.ok && aiRes.data) {
          aiSuggestion = aiRes.data.aiSuggestion.trim();
        }
      }

      const ins = insightRepository.create(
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
          aiSuggestion,
          evidenceLinks: cand.evidenceLinks,
          status: 'ACTIVE',
          dedupeKey: cand.dedupeKey,
          detectedAt: nowIso,
        },
        orgId
      );
      created.push(ins);

      eventBus.emit('insight.detected', {
        organizationId: orgId,
        entityId: ins.id,
        actorId: actor.id,
        data: {
          type: ins.type,
          severity: ins.severity,
          buildingId: ins.buildingId ?? null,
        },
      });
    }

    return created;
  },

  listInsights(actor: User, includeHistory = false): Insight[] {
    assertCan(actor, 'view', 'insight');
    const nowIso = new Date().toISOString();
    const all = insightRepository.findAll(actor.organizationId);
    const allowedBlds =
      actor.role === 'BUILDING_MANAGER' ? new Set(actor.assignedBuildingIds) : null;

    return all.filter((i) => {
      if (actor.role === 'BUILDING_MANAGER') {
        if (i.adminOnly) return false;
        if (i.buildingId && allowedBlds && !allowedBlds.has(i.buildingId)) return false;
      }
      if (!includeHistory) {
        if (i.status === 'DISMISSED') return false;
        if (i.status === 'SNOOZED' && i.snoozedUntil && i.snoozedUntil > nowIso) {
          return false;
        }
      }
      return true;
    });
  },

  dismissInsight(actor: User, insightId: string, reason: string): Insight {
    assertCan(actor, 'update', 'insight');
    const existing = insightRepository.findById(insightId, actor.organizationId);
    if (!existing) {
      throw new TenantIsolationError('Insight not found in active organization.');
    }
    if (actor.role === 'BUILDING_MANAGER') {
      if (existing.adminOnly || (existing.buildingId && !actor.assignedBuildingIds.includes(existing.buildingId))) {
        throw new AuthorizationError('You do not have access to dismiss this insight.');
      }
    }
    const cleanReason = reason.trim();
    if (!cleanReason) {
      throw new ValidationError('Please provide a reason for dismissing this insight.');
    }
    const updated = insightRepository.update(
      existing.id,
      { status: 'DISMISSED', dismissReason: cleanReason },
      actor.organizationId
    );
    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'DISMISS',
      entity: 'INSIGHT',
      entityId: updated.id,
      before: { status: existing.status },
      after: { status: 'DISMISSED', dismissReason: cleanReason },
    });
    eventBus.emit('insight.dismissed', {
      organizationId: actor.organizationId,
      entityId: updated.id,
      actorId: actor.id,
      data: { type: updated.type, reason: cleanReason },
    });
    return updated;
  },

  snoozeInsight(actor: User, insightId: string, days = 7, reason?: string): Insight {
    assertCan(actor, 'update', 'insight');
    const existing = insightRepository.findById(insightId, actor.organizationId);
    if (!existing) {
      throw new TenantIsolationError('Insight not found in active organization.');
    }
    if (actor.role === 'BUILDING_MANAGER') {
      if (existing.adminOnly || (existing.buildingId && !actor.assignedBuildingIds.includes(existing.buildingId))) {
        throw new AuthorizationError('You do not have access to snooze this insight.');
      }
    }
    const snoozedUntil = new Date(Date.now() + Math.max(1, days) * 86_400_000).toISOString();
    const updated = insightRepository.update(
      existing.id,
      {
        status: 'SNOOZED',
        snoozedUntil,
        dismissReason: reason?.trim() || undefined,
      },
      actor.organizationId
    );
    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'SNOOZE',
      entity: 'INSIGHT',
      entityId: updated.id,
      before: { status: existing.status },
      after: { status: 'SNOOZED', snoozedUntil },
    });
    eventBus.emit('insight.snoozed', {
      organizationId: actor.organizationId,
      entityId: updated.id,
      actorId: actor.id,
      data: { type: updated.type, snoozedUntil },
    });
    return updated;
  },
};
