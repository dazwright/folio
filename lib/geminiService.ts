import { GoogleGenAI, Type, ThinkingLevel, type Schema } from '@google/genai';
import { getDeadline } from '@vercel/functions';
import {
  callMistralTextJson,
  callMistralVisionJson,
  isMistralConfigured,
  type MistralJsonSchemaSpec,
} from './mistralService.js';

export type AiProvider = 'gemini' | 'mistral';
export type AiTask = 'handwriting' | 'practice';

export interface AiTaskResult<T> {
  data: T;
  provider: AiProvider;
  model?: string;
}

const DEFAULT_OCR_MODEL = 'gemini-4-hydrogen';
const DEFAULT_FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
const PRIMARY_HANDWRITING_TIMEOUT_MS = 18_000;
const FALLBACK_HANDWRITING_TIMEOUT_MS = 35_000;
const PRIMARY_PRACTICE_TIMEOUT_MS = 12_000;
const FALLBACK_PRACTICE_TIMEOUT_MS = 20_000;
const DEADLINE_SAFETY_BUFFER_MS = 6_000;
const MIN_ATTEMPT_BUDGET_MS = 6_000;
const MODEL_CONGESTION_COOLDOWN_MS = 120_000;

/**
 * Best-effort per-instance cooldown map so warm serverless instances skip a recently
 * overloaded model (503/504/429) for 2 minutes before probing it again.
 */
const congestedModelUntil = new Map<string, number>();

function resolveGeminiModelChain(): string[] {
  const primary = (process.env.GEMINI_OCR_MODEL || DEFAULT_OCR_MODEL).trim() || DEFAULT_OCR_MODEL;
  const rawFallbacks = process.env.GEMINI_OCR_FALLBACK_MODELS;
  const fallbacks =
    rawFallbacks !== undefined
      ? rawFallbacks
          .split(',')
          .map((m) => m.trim())
          .filter(Boolean)
      : DEFAULT_FALLBACK_MODELS;

  const deduped: string[] = [];
  for (const model of [primary, ...fallbacks]) {
    if (model && !deduped.includes(model)) {
      deduped.push(model);
    }
  }

  const now = Date.now();
  const healthy: string[] = [];
  const coolingDown: string[] = [];
  for (const model of deduped) {
    const until = congestedModelUntil.get(model) ?? 0;
    if (until > now) {
      coolingDown.push(model);
    } else {
      if (until > 0) congestedModelUntil.delete(model);
      healthy.push(model);
    }
  }

  // Always keep cooling-down models at the tail so they are still tried if all healthy ones fail.
  return [...healthy, ...coolingDown];
}

function resolveThinkingLevel(): ThinkingLevel {
  const raw = (process.env.GEMINI_OCR_THINKING_LEVEL || '').trim().toLowerCase();
  if (raw === 'medium') return ThinkingLevel.MEDIUM;
  if (raw === 'high') return ThinkingLevel.HIGH;
  return ThinkingLevel.LOW;
}

function getConfiguredTimeoutMs(fallbackMs: number): number {
  const parsed = Number.parseInt(process.env.GEMINI_REQUEST_TIMEOUT_MS || '', 10);
  return Number.isFinite(parsed) && parsed >= 5_000 ? parsed : fallbackMs;
}

/**
 * Computes the safe per-attempt timeout bounded by any active Vercel Function deadline,
 * ensuring the handler aborts cleanly and returns JSON before Vercel kills it with a 504.
 */
export function computeBoundedTimeoutMs(preferredTimeoutMs: number): number {
  const deadline = getDeadline();
  if (!deadline) {
    return preferredTimeoutMs;
  }
  const remainingMs = deadline.getTime() - Date.now() - DEADLINE_SAFETY_BUFFER_MS;
  return Math.max(0, Math.min(preferredTimeoutMs, remainingMs));
}

