import { metric } from '@vercel/functions';
import { requireFirebaseAuth } from '../../lib/firebaseAuth.js';
import {
  mapGeminiApiError,
  resolveAiProvider,
  runSheetMusicOcr,
} from '../../lib/geminiService.js';

export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();
  let providerTag = resolveAiProvider('sheet_music');

  try {
    await requireFirebaseAuth(request.headers.get('authorization'));

    const body = (await request.json().catch(() => ({}))) as {
      imageDataUrl?: unknown;
    };
    const { data, provider } = await runSheetMusicOcr(body.imageDataUrl);
    providerTag = provider;
    metric('folio.ocr.sheet_music.requests', 1, { outcome: 'success', provider: providerTag });
    return Response.json(data, {
      headers: { 'X-Folio-AI-Provider': provider },
    });
  } catch (err: unknown) {
    metric('folio.ocr.sheet_music.requests', 1, { outcome: 'error', provider: providerTag });
    const mapped = mapGeminiApiError(err, 'Sheet music recognition failed');
    return Response.json(mapped.body, { status: mapped.status });
  } finally {
    metric('folio.ocr.sheet_music.duration_ms', performance.now() - startedAt, {
      provider: providerTag,
    });
  }
}
