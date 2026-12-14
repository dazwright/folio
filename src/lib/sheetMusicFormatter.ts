import type { ExtractedDiagram, LessonPage, ScoreData } from '../types/folio';
import type { NormalizedCropRect } from './imageUtils';

function createSheetId(): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `sht_${randomPart}`;
}

export type SheetFormatPreset = 'clean' | 'high_contrast' | 'color' | 'original';

export interface SheetFormatOptions {
  preset: SheetFormatPreset;
  straightenDeg: number;
  brightness: number;
  contrast: number;
}

export interface SheetImageEntry {
  id: string;
  label: string;
  imageDataUrl: string;
}

export const DEFAULT_SHEET_FORMAT_OPTIONS: SheetFormatOptions = {
  preset: 'clean',
  straightenDeg: 0,
  brightness: 0,
  contrast: 0,
};

export const MAX_SHEETS_PER_PAGE = 13;
const MAX_FIRESTORE_SCAN_LENGTH = 430000;
const MAX_FIRESTORE_EXTRA_SHEET_LENGTH = 135000;
const MAX_FIRESTORE_COMBINED_SHEETS_LENGTH = 860000;

/**
 * Loads an image source URL or data URL into an HTMLImageElement for canvas processing.
 */
function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode sheet music photo.'));
    img.src = src;
  });
}

/**
 * Renders an image onto a canvas with 90-degree orientation rotation and optional fine straighten angle.
 */
function renderOrientedCanvas(
  img: HTMLImageElement,
  rotationDeg: number,
  straightenDeg: number,
  maxDim?: number
): HTMLCanvasElement {
  const rawW = img.naturalWidth || img.width;
  const rawH = img.naturalHeight || img.height;
  const normRot = ((rotationDeg % 360) + 360) % 360;
  const scale = maxDim ? Math.min(1, maxDim / Math.max(rawW, rawH)) : 1;
  const scaledW = Math.max(1, Math.round(rawW * scale));
  const scaledH = Math.max(1, Math.round(rawH * scale));
  const swapAxes = normRot === 90 || normRot === 270;

  const canvas = document.createElement('canvas');
  canvas.width = swapAxes ? scaledH : scaledW;
  canvas.height = swapAxes ? scaledW : scaledH;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const totalRad = ((normRot + straightenDeg) * Math.PI) / 180;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(totalRad);
  ctx.drawImage(img, -scaledW / 2, -scaledH / 2, scaledW, scaledH);

  return canvas;
}

/**
 * Estimates a smooth local paper illumination map using an 88th-percentile block grid.
 * Because high percentiles ignore dark staves, noteheads, and chords, shadows and warm lighting
 * gradients are removed cleanly without introducing white halos around dense notation.
 */