export function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: string; message?: string; status?: number; cause?: unknown };
  if (e.status === 504 || e.status === 408) return true;
  if (e.name === 'AbortError' || e.name === 'TimeoutError' || e.name === 'RequestTimeoutError' || e.name === 'APIConnectionTimeoutError') {
    return true;
  }
  if (e.code === 'ETIMEDOUT' || e.code === 'UND_ERR_HEADERS_TIMEOUT' || e.code === 'UND_ERR_BODY_TIMEOUT') {
    return true;
  }
  const msg = (e.message || '').toLowerCase();
  if (msg.includes('timed out') || msg.includes('timeout') || msg.includes('aborted')) {
    return true;
  }
  return e.cause ? isTimeoutError(e.cause) : false;
}

let cachedClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
    });
  }
  return cachedClient;
}

function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

function normalizeProvider(raw: string | undefined): AiProvider | null {
  const cleaned = (raw || '').trim().toLowerCase();
  if (cleaned === 'mistral') return 'mistral';
  if (cleaned === 'gemini') return 'gemini';
  return null;
}

export function resolveAiProvider(task: AiTask): AiProvider {
  const taskEnvKey: Record<AiTask, string> = {
    handwriting: 'HANDWRITING_PROVIDER',
    practice: 'PRACTICE_PROVIDER',
  };

  const taskOverride = normalizeProvider(process.env[taskEnvKey[task]]);
  if (taskOverride) return taskOverride;

  const globalOverride = normalizeProvider(process.env.AI_PROVIDER);
  if (globalOverride) return globalOverride;

  return 'gemini';
}

function shouldFallbackToGemini(): boolean {
  return (process.env.AI_FALLBACK_TO_GEMINI || 'true').trim().toLowerCase() !== 'false';
}

export class ServiceError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface HandwritingOcrResponse {
  suggestedTitle: string;
  transcribedText: string;
  diagrams: { label: string; description: string; box_2d: number[] }[];
}

export interface PracticeExtractionResponse {
  items: { text: string; targetBpm: number }[];
}

/**
 * Parses a base64 image data URL into its MIME type and raw base64 payload.
 * Returns null if the string is not a valid supported image data URL.
 */
export function parseImageDataUrl(dataUrl: unknown): { mimeType: string; base64Data: string } | null {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    return null;
  }
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    return null;
  }
  const mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
  return { mimeType, base64Data: match[2] };
}

function isFailoverEligibleError(err: unknown): boolean {
  if (isTimeoutError(err)) return true;
  const status = (err as { status?: number })?.status;
  if (!status || status >= 500 || status === 429 || status === 404) {
    return true;
  }
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('deadline') ||
    msg.includes('resource_exhausted')
  );
}

/**
 * Executes a Gemini structured JSON generation request across an ordered model fallback chain.
 * On 503 high demand, 504 deadline exceeded, 429 quota, or timeout, fails over immediately to
 * the next healthy model instead of repeatedly retrying an overloaded model.
 */
