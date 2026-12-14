import { metric } from '@vercel/functions';
import { requireFirebaseAuth } from '../../lib/firebaseAuth.js';
import {
  mapGeminiApiError,
  resolveAiProvider,
  runHandwritingOcr,
} from '../../lib/geminiService.js';

export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();
  let modeTag = 'scanned_note';
  let providerTag = resolveAiProvider('handwriting');

  try {
    await requireFirebaseAuth(request.headers.get('authorization'));

    const body = (await request.json().catch(() => ({}))) as {
      imageDataUrl?: unknown;
      mode?: string;
    };
    modeTag = body.mode === 'pencil' ? 'pencil' : 'scanned_note';

    const { data, provider, model } = await runHandwritingOcr(body.imageDataUrl, body.mode);
    providerTag = provider;
    metric('folio.ocr.handwriting.requests', 1, {
      outcome: 'success',
      mode: modeTag,
      provider: providerTag,
    });
    const headers: Record<string, string> = { 'X-Folio-AI-Provider': provider };
    if (model) headers['X-Folio-AI-Model'] = model;
    return Response.json(data, { headers });
  } catch (err: unknown) {
    const mapped = mapGeminiApiError(err, 'Handwriting OCR failed');
    metric('folio.ocr.handwriting.requests', 1, {
      outcome: mapped.status === 504 ? 'timeout' : 'error',
      mode: modeTag,
      provider: providerTag,
    });
    return Response.json(mapped.body, { status: mapped.status });
  } finally {
    metric('folio.ocr.handwriting.duration_ms', performance.now() - startedAt, {
      mode: modeTag,
      provider: providerTag,
    });
  }
}
