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

/**
 * Response contract returned by the server-side Optical Music Recognition (OMR) endpoint.
 */
export interface SheetMusicOcrResult {
  title: string;
  composer: string;
  keySignature: string;
  timeSignature: string;
  tempo: number;
  abcNotation: string;
  practiceNotes: string;
}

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
    return fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(payload),
    });
  };

  let response = await sendWithToken(false);
  if (response.status === 401) {
    response = await sendWithToken(true);
  }

  const data = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new Error(data.error || `Recognition request failed (HTTP ${response.status}).`);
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
 * Scans a sheet music image via server-side OMR and converts it into editable ABC notation and metadata.
 */
export function recognizeSheetMusicScore(imageDataUrl: string): Promise<SheetMusicOcrResult> {
  return postRecognitionRequest<SheetMusicOcrResult>('/api/ocr/sheet-music', {
    imageDataUrl,
  });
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
