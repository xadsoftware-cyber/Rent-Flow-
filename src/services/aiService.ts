/**
 * AI Platform Service Layer.
 * Bridges pure /src/ai gateway with RentFlow repositories, RBAC, audit logs, notifications,
 * quality metrics, health checks, and boundary enforcement.
 */
import {
  aiGateway,
  assertAiModuleBoundary,
  checkAiModuleBoundary,
  type AiBoundaryCheckResult,
  type AiHealthResult,
} from '@/src/ai';
import type {
  AiCallLog,
  AiCallStatus,
  AiFeedback,
  AiFeatureKey,
  AiSettings,
  LanguageCode,
  User,
} from '@/src/domain/types';
import { AuthorizationError, ValidationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import {
  aiCallLogRepository,
  aiFeedbackRepository,
  aiSettingsRepository,
  extractionJobRepository,
  maintenanceTicketRepository,
  messageDraftRepository,
  userRepository,
} from '@/src/repositories';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { notificationService } from './notificationService';
import { assertCan } from './permissionService';

export interface AiQualityMetrics {
  totalCalls: number;
  okCalls: number;
  fallbackCalls: number;
  blockedCalls: number;
  fallbackRatePercent: number;
  avgLatencyMs: number;
  triageSuggestions: number;
  triageAccepted: number;
  triageOverridden: number;
  triageAcceptanceRatePercent: number;
  extractionJobsTotal: number;
  extractionManualCorrections: number;
  collectionDraftsTotal: number;
  collectionEditedRatePercent: number;
  assistantThumbsUp: number;
  assistantThumbsDown: number;
  assistantThumbsUpPercent: number;
  monthlyUsed: number;
  monthlyBudget: number;
  monthlyPercent: number;
}

export interface AiCallLogFilter {
  feature?: AiFeatureKey | 'ALL';
  status?: AiCallStatus | 'ALL';
  dateFrom?: string;
  dateTo?: string;
}

export function getDefaultAiSettings(organizationId: string): AiSettings {
  return {
    organizationId,
    enabled: true,
    killSwitch: false,
    features: {
      triage: true,
      extraction: true,
      collections: true,
      assistant: true,
      narrative: true,
      insights: true,
    },
    defaultModel: 'gemini-4-hydrogen',
    monthlyCallBudget: 1000,
    updatedAt: new Date().toISOString(),
  };
}

let latestHealthState: AiHealthResult = {
  configured: false,
  reachable: false,
  defaultModel: 'gemini-4-hydrogen',
  message: 'AI health not checked yet.',
};
let previousReachableState: boolean | null = null;
let hooksRegistered = false;

function currentMonthPrefix(): string {
  return new Date().toISOString().slice(0, 7);
}

export function initializeAiPlatform(): void {
  assertAiModuleBoundary();
  if (hooksRegistered) return;
  hooksRegistered = true;

  aiGateway.registerHooks({
    getSettings(organizationId: string): AiSettings {
      return aiSettingsRepository.findByOrg(organizationId) ?? getDefaultAiSettings(organizationId);
    },

    recordCallLog(entry): AiCallLog {
      return aiCallLogRepository.create(
        {
          id: generateId('ailog'),
          createdAt: new Date().toISOString(),
          ...entry,
        },
        entry.organizationId
      );
    },

    countUserRecentCalls(organizationId: string, userId: string, windowMs: number): number {
      const cutoff = Date.now() - windowMs;
      return aiCallLogRepository
        .findAll(organizationId)
        .filter(
          (l) =>
            l.actorId === userId &&
            (l.status === 'OK' || l.status === 'FALLBACK') &&
            new Date(l.createdAt).getTime() >= cutoff
        ).length;
    },

    countMonthlyBillableCalls(organizationId: string, monthPrefix: string): number {
      return aiCallLogRepository
        .findAll(organizationId)
        .filter((l) => l.status === 'OK' && l.createdAt.startsWith(monthPrefix)).length;
    },

    notifyAdminsBudgetThreshold(
      organizationId: string,
      threshold: 80 | 100,
      usedCalls: number,
      budget: number
    ): void {
      const settings =
        aiSettingsRepository.findByOrg(organizationId) ?? getDefaultAiSettings(organizationId);
      const month = currentMonthPrefix();

      if (threshold === 80 && settings.budgetWarningSentMonth === month) return;
      if (threshold === 100 && settings.budgetExhaustedSentMonth === month) return;

      const updated: AiSettings = {
        ...settings,
        ...(threshold === 80
          ? { budgetWarningSentMonth: month }
          : { budgetExhaustedSentMonth: month }),
      };
      aiSettingsRepository.upsert(updated, organizationId);

      const adminIds = userRepository
        .findAll(organizationId)
        .filter((u) => u.status === 'ACTIVE' && u.role === 'AGENCY_ADMIN')
        .map((u) => u.id);
      if (adminIds.length === 0) return;

      notificationService.notifyUsers({
        organizationId,
        actorId: adminIds[0],
        userIds: adminIds,
        title:
          threshold === 100
            ? 'Monthly AI call budget reached (100%)'
            : 'Monthly AI call budget at 80%',
        body:
          threshold === 100
            ? `Used ${usedCalls} of ${budget} monthly AI calls. Rule/template fallbacks are now active.`
            : `Used ${usedCalls} of ${budget} monthly AI calls (${Math.round((usedCalls / budget) * 100)}%).`,
        link: '/settings/ai',
        dedupeKey: `ai_budget_${threshold}_${month}`,
      });
    },

    emitEvent(type, payload) {
      eventBus.emit(type, {
        organizationId: payload.organizationId,
        entityId: payload.entityId,
        actorId: payload.actorId ?? 'system',
        data: payload.data ?? {},
      });
    },
  });
}

initializeAiPlatform();

export const aiService = {
  getBoundaryStatus(): AiBoundaryCheckResult {
    return checkAiModuleBoundary();
  },

  getOrgSettings(actor: User): AiSettings {
    assertCan(actor, 'view', 'ai_settings');
    return (
      aiSettingsRepository.findByOrg(actor.organizationId) ??
      getDefaultAiSettings(actor.organizationId)
    );
  },

  /**
   * Read-only public feature status check usable by portals without exposing AI call logs.
   */
  isFeatureEnabledForOrg(organizationId: string, feature: AiFeatureKey): boolean {
    const settings =
      aiSettingsRepository.findByOrg(organizationId) ?? getDefaultAiSettings(organizationId);
    return settings.enabled && !settings.killSwitch && Boolean(settings.features[feature]);
  },

  updateOrgSettings(
    actor: User,
    patch: Partial<Omit<AiSettings, 'organizationId' | 'updatedAt'>>
  ): AiSettings {
    assertCan(actor, 'update', 'ai_settings');
    if (actor.role !== 'AGENCY_ADMIN' && actor.role !== 'SUPER_ADMIN') {
      throw new AuthorizationError('Only Agency Admins or Super Admins can modify AI settings.');
    }

    const before =
      aiSettingsRepository.findByOrg(actor.organizationId) ??
      getDefaultAiSettings(actor.organizationId);

    if (
      patch.monthlyCallBudget !== undefined &&
      (!Number.isInteger(patch.monthlyCallBudget) || patch.monthlyCallBudget < 0)
    ) {
      throw new ValidationError('Monthly AI call budget must be a non-negative integer.');
    }

    const updated: AiSettings = {
      ...before,
      ...patch,
      organizationId: actor.organizationId,
      features: {
        ...before.features,
        ...(patch.features ?? {}),
      },
      defaultModel: patch.defaultModel?.trim() || before.defaultModel || 'gemini-4-hydrogen',
      updatedAt: new Date().toISOString(),
    };

    aiSettingsRepository.upsert(updated, actor.organizationId);

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'AI_SETTINGS',
      entityId: actor.organizationId,
      before: {
        enabled: before.enabled,
        killSwitch: before.killSwitch,
        monthlyCallBudget: before.monthlyCallBudget,
      },
      after: {
        enabled: updated.enabled,
        killSwitch: updated.killSwitch,
        monthlyCallBudget: updated.monthlyCallBudget,
      },
    });

    if (before.killSwitch !== updated.killSwitch) {
      eventBus.emit('ai.kill_switch_toggled', {
        organizationId: actor.organizationId,
        entityId: actor.organizationId,
        actorId: actor.id,
        data: { killSwitch: updated.killSwitch },
      });
    }

    return updated;
  },

  updateUserConsent(
    actor: User,
    patch: { aiPersonalization?: boolean; aiShareImages?: boolean }
  ): User {
    const existing = userRepository.findById(actor.id, actor.organizationId);
    if (!existing) {
      throw new AuthorizationError('User account not found in organization.');
    }
    const updated = userRepository.update(
      actor.id,
      {
        aiPersonalization:
          patch.aiPersonalization !== undefined
            ? patch.aiPersonalization
            : existing.aiPersonalization ?? true,
        aiShareImages:
          patch.aiShareImages !== undefined
            ? patch.aiShareImages
            : existing.aiShareImages ?? true,
      },
      actor.organizationId
    );
    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'USER',
      entityId: actor.id,
      before: {
        aiPersonalization: existing.aiPersonalization ?? true,
        aiShareImages: existing.aiShareImages ?? true,
      },
      after: {
        aiPersonalization: updated.aiPersonalization,
        aiShareImages: updated.aiShareImages,
      },
    });
    return updated;
  },

  listCallLogs(actor: User, filter: AiCallLogFilter = {}): AiCallLog[] {
    if (actor.role !== 'AGENCY_ADMIN' && actor.role !== 'SUPER_ADMIN') {
      throw new AuthorizationError(
        'AI call logs are restricted to Agency Admins and Super Admins.'
      );
    }
    assertCan(actor, 'view', 'ai_settings');

    return aiCallLogRepository.findAll(actor.organizationId).filter((log) => {
      if (filter.feature && filter.feature !== 'ALL' && log.feature !== filter.feature) {
        return false;
      }
      if (filter.status && filter.status !== 'ALL' && log.status !== filter.status) {
        return false;
      }
      if (filter.dateFrom && log.createdAt.slice(0, 10) < filter.dateFrom) {
        return false;
      }
      if (filter.dateTo && log.createdAt.slice(0, 10) > filter.dateTo) {
        return false;
      }
      return true;
    });
  },

  listFeedbacks(actor: User): AiFeedback[] {
    if (actor.role !== 'AGENCY_ADMIN' && actor.role !== 'SUPER_ADMIN') {
      throw new AuthorizationError('AI feedback reports are restricted to admins.');
    }
    return aiFeedbackRepository.findAll(actor.organizationId);
  },

  recordFeedback(
    actor: User,
    input: {
      feature: AiFeatureKey;
      targetId: string;
      rating: 'UP' | 'DOWN';
      comment?: string;
      language?: LanguageCode;
    }
  ): AiFeedback {
    const fb = aiFeedbackRepository.create(
      {
        id: generateId('aifb'),
        organizationId: actor.organizationId,
        userId: actor.id,
        feature: input.feature,
        targetId: input.targetId,
        rating: input.rating,
        comment: input.comment?.trim() || undefined,
        language: input.language ?? actor.language,
        createdAt: new Date().toISOString(),
      },
      actor.organizationId
    );
    eventBus.emit('ai.feedback_recorded', {
      organizationId: actor.organizationId,
      entityId: fb.id,
      actorId: actor.id,
      data: { feature: fb.feature, rating: fb.rating, targetId: fb.targetId },
    });
    return fb;
  },

  getMonthlyUsageSummary(organizationId: string): {
    used: number;
    budget: number;
    percent: number;
  } {
    const settings =
      aiSettingsRepository.findByOrg(organizationId) ?? getDefaultAiSettings(organizationId);
    const month = currentMonthPrefix();
    const used = aiCallLogRepository
      .findAll(organizationId)
      .filter((l) => l.status === 'OK' && l.createdAt.startsWith(month)).length;
    const budget = settings.monthlyCallBudget;
    const percent = budget > 0 ? Math.min(100, Math.round((used / budget) * 100)) : 0;
    return { used, budget, percent };
  },

  getQualityMetrics(actor: User): AiQualityMetrics {
    assertCan(actor, 'view', 'ai_settings');
    const orgId = actor.organizationId;
    const logs = aiCallLogRepository.findAll(orgId);
    const okCalls = logs.filter((l) => l.status === 'OK').length;
    const fallbackCalls = logs.filter((l) => l.status === 'FALLBACK').length;
    const blockedCalls = logs.filter(
      (l) => l.status === 'BLOCKED_BUDGET' || l.status === 'BLOCKED_RATE'
    ).length;
    const totalCalls = logs.length;
    const fallbackRatePercent =
      totalCalls > 0 ? Math.round(((fallbackCalls + blockedCalls) / totalCalls) * 100) : 0;

    const latencySamples = logs.filter((l) => l.latencyMs > 0);
    const avgLatencyMs =
      latencySamples.length > 0
        ? Math.round(
            latencySamples.reduce((sum, l) => sum + l.latencyMs, 0) / latencySamples.length
          )
        : 0;

    const tickets = maintenanceTicketRepository
      .findAll(orgId)
      .filter((t) => Boolean(t.triage));
    const triageSuggestions = tickets.length;
    const triageAccepted = tickets.filter((t) => t.triage?.accepted === true).length;
    const triageOverridden = tickets.filter((t) => t.triage?.accepted === false).length;
    const triageAcceptanceRatePercent =
      triageSuggestions > 0 ? Math.round((triageAccepted / triageSuggestions) * 100) : 100;

    const extractions = extractionJobRepository.findAll(orgId);
    const extractionManualCorrections = extractions.reduce(
      (sum, j) => sum + (j.manualCorrectionCount ?? 0),
      0
    );

    const drafts = messageDraftRepository.findAll(orgId);
    const collectionDraftsTotal = drafts.length;
    const editedDrafts = drafts.filter((d) => d.wasEdited).length;
    const collectionEditedRatePercent =
      collectionDraftsTotal > 0
        ? Math.round((editedDrafts / collectionDraftsTotal) * 100)
        : 0;

    const feedbacks = aiFeedbackRepository
      .findAll(orgId)
      .filter((f) => f.feature === 'assistant');
    const assistantThumbsUp = feedbacks.filter((f) => f.rating === 'UP').length;
    const assistantThumbsDown = feedbacks.filter((f) => f.rating === 'DOWN').length;
    const totalFb = assistantThumbsUp + assistantThumbsDown;
    const assistantThumbsUpPercent =
      totalFb > 0 ? Math.round((assistantThumbsUp / totalFb) * 100) : 100;

    const usage = this.getMonthlyUsageSummary(orgId);

    return {
      totalCalls,
      okCalls,
      fallbackCalls,
      blockedCalls,
      fallbackRatePercent,
      avgLatencyMs,
      triageSuggestions,
      triageAccepted,
      triageOverridden,
      triageAcceptanceRatePercent,
      extractionJobsTotal: extractions.length,
      extractionManualCorrections,
      collectionDraftsTotal,
      collectionEditedRatePercent,
      assistantThumbsUp,
      assistantThumbsDown,
      assistantThumbsUpPercent,
      monthlyUsed: usage.used,
      monthlyBudget: usage.budget,
      monthlyPercent: usage.percent,
    };
  },

  getCachedHealth(): AiHealthResult {
    return latestHealthState;
  },

  async checkHealth(
    organizationId: string,
    options?: { probe?: boolean; actorId?: string }
  ): Promise<AiHealthResult> {
    const settings =
      aiSettingsRepository.findByOrg(organizationId) ?? getDefaultAiSettings(organizationId);
    const result = await aiGateway.checkHealth({
      probe: options?.probe,
      model: settings.defaultModel,
    });
    latestHealthState = result;

    if (
      previousReachableState === true &&
      result.configured &&
      !result.reachable
    ) {
      const adminIds = userRepository
        .findAll(organizationId)
        .filter((u) => u.status === 'ACTIVE' && u.role === 'AGENCY_ADMIN')
        .map((u) => u.id);
      if (adminIds.length > 0) {
        notificationService.notifyUsers({
          organizationId,
          actorId: options?.actorId ?? adminIds[0],
          userIds: adminIds,
          title: 'AI service unavailable — using deterministic rules',
          body:
            result.error ||
            'Gemini API health check failed. RentFlow has automatically switched to deterministic rules and templates.',
          link: '/settings/ai',
          dedupeKey: `ai_health_down_${new Date().toISOString().slice(0, 13)}`,
        });
      }
    }
    previousReachableState = result.reachable;
    return result;
  },
};
