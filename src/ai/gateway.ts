import type { AiFeatureKey, LanguageCode } from '@/src/domain/types';
import { guardNumbers } from './numericGuard';
import { GeminiProvider } from './providers/geminiProvider';
import { NullProvider } from './providers/nullProvider';
import {
  AiUnavailableError,
  type AiAssistantContent,
  type AiFunctionDeclaration,
  type AiGatewayHooks,
  type AiGatewayStructuredCallOptions,
  type AiGatewayStructuredResult,
  type AiHealthResult,
  type AiProvider,
} from './types';

const MAX_CALLS_PER_USER_PER_HOUR = 30;
const ONE_HOUR_MS = 60 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 20_000;

function fnv1aHash(str: string): string {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function monthPrefixNow(): string {
  return new Date().toISOString().slice(0, 7);
}

export interface AssistantGatewayOptions {
  organizationId: string;
  actorId: string;
  language: LanguageCode;
  redactedSummary: string;
  systemPrompt: string;
  initialContents: AiAssistantContent[];
  functionDeclarations: AiFunctionDeclaration[];
  executeTool: (name: string, args: Record<string, unknown>) => {
    result: Record<string, unknown>;
    facts: Array<string | number>;
  };
  baseAllowedFacts?: Array<string | number>;
  personalizationConsented?: boolean;
  timeoutMs?: number;
  forceOffline?: boolean;
}

export interface AssistantGatewayResult {
  ok: boolean;
  source: 'AI' | 'FALLBACK';
  text?: string;
  toolCallsExecuted: Array<{ name: string; args: Record<string, unknown> }>;
  fallbackReason?: string;
  latencyMs: number;
  callLogId?: string;
}

class AiGateway {
  private hooks: AiGatewayHooks | null = null;
  private geminiProvider = new GeminiProvider();
  private nullProvider = new NullProvider();
  private cache = new Map<string, { value: unknown; cachedAt: number }>();

  registerHooks(hooks: AiGatewayHooks): void {
    this.hooks = hooks;
  }

  clearCache(): void {
    this.cache.clear();
  }

  getActiveProvider(organizationId: string, forceOffline?: boolean): AiProvider {
    if (forceOffline) return this.nullProvider;
    const settings = this.hooks?.getSettings(organizationId);
    if (!settings || settings.killSwitch || !settings.enabled) {
      return this.nullProvider;
    }
    return this.geminiProvider;
  }

  async checkHealth(options?: { probe?: boolean; model?: string }): Promise<AiHealthResult> {
    return this.geminiProvider.checkHealth(options);
  }

  private checkPolicyGates(params: {
    organizationId: string;
    actorId: string;
    feature: AiFeatureKey;
    requireConsentPersonalization?: boolean;
    personalizationConsented?: boolean;
    forceOffline?: boolean;
  }): { allowed: boolean; reason?: string; status?: 'FALLBACK' | 'BLOCKED_BUDGET' | 'BLOCKED_RATE'; model: string } {
    if (params.forceOffline) {
      return { allowed: false, reason: 'Offline mode requested', status: 'FALLBACK', model: 'rules' };
    }
    if (!this.hooks) {
      return { allowed: false, reason: 'AI gateway hooks not initialized', status: 'FALLBACK', model: 'rules' };
    }

    const settings = this.hooks.getSettings(params.organizationId);
    if (settings.killSwitch) {
      return { allowed: false, reason: 'Organization AI kill switch is active', status: 'FALLBACK', model: settings.defaultModel };
    }
    if (!settings.enabled) {
      return { allowed: false, reason: 'AI is disabled for this organization', status: 'FALLBACK', model: settings.defaultModel };
    }
    if (!settings.features[params.feature]) {
      return { allowed: false, reason: `AI feature ${params.feature} is disabled`, status: 'FALLBACK', model: settings.defaultModel };
    }
    if (params.requireConsentPersonalization && params.personalizationConsented === false) {
      return { allowed: false, reason: 'User has disabled AI personalization consent', status: 'FALLBACK', model: settings.defaultModel };
    }

    const recentCalls = this.hooks.countUserRecentCalls(
      params.organizationId,
      params.actorId,
      ONE_HOUR_MS
    );
    if (recentCalls >= MAX_CALLS_PER_USER_PER_HOUR) {
      this.hooks.emitEvent('ai.call_blocked', {
        organizationId: params.organizationId,
        entityId: params.actorId,
        actorId: params.actorId,
        data: { feature: params.feature, reason: 'RATE_LIMIT_30_PER_HOUR' },
      });
      return {
        allowed: false,
        reason: `Hourly user limit (${MAX_CALLS_PER_USER_PER_HOUR}/hr) reached`,
        status: 'BLOCKED_RATE',
        model: settings.defaultModel,
      };
    }

    const usedMonthly = this.hooks.countMonthlyBillableCalls(
      params.organizationId,
      monthPrefixNow()
    );
    if (settings.monthlyCallBudget > 0 && usedMonthly >= settings.monthlyCallBudget) {
      this.hooks.notifyAdminsBudgetThreshold(
        params.organizationId,
        100,
        usedMonthly,
        settings.monthlyCallBudget
      );
      this.hooks.emitEvent('ai.budget_threshold_reached', {
        organizationId: params.organizationId,
        entityId: params.organizationId,
        actorId: params.actorId,
        data: { threshold: 100, usedMonthly, budget: settings.monthlyCallBudget },
      });
      this.hooks.emitEvent('ai.call_blocked', {
        organizationId: params.organizationId,
        entityId: params.organizationId,
        actorId: params.actorId,
        data: { feature: params.feature, reason: 'MONTHLY_BUDGET_EXCEEDED' },
      });
      return {
        allowed: false,
        reason: 'Monthly AI call budget reached (100%)',
        status: 'BLOCKED_BUDGET',
        model: settings.defaultModel,
      };
    }

    return { allowed: true, model: settings.defaultModel };
  }

  private maybeNotify80Percent(organizationId: string, actorId: string): void {
    if (!this.hooks) return;
    const settings = this.hooks.getSettings(organizationId);
    if (settings.monthlyCallBudget <= 0) return;
    const used = this.hooks.countMonthlyBillableCalls(organizationId, monthPrefixNow());
    const pct = (used / settings.monthlyCallBudget) * 100;
    if (pct >= 100) {
      this.hooks.notifyAdminsBudgetThreshold(organizationId, 100, used, settings.monthlyCallBudget);
      this.hooks.emitEvent('ai.budget_threshold_reached', {
        organizationId,
        entityId: organizationId,
        actorId,
        data: { threshold: 100, used, budget: settings.monthlyCallBudget },
      });
    } else if (pct >= 80) {
      this.hooks.notifyAdminsBudgetThreshold(organizationId, 80, used, settings.monthlyCallBudget);
      this.hooks.emitEvent('ai.budget_threshold_reached', {
        organizationId,
        entityId: organizationId,
        actorId,
        data: { threshold: 80, used, budget: settings.monthlyCallBudget },
      });
    }
  }

  private logCall(entry: {
    organizationId: string;
    actorId: string;
    feature: AiFeatureKey;
    promptVersion: string;
    model: string;
    status: 'OK' | 'FALLBACK' | 'ERROR' | 'BLOCKED_BUDGET' | 'BLOCKED_RATE';
    latencyMs: number;
    inputHash: string;
    redactedInputSummary: string;
    language: LanguageCode;
    errorCode?: string;
    accepted?: boolean;
  }): string | undefined {
    if (!this.hooks) return undefined;
    const created = this.hooks.recordCallLog(entry);
    if (entry.status === 'OK') {
      this.maybeNotify80Percent(entry.organizationId, entry.actorId);
    }
    return created.id;
  }

  async runStructured<T>(
    options: AiGatewayStructuredCallOptions<T>
  ): Promise<AiGatewayStructuredResult<T>> {
    const language: LanguageCode = options.language ?? 'en';
    const rawKey = [
      options.organizationId,
      options.feature,
      options.promptVersion,
      language,
      options.cacheKeyInput ?? options.userPrompt,
      (options.images ?? []).map((img) => fnv1aHash(img.dataBase64.slice(0, 2048))).join(','),
    ].join('|');
    const inputHash = fnv1aHash(rawKey);

    const gate = this.checkPolicyGates({
      organizationId: options.organizationId,
      actorId: options.actorId,
      feature: options.feature,
      requireConsentPersonalization: options.requireConsentPersonalization,
      personalizationConsented: options.personalizationConsented,
      forceOffline: options.forceOffline,
    });

    if (!gate.allowed) {
      const status = gate.status ?? 'FALLBACK';
      const callLogId = this.logCall({
        organizationId: options.organizationId,
        actorId: options.actorId,
        feature: options.feature,
        promptVersion: options.promptVersion,
        model: gate.model,
        status,
        latencyMs: 0,
        inputHash,
        redactedInputSummary: options.redactedSummary.slice(0, 240),
        language,
        errorCode: status,
      });
      this.hooks?.emitEvent('ai.fallback_used', {
        organizationId: options.organizationId,
        entityId: options.organizationId,
        actorId: options.actorId,
        data: { feature: options.feature, reason: gate.reason },
      });
      return {
        ok: false,
        source: 'FALLBACK',
        status,
        fallbackReason: gate.reason,
        latencyMs: 0,
        callLogId,
      };
    }

    if (options.idempotent) {
      const hit = this.cache.get(inputHash);
      if (hit) {
        return {
          ok: true,
          source: 'AI',
          data: hit.value as T,
          status: 'OK',
          latencyMs: 0,
          cached: true,
        };
      }
    }

    const provider = this.getActiveProvider(options.organizationId, options.forceOffline);
    const imagesToSend =
      options.requireConsentImages && options.imagesConsented === false
        ? []
        : (options.images ?? []);

    let totalLatency = 0;
    let promptToSend = options.userPrompt;
    let lastError = 'Unknown AI failure';

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await provider.generateStructured({
          model: gate.model,
          systemPrompt: options.systemPrompt,
          userPrompt: promptToSend,
          responseJsonSchema: options.responseJsonSchema,
          images: imagesToSend,
          thinkingLevel: 'LOW',
          timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        });
        totalLatency += res.latencyMs;

        const cleanedJson = res.text
          .trim()
          .replace(/^```(?:json)?/i, '')
          .replace(/```$/i, '')
          .trim();
        const jsonObj: unknown = JSON.parse(cleanedJson);
        const validated = options.zodSchema.safeParse(jsonObj);

        if (!validated.success) {
          lastError = `Schema validation failed: ${validated.error.issues[0]?.message ?? 'invalid JSON'}`;
          promptToSend = `${options.userPrompt}\n\nCORRECTION: Previous output failed schema validation (${lastError}). Return valid JSON matching all required fields.`;
          continue;
        }

        if (options.allowedFacts && options.extractTextForNumericGuard) {
          const texts = options.extractTextForNumericGuard(validated.data);
          const guardResult = guardNumbers(texts.join('\n'), options.allowedFacts);
          if (!guardResult.passed) {
            lastError = `Ungrounded numeric/date tokens: ${guardResult.ungroundedTokens.join(', ')}`;
            promptToSend = `${options.userPrompt}\n\nCORRECTION: You included ungrounded numbers or dates (${guardResult.ungroundedTokens.join(', ')}). Use ONLY exact numbers and dates from the verified facts.`;
            continue;
          }
        }

        if (options.idempotent) {
          this.cache.set(inputHash, { value: validated.data, cachedAt: Date.now() });
        }

        const callLogId = this.logCall({
          organizationId: options.organizationId,
          actorId: options.actorId,
          feature: options.feature,
          promptVersion: options.promptVersion,
          model: res.model,
          status: 'OK',
          latencyMs: totalLatency,
          inputHash,
          redactedInputSummary: options.redactedSummary.slice(0, 240),
          language,
        });

        this.hooks?.emitEvent('ai.call_succeeded', {
          organizationId: options.organizationId,
          entityId: callLogId ?? options.organizationId,
          actorId: options.actorId,
          data: { feature: options.feature, model: res.model, latencyMs: totalLatency },
        });

        return {
          ok: true,
          source: 'AI',
          data: validated.data,
          status: 'OK',
          latencyMs: totalLatency,
          callLogId,
        };
      } catch (err) {
        if (err instanceof AiUnavailableError) {
          lastError = err.message;
          // Retry once only on transient TIMEOUT/PROVIDER_ERROR, never on NO_API_KEY/OFFLINE
          if (err.code === 'NO_API_KEY' || err.code === 'OFFLINE') {
            break;
          }
        } else {
          lastError = err instanceof Error ? err.message : 'Unexpected AI error';
        }
      }
    }

    const callLogId = this.logCall({
      organizationId: options.organizationId,
      actorId: options.actorId,
      feature: options.feature,
      promptVersion: options.promptVersion,
      model: gate.model,
      status: 'FALLBACK',
      latencyMs: totalLatency,
      inputHash,
      redactedInputSummary: options.redactedSummary.slice(0, 240),
      language,
      errorCode: lastError.slice(0, 80),
    });

    this.hooks?.emitEvent('ai.fallback_used', {
      organizationId: options.organizationId,
      entityId: callLogId ?? options.organizationId,
      actorId: options.actorId,
      data: { feature: options.feature, reason: lastError },
    });

    return {
      ok: false,
      source: 'FALLBACK',
      status: 'FALLBACK',
      fallbackReason: lastError,
      latencyMs: totalLatency,
      callLogId,
    };
  }

  async runAssistantWithTools(options: AssistantGatewayOptions): Promise<AssistantGatewayResult> {
    const inputHash = fnv1aHash(
      `${options.organizationId}|assistant|${options.language}|${options.redactedSummary}`
    );
    const gate = this.checkPolicyGates({
      organizationId: options.organizationId,
      actorId: options.actorId,
      feature: 'assistant',
      requireConsentPersonalization: true,
      personalizationConsented: options.personalizationConsented,
      forceOffline: options.forceOffline,
    });

    if (!gate.allowed) {
      const status = gate.status ?? 'FALLBACK';
      const callLogId = this.logCall({
        organizationId: options.organizationId,
        actorId: options.actorId,
        feature: 'assistant',
        promptVersion: 'assistant.v1',
        model: gate.model,
        status,
        latencyMs: 0,
        inputHash,
        redactedInputSummary: options.redactedSummary.slice(0, 240),
        language: options.language,
        errorCode: status,
      });
      return {
        ok: false,
        source: 'FALLBACK',
        toolCallsExecuted: [],
        fallbackReason: gate.reason,
        latencyMs: 0,
        callLogId,
      };
    }

    const provider = this.getActiveProvider(options.organizationId, options.forceOffline);
    const contents: AiAssistantContent[] = [...options.initialContents];
    const allowedFacts: Array<string | number> = [...(options.baseAllowedFacts ?? [])];
    const toolCallsExecuted: Array<{ name: string; args: Record<string, unknown> }> = [];
    let totalLatency = 0;

    try {
      for (let step = 0; step < 4; step += 1) {
        const res = await provider.runAssistantTurn({
          model: gate.model,
          systemPrompt: options.systemPrompt,
          contents,
          functionDeclarations: options.functionDeclarations,
          timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        });
        totalLatency += res.latencyMs;

        if (res.functionCalls && res.functionCalls.length > 0) {
          if (res.candidateContent) {
            contents.push(res.candidateContent);
          } else {
            contents.push({
              role: 'model',
              parts: res.functionCalls.map((fc) => ({ functionCall: fc })),
            });
          }

          const responseParts: AiAssistantContent['parts'] = [];
          for (const fc of res.functionCalls) {
            toolCallsExecuted.push({ name: fc.name, args: fc.args ?? {} });
            const toolOut = options.executeTool(fc.name, fc.args ?? {});
            allowedFacts.push(...toolOut.facts);
            responseParts.push({
              functionResponse: {
                name: fc.name,
                response: toolOut.result,
              },
            });
          }
          contents.push({ role: 'tool', parts: responseParts });
          continue;
        }

        const candidateText = (res.text || '').trim();
        if (!candidateText) {
          throw new AiUnavailableError('VALIDATION_FAILED', 'Empty assistant response.');
        }

        const guardRes = guardNumbers(candidateText, allowedFacts);
        if (!guardRes.passed) {
          // One corrective retry reminding model to stay grounded
          contents.push({
            role: 'user',
            parts: [
              {
                text: `Your reply contained numbers or dates not found in tool results (${guardRes.ungroundedTokens.join(', ')}). Rewrite your answer using ONLY exact facts returned by tools.`,
              },
            ],
          });
          const retry = await provider.runAssistantTurn({
            model: gate.model,
            systemPrompt: options.systemPrompt,
            contents,
            functionDeclarations: options.functionDeclarations,
            timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          });
          totalLatency += retry.latencyMs;
          const retryText = (retry.text || '').trim();
          const retryGuard = guardNumbers(retryText, allowedFacts);
          if (!retryText || !retryGuard.passed) {
            throw new AiUnavailableError(
              'NUMERIC_GUARD_FAILED',
              `Assistant numeric guard blocked ungrounded tokens: ${retryGuard.ungroundedTokens.join(', ')}`
            );
          }
          const callLogId = this.logCall({
            organizationId: options.organizationId,
            actorId: options.actorId,
            feature: 'assistant',
            promptVersion: 'assistant.v1',
            model: retry.model,
            status: 'OK',
            latencyMs: totalLatency,
            inputHash,
            redactedInputSummary: options.redactedSummary.slice(0, 240),
            language: options.language,
          });
          return {
            ok: true,
            source: 'AI',
            text: retryText,
            toolCallsExecuted,
            latencyMs: totalLatency,
            callLogId,
          };
        }

        const callLogId = this.logCall({
          organizationId: options.organizationId,
          actorId: options.actorId,
          feature: 'assistant',
          promptVersion: 'assistant.v1',
          model: res.model,
          status: 'OK',
          latencyMs: totalLatency,
          inputHash,
          redactedInputSummary: options.redactedSummary.slice(0, 240),
          language: options.language,
        });
        return {
          ok: true,
          source: 'AI',
          text: candidateText,
          toolCallsExecuted,
          latencyMs: totalLatency,
          callLogId,
        };
      }

      throw new AiUnavailableError('PROVIDER_ERROR', 'Exceeded max tool-call iterations.');
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Assistant fallback triggered';
      const callLogId = this.logCall({
        organizationId: options.organizationId,
        actorId: options.actorId,
        feature: 'assistant',
        promptVersion: 'assistant.v1',
        model: gate.model,
        status: 'FALLBACK',
        latencyMs: totalLatency,
        inputHash,
        redactedInputSummary: options.redactedSummary.slice(0, 240),
        language: options.language,
        errorCode: reason.slice(0, 80),
      });
      this.hooks?.emitEvent('ai.fallback_used', {
        organizationId: options.organizationId,
        entityId: callLogId ?? options.organizationId,
        actorId: options.actorId,
        data: { feature: 'assistant', reason },
      });
      return {
        ok: false,
        source: 'FALLBACK',
        toolCallsExecuted,
        fallbackReason: reason,
        latencyMs: totalLatency,
        callLogId,
      };
    }
  }
}

export const aiGateway = new AiGateway();
