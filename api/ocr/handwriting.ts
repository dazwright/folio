import { metric } from '@vercel/functions';
import { mapGeminiApiError, runHandwritingOcr } from '../../lib/geminiService.js';

export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();
  let modeTag = 'scanned_note';

  try {
    const body = (await request.json().catch(() => ({}))) as {
      imageDataUrl?: unknown;
      mode?: string;
    };
    modeTag = body.mode === 'pencil' ? 'pencil' : 'scanned_note';

    const result = await runHandwritingOcr(body.imageDataUrl, body.mode);
    metric('folio.ocr.handwriting.requests', 1, { outcome: 'success', mode: modeTag });
    return Response.json(result);
  } catch (err: unknown) {
    metric('folio.ocr.handwriting.requests', 1, { outcome: 'error', mode: modeTag });
    const mapped = mapGeminiApiError(err, 'Handwriting OCR failed');
    return Response.json(mapped.body, { status: mapped.status });
  } finally {
    metric('folio.ocr.handwriting.duration_ms', performance.now() - startedAt, { mode: modeTag });
  }
}
