import {
  AiUnavailableError,
  type AiAssistantTurnRequest,
  type AiAssistantTurnResponse,
  type AiHealthResult,
  type AiProvider,
  type AiStructuredRequest,
  type AiStructuredResponse,
} from '../types';

const DEFAULT_TIMEOUT_MS = 20_000;

export class GeminiProvider implements AiProvider {
  readonly name = 'GEMINI' as const;

  async checkHealth(options?: { probe?: boolean; model?: string }): Promise<AiHealthResult> {
    const params = new URLSearchParams();
    if (options?.probe) params.set('probe', '1');
    if (options?.model) params.set('model', options.model);
    const qs = params.toString();
    const url = `/api/ai/health${qs ? `?${qs}` : ''}`;

    try {
      const res = await fetch(url, { method: 'GET' });
      if (!res.ok) {
        return {
          configured: false,
          reachable: false,
          defaultModel: options?.model || 'gemini-4-hydrogen',
          error: `HTTP ${res.status}`,
        };
      }
      return (await res.json()) as AiHealthResult;
    } catch (err) {
      return {
        configured: false,
        reachable: false,
        defaultModel: options?.model || 'gemini-4-hydrogen',
        error: err instanceof Error ? err.message : 'Network error checking AI health',
      };
    }
  }

  async generateStructured(req: AiStructuredRequest): Promise<AiStructuredResponse> {
    const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs + 1000);

    try {
      const res = await fetch('/api/ai/generate-structured', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: req.model,
          systemPrompt: req.systemPrompt,
          userPrompt: req.userPrompt,
          responseJsonSchema: req.responseJsonSchema,
          images: req.images,
          thinkingLevel: req.thinkingLevel ?? 'LOW',
          timeoutMs,
        }),
      });

      const payload = (await res.json()) as {
        text?: string;
        latencyMs?: number;
        model?: string;
        errorCode?: string;
        message?: string;
      };

      if (!res.ok) {
        if (payload.errorCode === 'NO_API_KEY') {
          throw new AiUnavailableError('NO_API_KEY', payload.message || 'GEMINI_API_KEY not configured.');
        }
        if (payload.errorCode === 'TIMEOUT') {
          throw new AiUnavailableError('TIMEOUT', payload.message || 'Gemini request timed out.');
        }
        throw new AiUnavailableError(
          'PROVIDER_ERROR',
          payload.message || `AI proxy returned HTTP ${res.status}`
        );
      }

      return {
        text: payload.text ?? '',
        latencyMs: payload.latencyMs ?? 0,
        model: payload.model ?? req.model,
      };
    } catch (err) {
      if (err instanceof AiUnavailableError) throw err;
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new AiUnavailableError('TIMEOUT', 'Gemini request aborted after timeout.');
      }
      throw new AiUnavailableError(
        'OFFLINE',
        err instanceof Error ? err.message : 'AI proxy unreachable.'
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async runAssistantTurn(req: AiAssistantTurnRequest): Promise<AiAssistantTurnResponse> {
    const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs + 1000);

    try {
      const res = await fetch('/api/ai/assistant-turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: req.model,
          systemPrompt: req.systemPrompt,
          contents: req.contents,
          functionDeclarations: req.functionDeclarations,
          timeoutMs,
        }),
      });

      const payload = (await res.json()) as {
        text?: string;
        functionCalls?: AiAssistantTurnResponse['functionCalls'];
        candidateContent?: AiAssistantTurnResponse['candidateContent'];
        latencyMs?: number;
        model?: string;
        errorCode?: string;
        message?: string;
      };

      if (!res.ok) {
        if (payload.errorCode === 'NO_API_KEY') {
          throw new AiUnavailableError('NO_API_KEY', payload.message || 'GEMINI_API_KEY not configured.');
        }
        if (payload.errorCode === 'TIMEOUT') {
          throw new AiUnavailableError('TIMEOUT', payload.message || 'Gemini assistant timed out.');
        }
        throw new AiUnavailableError(
          'PROVIDER_ERROR',
          payload.message || `AI assistant proxy returned HTTP ${res.status}`
        );
      }

      return {
        text: payload.text ?? '',
        functionCalls: payload.functionCalls ?? [],
        candidateContent: payload.candidateContent ?? null,
        latencyMs: payload.latencyMs ?? 0,
        model: payload.model ?? req.model,
      };
    } catch (err) {
      if (err instanceof AiUnavailableError) throw err;
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new AiUnavailableError('TIMEOUT', 'Gemini assistant aborted after timeout.');
      }
      throw new AiUnavailableError(
        'OFFLINE',
        err instanceof Error ? err.message : 'AI assistant proxy unreachable.'
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