function buildIlluminationMap(
  data: Uint8ClampedArray,
  width: number,
  height: number
): Uint8ClampedArray {
  const blockSize = Math.max(20, Math.round(Math.min(width, height) / 26));
  const gridW = Math.max(2, Math.ceil(width / blockSize));
  const gridH = Math.max(2, Math.ceil(height / blockSize));

  const gridCanvas = document.createElement('canvas');
  gridCanvas.width = gridW;
  gridCanvas.height = gridH;
  const gridCtx = gridCanvas.getContext('2d');
  if (!gridCtx) {
    throw new Error('Canvas 2D context unavailable.');
  }

  const gridImg = gridCtx.createImageData(gridW, gridH);
  const gridPixels = gridImg.data;

  const sampleStep = Math.max(1, Math.floor(blockSize / 12));
  const rSamples: number[] = [];
  const gSamples: number[] = [];
  const bSamples: number[] = [];

  for (let gy = 0; gy < gridH; gy += 1) {
    const y0 = gy * blockSize;
    const y1 = Math.min(height, y0 + blockSize);
    for (let gx = 0; gx < gridW; gx += 1) {
      const x0 = gx * blockSize;
      const x1 = Math.min(width, x0 + blockSize);

      rSamples.length = 0;
      gSamples.length = 0;
      bSamples.length = 0;

      for (let y = y0; y < y1; y += sampleStep) {
        const rowOffset = y * width;
        for (let x = x0; x < x1; x += sampleStep) {
          const idx = (rowOffset + x) * 4;
          rSamples.push(data[idx]);
          gSamples.push(data[idx + 1]);
          bSamples.push(data[idx + 2]);
        }
      }

      rSamples.sort((a, b) => a - b);
      gSamples.sort((a, b) => a - b);
      bSamples.sort((a, b) => a - b);

      const pIdx = Math.min(rSamples.length - 1, Math.floor(rSamples.length * 0.88));
      const outIdx = (gy * gridW + gx) * 4;
      gridPixels[outIdx] = Math.max(48, rSamples[pIdx] ?? 245);
      gridPixels[outIdx + 1] = Math.max(48, gSamples[pIdx] ?? 245);
      gridPixels[outIdx + 2] = Math.max(48, bSamples[pIdx] ?? 245);
      gridPixels[outIdx + 3] = 255;
    }
  }

  gridCtx.putImageData(gridImg, 0, 0);

  // Upscale smoothly in two stages to avoid grid seam artifacts across gradual page shadows
  const midCanvas = document.createElement('canvas');
  midCanvas.width = Math.min(width, gridW * 4);
  midCanvas.height = Math.min(height, gridH * 4);
  const midCtx = midCanvas.getContext('2d');
  if (!midCtx) {
    throw new Error('Canvas 2D context unavailable.');
  }
  midCtx.imageSmoothingEnabled = true;
  midCtx.imageSmoothingQuality = 'high';
  midCtx.drawImage(gridCanvas, 0, 0, midCanvas.width, midCanvas.height);

  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = width;
  fullCanvas.height = height;
  const fullCtx = fullCanvas.getContext('2d');
  if (!fullCtx) {
    throw new Error('Canvas 2D context unavailable.');
  }
  fullCtx.imageSmoothingEnabled = true;
  fullCtx.imageSmoothingQuality = 'high';
  fullCtx.drawImage(midCanvas, 0, 0, width, height);

  return fullCtx.getImageData(0, 0, width, height).data;
}

/**
 * Maps a normalized tone value [0..255] through a smooth black/white point stretch and gamma curve
 * so paper snaps to crisp white while fine staff lines, ledger lines, and beams remain anti-aliased.
 */
function shapeReadableTone(
  value: number,
  blackPoint: number,
  whitePoint: number,
  gamma: number
): number {
  if (value <= blackPoint) return 0;
  if (value >= whitePoint) return 255;
  const t = (value - blackPoint) / Math.max(1, whitePoint - blackPoint);
  const curved = Math.pow(t, gamma);
  return Math.max(0, Math.min(255, Math.round(curved * 255)));
}

/**
 * Applies readability formatting (illumination normalization, paper whitening, and ink contrast)
 * directly to a 2D canvas in place.
 */
