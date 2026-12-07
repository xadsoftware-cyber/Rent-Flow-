import type {
  AiCallLog,
  AiCallStatus,
  AiFeatureKey,
  AiSettings,
  DomainEventType,
  LanguageCode,
} from '@/src/domain/types';
import type { z } from 'zod';

export interface AiSchemaNode {
  type: 'STRING' | 'NUMBER' | 'INTEGER' | 'BOOLEAN' | 'ARRAY' | 'OBJECT' | 'NULL';
  description?: string;
  enum?: string[];
  nullable?: boolean;
  items?: AiSchemaNode;
  properties?: Record<string, AiSchemaNode>;
  required?: string[];
}

export interface AiImageInput {
  mimeType: string;
  dataBase64: string;
}

export interface AiStructuredRequest {
  model: string;
  systemPrompt: string;
  userPrompt: string;
  responseJsonSchema: AiSchemaNode;
  images?: AiImageInput[];
  thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  timeoutMs?: number;
}

export interface AiStructuredResponse {
  text: string;
  latencyMs: number;
  model: string;
}

export interface AiFunctionDeclaration {
  name: string;
  description: string;
  parameters: AiSchemaNode;
}

export interface AiAssistantFunctionCall {
  name: string;
  args: Record<string, unknown>;
}

export interface AiAssistantContentPart {
  text?: string;
  functionCall?: AiAssistantFunctionCall;
  functionResponse?: {
    name: string;
    response: Record<string, unknown>;
  };
}

export interface AiAssistantContent {
  role: 'user' | 'model' | 'tool';
  parts: AiAssistantContentPart[];
}

export interface AiAssistantTurnRequest {
  model: string;
  systemPrompt: string;
  contents: AiAssistantContent[];
  functionDeclarations: AiFunctionDeclaration[];
  timeoutMs?: number;
}

export interface AiAssistantTurnResponse {
  text: string;
  functionCalls: AiAssistantFunctionCall[];
  candidateContent: AiAssistantContent | null;
  latencyMs: number;
  model: string;
}

export interface AiHealthResult {
  configured: boolean;
  reachable: boolean;
  defaultModel: string;
  latencyMs?: number;
  sampleReply?: string;
  error?: string;
  message?: string;
}

export class AiUnavailableError extends Error {
  readonly code:
    | 'NO_API_KEY'
    | 'OFFLINE'
    | 'TIMEOUT'
    | 'PROVIDER_ERROR'
    | 'KILL_SWITCH'
    | 'DISABLED'
    | 'BLOCKED_BUDGET'
    | 'BLOCKED_RATE'
    | 'VALIDATION_FAILED'
    | 'NUMERIC_GUARD_FAILED';

  constructor(
    code: AiUnavailableError['code'],
    message: string
  ) {
    super(message);
    this.name = 'AiUnavailableError';
    this.code = code;
  }
}

export interface AiProvider {
  readonly name: 'GEMINI' | 'NULL';
  checkHealth(options?: { probe?: boolean; model?: string }): Promise<AiHealthResult>;
  generateStructured(req: AiStructuredRequest): Promise<AiStructuredResponse>;
  runAssistantTurn(req: AiAssistantTurnRequest): Promise<AiAssistantTurnResponse>;
}

export interface AiGatewayHooks {
  getSettings(organizationId: string): AiSettings;
  recordCallLog(log: Omit<AiCallLog, 'id' | 'createdAt'>): AiCallLog;
  countUserRecentCalls(organizationId: string, userId: string, windowMs: number): number;
  countMonthlyBillableCalls(organizationId: string, monthPrefix: string): number;
  notifyAdminsBudgetThreshold(
    organizationId: string,
    threshold: 80 | 100,
    usedCalls: number,
    budget: number
  ): void;
  emitEvent(
    type: DomainEventType,
    payload: {
      organizationId: string;
      entityId: string;
      actorId?: string;
      data?: Record<string, unknown>;
    }
  ): void;
}

export interface AiGatewayStructuredCallOptions<T> {
  organizationId: string;
  actorId: string;
  feature: AiFeatureKey;
  promptVersion: string;
  language?: LanguageCode;
  redactedSummary: string;
  systemPrompt: string;
  userPrompt: string;
  responseJsonSchema: AiSchemaNode;
  zodSchema: z.ZodType<T>;
  images?: AiImageInput[];
  cacheKeyInput?: string;
  idempotent?: boolean;
  allowedFacts?: Array<string | number>;
  extractTextForNumericGuard?: (parsed: T) => string[];
  requireConsentPersonalization?: boolean;
  personalizationConsented?: boolean;
  requireConsentImages?: boolean;
  imagesConsented?: boolean;
  timeoutMs?: number;
  forceOffline?: boolean;
}

export interface AiGatewayStructuredResult<T> {
  ok: boolean;
  source: 'AI' | 'FALLBACK';
  data?: T;
  status: AiCallStatus | 'OFFLINE';
  fallbackReason?: string;
  latencyMs: number;
  cached?: boolean;
  callLogId?: string;
}