async function callGeminiJson<T>(
  contents: string | { parts: ({ inlineData: { mimeType: string; data: string } } | { text: string })[] },
  systemInstruction: string,
  responseSchema: Schema,
  options: {
    primaryTimeoutMs?: number;
    fallbackTimeoutMs?: number;
    thinkingLevel?: ThinkingLevel;
    label?: string;
  } = {}
): Promise<{ data: T; model: string }> {
  if (!isGeminiConfigured()) {
    throw new ServiceError(
      500,
      'Recognition service is not configured. Please set the GEMINI_API_KEY environment variable.'
    );
  }

  const models = resolveGeminiModelChain();
  const primaryTimeoutMs = getConfiguredTimeoutMs(
    options.primaryTimeoutMs ?? PRIMARY_HANDWRITING_TIMEOUT_MS
  );
  const fallbackTimeoutMs = getConfiguredTimeoutMs(
    options.fallbackTimeoutMs ?? FALLBACK_HANDWRITING_TIMEOUT_MS
  );
  const thinkingLevel = options.thinkingLevel ?? resolveThinkingLevel();
  const label = options.label ?? 'gemini';

  const ai = getAiClient();
  let lastError: unknown;

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const hasNextModel = i < models.length - 1;
    // Give the last fallback model one retry on transient error; earlier models fail over immediately.
    const maxAttemptsForModel = hasNextModel ? 1 : 2;
    const preferredTimeoutMs = i === 0 && hasNextModel ? primaryTimeoutMs : fallbackTimeoutMs;

    for (let attempt = 0; attempt < maxAttemptsForModel; attempt++) {
      const attemptTimeoutMs = computeBoundedTimeoutMs(preferredTimeoutMs);
      if (attemptTimeoutMs < MIN_ATTEMPT_BUDGET_MS) {
        lastError =
          lastError ??
          new ServiceError(
            504,
            'Recognition timed out waiting for the AI service. Please try again.'
          );
        throw lastError;
      }

      const attemptStart = performance.now();
      try {
        const response = await ai.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema,
            thinkingConfig: { thinkingLevel },
            httpOptions: { timeout: attemptTimeoutMs },
          },
        });

        const rawText = (response.text ?? '').trim();
        if (!rawText) {
          throw new Error('Empty response returned from Gemini service.');
        }
        congestedModelUntil.delete(model);
        if (i > 0) {
          console.info(
            `[Folio Server] Gemini ${label} succeeded via fallback model ${model} in ${Math.round(performance.now() - attemptStart)}ms.`
          );
        }
        return { data: JSON.parse(rawText) as T, model };
      } catch (err: unknown) {
        lastError = err;
        const elapsedMs = Math.round(performance.now() - attemptStart);
        const status = (err as { status?: number })?.status;
        const timedOut = isTimeoutError(err);
        const canFailover = isFailoverEligibleError(err);
        const errMsg = err instanceof Error ? err.message : String(err);

        console.warn(
          `[Folio Server] Gemini ${label} (${model}) attempt ${attempt + 1}/${maxAttemptsForModel} failed after ${elapsedMs}ms (status=${status ?? 'none'}, timeout=${timedOut}): ${errMsg}`
        );

        if (!canFailover) {
          throw err;
        }

        if (timedOut || status === 503 || status === 504 || status === 429 || status === 529) {
          congestedModelUntil.set(model, Date.now() + MODEL_CONGESTION_COOLDOWN_MS);
        }

        if (attempt + 1 < maxAttemptsForModel) {
          const backoffMs = Math.round(700 * Math.pow(2, attempt) + Math.random() * 300);
          if (
            computeBoundedTimeoutMs(backoffMs + MIN_ATTEMPT_BUDGET_MS) <
            backoffMs + MIN_ATTEMPT_BUDGET_MS
          ) {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
        }
      }
    }
  }

  throw lastError;
}

function callGeminiVisionJson<T>(
  image: { mimeType: string; base64Data: string },
  systemInstruction: string,
  userPrompt: string,
  responseSchema: Schema
): Promise<{ data: T; model: string }> {
  return callGeminiJson<T>(
    {
      parts: [
        { inlineData: { mimeType: image.mimeType, data: image.base64Data } },
        { text: userPrompt },
      ],
    },
    systemInstruction,
    responseSchema,
    {
      primaryTimeoutMs: PRIMARY_HANDWRITING_TIMEOUT_MS,
      fallbackTimeoutMs: FALLBACK_HANDWRITING_TIMEOUT_MS,
      thinkingLevel: resolveThinkingLevel(),
      label: 'handwriting',
    }
  );
}

/**
 * Runs a task against the configured provider (Mistral or Gemini), with optional automatic
 * fallback to Gemini if Mistral is unconfigured or fails.
 */
async function runWithConfiguredProvider<T>(
  task: AiTask,
  runMistral: () => Promise<T>,
  runGemini: () => Promise<{ data: T; model: string }>
): Promise<AiTaskResult<T>> {
  const preferred = resolveAiProvider(task);

  if (preferred === 'mistral') {
    if (isMistralConfigured()) {
      try {
        const data = await runMistral();
        return { data, provider: 'mistral' };
      } catch (err: unknown) {
        if (shouldFallbackToGemini() && isGeminiConfigured()) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn(`[Folio Server] Mistral failed for ${task} (${msg}); falling back to Gemini.`);
          const { data, model } = await runGemini();
          return { data, provider: 'gemini', model };
        }
        throw err;
      }
    }

    if (shouldFallbackToGemini() && isGeminiConfigured()) {
      console.warn(
        `[Folio Server] MISTRAL_API_KEY is not set for ${task}; falling back to Gemini.`
      );
      const { data, model } = await runGemini();
      return { data, provider: 'gemini', model };
    }

    throw new ServiceError(
      500,
      'Mistral recognition is selected but MISTRAL_API_KEY is not configured.'
    );
  }

  const { data, model } = await runGemini();
  return { data, provider: 'gemini', model };
}

