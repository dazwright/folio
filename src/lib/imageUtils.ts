import type { ScoreData } from '../types/folio';

export interface NormalizedCropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Loads an image source URL or data URL into an HTMLImageElement for canvas processing.
 */
function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image file.'));
    img.src = src;
  });
}

/**
 * Renders a source image or canvas at a bounded maximum dimension and JPEG quality.
 */
function renderSourceToJpeg(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  maxDim: number,
  quality: number
): string {
  const scale = Math.min(1, maxDim / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, sourceWidth, sourceHeight, 0, 0, width, height);
  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * Produces both a high-clarity OCR JPEG (up to 1600px) and a compact Firestore-safe storage JPEG
 * (<= 420KB) from any decoded image or cropped canvas source.
 */
function buildOcrAndStorageUrls(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number
): { ocrDataUrl: string; storageDataUrl: string } {
  const ocrDataUrl = renderSourceToJpeg(source, sourceWidth, sourceHeight, 1600, 0.88);
  let storageDataUrl = renderSourceToJpeg(source, sourceWidth, sourceHeight, 1280, 0.78);
  if (storageDataUrl.length > 420000) {
    storageDataUrl = renderSourceToJpeg(source, sourceWidth, sourceHeight, 1024, 0.68);
  }
  if (storageDataUrl.length > 420000) {
    storageDataUrl = renderSourceToJpeg(source, sourceWidth, sourceHeight, 860, 0.58);
  }
  return { ocrDataUrl, storageDataUrl };
}

/**
 * Reads an uploaded or camera-captured image File and produces two optimized data URLs:
 * - ocrDataUrl: high clarity (up to 1600px) sent to Gemini OCR/OMR
 * - storageDataUrl: compact JPEG (<= 380KB) stored safely inside Firestore page documents
 */
export async function prepareScannedImage(file: File): Promise<{
  ocrDataUrl: string;
  storageDataUrl: string;
}> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    return buildOcrAndStorageUrls(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Draws an HTMLImageElement onto a new canvas rotated by a multiple of 90 degrees,
 * optionally scaling down so its longest edge does not exceed maxDim.
 */
function renderRotatedCanvas(
  img: HTMLImageElement,
  rotationDeg: number,
  maxDim?: number
): HTMLCanvasElement {
  const rawW = img.naturalWidth || img.width;
  const rawH = img.naturalHeight || img.height;
  const normalized = ((rotationDeg % 360) + 360) % 360;
  const scale = maxDim ? Math.min(1, maxDim / Math.max(rawW, rawH)) : 1;
  const scaledW = Math.max(1, Math.round(rawW * scale));
  const scaledH = Math.max(1, Math.round(rawH * scale));
  const swapAxes = normalized === 90 || normalized === 270;

  const canvas = document.createElement('canvas');
  canvas.width = swapAxes ? scaledH : scaledW;
  canvas.height = swapAxes ? scaledW : scaledH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((normalized * Math.PI) / 180);
  ctx.drawImage(img, -scaledW / 2, -scaledH / 2, scaledW, scaledH);
  return canvas;
}

/**
 * Produces a rotated preview JPEG data URL for display inside the interactive crop modal.
 */
export async function createRotatedPreviewDataUrl(
  sourceSrc: string,
  rotationDeg: number,
  maxDim = 1400
): Promise<string> {
  const normalized = ((rotationDeg % 360) + 360) % 360;
  if (normalized === 0) return sourceSrc;
  const img = await loadImageElement(sourceSrc);
  const rotatedCanvas = renderRotatedCanvas(img, normalized, maxDim);
  return rotatedCanvas.toDataURL('image/jpeg', 0.85);
}

/**
 * Applies optional 90-degree rotation and a normalized [0..1] crop rectangle to a scanned photo,
 * returning high-clarity OCR and compact Firestore storage JPEG data URLs of only the cropped area.
 */
export async function cropAndPrepareScannedImage(
  sourceSrc: string,
  crop: NormalizedCropRect,
  rotationDeg = 0
): Promise<{ ocrDataUrl: string; storageDataUrl: string }> {
  const img = await loadImageElement(sourceSrc);
  const normalizedRotation = ((rotationDeg % 360) + 360) % 360;

  let workingSource: CanvasImageSource = img;
  let workingW = img.naturalWidth || img.width;
  let workingH = img.naturalHeight || img.height;

  if (normalizedRotation !== 0) {
    const rotatedCanvas = renderRotatedCanvas(img, normalizedRotation);
    workingSource = rotatedCanvas;
    workingW = rotatedCanvas.width;
    workingH = rotatedCanvas.height;
  }

  const clampedX = Math.max(0, Math.min(0.95, crop.x));
  const clampedY = Math.max(0, Math.min(0.95, crop.y));
  const clampedW = Math.max(0.05, Math.min(1 - clampedX, crop.width));
  const clampedH = Math.max(0.05, Math.min(1 - clampedY, crop.height));

  const sx = Math.round(clampedX * workingW);
  const sy = Math.round(clampedY * workingH);
  const cropW = Math.max(16, Math.round(clampedW * workingW));
  const cropH = Math.max(16, Math.round(clampedH * workingH));

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = cropW;
  cropCanvas.height = cropH;
  const cropCtx = cropCanvas.getContext('2d');
  if (!cropCtx) {
    throw new Error('Canvas 2D context unavailable.');
  }
  cropCtx.fillStyle = '#FFFFFF';
  cropCtx.fillRect(0, 0, cropW, cropH);
  cropCtx.drawImage(workingSource, sx, sy, cropW, cropH, 0, 0, cropW, cropH);

  return buildOcrAndStorageUrls(cropCanvas, cropW, cropH);
}

/**
 * Crops a detected diagram from a scanned page using Gemini's normalized [ymin, xmin, ymax, xmax]
 * bounding box (0–1000 scale) and returns a compact JPEG data URL for inline display.
 */
export async function cropDiagramFromImage(
  sourceDataUrl: string,
  box2d: number[]
): Promise<string> {
  if (!Array.isArray(box2d) || box2d.length !== 4) {
    return '';
  }
  const img = await loadImageElement(sourceDataUrl);
  const [ymin, xmin, ymax, xmax] = box2d.map((n) => Math.max(0, Math.min(1000, Number(n) || 0)));

  // Add subtle 2% margin around the diagram for visual breathing room
  const padY = 18;
  const padX = 18;
  const sy = Math.round(((Math.max(0, ymin - padY)) / 1000) * img.height);
  const sx = Math.round(((Math.max(0, xmin - padX)) / 1000) * img.width);
  const ey = Math.round(((Math.min(1000, ymax + padY)) / 1000) * img.height);
  const ex = Math.round(((Math.min(1000, xmax + padX)) / 1000) * img.width);
  const cropW = Math.max(24, ex - sx);
  const cropH = Math.max(24, ey - sy);

  const scale = Math.min(1, 640 / Math.max(cropW, cropH));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(cropW * scale));
  canvas.height = Math.max(1, Math.round(cropH * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#FDFCF9';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, sx, sy, cropW, cropH, 0, 0, canvas.width, canvas.height);

  let dataUrl = canvas.toDataURL('image/jpeg', 0.8);
  if (dataUrl.length > 130000) {
    dataUrl = canvas.toDataURL('image/jpeg', 0.62);
  }
  return dataUrl.length <= 135000 ? dataUrl : '';
}

/**
 * Escapes special XML characters for clean MusicXML export output.
 */
function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Converts a Folio ScoreData object (ABC notation + metadata) into a valid MusicXML 4.0 document
 * so scanned scores can be imported into MuseScore, Finale, Dorico, or Sibelius.
 */
export function convertScoreToMusicXml(score: ScoreData): string {
  const [beatsStr, beatTypeStr] = (score.timeSignature || '4/4').split('/');
  const beats = Number(beatsStr) || 4;
  const beatType = Number(beatTypeStr) || 4;

  const fifthsMap: Record<string, number> = {
    Cb: -7, Gb: -6, Db: -5, Ab: -4, Eb: -3, Bb: -2, F: -1,
    C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7,
    Am: 0, Em: 1, Bm: 2, 'F#m': 3, 'C#m': 4, Dm: -1, Gm: -2, Cm: -3, Fm: -4,
  };
  const fifths = fifthsMap[score.keySignature] ?? 0;

  // Extract body lines from ABC notation (skipping headers and voice markers)
  const bodyLines = score.abcNotation
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim();
      return trimmed.length > 0 && !/^[A-Za-z]:/.test(trimmed) && !trimmed.startsWith('%');
    })
    .join(' ');

  const rawMeasures = bodyLines
    .split(/\|:?|:?\|\]?/)
    .map((m) => m.trim())
    .filter(Boolean);

  const noteRegex = /([_^=]?[A-Ga-gz])([,']*)(\d*\/?\d*)/g;

  const measuresXml = (rawMeasures.length > 0 ? rawMeasures : ['C2 D2 E2 F2'])
    .map((measureStr, idx) => {
      const notes: string[] = [];
      let match: RegExpExecArray | null;
      noteRegex.lastIndex = 0;

      while ((match = noteRegex.exec(measureStr)) !== null) {
        const rawPitch = match[1];
        const octaveMod = match[2] || '';
        const durToken = match[3] || '';

        let duration = 2;
        let noteType = 'eighth';
        if (durToken === '2') {
          duration = 4;
          noteType = 'quarter';
        } else if (durToken === '4') {
          duration = 8;
          noteType = 'half';
        } else if (durToken === '6') {
          duration = 12;
          noteType = 'half';
        } else if (durToken === '8') {
          duration = 16;
          noteType = 'whole';
        } else if (durToken === '/2' || durToken === '/') {
          duration = 1;
          noteType = '16th';
        }

        if (rawPitch === 'z' || rawPitch === 'Z') {
          notes.push(
            `      <note><rest/><duration>${duration}</duration><type>${noteType}</type></note>`
          );
          continue;
        }

        let alter = 0;
        let letter = rawPitch;
        if (rawPitch.startsWith('^')) {
          alter = 1;
          letter = rawPitch.slice(1);
        } else if (rawPitch.startsWith('_')) {
          alter = -1;
          letter = rawPitch.slice(1);
        } else if (rawPitch.startsWith('=')) {
          letter = rawPitch.slice(1);
        }

        const isLower = letter === letter.toLowerCase();
        const step = letter.toUpperCase();
        let octave = isLower ? 5 : 4;
        for (const ch of octaveMod) {
          if (ch === ',') octave -= 1;
          if (ch === "'") octave += 1;
        }

        const alterXml = alter !== 0 ? `<alter>${alter}</alter>` : '';
        notes.push(
          `      <note><pitch><step>${step}</step>${alterXml}<octave>${octave}</octave></pitch><duration>${duration}</duration><type>${noteType}</type></note>`
        );
      }

      const attributesXml =
        idx === 0
          ? `      <attributes>
        <divisions>4</divisions>
        <key><fifths>${fifths}</fifths></key>
        <time><beats>${beats}</beats><beat-type>${beatType}</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction placement="above">
        <direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${score.tempo || 96}</per-minute></metronome></direction-type>
      </direction>\n`
          : '';

      return `    <measure number="${idx + 1}">\n${attributesXml}${notes.join('\n')}\n    </measure>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
  <work>
    <work-title>${escapeXml(score.title || 'Untitled Score')}</work-title>
  </work>
  <identification>
    <creator type="composer">${escapeXml(score.composer || 'Unknown')}</creator>
    <encoding><software>Folio Music Lesson Notebook</software></encoding>
  </identification>
  <part-list>
    <score-part id="P1">
      <part-name>Music</part-name>
    </score-part>
  </part-list>
  <part id="P1">
${measuresXml}
  </part>
</score-partwise>`;
}

/**
 * Triggers a browser file download for exported ABC or MusicXML files.
 */
export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
