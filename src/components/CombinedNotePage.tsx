import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckSquare,
  Columns2,
  Eraser,
  Hand,
  Highlighter,
  Keyboard,
  List,
  Loader2,
  PenTool,
  Redo2,
  RotateCcw,
  Sparkles,
  Trash2,
  Undo2,
} from 'lucide-react';
import type { ExtractedDiagram, InkPoint, InkStroke, LessonPage, PaperStyle } from '../types/folio';
import { generateSafeId } from '../lib/folioRepository';
import { cropDiagramFromImage } from '../lib/imageUtils';
import { recognizeHandwritingNotes } from '../lib/ocrClient';

interface CombinedNotePageProps {
  page: LessonPage;
  onChange: (updated: Partial<LessonPage>) => void;
}

type InputLayoutMode = 'split' | 'type' | 'pencil';

const MUSICAL_SYMBOLS = ['♯', '♭', '♮', '𝄞', '𝄢', '♩', '♪', '♫', '𝄐'];

const PAPER_STYLES: { id: PaperStyle; label: string }[] = [
  { id: 'blank', label: 'Plain' },
  { id: 'lined', label: 'Ruled' },
  { id: 'grid', label: 'Dot Grid' },
  { id: 'staff', label: 'Staff' },
];

const INK_COLORS = [
  { label: 'Folio Navy', hex: '#101E38' },
  { label: 'Charcoal', hex: '#1E242B' },
  { label: 'Crimson Markup', hex: '#9E2A2B' },
  { label: 'Forest Ink', hex: '#1B4D3E' },
  { label: 'Gold Highlight', hex: '#D99B26' },
];

const CANVAS_LOGICAL_WIDTH = 1200;
const CANVAS_LOGICAL_HEIGHT = 820;

/**
 * Maps a PaperStyle token to its matching editorial CSS background ruling class.
 */
function getPaperClass(style: PaperStyle): string {
  switch (style) {
    case 'lined':
      return 'paper-ruled-lined';
    case 'grid':
      return 'paper-ruled-grid';
    case 'staff':
      return 'paper-ruled-staff';
    default:
      return '';
  }
}

/**
 * Draws a single smooth pressure-sensitive vector stroke onto a 2D canvas context.
 */
