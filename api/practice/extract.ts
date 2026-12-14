import { metric } from '@vercel/functions';
import { mapGeminiApiError, runPracticeExtraction } from '../../lib/geminiService.js';

export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();

  try {
    const body = (await request.json().catch(() => ({}))) as {
      lessonTitle?: string;
      practiceNotes?: string;
      existingItems?: string[];
    };
    const result = await runPracticeExtraction(
      body.lessonTitle,
      body.practiceNotes,
      body.existingItems
    );
    metric('folio.practice.extract.requests', 1, { outcome: 'success' });
    return Response.json(result);
  } catch (err: unknown) {
    metric('folio.practice.extract.requests', 1, { outcome: 'error' });
    const mapped = mapGeminiApiError(err, 'Practice item extraction failed');
    return Response.json(mapped.body, { status: mapped.status });
  } finally {
    metric('folio.practice.extract.duration_ms', performance.now() - startedAt);
  }
}