/**
 * Maps upstream AI provider or validation failures into clean HTTP status + JSON payloads.
 */
export function mapGeminiApiError(
  err: unknown,
  fallbackLabel: string
): { status: number; body: { error: string } } {
  if (err instanceof ServiceError) {
    return { status: err.status, body: { error: err.message } };
  }

  const message = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number })?.status;
  console.error(`[Folio Server] ${fallbackLabel}:`, message);

  if (status === 401 || status === 403 || status === 400 || message.includes('API_KEY_INVALID')) {
    return {
      status: 400,
      body: {
        error:
          'Recognition service could not authenticate. Please verify your AI provider API key environment variable.',
      },
    };
  }
  if (status === 429 || message.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      body: {
        error:
          'Recognition quota temporarily reached. Please wait a moment or check your API key credits.',
      },
    };
  }
  if (isTimeoutError(err)) {
    return {
      status: 504,
      body: {
        error:
          'Recognition timed out waiting for the AI service. Please try again in a moment.',
      },
    };
  }
  if (status === 503 || status === 529 || message.includes('UNAVAILABLE') || message.toLowerCase().includes('overloaded')) {
    return {
      status: 503,
      body: {
        error:
          'Recognition service is temporarily busy. Please wait a moment and try again.',
      },
    };
  }
  return { status: 500, body: { error: `${fallbackLabel}: ${message}` } };
}

const handwritingResponseSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    suggestedTitle: {
      type: Type.STRING,
      description: 'Concise 2-6 word title summarizing the music lesson note.',
    },
    transcribedText: {
      type: Type.STRING,
      description:
        'Faithful plain-text transcription preserving the exact original document formatting: keep every line break (\\n), blank line (\\n\\n), indentation, list marker, numbering, and spatial grouping exactly as written on the page. Do not merge separate lines into paragraphs or add Markdown syntax (no ** or #). Use standard musical symbols (♯, ♭, ♮).',
    },
    diagrams: {
      type: Type.ARRAY,
      description:
        'Small diagrams, sketches, chord charts, fretboard boxes, keyboard fingerings, bowing marks, rhythm diagrams, or drawn musical staves detected on the page.',
      items: {
        type: Type.OBJECT,
        properties: {
          label: {
            type: Type.STRING,
            description:
              'Short descriptive label for the diagram (e.g., "C Minor Triad Fingering", "Strumming Pattern").',
          },
          description: {
            type: Type.STRING,
            description: 'Brief musical interpretation of what the diagram illustrates.',
          },
          box_2d: {
            type: Type.ARRAY,
            description:
              'Normalized bounding box [ymin, xmin, ymax, xmax] with integers from 0 to 1000 tightly framing the diagram.',
            items: { type: Type.INTEGER },
          },
        },
        required: ['label', 'description', 'box_2d'],
      },
    },
  },
  required: ['suggestedTitle', 'transcribedText', 'diagrams'],
};