function applyReadabilityEnhancement(
  canvas: HTMLCanvasElement,
  options: SheetFormatOptions
): void {
  const { preset, brightness, contrast } = options;
  if (preset === 'original' && brightness === 0 && contrast === 0) {
    return;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const { width, height } = canvas;
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  // Original mode with manual brightness/contrast tweaks only
  if (preset === 'original') {
    const contrastFactor = Math.pow((contrast + 100) / 100, 1.35);
    const brightOffset = brightness * 1.6;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = Math.max(0, Math.min(255, Math.round((data[i] - 128) * contrastFactor + 128 + brightOffset)));
      data[i + 1] = Math.max(0, Math.min(255, Math.round((data[i + 1] - 128) * contrastFactor + 128 + brightOffset)));
      data[i + 2] = Math.max(0, Math.min(255, Math.round((data[i + 2] - 128) * contrastFactor + 128 + brightOffset)));
    }
    ctx.putImageData(imageData, 0, 0);
    return;
  }

  const bgData = buildIlluminationMap(data, width, height);

  if (preset === 'clean' || preset === 'high_contrast') {
    const baseBlack = preset === 'high_contrast' ? 78 : 42;
    const baseWhite = preset === 'high_contrast' ? 216 : 232;
    const baseGamma = preset === 'high_contrast' ? 1.18 : 1.06;

    const blackPoint = Math.max(0, Math.min(180, baseBlack + contrast * 0.9));
    const whitePoint = Math.max(blackPoint + 24, Math.min(254, baseWhite - brightness * 0.7));
    const gamma = Math.max(0.65, Math.min(1.8, baseGamma + contrast * 0.006));

    // Precompute 256-entry lookup table for instant per-pixel curve mapping
    const lut = new Uint8Array(256);
    for (let v = 0; v < 256; v += 1) {
      lut[v] = shapeReadableTone(v, blackPoint, whitePoint, gamma);
    }

    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const bgLum = Math.max(48, 0.299 * bgData[i] + 0.587 * bgData[i + 1] + 0.114 * bgData[i + 2]);
      const normalized = Math.min(255, Math.max(0, Math.round((lum / bgLum) * 255)));
      const out = lut[normalized];
      data[i] = out;
      data[i + 1] = out;
      data[i + 2] = out;
    }
  } else if (preset === 'color') {
    // Illumination-normalized color: whitens shadows & yellow paper cast while keeping red/blue markings
    const blackPoint = Math.max(0, Math.min(150, 30 + contrast * 0.85));
    const whitePoint = Math.max(blackPoint + 30, Math.min(254, 236 - brightness * 0.7));
    const gamma = Math.max(0.7, Math.min(1.6, 1.04 + contrast * 0.005));

    const lut = new Uint8Array(256);
    for (let v = 0; v < 256; v += 1) {
      lut[v] = shapeReadableTone(v, blackPoint, whitePoint, gamma);
    }

    for (let i = 0; i < data.length; i += 4) {
      const nr = Math.min(255, Math.max(0, Math.round((data[i] / Math.max(48, bgData[i])) * 255)));
      const ng = Math.min(255, Math.max(0, Math.round((data[i + 1] / Math.max(48, bgData[i + 1])) * 255)));
      const nb = Math.min(255, Math.max(0, Math.round((data[i + 2] / Math.max(48, bgData[i + 2])) * 255)));

      data[i] = lut[nr];
      data[i + 1] = lut[ng];
      data[i + 2] = lut[nb];
    }
  }

  ctx.putImageData(imageData, 0, 0);
}

/**
 * Encodes a formatted sheet music canvas into a crisp JPEG data URL guaranteed to fit within
 * the requested base64 character ceiling while maximizing reading resolution.
 */
function encodeCanvasToMaxChars(
  sourceCanvas: HTMLCanvasElement,
  maxChars: number = MAX_FIRESTORE_SCAN_LENGTH
): string {
  const attempts: { maxDim: number; quality: number }[] = [
    { maxDim: 1800, quality: 0.86 },
    { maxDim: 1600, quality: 0.82 },
    { maxDim: 1440, quality: 0.76 },
    { maxDim: 1280, quality: 0.7 },
    { maxDim: 1120, quality: 0.65 },
    { maxDim: 1000, quality: 0.6 },
    { maxDim: 880, quality: 0.56 },
    { maxDim: 760, quality: 0.5 },
    { maxDim: 660, quality: 0.45 },
  ];

  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;

  for (const { maxDim, quality } of attempts) {
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const outCanvas = document.createElement('canvas');
    outCanvas.width = targetW;
    outCanvas.height = targetH;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) {
      throw new Error('Canvas 2D context unavailable.');
    }
    outCtx.fillStyle = '#FFFFFF';
    outCtx.fillRect(0, 0, targetW, targetH);
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = 'high';
    outCtx.drawImage(sourceCanvas, 0, 0, srcW, srcH, 0, 0, targetW, targetH);

    const dataUrl = outCanvas.toDataURL('image/jpeg', quality);
    if (dataUrl.length <= maxChars) {
      return dataUrl;
    }
  }

  // Final guaranteed-compact fallback
  const fallbackScale = Math.min(1, 560 / Math.max(srcW, srcH));
  const fallbackCanvas = document.createElement('canvas');
  fallbackCanvas.width = Math.max(1, Math.round(srcW * fallbackScale));
  fallbackCanvas.height = Math.max(1, Math.round(srcH * fallbackScale));
  const fCtx = fallbackCanvas.getContext('2d');
  if (!fCtx) {
    throw new Error('Canvas 2D context unavailable.');
  }
  fCtx.fillStyle = '#FFFFFF';
  fCtx.fillRect(0, 0, fallbackCanvas.width, fallbackCanvas.height);
  fCtx.drawImage(sourceCanvas, 0, 0, fallbackCanvas.width, fallbackCanvas.height);
  return fallbackCanvas.toDataURL('image/jpeg', 0.4);
}