function renderStrokeOnContext(ctx: CanvasRenderingContext2D, stroke: InkStroke): void {
  if (!stroke.points || stroke.points.length === 0) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = stroke.color;
  ctx.globalAlpha = stroke.tool === 'highlighter' ? 0.34 : 1;

  if (stroke.points.length === 1) {
    const pt = stroke.points[0];
    ctx.fillStyle = stroke.color;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, Math.max(1, (stroke.width * (0.65 + pt.p * 0.7)) / 2), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  for (let i = 1; i < stroke.points.length; i += 1) {
    const prev = stroke.points[i - 1];
    const curr = stroke.points[i];
    const pressureFactor = stroke.tool === 'highlighter' ? 1 : 0.6 + curr.p * 0.8;
    ctx.lineWidth = Math.max(0.8, stroke.width * pressureFactor);
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    const midX = (prev.x + curr.x) / 2;
    const midY = (prev.y + curr.y) / 2;
    ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
    ctx.lineTo(curr.x, curr.y);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Unified music lesson note page combining typed notes (with musical symbols & checklists)
 * and an Apple Pencil / touch handwriting canvas on the same sheet, with instant Split / Type / Pencil
 * layouts and one-tap handwriting interpretation directly into the page's typed notes.
 */
export const CombinedNotePage: React.FC<CombinedNotePageProps> = ({ page, onChange }) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeStrokeRef = useRef<InkStroke | null>(null);
  const isDrawingRef = useRef(false);

  const [layoutMode, setLayoutMode] = useState<InputLayoutMode>(() => {
    if (page.pageType === 'pencil' && page.inkStrokes.length > 0 && !page.textContent.trim()) {
      return 'pencil';
    }
    return 'split';
  });
  const [tool, setTool] = useState<'pen' | 'highlighter' | 'eraser'>('pen');
  const [color, setColor] = useState<string>('#101E38');
  const [strokeWidth, setStrokeWidth] = useState<number>(3);
  const [pencilOnly, setPencilOnly] = useState<boolean>(false);
  const [redoStack, setRedoStack] = useState<InkStroke[]>([]);
  const [isInterpreting, setIsInterpreting] = useState<boolean>(false);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [interpretNotice, setInterpretNotice] = useState<string | null>(null);

  /**
   * Redraws all committed strokes and any active in-progress stroke onto the visible canvas.
   */
  const redrawCanvas = useCallback(
    (strokesToDraw: InkStroke[], inProgress: InkStroke | null = null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const stroke of strokesToDraw) {
        renderStrokeOnContext(ctx, stroke);
      }
      if (inProgress) {
        renderStrokeOnContext(ctx, inProgress);
      }
    },
    []
  );

  useEffect(() => {
    if (layoutMode !== 'type') {
      redrawCanvas(page.inkStrokes);
    }
  }, [page.inkStrokes, layoutMode, redrawCanvas]);

  /**
   * Inserts a musical symbol or formatting snippet at the active text cursor position.
   */
  const insertSnippet = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) {
      onChange({ textContent: `${page.textContent}${snippet}` });
      return;
    }
    const start = el.selectionStart ?? page.textContent.length;
    const end = el.selectionEnd ?? page.textContent.length;
    const nextValue =
      page.textContent.slice(0, start) + snippet + page.textContent.slice(end);
    onChange({ textContent: nextValue });

    window.requestAnimationFrame(() => {
      el.focus();
      const cursor = start + snippet.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  /**
   * Maps a PointerEvent client coordinate into the fixed logical canvas coordinate space.
   */
  const getLogicalPoint = (e: React.PointerEvent<HTMLCanvasElement>): InkPoint => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * CANVAS_LOGICAL_WIDTH;
    const y = ((e.clientY - rect.top) / rect.height) * CANVAS_LOGICAL_HEIGHT;
    const pressure = e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.55;
    return { x, y, p: pressure };
  };

  /**
   * Removes any ink strokes whose points intersect within the eraser radius of the pointer.
   */
  const eraseNearPoint = (pt: InkPoint) => {
    const eraserRadius = 22;
    const filtered = page.inkStrokes.filter(
      (stroke) =>
        !stroke.points.some((p) => {
          const dx = p.x - pt.x;
          const dy = p.y - pt.y;
          return dx * dx + dy * dy <= eraserRadius * eraserRadius;
        })
    );
    if (filtered.length !== page.inkStrokes.length) {
      onChange({ inkStrokes: filtered });
    }
  };

  /**
   * Begins a new Apple Pencil / touch ink stroke or erase gesture on pointer down.
   */
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pencilOnly && e.pointerType !== 'pen') {
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getLogicalPoint(e);

    if (tool === 'eraser') {
      isDrawingRef.current = true;
      eraseNearPoint(pt);
      return;
    }

    isDrawingRef.current = true;
    const newStroke: InkStroke = {
      id: generateSafeId('stk'),
      color: tool === 'highlighter' ? '#EAB308' : color,
      width: tool === 'highlighter' ? 22 : strokeWidth,
      tool,
      points: [pt],
    };
    activeStrokeRef.current = newStroke;
    redrawCanvas(page.inkStrokes, newStroke);
  };

  /**
   * Appends incoming pointer move samples smoothly to the active ink stroke.
   */
  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    if (pencilOnly && e.pointerType !== 'pen') return;

    const pt = getLogicalPoint(e);
    if (tool === 'eraser') {
      eraseNearPoint(pt);
      return;
    }

    const active = activeStrokeRef.current;
    if (!active) return;

    const last = active.points[active.points.length - 1];
    const distSq = (pt.x - last.x) ** 2 + (pt.y - last.y) ** 2;
    if (distSq < 2.2) return;

    active.points.push(pt);
    redrawCanvas(page.inkStrokes, active);
  };

  /**
   * Commits the completed ink stroke into page state when the stylus or finger lifts.
   */
  const handlePointerUp = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;

    if (activeStrokeRef.current && activeStrokeRef.current.points.length > 0) {
      const committed = [...page.inkStrokes, activeStrokeRef.current];
      activeStrokeRef.current = null;
      setRedoStack([]);
      onChange({ inkStrokes: committed });
    }
  };

  /**
   * Undoes the most recent ink stroke on the canvas.
   */
  const handleUndo = () => {
    if (page.inkStrokes.length === 0) return;
    const last = page.inkStrokes[page.inkStrokes.length - 1];
    setRedoStack((prev) => [...prev, last]);
    onChange({ inkStrokes: page.inkStrokes.slice(0, -1) });
  };

  /**
   * Restores the most recently undone ink stroke onto the canvas.
   */
  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const restored = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    onChange({ inkStrokes: [...page.inkStrokes, restored] });
  };

  /**
   * Clears all ink strokes from the Apple Pencil canvas without affecting typed notes.
   */
  const handleClearCanvas = () => {
    if (page.inkStrokes.length === 0) return;
    setRedoStack([]);
    onChange({ inkStrokes: [] });
  };

  /**
   * Exports Apple Pencil vector ink to a clean white PNG, runs server-side Gemini handwriting OCR,
   * merges the transcribed text into this same page's typed notes, and preserves any drawn diagrams.
   */
  const handleInterpretToText = async () => {
    if (page.inkStrokes.length === 0) {
      setOcrError('Write a note with Apple Pencil or touch before interpreting to text.');
      return;
    }

    setIsInterpreting(true);
    setOcrError(null);
    setInterpretNotice(null);
    try {
      const offscreen = document.createElement('canvas');
      offscreen.width = CANVAS_LOGICAL_WIDTH;
      offscreen.height = CANVAS_LOGICAL_HEIGHT;
      const ctx = offscreen.getContext('2d');
      if (!ctx) throw new Error('Canvas export unavailable.');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, offscreen.width, offscreen.height);
      for (const stroke of page.inkStrokes) {
        renderStrokeOnContext(ctx, stroke);
      }

      const imageDataUrl = offscreen.toDataURL('image/png');
      const result = await recognizeHandwritingNotes(imageDataUrl, 'pencil');

      const croppedDiagrams: ExtractedDiagram[] = [];
      for (const item of result.diagrams ?? []) {
        const cropUrl = await cropDiagramFromImage(imageDataUrl, item.box_2d);
        if (cropUrl) {
          croppedDiagrams.push({
            id: generateSafeId('dgm'),
            label: item.label || 'Hand-drawn Diagram',
            description: item.description || '',
            imageDataUrl: cropUrl,
            bbox: [
              item.box_2d?.[0] ?? 0,
              item.box_2d?.[1] ?? 0,
              item.box_2d?.[2] ?? 1000,
              item.box_2d?.[3] ?? 1000,
            ],
          });
        }
      }

      const transcribed = (result.transcribedText || '').replace(/^\n+|\n+$/g, '');
      const existingText = page.textContent.replace(/^\n+|\n+$/g, '');
      let nextText = page.textContent;
      if (transcribed.trim()) {
        if (!existingText.trim()) {
          nextText = transcribed;
        } else if (!existingText.includes(transcribed)) {
          nextText = `${existingText}\n\n${transcribed}`;
        }
      }

      const updatedFields: Partial<LessonPage> = {
        textContent: nextText,
        diagrams:
          croppedDiagrams.length > 0
            ? [...page.diagrams, ...croppedDiagrams].slice(0, 12)
            : page.diagrams,
      };
      if (
        result.suggestedTitle &&
        (page.title.startsWith('Notes — Page') ||
          page.title === 'Lesson Notes' ||
          page.title.startsWith('Apple Pencil Sheet'))
      ) {
        updatedFields.title = result.suggestedTitle;
      }

      onChange(updatedFields);
      if (layoutMode === 'pencil') {
        setLayoutMode('split');
      }
      setInterpretNotice(
        existingText && transcribed
          ? 'Appended interpreted handwriting to your typed notes.'
          : 'Handwriting interpreted into editable notes.'
      );
    } catch (err: unknown) {
      setOcrError(err instanceof Error ? err.message : 'Handwriting interpretation failed.');
    } finally {
      setIsInterpreting(false);
    }
  };

  /**
   * Updates the editable label on one of the page's preserved hand-drawn diagrams.
   */
  const handleRenameDiagram = (diagramId: string, nextLabel: string) => {
    onChange({
      diagrams: page.diagrams.map((d) =>
        d.id === diagramId ? { ...d, label: nextLabel } : d
      ),
    });
  };

  const paperClass = getPaperClass(page.paperStyle);
  const wordCount = page.textContent.trim()
    ? page.textContent.trim().split(/\s+/).length
    : 0;
  const showTyped = layoutMode === 'split' || layoutMode === 'type';
  const showPencil = layoutMode === 'split' || layoutMode === 'pencil';

  return (
    <div className="space-y-4">
      {/* Unified Input Mode & Shared Paper Style Header Bar */}
      <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 rounded-xl bg-[#ECE9E0]">
          {(
            [
              { id: 'split', label: 'Type + Pencil', icon: Columns2 },
              { id: 'type', label: 'Type Only', icon: Keyboard },
              { id: 'pencil', label: 'Pencil Only', icon: PenTool },
            ] as const
          ).map((mode) => {
            const Icon = mode.icon;
            return (
              <button
                key={mode.id}
                type="button"
                onClick={() => setLayoutMode(mode.id)}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  layoutMode === mode.id
                    ? 'bg-[#FDFCF9] text-[#101E38] shadow-xs'
                    : 'text-[#4E5B73] hover:text-[#101E38]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{mode.label}</span>
              </button>
            );
          })}
        </div>

        {/* Shared Paper Ruling Switcher */}
        <div className="inline-flex items-center p-0.5 rounded-xl bg-[#ECE9E0]">
          {PAPER_STYLES.map((style) => (
            <button
              key={style.id}
              type="button"
              onClick={() => onChange({ paperStyle: style.id })}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                page.paperStyle === style.id
                  ? 'bg-[#FDFCF9] text-[#101E38] shadow-xs'
                  : 'text-[#4E5B73] hover:text-[#101E38]'
              }`}
            >
              {style.label}
            </button>
          ))}
        </div>
      </div>

      {ocrError && (
        <div
          role="alert"
          className="px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
        >
          {ocrError}
        </div>
      )}

      {interpretNotice && (
        <div className="px-4 py-2.5 rounded-xl bg-[#ECE9E0] border border-[#DED9CE] text-xs font-medium text-[#101E38] flex items-center justify-between gap-3">
          <span>{interpretNotice}</span>
          <button
            type="button"
            onClick={() => setInterpretNotice(null)}
            className="text-[#4E5B73] hover:text-[#101E38] underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Combined Dual-Input Workspace */}
      <div
        className={`grid gap-5 items-start ${
          layoutMode === 'split' ? 'grid-cols-1 lg:grid-cols-12' : 'grid-cols-1'
        }`}
      >
        {/* Typed Notes Surface */}
        {showTyped && (
          <div className={`${layoutMode === 'split' ? 'lg:col-span-5' : ''} space-y-3`}>
            {/* Musical Symbols & Formatting Strip */}
            <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl px-3 py-2 flex flex-wrap items-center gap-1">
              {MUSICAL_SYMBOLS.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => insertSnippet(sym)}
                  title={`Insert ${sym}`}
                  className="min-h-[38px] min-w-[34px] px-1.5 rounded-lg text-base font-serif text-[#101E38] hover:bg-[#ECE9E0] transition-colors cursor-pointer"
                >
                  {sym}
                </button>
              ))}
              <span className="w-px h-5 bg-[#DED9CE] mx-1" aria-hidden="true" />
              <button
                type="button"
                onClick={() => insertSnippet('\n• ')}
                title="Insert bullet point"
                className="min-h-[38px] px-2.5 rounded-lg inline-flex items-center gap-1 text-xs font-medium text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0] transition-colors cursor-pointer"
              >
                <List className="w-3.5 h-3.5" />
                <span>Bullet</span>
              </button>
              <button
                type="button"
                onClick={() => insertSnippet('\n☐ ')}
                title="Insert practice checklist item"
                className="min-h-[38px] px-2.5 rounded-lg inline-flex items-center gap-1 text-xs font-medium text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0] transition-colors cursor-pointer"
              >
                <CheckSquare className="w-3.5 h-3.5" />
                <span>Goal</span>
              </button>
            </div>

            <div
              className={`bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl overflow-hidden shadow-xs ${paperClass}`}
            >
              <textarea
                ref={textareaRef}
                value={page.textContent}
                onChange={(e) => onChange({ textContent: e.target.value })}
                placeholder="Type lesson notes, fingerings, chord symbols, or tap 'Interpret to Text' from your Apple Pencil sketch…"
                rows={layoutMode === 'split' ? 15 : 16}
                className="w-full min-h-[420px] p-5 sm:p-7 bg-transparent text-base leading-[32px] text-[#101E38] placeholder:text-[#4E5B73]/60 focus:outline-none resize-y"
              />
              <div className="px-5 py-2.5 border-t border-[#ECE9E0] bg-[#FDFCF9]/90 flex items-center justify-between text-xs text-[#4E5B73]">
                <span className="tabular-nums">
                  {wordCount} {wordCount === 1 ? 'word' : 'words'}
                </span>
                <span>Typed notes</span>
              </div>
            </div>
          </div>
        )}

        {/* Apple Pencil / Handwriting Surface */}
        {showPencil && (
          <div className={`${layoutMode === 'split' ? 'lg:col-span-7' : ''} space-y-3`}>
            {/* Apple Pencil Drawing Toolbar */}
            <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => setTool('pen')}
                  className={`min-h-[40px] px-3 rounded-xl inline-flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    tool === 'pen'
                      ? 'bg-[#101E38] text-[#F7F6F2]'
                      : 'text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0]'
                  }`}
                >
                  <PenTool className="w-3.5 h-3.5" />
                  <span>Pen</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTool('highlighter')}
                  className={`min-h-[40px] px-3 rounded-xl inline-flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    tool === 'highlighter'
                      ? 'bg-[#101E38] text-[#F7F6F2]'
                      : 'text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0]'
                  }`}
                >
                  <Highlighter className="w-3.5 h-3.5" />
                  <span>Highlight</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTool('eraser')}
                  className={`min-h-[40px] px-3 rounded-xl inline-flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    tool === 'eraser'
                      ? 'bg-[#101E38] text-[#F7F6F2]'
                      : 'text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0]'
                  }`}
                >
                  <Eraser className="w-3.5 h-3.5" />
                  <span>Eraser</span>
                </button>

                <span className="w-px h-5 bg-[#DED9CE] mx-1" aria-hidden="true" />

                <div className="flex items-center gap-1 px-0.5">
                  {INK_COLORS.map((swatch) => (
                    <button
                      key={swatch.hex}
                      type="button"
                      aria-label={swatch.label}
                      title={swatch.label}
                      onClick={() => {
                        setColor(swatch.hex);
                        if (tool === 'eraser') setTool('pen');
                      }}
                      className={`w-7 h-7 rounded-full transition-transform cursor-pointer ${
                        color === swatch.hex && tool === 'pen'
                          ? 'ring-2 ring-offset-2 ring-[#101E38] scale-105'
                          : 'hover:scale-105'
                      }`}
                      style={{ backgroundColor: swatch.hex }}
                    />
                  ))}
                </div>

                <span className="w-px h-5 bg-[#DED9CE] mx-1" aria-hidden="true" />

                <div className="inline-flex items-center gap-0.5 bg-[#ECE9E0] p-0.5 rounded-xl">
                  {[
                    { label: 'Fine', size: 2 },
                    { label: 'Med', size: 3.5 },
                    { label: 'Bold', size: 6 },
                  ].map((w) => (
                    <button
                      key={w.label}
                      type="button"
                      onClick={() => setStrokeWidth(w.size)}
                      className={`min-h-[32px] px-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        strokeWidth === w.size
                          ? 'bg-[#FDFCF9] text-[#101E38] shadow-xs'
                          : 'text-[#4E5B73] hover:text-[#101E38]'
                      }`}
                    >
                      {w.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPencilOnly((v) => !v)}
                  title="Ignore palm touches so only Apple Pencil writes"
                  className={`min-h-[40px] px-2.5 rounded-xl inline-flex items-center gap-1.5 text-xs font-medium border transition-colors cursor-pointer ${
                    pencilOnly
                      ? 'border-[#101E38] bg-[#101E38] text-[#F7F6F2]'
                      : 'border-[#DED9CE] bg-[#F7F6F2] text-[#4E5B73] hover:text-[#101E38]'
                  }`}
                >
                  <Hand className="w-3.5 h-3.5" />
                  <span>{pencilOnly ? 'Pencil Only' : 'Palm Reject'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={page.inkStrokes.length === 0}
                  aria-label="Undo ink stroke"
                  className="min-h-[40px] min-w-[38px] flex items-center justify-center rounded-xl border border-[#DED9CE] text-[#101E38] hover:bg-[#ECE9E0] disabled:opacity-40 cursor-pointer"
                >
                  <Undo2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={redoStack.length === 0}
                  aria-label="Redo ink stroke"
                  className="min-h-[40px] min-w-[38px] flex items-center justify-center rounded-xl border border-[#DED9CE] text-[#101E38] hover:bg-[#ECE9E0] disabled:opacity-40 cursor-pointer"
                >
                  <Redo2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleClearCanvas}
                  disabled={page.inkStrokes.length === 0}
                  aria-label="Clear ink canvas"
                  className="min-h-[40px] min-w-[38px] flex items-center justify-center rounded-xl border border-[#DED9CE] text-[#4E5B73] hover:text-red-700 hover:bg-red-50 disabled:opacity-40 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  disabled={isInterpreting || page.inkStrokes.length === 0}
                  onClick={() => void handleInterpretToText()}
                  className="min-h-[40px] px-3.5 rounded-xl bg-[#101E38] text-[#F7F6F2] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#1A2D52] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isInterpreting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-[#E3C086]" />
                  )}
                  <span>{isInterpreting ? 'Interpreting…' : 'Interpret to Text'}</span>
                </button>
              </div>
            </div>

            <div
              className={`relative bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl overflow-hidden shadow-xs ${paperClass}`}
            >
              <canvas
                ref={canvasRef}
                width={CANVAS_LOGICAL_WIDTH}
                height={CANVAS_LOGICAL_HEIGHT}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className="w-full h-auto aspect-[1200/820] touch-none cursor-crosshair block"
              />
              {page.inkStrokes.length === 0 && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center">
                  <div className="space-y-1">
                    <p className="font-serif text-lg sm:text-xl text-[#101E38]/55">
                      Write or sketch with Apple Pencil
                    </p>
                    <p className="text-xs text-[#4E5B73]/70">
                      Combine handwriting right alongside your typed notes, or tap &ldquo;Interpret to
                      Text&rdquo; anytime
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Preserved Hand-Drawn Diagrams Extracted from Ink */}
      {page.diagrams.length > 0 && (
        <section className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-serif text-base font-semibold text-[#101E38]">
                Preserved Hand-Drawn Diagrams ({page.diagrams.length})
              </h3>
              <p className="text-xs text-[#4E5B73]">
                Extracted automatically when interpreting your Apple Pencil sketches
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {page.diagrams.map((diagram) => (
              <div
                key={diagram.id}
                className="border border-[#DED9CE] rounded-xl bg-[#F7F6F2] p-3 space-y-2"
              >
                {diagram.imageDataUrl && (
                  <img
                    src={diagram.imageDataUrl}
                    alt={diagram.label}
                    referrerPolicy="no-referrer"
                    className="w-full h-36 object-contain bg-white rounded-lg border border-[#ECE9E0]"
                  />
                )}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <input
                      type="text"
                      value={diagram.label}
                      maxLength={140}
                      onChange={(e) => handleRenameDiagram(diagram.id, e.target.value)}
                      className="w-full bg-transparent text-xs font-semibold text-[#101E38] border-b border-transparent focus:border-[#101E38] focus:outline-none"
                    />
                    {diagram.description && (
                      <p className="text-xs text-[#4E5B73] line-clamp-2">
                        {diagram.description}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove diagram ${diagram.label}`}
                    onClick={() =>
                      onChange({
                        diagrams: page.diagrams.filter((d) => d.id !== diagram.id),
                      })
                    }
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#4E5B73] hover:text-red-700 hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
