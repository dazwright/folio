const MISTRAL_API_URL = 'https://api.mistral.ai/v1/chat/completions';
const MISTRAL_TEXT_MODEL = process.env.MISTRAL_TEXT_MODEL || 'mistral-small-latest';
const MISTRAL_VISION_MODEL = process.env.MISTRAL_VISION_MODEL || 'mistral-large-latest';

export interface MistralJsonSchemaSpec {
  name: string;
  schema: Record<string, unknown>;
}

interface MistralChatResponse {
  choices?: {
    message?: {
      content?: string | { type?: string; text?: string }[];
    };
  }[];
  error?: {
    message?: string;
  };
  message?: string;
}

class MistralHttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function isMistralConfigured(): boolean {
  return Boolean(process.env.MISTRAL_API_KEY?.trim());
}

function extractMessageText(content: string | { type?: string; text?: string }[] | undefined): string {
  if (typeof content === 'string') {
    return content.trim();
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('')
      .trim();
  }
  return '';
}

async function callMistralChatJson<T>(
  model: string,
  systemInstruction: string,
  userContent:
    | string
    | (
        | { type: 'text'; text: string }
        | { type: 'image_url'; image_url: string }
      )[],
  jsonSchema: MistralJsonSchemaSpec,
  maxRetries = 2
): Promise<T> {
  const apiKey = process.env.MISTRAL_API_KEY?.trim();
  if (!apiKey) {
    throw new MistralHttpError(
      500,
      'Mistral service is not configured. Please set the MISTRAL_API_KEY environment variable.'
    );
  }

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(MISTRAL_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userContent },
          ],
          response_format: {
            type: 'json_schema',
            json_schema: {
              name: jsonSchema.name,
              strict: true,
              schema: jsonSchema.schema,
            },
          },
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as MistralChatResponse;
      if (!response.ok) {
        const errMsg =
          payload.error?.message ||
          payload.message ||
          `Mistral API request failed (HTTP ${response.status}).`;
        throw new MistralHttpError(response.status, errMsg);
      }

      const rawText = extractMessageText(payload.choices?.[0]?.message?.content);
      if (!rawText) {
        throw new Error('Empty response returned from Mistral service.');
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

export function callMistralTextJson<T>(
  userPrompt: string,
  systemInstruction: string,
  jsonSchema: MistralJsonSchemaSpec
): Promise<T> {
  return callMistralChatJson<T>(MISTRAL_TEXT_MODEL, systemInstruction, userPrompt, jsonSchema);
}

export function callMistralVisionJson<T>(
  image: { mimeType: string; base64Data: string },
  systemInstruction: string,
  userPrompt: string,
  jsonSchema: MistralJsonSchemaSpec
): Promise<T> {
  const dataUrl = `data:${image.mimeType};base64,${image.base64Data}`;
  return callMistralChatJson<T>(
    MISTRAL_VISION_MODEL,
    systemInstruction,
    [
      { type: 'text', text: userPrompt },
      { type: 'image_url', image_url: dataUrl },
    ],
    jsonSchema
  );
}