/**
 * Generates a fast interactive preview data URL with rotation, straighten angle, and readability
 * formatting applied so the musician can inspect the formatted sheet live inside the modal.
 */
export async function renderFormattedSheetPreview(
  sourceSrc: string,
  rotationDeg: number,
  options: SheetFormatOptions,
  showRawComparison = false,
  maxDim = 1050
): Promise<string> {
  const img = await loadImageElement(sourceSrc);
  const canvas = renderOrientedCanvas(img, rotationDeg, options.straightenDeg, maxDim);
  if (!showRawComparison) {
    applyReadabilityEnhancement(canvas, options);
  }
  return canvas.toDataURL('image/jpeg', 0.85);
}

/**
 * Applies full-resolution rotation, fine straightening, cropping, and readability formatting to a
 * sheet music photo, returning a crisp Firestore-safe JPEG data URL ready for reading.
 */
export async function formatAndCropSheetMusicImage(
  sourceSrc: string,
  crop: NormalizedCropRect,
  rotationDeg: number,
  options: SheetFormatOptions,
  maxChars: number = MAX_FIRESTORE_SCAN_LENGTH
): Promise<string> {
  const img = await loadImageElement(sourceSrc);
  // Keep working resolution high (up to 2200px) so cropped subregions stay sharp
  const oriented = renderOrientedCanvas(img, rotationDeg, options.straightenDeg, 2200);

  const clampedX = Math.max(0, Math.min(0.95, crop.x));
  const clampedY = Math.max(0, Math.min(0.95, crop.y));
  const clampedW = Math.max(0.05, Math.min(1 - clampedX, crop.width));
  const clampedH = Math.max(0.05, Math.min(1 - clampedY, crop.height));

  const sx = Math.round(clampedX * oriented.width);
  const sy = Math.round(clampedY * oriented.height);
  const cropW = Math.max(24, Math.round(clampedW * oriented.width));
  const cropH = Math.max(24, Math.round(clampedH * oriented.height));

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = cropW;
  cropCanvas.height = cropH;
  const cropCtx = cropCanvas.getContext('2d');
  if (!cropCtx) {
    throw new Error('Canvas 2D context unavailable.');
  }

  cropCtx.fillStyle = '#FFFFFF';
  cropCtx.fillRect(0, 0, cropW, cropH);
  cropCtx.drawImage(oriented, sx, sy, cropW, cropH, 0, 0, cropW, cropH);

  applyReadabilityEnhancement(cropCanvas, options);
  return encodeCanvasToMaxChars(cropCanvas, maxChars);
}

/**
 * Extracts all ordered sheet music images stored on a sheet_music LessonPage
 * (primary image in scanImageDataUrl plus any additional merged sheets in diagrams).
 */
export function getSheetImagesFromPage(page: LessonPage): SheetImageEntry[] {
  const sheets: SheetImageEntry[] = [];
  if (page.scanImageDataUrl) {
    sheets.push({
      id: 'primary',
      label: page.scoreData.title || page.title || 'Sheet 1',
      imageDataUrl: page.scanImageDataUrl,
    });
  }
  if (Array.isArray(page.diagrams)) {
    for (let i = 0; i < page.diagrams.length; i += 1) {
      const item = page.diagrams[i];
      if (item?.imageDataUrl) {
        sheets.push({
          id: item.id || `sheet_${i + 2}`,
          label: item.label || `Sheet ${sheets.length + 1}`,
          imageDataUrl: item.imageDataUrl,
        });
      }
    }
  }
  return sheets;
}

