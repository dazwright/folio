import { GoogleGenAI, Type, ThinkingLevel, type Schema } from '@google/genai';
import {
  callMistralTextJson,
  callMistralVisionJson,
  isMistralConfigured,
  type MistralJsonSchemaSpec,
} from './mistralService.js';

export type AiProvider = 'gemini' | 'mistral';
export type AiTask = 'handwriting' | 'sheet_music' | 'practice';

export interface AiTaskResult<T> {
  data: T;
  provider: AiProvider;
}

const OCR_MODEL = process.env.GEMINI_OCR_MODEL || 'gemini-4-hydrogen';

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
    sheet_music: 'SHEET_MUSIC_PROVIDER',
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

export interface SheetMusicOcrResponse {
  title: string;
  composer: string;
  keySignature: string;
  timeSignature: string;
  tempo: number;
  abcNotation: string;
  practiceNotes: string;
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

/**
 * Executes a Gemini structured JSON generation request (text or multimodal) with
 * exponential backoff retry for transient network or 5xx errors.
 */
async function callGeminiJson<T>(
  contents: string | { parts: ({ inlineData: { mimeType: string; data: string } } | { text: string })[] },
  systemInstruction: string,
  responseSchema: Schema,
  maxRetries = 2
): Promise<T> {
  if (!isGeminiConfigured()) {
    throw new ServiceError(
      500,
      'Recognition service is not configured. Please set the GEMINI_API_KEY environment variable.'
    );
  }

  const ai = getAiClient();
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: OCR_MODEL,
        contents,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error('Empty response returned from Gemini service.');
      }
      return JSON.parse(rawText) as T;
    } catch (err: unknown) {
      lastError = err;
      const status = (err as { status?: number })?.status;
      const isTransient = !status || status >= 500 || status === 429;
      if (!isTransient || attempt === maxRetries) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 600 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

function callGeminiVisionJson<T>(
  image: { mimeType: string; base64Data: string },
  systemInstruction: string,
  userPrompt: string,
  responseSchema: Schema
): Promise<T> {
  return callGeminiJson<T>(
    {
      parts: [
        { inlineData: { mimeType: image.mimeType, data: image.base64Data } },
        { text: userPrompt },
      ],
    },
    systemInstruction,
    responseSchema
  );
}

/**
 * Runs a task against the configured provider (Mistral or Gemini), with optional automatic
 * fallback to Gemini if Mistral is unconfigured or fails.
 */
async function runWithConfiguredProvider<T>(
  task: AiTask,
  runMistral: () => Promise<T>,
  runGemini: () => Promise<T>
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
          const data = await runGemini();
          return { data, provider: 'gemini' };
        }
        throw err;
      }
    }

    if (shouldFallbackToGemini() && isGeminiConfigured()) {
      console.warn(
        `[Folio Server] MISTRAL_API_KEY is not set for ${task}; falling back to Gemini.`
      );
      const data = await runGemini();
      return { data, provider: 'gemini' };
    }

    throw new ServiceError(
      500,
      'Mistral recognition is selected but MISTRAL_API_KEY is not configured.'
    );
  }

  const data = await runGemini();
  return { data, provider: 'gemini' };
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
        'Clean, well-structured transcription of all handwritten or printed text using standard musical symbols (♯, ♭, ♮) and clear line breaks or bullet points.',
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
          'Clean, well-structured transcription of all handwritten or printed text using standard musical symbols (♯, ♭, ♮) and clear line breaks or bullet points.',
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

const sheetMusicResponseSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    title: {
      type: Type.STRING,
      description: 'Title of the musical piece or exercise.',
    },
    composer: {
      type: Type.STRING,
      description: 'Composer or arranger name if visible, otherwise empty string.',
    },
    keySignature: {
      type: Type.STRING,
      description: 'ABC key signature token such as C, G, D, F, Bb, Am, Em, Dm.',
    },
    timeSignature: {
      type: Type.STRING,
      description: 'Time signature such as 4/4, 3/4, 6/8, 2/4.',
    },
    tempo: {
      type: Type.INTEGER,
      description: 'Estimated tempo in BPM (between 40 and 220). Default to 96 if markings are absent.',
    },
    abcNotation: {
      type: Type.STRING,
      description:
        'Complete, syntactically valid ABC notation (version 2.1) including X:1, T:, C:, M:, L:, Q:, K: headers and all measures with accurate pitches, rhythms, barlines, ties, chords, and dynamics.',
    },
    practiceNotes: {
      type: Type.STRING,
      description:
        'Brief summary of visible articulations, fingerings, dynamics, or rehearsal markings from the scanned score.',
    },
  },
  required: [
    'title',
    'composer',
    'keySignature',
    'timeSignature',
    'tempo',
    'abcNotation',
    'practiceNotes',
  ],
};