const handwritingMistralSchema: MistralJsonSchemaSpec = {
  name: 'handwriting_ocr_result',
  schema: {
    type: 'object',
    properties: {
      suggestedTitle: {
        type: 'string',
        description: 'Concise 2-6 word title summarizing the music lesson note.',
      },
      transcribedText: {
        type: 'string',
        description:
          'Faithful plain-text transcription preserving the exact original document formatting: keep every line break (\\n), blank line (\\n\\n), indentation, list marker, numbering, and spatial grouping exactly as written on the page. Do not merge separate lines into paragraphs or add Markdown syntax (no ** or #). Use standard musical symbols (♯, ♭, ♮).',
      },
      diagrams: {
        type: 'array',
        description:
          'Small diagrams, sketches, chord charts, fretboard boxes, keyboard fingerings, bowing marks, rhythm diagrams, or drawn musical staves detected on the page.',
        items: {
          type: 'object',
          properties: {
            label: { type: 'string' },
            description: { type: 'string' },
            box_2d: {
              type: 'array',
              description: 'Normalized bounding box [ymin, xmin, ymax, xmax] from 0 to 1000.',
              items: { type: 'integer' },
            },
          },
          required: ['label', 'description', 'box_2d'],
          additionalProperties: false,
        },
      },
    },
    required: ['suggestedTitle', 'transcribedText', 'diagrams'],
    additionalProperties: false,
  },
};

const practiceExtractionSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    items: {
      type: Type.ARRAY,
      description:
        'Concise, concrete, actionable daily music practice items extracted from the lesson practice notes.',
      items: {
        type: Type.OBJECT,
        properties: {
          text: {
            type: Type.STRING,
            description:
              'Clear, specific daily practice instruction under 160 characters (e.g., "Practice Minuet bars 1–8 left-hand non-legato").',
          },
          targetBpm: {
            type: Type.INTEGER,
            description:
              'Target practice tempo in BPM if explicitly mentioned or clearly implied (40–240), otherwise 0.',
          },
        },
        required: ['text', 'targetBpm'],
      },
    },
  },
  required: ['items'],
};

const practiceMistralSchema: MistralJsonSchemaSpec = {
  name: 'practice_extraction_result',
  schema: {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            targetBpm: { type: 'integer' },
          },
          required: ['text', 'targetBpm'],
          additionalProperties: false,
        },
      },
    },
    required: ['items'],
    additionalProperties: false,
  },
};

/**
 * Normalizes line endings in transcribed text while preserving every line break,
 * blank line, and leading indentation from the original handwritten layout.
 */
export function normalizeTranscribedText(raw: string): string {
  if (typeof raw !== 'string') return '';
  let text = raw.replace(/\r\n?/g, '\n');
  // Guard against models double-escaping newlines inside JSON string output
  if (!text.includes('\n') && text.includes('\\n')) {
    text = text.replace(/\\n/g, '\n').replace(/\\t/g, '  ');
  }
  return text.replace(/^\n+|\n+$/g, '');
}