/**
 * Computes per-sheet base64 character budgets so a merged multi-sheet page always obeys
 * Firestore security rules (scanImageDataUrl <= 430KB, each extra sheet <= 135KB) and
 * stays safely below Firestore's 1 MiB document size ceiling.
 */
export function computeSheetSizeBudgets(totalSheets: number): number[] {
  const count = Math.max(0, Math.min(MAX_SHEETS_PER_PAGE, totalSheets));
  if (count === 0) return [];
  if (count === 1) return [MAX_FIRESTORE_SCAN_LENGTH];

  const extraCount = count - 1;
  const equalShare = Math.floor(MAX_FIRESTORE_COMBINED_SHEETS_LENGTH / count);
  const extraLimit = Math.min(MAX_FIRESTORE_EXTRA_SHEET_LENGTH, equalShare);
  const primaryLimit = Math.min(
    MAX_FIRESTORE_SCAN_LENGTH,
    MAX_FIRESTORE_COMBINED_SHEETS_LENGTH - extraCount * extraLimit
  );

  return [primaryLimit, ...Array.from({ length: extraCount }, () => extraLimit)];
}

/**
 * Re-encodes an image data URL only when it exceeds maxChars, preserving untouched quality otherwise.
 */
export async function recompressImageDataUrlToLimit(
  dataUrl: string,
  maxChars: number
): Promise<string> {
  if (!dataUrl || dataUrl.length <= maxChars) {
    return dataUrl;
  }
  const img = await loadImageElement(dataUrl);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return encodeCanvasToMaxChars(canvas, maxChars);
}

/**
 * Packs an ordered array of sheet images into Firestore-safe scanImageDataUrl + diagrams fields.
 */
export async function packSheetImagesForPage(
  sheets: SheetImageEntry[]
): Promise<{ scanImageDataUrl: string; diagrams: ExtractedDiagram[] }> {
  const valid = sheets.filter((s) => Boolean(s.imageDataUrl)).slice(0, MAX_SHEETS_PER_PAGE);
  if (valid.length === 0) {
    return { scanImageDataUrl: '', diagrams: [] };
  }

  const budgets = computeSheetSizeBudgets(valid.length);
  const encodedUrls = await Promise.all(
    valid.map((sheet, idx) => recompressImageDataUrlToLimit(sheet.imageDataUrl, budgets[idx]))
  );

  const scanImageDataUrl = encodedUrls[0] ?? '';
  const diagrams: ExtractedDiagram[] = valid.slice(1).map((sheet, idx) => ({
    id: sheet.id && sheet.id !== 'primary' ? sheet.id : createSheetId(),
    label: (sheet.label || `Sheet ${idx + 2}`).slice(0, 140),
    description: '',
    imageDataUrl: encodedUrls[idx + 1] ?? '',
    bbox: [0, 0, 1000, 1000],
  }));

  return { scanImageDataUrl, diagrams };
}

/**
 * Suggests a clean combined title from the first selected sheet music page by stripping trailing
 * page or part suffixes such as "— Page 1" or "(Part I)".
 */
export function suggestMergedSheetTitle(pages: LessonPage[]): string {
  const first = pages[0];
  if (!first) return 'Merged Sheet Music';
  const raw = (first.scoreData.title || first.title || 'Merged Sheet Music').trim();
  const cleaned = raw
    .replace(/\s*[-–—]\s*(page|pg\.?|part|section|sheet)\s*[a-z0-9]+.*$/i, '')
    .replace(/\s*\((page|pg\.?|part|section|sheet)\s*[a-z0-9]+[^)]*\)\s*$/i, '')
    .trim();
  return cleaned ? `${cleaned} (Complete)` : `${raw} (Complete)`;
}

/**
 * Merges two or more ordered sheet music lesson pages into a single multi-sheet page payload,
 * flattening any already-merged sheets in sequence and combining piece metadata cleanly.
 */