const sheetMusicMistralSchema: MistralJsonSchemaSpec = {
  name: 'sheet_music_ocr_result',
  schema: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      composer: { type: 'string' },
      keySignature: { type: 'string' },
      timeSignature: { type: 'string' },
      tempo: { type: 'integer' },
      abcNotation: { type: 'string' },
      practiceNotes: { type: 'string' },
    },
    required: [
      'title',
      'composer',
      'keySignature',
      'timeSignature',
      'tempo',
      'abcNotation',
      'practiceNotes',
    ],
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

export async function runHandwritingOcr(
  imageDataUrl: unknown,
  mode?: string
): Promise<AiTaskResult<HandwritingOcrResponse>> {
  const parsedImage = parseImageDataUrl(imageDataUrl);
  if (!parsedImage) {
    throw new ServiceError(400, 'Please provide a valid PNG, JPEG, or WebP image.');
  }

  const isPencil = mode === 'pencil';
  const systemInstruction = isPencil
    ? [
        'You are an expert music educator and handwriting recognition engine.',
        'Convert the handwritten Apple Pencil strokes into clean, accurate, editable text.',
        'Preserve musical notation symbols (♯, ♭, ♮), chord symbols (e.g. G7, Cmaj7, F#m), tempo markings, bar numbers, fingerings, and bullet lists.',
        'If the page contains any hand-drawn small diagrams (such as chord boxes, piano key markings, guitar fretboards, bowing arrows, rhythm diagrams, or mini music staves), list each one in `diagrams` with an accurate [ymin, xmin, ymax, xmax] bounding box on a 0-1000 coordinate scale and insert a clean reference like "[Diagram: Label]" in the transcribed text where it belongs.',
      ].join(' ')
    : [
        'You are an expert music educator and intelligent OCR system specializing in handwritten and printed music lesson notes.',
        'Carefully read every word, annotation, marginalia, chord symbol, fingering, and practice tip in the scanned image.',
        'Format the transcription cleanly with headings, bullet points, and proper musical symbols (♯, ♭, ♮).',
        'Critically, identify any small diagrams, sketches, chord grids, piano hand-position drawings, fretboard diagrams, rhythm trees, or drawn staff fragments in the notes.',
        'For every detected diagram, provide its exact normalized bounding box [ymin, xmin, ymax, xmax] (integers 0 to 1000) so the app can crop and preserve the original drawing inline alongside the transcribed text.',
      ].join(' ');

  const userPrompt = isPencil
    ? 'Interpret these Apple Pencil music lesson notes into structured text and identify any hand-drawn diagrams with bounding boxes.'
    : 'Perform intelligent OCR on these scanned music lesson notes, transcribing all handwriting/text and detecting any small diagrams with exact [ymin, xmin, ymax, xmax] bounding boxes.';

  return runWithConfiguredProvider<HandwritingOcrResponse>(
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
}

export async function runSheetMusicOcr(
  imageDataUrl: unknown
): Promise<AiTaskResult<SheetMusicOcrResponse>> {
  const parsedImage = parseImageDataUrl(imageDataUrl);
  if (!parsedImage) {
    throw new ServiceError(400, 'Please provide a valid sheet music image (PNG, JPEG, or WebP).');
  }

  const systemInstruction = [
    'You are an expert Optical Music Recognition (OMR) engraver and music theorist.',
    'Inspect the scanned sheet music image carefully and transcribe the musical score into clean, syntactically valid ABC notation (standard 2.1) compatible with abcjs.',
    'Always include headers X:1, T:<Title>, M:<Meter>, L:1/8, Q:1/4=<Tempo>, K:<Key>.',
    'Use proper ABC pitch octaves (C, D, E, F, G, A, B, for bass; C D E F G A B for middle octave; c d e f g a b for upper octave; c\' d\' for higher), chords in square brackets like [CEG], barlines | and final double bar |].',
    'If there are two hands (grand staff / piano), encode two voices using V:1 clef=treble and V:2 clef=bass.',
    'Include visible dynamics (!p!, !mf!, !f!), slurs (...), and chord symbols in quotes ("Cmaj7") when present.',
    'Ensure every measure has syntactically clean ABC tokens so abcjs engraves it without errors.',
  ].join(' ');

  const userPrompt =
    'Transcribe this scanned sheet music page into editable ABC notation along with title, composer, key signature, time signature, tempo, and brief practice notes.';

  return runWithConfiguredProvider<SheetMusicOcrResponse>(
    'sheet_music',
    () =>
      callMistralVisionJson<SheetMusicOcrResponse>(
        parsedImage,
        systemInstruction,
        userPrompt,
        sheetMusicMistralSchema
      ),
    () =>
      callGeminiVisionJson<SheetMusicOcrResponse>(
        parsedImage,
        systemInstruction,
        userPrompt,
        sheetMusicResponseSchema
      )
  );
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
        practiceExtractionSchema
      )
  );
}