export async function runHandwritingOcr(
  imageDataUrl: unknown,
  mode?: string
): Promise<AiTaskResult<HandwritingOcrResponse>> {
  const parsedImage = parseImageDataUrl(imageDataUrl);
  if (!parsedImage) {
    throw new ServiceError(400, 'Please provide a valid PNG, JPEG, or WebP image.');
  }

  const isPencil = mode === 'pencil';
  const formattingRules = [
    'Strictly preserve the exact layout and formatting of the original document as plain text:',
    'keep every line break (\\n) where a new line starts on the page, keep blank lines (\\n\\n) between separated sections or paragraphs, and preserve indentation (leading spaces), bullet markers, dashes, numbering, and alignment.',
    'Do NOT reflow, join, or collapse separate handwritten lines into a single paragraph, and do NOT invent Markdown syntax (no #, **, or ```).',
    'Preserve musical notation symbols (♯, ♭, ♮), chord symbols (e.g. G7, Cmaj7, F#m), tempo markings, bar numbers, and fingerings in their exact lines and positions.',
  ].join(' ');

  const systemInstruction = isPencil
    ? [
        'You are an expert music educator and handwriting recognition engine.',
        'Convert the handwritten Apple Pencil strokes into accurate, editable plain text.',
        formattingRules,
        'If the page contains any hand-drawn small diagrams (such as chord boxes, piano key markings, guitar fretboards, bowing arrows, rhythm diagrams, or mini music staves), list each one in `diagrams` with an accurate [ymin, xmin, ymax, xmax] bounding box on a 0-1000 coordinate scale and insert a clean reference like "[Diagram: Label]" on its own line where it appears on the page.',
      ].join(' ')
    : [
        'You are an expert music educator and intelligent OCR system specializing in handwritten and printed music lesson notes.',
        'Carefully read every word, annotation, marginalia, chord symbol, fingering, and practice tip in the scanned image.',
        formattingRules,
        'Critically, identify any small diagrams, sketches, chord grids, piano hand-position drawings, fretboard diagrams, rhythm trees, or drawn staff fragments in the notes.',
        'For every detected diagram, provide its exact normalized bounding box [ymin, xmin, ymax, xmax] (integers 0 to 1000) so the app can crop and preserve the original drawing inline alongside the transcribed text.',
      ].join(' ');

  const userPrompt = isPencil
    ? 'Transcribe these Apple Pencil music lesson notes into plain text, preserving the exact original line breaks, blank lines, indentation, and list structure, and identify any hand-drawn diagrams with bounding boxes.'
    : 'Transcribe all handwritten and printed text from these scanned music lesson notes while strictly preserving the exact original formatting (line breaks, blank lines, indentation, bullets, numbering, and layout), and detect any small diagrams with exact [ymin, xmin, ymax, xmax] bounding boxes.';

  const result = await runWithConfiguredProvider<HandwritingOcrResponse>(
    'handwriting',
    () =>
      callMistralVisionJson<HandwritingOcrResponse>(
        parsedImage,
        systemInstruction,
        userPrompt,
        handwritingMistralSchema
      ),
    () =>
      callGeminiVisionJson<HandwritingOcrResponse>(
        parsedImage,
        systemInstruction,
        userPrompt,
        handwritingResponseSchema
      )
  );

  return {
    ...result,
    data: {
      ...result.data,
      transcribedText: normalizeTranscribedText(result.data.transcribedText),
    },
  };
}

export async function runPracticeExtraction(
  lessonTitle?: string,
  practiceNotes?: string,
  existingItems?: string[]
): Promise<AiTaskResult<PracticeExtractionResponse>> {
  const cleanedNotes = typeof practiceNotes === 'string' ? practiceNotes.trim() : '';
  if (!cleanedNotes) {
    throw new ServiceError(400, 'Please write some practice notes before generating items.');
  }

  const existingList = Array.isArray(existingItems)
    ? existingItems.filter((s): s is string => typeof s === 'string').slice(0, 60)
    : [];

  const systemInstruction = [
    'You are an expert music coach turning raw music lesson practice notes into a clean, actionable master practice list.',
    'Extract distinct, concrete daily practice tasks (typically 1 to 6 focused items).',
    'Keep each task crisp, specific, and immediately actionable at the instrument (under 150 characters), preserving bar numbers, keys, scales, techniques, and musical symbols (♯, ♭, ♮).',
    'If a target tempo (e.g. 72 bpm or ♩ = 84) is mentioned for a task, include it in targetBpm (integer 40–240), otherwise set targetBpm to 0.',
    "Do NOT repeat or duplicate items that are already present in the user's existing master practice list.",
  ].join(' ');

  const userPrompt = [
    `Lesson: ${lessonTitle || 'Music Lesson'}`,
    '',
    'Practice Notes:',
    cleanedNotes,
    '',
    existingList.length > 0
      ? `Already on Master Practice List (skip duplicates):\n- ${existingList.join('\n- ')}`
      : 'Master Practice List is currently empty.',
  ].join('\n');

  return runWithConfiguredProvider<PracticeExtractionResponse>(
    'practice',
    () =>
      callMistralTextJson<PracticeExtractionResponse>(
        userPrompt,
        systemInstruction,
        practiceMistralSchema
      ),
    () =>
      callGeminiJson<PracticeExtractionResponse>(
        userPrompt,
        systemInstruction,
        practiceExtractionSchema,
        {
          primaryTimeoutMs: PRIMARY_PRACTICE_TIMEOUT_MS,
          fallbackTimeoutMs: FALLBACK_PRACTICE_TIMEOUT_MS,
          thinkingLevel: resolveThinkingLevel(),
          label: 'practice',
        }
      )
  );
}