export async function mergeSheetMusicPagesPayload(
  pages: LessonPage[],
  mergedTitle: string
): Promise<{
  title: string;
  scanImageDataUrl: string;
  diagrams: ExtractedDiagram[];
  scoreData: ScoreData;
}> {
  const flattened: SheetImageEntry[] = [];
  for (const page of pages) {
    const pageSheets = getSheetImagesFromPage(page);
    for (let i = 0; i < pageSheets.length; i += 1) {
      flattened.push({
        id: createSheetId(),
        label: pageSheets.length === 1 ? page.scoreData.title || page.title : pageSheets[i].label,
        imageDataUrl: pageSheets[i].imageDataUrl,
      });
    }
  }

  if (flattened.length < 2) {
    throw new Error('Select at least 2 sheet music pages with photos to merge.');
  }
  if (flattened.length > MAX_SHEETS_PER_PAGE) {
    throw new Error(
      `A single merged page can hold up to ${MAX_SHEETS_PER_PAGE} sheets (${flattened.length} selected).`
    );
  }

  const finalTitle = mergedTitle.trim() || suggestMergedSheetTitle(pages);
  const { scanImageDataUrl, diagrams } = await packSheetImagesForPage(flattened);

  const firstScore = pages[0].scoreData;
  const composer =
    pages.find((p) => p.scoreData.composer.trim())?.scoreData.composer.trim() || '';
  const combinedNotes = Array.from(
    new Set(
      pages
        .map((p) => p.scoreData.practiceNotes.trim())
        .filter((note) => note.length > 0)
    )
  ).join('\n');

  return {
    title: finalTitle,
    scanImageDataUrl,
    diagrams,
    scoreData: {
      title: finalTitle,
      composer,
      keySignature: firstScore.keySignature || 'C',
      timeSignature: firstScore.timeSignature || '4/4',
      tempo: firstScore.tempo || 96,
      abcNotation: '',
      transpose: 0,
      practiceNotes: combinedNotes,
    },
  };
}

/**
 * Stitches multiple sheet music images vertically into a single crisp JPEG data URL for download.
 */
export async function stitchSheetImagesToSingleJpeg(imageDataUrls: string[]): Promise<string> {
  const valid = imageDataUrls.filter(Boolean);
  if (valid.length === 0) return '';
  if (valid.length === 1) return valid[0];

  const imgs = await Promise.all(valid.map((src) => loadImageElement(src)));
  const targetWidth = Math.min(
    1400,
    Math.max(...imgs.map((img) => img.naturalWidth || img.width || 1000))
  );
  const gap = 24;

  const scaledHeights = imgs.map((img) => {
    const w = img.naturalWidth || img.width || targetWidth;
    const h = img.naturalHeight || img.height || targetWidth;
    return Math.max(1, Math.round((h / w) * targetWidth));
  });

  const totalHeight =
    scaledHeights.reduce((sum, h) => sum + h, 0) + gap * Math.max(0, imgs.length - 1);

  // Guard against browser max canvas height limits (~16384px on iPadOS Safari)
  const heightScale = Math.min(1, 14000 / Math.max(1, totalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(targetWidth * heightScale));
  canvas.height = Math.max(1, Math.round(totalHeight * heightScale));

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  let cursorY = 0;
  for (let i = 0; i < imgs.length; i += 1) {
    const drawH = Math.round(scaledHeights[i] * heightScale);
    ctx.drawImage(imgs[i], 0, cursorY, canvas.width, drawH);
    if (i < imgs.length - 1) {
      const dividerY = cursorY + drawH + Math.round((gap * heightScale) / 2);
      ctx.strokeStyle = '#E5E0D5';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, dividerY);
      ctx.lineTo(canvas.width, dividerY);
      ctx.stroke();
    }
    cursorY += drawH + Math.round(gap * heightScale);
  }

  return canvas.toDataURL('image/jpeg', 0.88);
}

/**
 * Triggers a browser download of a formatted sheet music JPEG data URL.
 */
