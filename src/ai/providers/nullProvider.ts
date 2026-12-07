import {
  AiUnavailableError,
  type AiAssistantTurnRequest,
  type AiAssistantTurnResponse,
  type AiHealthResult,
  type AiProvider,
  type AiStructuredRequest,
  type AiStructuredResponse,
} from '../types';

export class NullProvider implements AiProvider {
  readonly name = 'NULL' as const;

  async checkHealth(options?: { probe?: boolean; model?: string }): Promise<AiHealthResult> {
    return {
      configured: false,
      reachable: false,
      defaultModel: options?.model || 'gemini-4-hydrogen',
      message: 'NullProvider active: deterministic offline rules and templates are in use.',
    };
  }

  async generateStructured(_req: AiStructuredRequest): Promise<AiStructuredResponse> {
    throw new AiUnavailableError('OFFLINE', 'AI offline: NullProvider active.');
  }

  async runAssistantTurn(_req: AiAssistantTurnRequest): Promise<AiAssistantTurnResponse> {
    throw new AiUnavailableError('OFFLINE', 'AI offline: NullProvider active.');
  }
}
