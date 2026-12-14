import { metric } from '@vercel/functions';
import { requireFirebaseAuth } from '../../lib/firebaseAuth.js';
import {
  mapGeminiApiError,
  resolveAiProvider,
  runPracticeExtraction,
} from '../../lib/geminiService.js';

export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();
  let providerTag = resolveAiProvider('practice');

  try {
    await requireFirebaseAuth(request.headers.get('authorization'));

    const body = (await request.json().catch(() => ({}))) as {
      lessonTitle?: string;
      practiceNotes?: string;
      existingItems?: string[];
    };
    const { data, provider, model } = await runPracticeExtraction(
      body.lessonTitle,
      body.practiceNotes,
      body.existingItems
    );
    providerTag = provider;
    metric('folio.practice.extract.requests', 1, { outcome: 'success', provider: providerTag });
    const headers: Record<string, string> = { 'X-Folio-AI-Provider': provider };
    if (model) headers['X-Folio-AI-Model'] = model;
    return Response.json(data, { headers });
  } catch (err: unknown) {
    const mapped = mapGeminiApiError(err, 'Practice item extraction failed');
    metric('folio.practice.extract.requests', 1, {
      outcome: mapped.status === 504 ? 'timeout' : 'error',
      provider: providerTag,
    });
    return Response.json(mapped.body, { status: mapped.status });
  } finally {
    metric('folio.practice.extract.duration_ms', performance.now() - startedAt, {
      provider: providerTag,
    });
  }
}
