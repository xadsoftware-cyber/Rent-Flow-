import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, ThinkingLevel, Type, type FunctionDeclaration, type Schema } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const DEFAULT_MODEL = 'gemini-4-hydrogen';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface RawSchemaNode {
  type?: string;
  description?: string;
  enum?: string[];
  nullable?: boolean;
  items?: RawSchemaNode;
  properties?: Record<string, RawSchemaNode>;
  required?: string[];
}

function mapSchemaType(rawType?: string): Type {
  switch ((rawType || '').toUpperCase()) {
    case 'STRING':
      return Type.STRING;
    case 'NUMBER':
      return Type.NUMBER;
    case 'INTEGER':
      return Type.INTEGER;
    case 'BOOLEAN':
      return Type.BOOLEAN;
    case 'ARRAY':
      return Type.ARRAY;
    case 'OBJECT':
      return Type.OBJECT;
    case 'NULL':
      return Type.NULL;
    default:
      return Type.STRING;
  }
}

function toGenAiSchema(node: RawSchemaNode): Schema {
  const mapped: Schema = {
    type: mapSchemaType(node.type),
  };
  if (node.description) mapped.description = node.description;
  if (node.enum) mapped.enum = node.enum;
  if (node.nullable !== undefined) mapped.nullable = node.nullable;
  if (node.items) mapped.items = toGenAiSchema(node.items);
  if (node.properties) {
    const props: Record<string, Schema> = {};
    for (const [k, v] of Object.entries(node.properties)) {
      props[k] = toGenAiSchema(v);
    }
    mapped.properties = props;
  }
  if (node.required) mapped.required = node.required;
  return mapped;
}

function isGemini4Model(model: string): boolean {
  return model.startsWith('gemini-4');
}

function resolveThinkingLevel(level?: string): ThinkingLevel {
  switch (level) {
    case 'MEDIUM':
      return ThinkingLevel.MEDIUM;
    case 'HIGH':
      return ThinkingLevel.HIGH;
    case 'LOW':
    default:
      return ThinkingLevel.LOW;
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`AI_TIMEOUT: Request exceeded ${timeoutMs}ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/ai/health', async (req, res) => {
    const client = getGeminiClient();
    const configured = client !== null;
    if (!configured) {
      res.json({
        configured: false,
        reachable: false,
        defaultModel: DEFAULT_MODEL,
        message: 'GEMINI_API_KEY is not configured; deterministic rule/template fallbacks are active.',
      });
      return;
    }

    const probe = req.query.probe === '1';
    if (!probe) {
      res.json({
        configured: true,
        reachable: true,
        defaultModel: DEFAULT_MODEL,
      });
      return;
    }

    const requestedModel =
      typeof req.query.model === 'string' && req.query.model.trim()
        ? req.query.model.trim()
        : DEFAULT_MODEL;
    const started = Date.now();
    try {
      const response = await withTimeout(
        client.models.generateContent({
          model: requestedModel,
          contents: 'Reply with OK.',
          config: isGemini4Model(requestedModel)
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : undefined,
        }),
        12_000
      );
      res.json({
        configured: true,
        reachable: true,
        defaultModel: requestedModel,
        latencyMs: Date.now() - started,
        sampleReply: (response.text ?? 'OK').slice(0, 40),
      });
    } catch (err) {
      res.status(200).json({
        configured: true,
        reachable: false,
        defaultModel: requestedModel,
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : 'Health probe failed',
      });
    }
  });

  app.post('/api/ai/generate-structured', async (req, res) => {
    const client = getGeminiClient();
    if (!client) {
      res.status(503).json({
        errorCode: 'NO_API_KEY',
        message: 'GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }

    const body = req.body as {
      model?: string;
      systemPrompt?: string;
      userPrompt?: string;
      responseJsonSchema?: RawSchemaNode;
      images?: Array<{ mimeType: string; dataBase64: string }>;
      thinkingLevel?: string;
      timeoutMs?: number;
    };

    const model = body.model?.trim() || DEFAULT_MODEL;
    const systemPrompt = body.systemPrompt || '';
    const userPrompt = body.userPrompt || '';
    const timeoutMs = Math.min(30_000, Math.max(2_000, Number(body.timeoutMs) || 20_000));

    const parts: Array<
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
    > = [];

    if (Array.isArray(body.images)) {
      for (const img of body.images.slice(0, 5)) {
        if (img?.mimeType && img?.dataBase64) {
          parts.push({
            inlineData: {
              mimeType: img.mimeType,
              data: img.dataBase64,
            },
          });
        }
      }
    }
    parts.push({ text: userPrompt });

    const started = Date.now();
    try {
      const config: Record<string, unknown> = {
        systemInstruction: systemPrompt,
        responseMimeType: 'application/json',
      };
      if (body.responseJsonSchema) {
        config.responseSchema = toGenAiSchema(body.responseJsonSchema);
      }
      if (isGemini4Model(model)) {
        config.thinkingConfig = { thinkingLevel: resolveThinkingLevel(body.thinkingLevel) };
      }

      const response = await withTimeout(
        client.models.generateContent({
          model,
          contents: { parts },
          config,
        }),
        timeoutMs
      );

      res.json({
        text: response.text ?? '',
        latencyMs: Date.now() - started,
        model,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini API call failed';
      const isTimeout = msg.includes('AI_TIMEOUT');
      res.status(isTimeout ? 504 : 502).json({
        errorCode: isTimeout ? 'TIMEOUT' : 'GEMINI_ERROR',
        message: msg,
        latencyMs: Date.now() - started,
      });
    }
  });

  app.post('/api/ai/assistant-turn', async (req, res) => {
    const client = getGeminiClient();
    if (!client) {
      res.status(503).json({
        errorCode: 'NO_API_KEY',
        message: 'GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }

    const body = req.body as {
      model?: string;
      systemPrompt?: string;
      contents?: unknown[];
      functionDeclarations?: Array<{
        name: string;
        description?: string;
        parameters?: RawSchemaNode;
      }>;
      timeoutMs?: number;
    };

    const model = body.model?.trim() || DEFAULT_MODEL;
    const timeoutMs = Math.min(30_000, Math.max(2_000, Number(body.timeoutMs) || 20_000));

    const declarations: FunctionDeclaration[] = (body.functionDeclarations ?? []).map((fd) => ({
      name: fd.name,
      description: fd.description,
      parameters: fd.parameters ? toGenAiSchema(fd.parameters) : undefined,
    }));

    const started = Date.now();
    try {
      const config: Record<string, unknown> = {
        systemInstruction: body.systemPrompt || '',
      };
      if (declarations.length > 0) {
        config.tools = [{ functionDeclarations: declarations }];
      }
      if (isGemini4Model(model)) {
        config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
      }

      const response = await withTimeout(
        client.models.generateContent({
          model,
          contents: (body.contents ?? []) as never,
          config,
        }),
        timeoutMs
      );

      res.json({
        text: response.text ?? '',
        functionCalls: response.functionCalls ?? [],
        candidateContent: response.candidates?.[0]?.content ?? null,
        latencyMs: Date.now() - started,
        model,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini assistant call failed';
      const isTimeout = msg.includes('AI_TIMEOUT');
      res.status(isTimeout ? 504 : 502).json({
        errorCode: isTimeout ? 'TIMEOUT' : 'GEMINI_ERROR',
        message: msg,
        latencyMs: Date.now() - started,
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RentFlow server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start RentFlow server:', err);
  process.exit(1);
});
