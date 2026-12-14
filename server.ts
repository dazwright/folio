import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { requireFirebaseAuth } from './lib/firebaseAuth.js';
import {
  mapGeminiApiError,
  runHandwritingOcr,
  runPracticeExtraction,
  runSheetMusicOcr,
} from './lib/geminiService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

/**
 * Bootstraps the local Express API server and attaches Vite middleware (dev) or static build (prod).
 */
async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok' });
  });

  app.post('/api/ocr/handwriting', async (req: Request, res: Response) => {
    try {
      await requireFirebaseAuth(req.headers.authorization);
      const { imageDataUrl, mode } = req.body as { imageDataUrl?: unknown; mode?: string };
      const { data, provider } = await runHandwritingOcr(imageDataUrl, mode);
      res.setHeader('X-Folio-AI-Provider', provider);
      res.json(data);
    } catch (err: unknown) {
      const mapped = mapGeminiApiError(err, 'Handwriting OCR failed');
      res.status(mapped.status).json(mapped.body);
    }
  });

  app.post('/api/ocr/sheet-music', async (req: Request, res: Response) => {
    try {
      await requireFirebaseAuth(req.headers.authorization);
      const { imageDataUrl } = req.body as { imageDataUrl?: unknown };
      const { data, provider } = await runSheetMusicOcr(imageDataUrl);
      res.setHeader('X-Folio-AI-Provider', provider);
      res.json(data);
    } catch (err: unknown) {
      const mapped = mapGeminiApiError(err, 'Sheet music recognition failed');
      res.status(mapped.status).json(mapped.body);
    }
  });

  app.post('/api/practice/extract', async (req: Request, res: Response) => {
    try {
      await requireFirebaseAuth(req.headers.authorization);
      const { lessonTitle, practiceNotes, existingItems } = req.body as {
        lessonTitle?: string;
        practiceNotes?: string;
        existingItems?: string[];
      };
      const { data, provider } = await runPracticeExtraction(
        lessonTitle,
        practiceNotes,
        existingItems
      );
      res.setHeader('X-Folio-AI-Provider', provider);
      res.json(data);
    } catch (err: unknown) {
      const mapped = mapGeminiApiError(err, 'Practice item extraction failed');
      res.status(mapped.status).json(mapped.body);
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Folio server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Folio server:', err);
  process.exit(1);
});
