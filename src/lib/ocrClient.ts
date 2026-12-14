import { auth } from './firebase';

/**
 * Response contract returned by the server-side intelligent handwriting OCR endpoint.
 */
export interface HandwritingOcrResult {
  suggestedTitle: string;
  transcribedText: string;
  diagrams: {
    label: string;
    description: string;
    box_2d: number[];
  }[];
}

const CLIENT_RECOGNITION_TIMEOUT_MS = 120_000;

/**
 * Sends an authenticated JSON POST request to a Folio server OCR endpoint with the signed-in
 * user's Firebase ID token, automatically retrying once with a refreshed token on HTTP 401.
 */
async function postRecognitionRequest<T>(endpoint: string, payload: Record<string, unknown>): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to Folio before running recognition.');
  }

  const sendWithToken = async (forceRefresh: boolean): Promise<Response> => {
    const idToken = await user.getIdToken(forceRefresh);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), CLIENT_RECOGNITION_TIMEOUT_MS);
    try {
      return await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error('Recognition timed out while waiting for the server. Please try again.');
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
    }
  };

  let response = await sendWithToken(false);
  if (response.status === 401) {
    response = await sendWithToken(true);
  }

  const data = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    if (data.error) {
      throw new Error(data.error);
    }
    if (response.status === 504) {
      throw new Error('Recognition timed out waiting for the AI service. Please try again.');
    }
    if (response.status === 503 || response.status === 502) {
      throw new Error('Recognition service is temporarily busy. Please wait a moment and try again.');
    }
    if (response.status === 413) {
      throw new Error('Scanned image is too large to process. Try cropping closer to the notes.');
    }
    throw new Error(`Recognition request failed (HTTP ${response.status}).`);
  }
  return data;
}

/**
 * Interprets handwritten notes (either Apple Pencil canvas or scanned photo) into structured text
 * and bounding boxes for any embedded small diagrams.
 */
export function recognizeHandwritingNotes(
  imageDataUrl: string,
  mode: 'pencil' | 'scanned_note'
): Promise<HandwritingOcrResult> {
  return postRecognitionRequest<HandwritingOcrResult>('/api/ocr/handwriting', {
    imageDataUrl,
    mode,
  });
}

/**
 * Response contract returned by the server-side intelligent practice list extractor.
 */
export interface PracticeExtractionResult {
  items: {
    text: string;
    targetBpm: number;
  }[];
}

/**
 * Distills a lesson's dedicated practice notes into structured, deduplicated master practice items.
 */
export function extractPracticeItemsFromNotes(
  lessonTitle: string,
  practiceNotes: string,
  existingItems: string[]
): Promise<PracticeExtractionResult> {
  return postRecognitionRequest<PracticeExtractionResult>('/api/practice/extract', {
    lessonTitle,
    practiceNotes,
    existingItems,
  });
}