export function downloadImageDataUrl(filename: string, dataUrl: string): void {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Generates a clean, crisp sample sheet music page image (JPEG data URL) for the
 * "Load Sample Piano Lesson" demo so new users can immediately test reading and full-screen practice.
 */
export function generateSampleSheetMusicDataUrl(part: 1 | 2): string {
  const width = 1000;
  const height = 1320;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Clean archival white sheet background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#111111';
  ctx.strokeStyle = '#111111';

  // Header typography
  ctx.textAlign = 'center';
  ctx.font = 'bold 34px Georgia, serif';
  ctx.fillText(
    part === 1 ? 'Minuet in G Major — Section A' : 'Minuet in G Major — Section B',
    width / 2,
    82
  );

  ctx.font = 'italic 18px Georgia, serif';
  ctx.fillStyle = '#333333';
  ctx.fillText('BWV Anh. 114 · Notebook for Anna Magdalena Bach', width / 2, 114);

  ctx.textAlign = 'right';
  ctx.font = '16px Georgia, serif';
  ctx.fillText('Christian Petzold', width - 76, 146);

  ctx.textAlign = 'left';
  ctx.font = 'bold 17px Georgia, serif';
  ctx.fillStyle = '#111111';
  ctx.fillText(part === 1 ? 'Moderato (♩ = 112)' : 'a tempo (♩ = 112)', 76, 146);

  // Draw 4 grand-staff systems
  const systemTops = [195, 455, 715, 975];
  const leftMargin = 82;
  const rightMargin = width - 76;
  const lineGap = 11;

  // Simple melodic note height offsets per bar so each system looks authentically engraved
  const melodyPatterns =
    part === 1
      ? [
          [1, 3, 2, 1, 0, -1],
          [1, 4, 4, 0, 2, 1],
          [0, -1, 0, 1, 2, 3],
          [1, 2, 3, 4, 3, 2],
        ]
      : [
          [-1, 0, 1, -1, 0, 2],
          [0, 1, 2, 3, 2, 1],
          [2, 3, 4, 2, 1, 0],
          [1, 2, 3, 4, 4, 4],
        ];

  systemTops.forEach((topY, sysIdx) => {
    const trebleY = topY;
    const bassY = topY + 96;

    // Left brace / barline connecting grand staff
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(leftMargin, trebleY);
    ctx.lineTo(leftMargin, bassY + 4 * lineGap);
    ctx.stroke();

    // Draw 5 lines for treble and bass staves
    ctx.lineWidth = 1.1;
    for (let i = 0; i < 5; i += 1) {
      const ty = trebleY + i * lineGap;
      ctx.beginPath();
      ctx.moveTo(leftMargin, ty);
      ctx.lineTo(rightMargin, ty);
      ctx.stroke();

      const by = bassY + i * lineGap;
      ctx.beginPath();
      ctx.moveTo(leftMargin, by);
      ctx.lineTo(rightMargin, by);
      ctx.stroke();
    }

    // Clef symbols, F# key signature, and 3/4 time signature on first system
    ctx.fillStyle = '#111111';
    ctx.textAlign = 'left';
    ctx.font = '48px Georgia, serif';
    ctx.fillText('𝄞', leftMargin + 6, trebleY + 42);
    ctx.font = '38px Georgia, serif';
    ctx.fillText('𝄢', leftMargin + 8, bassY + 34);

    // Sharp symbol for G major
    ctx.font = 'bold 20px Georgia, serif';
    ctx.fillText('♯', leftMargin + 46, trebleY + 7);
    ctx.fillText('♯', leftMargin + 46, bassY + 18);

    let musicStart = leftMargin + 72;
    if (sysIdx === 0) {
      ctx.font = 'bold 24px Georgia, serif';
      ctx.fillText('3', leftMargin + 68, trebleY + 20);
      ctx.fillText('4', leftMargin + 68, trebleY + 42);
      ctx.fillText('3', leftMargin + 68, bassY + 20);
      ctx.fillText('4', leftMargin + 68, bassY + 42);
      musicStart = leftMargin + 98;
    }

    // Dynamic marking
    if (sysIdx === 0) {
      ctx.font = 'italic bold 19px Georgia, serif';
      ctx.fillText(part === 1 ? 'mf' : 'f', musicStart + 4, trebleY + 72);
    } else if (sysIdx === 2) {
      ctx.font = 'italic bold 19px Georgia, serif';
      ctx.fillText('p', musicStart + 4, trebleY + 72);
    }

    // 4 measures per system
    const measures = 4;
    const usableWidth = rightMargin - musicStart;
    const barWidth = usableWidth / measures;
    const pattern = melodyPatterns[sysIdx];

    for (let m = 0; m < measures; m += 1) {
      const barX = musicStart + m * barWidth;
      const barEndX = barX + barWidth;

      // Measure barline
      ctx.lineWidth = sysIdx === 3 && m === measures - 1 ? 3.5 : 1.3;
      ctx.beginPath();
      ctx.moveTo(barEndX, trebleY);
      ctx.lineTo(barEndX, bassY + 4 * lineGap);
      ctx.stroke();

      if (sysIdx === 3 && m === measures - 1) {
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(barEndX - 6, trebleY);
        ctx.lineTo(barEndX - 6, bassY + 4 * lineGap);
        ctx.stroke();
      }

      // Draw treble notes
      const noteCount = m === 3 ? 2 : 5;
      for (let n = 0; n < noteCount; n += 1) {
        const nx = barX + 24 + n * ((barWidth - 40) / Math.max(1, noteCount));
        const stepOffset = pattern[(m + n) % pattern.length];
        const ny = trebleY + 2 * lineGap + stepOffset * (lineGap / 2);

        ctx.save();
        ctx.translate(nx, ny);
        ctx.rotate(-0.28);
        ctx.beginPath();
        ctx.ellipse(0, 0, 6.2, 4.4, 0, 0, Math.PI * 2);
        if (m === 3 && n === 1) {
          ctx.lineWidth = 1.8;
          ctx.stroke();
        } else {
          ctx.fill();
        }
        ctx.restore();

        // Stem
        const stemDown = ny < trebleY + 2 * lineGap;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        if (stemDown) {
          ctx.moveTo(nx - 5.5, ny + 1);
          ctx.lineTo(nx - 5.5, ny + 32);
        } else {
          ctx.moveTo(nx + 5.5, ny - 1);
          ctx.lineTo(nx + 5.5, ny - 32);
        }
        ctx.stroke();
      }

      // Draw bass accompaniment notes (half + quarter)
      const bassPositions = [
        { x: barX + 24, y: bassY + ((m % 3) + 1) * lineGap, hollow: true },
        { x: barX + barWidth * 0.65, y: bassY + (((m + 1) % 3) + 1.5) * lineGap, hollow: false },
      ];
      for (const bn of bassPositions) {
        ctx.save();
        ctx.translate(bn.x, bn.y);
        ctx.rotate(-0.28);
        ctx.beginPath();
        ctx.ellipse(0, 0, 6.2, 4.4, 0, 0, Math.PI * 2);
        if (bn.hollow) {
          ctx.lineWidth = 1.8;
          ctx.stroke();
        } else {
          ctx.fill();
        }
        ctx.restore();

        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(bn.x + 5.5, bn.y - 1);
        ctx.lineTo(bn.x + 5.5, bn.y - 31);
        ctx.stroke();
      }
    }

    // Subtle bar number at system start
    ctx.font = '12px Georgia, serif';
    ctx.fillStyle = '#555555';
    ctx.textAlign = 'left';
    ctx.fillText(String((part - 1) * 16 + sysIdx * 4 + 1), leftMargin, trebleY - 8);
    ctx.fillStyle = '#111111';
  });

  // Footer page marker
  ctx.textAlign = 'center';
  ctx.font = '14px Georgia, serif';
  ctx.fillStyle = '#555555';
  ctx.fillText(`Sample Sheet Music · Page ${part} of 2`, width / 2, height - 48);

  return canvas.toDataURL('image/jpeg', 0.82);
}
