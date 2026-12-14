import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Crop,
  Eye,
  Loader2,
  Maximize2,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { NormalizedCropRect } from '../lib/imageUtils';
import {
  formatAndCropSheetMusicImage,
  renderFormattedSheetPreview,
  type SheetFormatOptions,
  type SheetFormatPreset,
} from '../lib/sheetMusicFormatter';

interface SheetMusicFormatModalProps {
  imageSrc: string;
  initialPreset?: SheetFormatPreset;
  onCancel: () => void;
  onConfirm: (formattedDataUrl: string) => void;
}

type DragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w';

interface DragSession {
  mode: DragMode;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startCrop: NormalizedCropRect;
  stageWidth: number;
  stageHeight: number;
}

const MIN_CROP_FRACTION = 0.08;
const DEFAULT_CROP_RECT: NormalizedCropRect = {
  x: 0.03,
  y: 0.03,
  width: 0.94,
  height: 0.94,
};
const FULL_PAGE_CROP_RECT: NormalizedCropRect = {
  x: 0,
  y: 0,
  width: 1,
  height: 1,
};

const FORMAT_PRESETS: { id: SheetFormatPreset; label: string; hint: string }[] = [
  { id: 'clean', label: 'Clean Sheet', hint: 'Crisp black ink on white paper' },
  { id: 'high_contrast', label: 'High Contrast', hint: 'Extra ink boost for dim photos' },
  { id: 'color', label: 'Keep Color', hint: 'Clean paper, keep red/blue marks' },
  { id: 'original', label: 'Original', hint: 'No tonal filter' },
];

/**
 * Clamps a numeric value inclusively between min and max bounds.
 */
function clampValue(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Computes an updated normalized crop rectangle given a drag handle mode and normalized pointer deltas.
 */
function computeUpdatedCropRect(
  start: NormalizedCropRect,
  mode: DragMode,
  dx: number,
  dy: number
): NormalizedCropRect {
  if (mode === 'move') {
    return {
      x: clampValue(start.x + dx, 0, 1 - start.width),
      y: clampValue(start.y + dy, 0, 1 - start.height),
      width: start.width,
      height: start.height,
    };
  }

  let left = start.x;
  let top = start.y;
  let right = start.x + start.width;
  let bottom = start.y + start.height;

  if (mode.includes('w')) {
    left = clampValue(start.x + dx, 0, right - MIN_CROP_FRACTION);
  }
  if (mode.includes('e')) {
    right = clampValue(start.x + start.width + dx, left + MIN_CROP_FRACTION, 1);
  }
  if (mode.includes('n')) {
    top = clampValue(start.y + dy, 0, bottom - MIN_CROP_FRACTION);
  }
  if (mode.includes('s')) {
    bottom = clampValue(start.y + start.height + dy, top + MIN_CROP_FRACTION, 1);
  }

  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  };
}

/**
 * Full-screen touch-friendly sheet music photo formatter modal.
 * Lets musicians crop margins, rotate 90°, fine-straighten crooked shots, remove uneven lighting
 * and shadows, and boost staff/note contrast for crisp reading on an iPad music stand.
 */
export const SheetMusicFormatModal: React.FC<SheetMusicFormatModalProps> = ({
  imageSrc,
  initialPreset = 'clean',
  onCancel,
  onConfirm,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragSession | null>(null);

  const [crop, setCrop] = useState<NormalizedCropRect>(DEFAULT_CROP_RECT);
  const [rotationDeg, setRotationDeg] = useState(0);
  const [options, setOptions] = useState<SheetFormatOptions>({
    preset: initialPreset,
    straightenDeg: 0,
    brightness: 0,
    contrast: 0,
  });
  const [compareRaw, setCompareRaw] = useState(false);
  const [showSliders, setShowSliders] = useState(true);
  const [previewSrc, setPreviewSrc] = useState(imageSrc);
  const [isUpdatingPreview, setIsUpdatingPreview] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [formatError, setFormatError] = useState<string | null>(null);

  // Render live formatted preview whenever rotation, straighten, preset, or tone sliders change
  useEffect(() => {
    let cancelled = false;
    setIsUpdatingPreview(true);

    const timer = window.setTimeout(() => {
      void renderFormattedSheetPreview(imageSrc, rotationDeg, options, compareRaw)
        .then((url) => {
          if (!cancelled) {
            setPreviewSrc(url);
            setIsUpdatingPreview(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setPreviewSrc(imageSrc);
            setIsUpdatingPreview(false);
          }
        });
    }, 60);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [imageSrc, rotationDeg, options, compareRaw]);

  // Allow Escape key to dismiss modal cleanly when idle
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isApplying) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isApplying, onCancel]);

  /**
   * Begins a pointer drag operation for moving or resizing the crop selection rectangle.
   */
  const startDrag = (mode: DragMode, e: React.PointerEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const stage = stageRef.current;
    if (!stage) return;

    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      mode,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCrop: crop,
      stageWidth: rect.width,
      stageHeight: rect.height,
    };
  };

  /**
   * Updates the crop rectangle live as the pointer moves across the image stage.
   */
  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const session = dragRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    e.preventDefault();

    const dx = (e.clientX - session.startClientX) / session.stageWidth;
    const dy = (e.clientY - session.startClientY) / session.stageHeight;
    setCrop(computeUpdatedCropRect(session.startCrop, session.mode, dx, dy));
  };

  /**
   * Completes the active pointer drag gesture cleanly.
   */
  const endDrag = (e: React.PointerEvent<HTMLElement>) => {
    const session = dragRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
  };

  /**
   * Rotates the sheet photo 90° clockwise and resets the crop box to fit the new orientation.
   */
  const handleRotate = () => {
    setRotationDeg((prev) => (prev + 90) % 360);
    setCrop(DEFAULT_CROP_RECT);
  };

  /**
   * Resets straighten, tone sliders, and preset back to defaults.
   */
  const handleResetAdjustments = () => {
    setRotationDeg(0);
    setCrop(DEFAULT_CROP_RECT);
    setCompareRaw(false);
    setOptions({
      preset: initialPreset,
      straightenDeg: 0,
      brightness: 0,
      contrast: 0,
    });
  };

  /**
   * Applies full-resolution formatting & cropping and passes the crisp JPEG back to the page.
   */
  const handleConfirmFormat = async () => {
    setIsApplying(true);
    setFormatError(null);
    try {
      const formattedDataUrl = await formatAndCropSheetMusicImage(
        imageSrc,
        crop,
        rotationDeg,
        options
      );
      onConfirm(formattedDataUrl);
    } catch (err: unknown) {
      setFormatError(err instanceof Error ? err.message : 'Unable to format sheet music photo.');
      setIsApplying(false);
    }
  };

  const areaPercent = Math.max(1, Math.round(crop.width * crop.height * 100));
  const activePresetInfo = FORMAT_PRESETS.find((p) => p.id === options.preset);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Format sheet music photo for reading"
      className="fixed inset-0 z-50 bg-[#101E38]/88 backdrop-blur-xs flex flex-col"
    >
      {/* Top Header Bar */}
      <div className="bg-[#FDFCF9] border-b border-[#DED9CE] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#ECE9E0] text-[#9B6B2F] flex items-center justify-center shrink-0">
            <Crop className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="font-serif text-base sm:text-lg font-semibold text-[#101E38] truncate">
              Format Sheet Music Photo
            </h2>
            <p className="text-xs text-[#4E5B73] truncate">
              Crop margins, straighten staves, and enhance contrast for easy reading
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            disabled={isApplying}
            onClick={handleRotate}
            className="min-h-[40px] px-3 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-xs font-medium text-[#101E38] hover:bg-[#ECE9E0] inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span>Rotate 90°</span>
          </button>
          <button
            type="button"
            disabled={isApplying}
            onClick={() => setCrop(FULL_PAGE_CROP_RECT)}
            className="min-h-[40px] px-3 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-xs font-medium text-[#101E38] hover:bg-[#ECE9E0] inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>Full Page</span>
          </button>
          <button
            type="button"
            disabled={isApplying}
            onClick={() => setCompareRaw((v) => !v)}
            className={`min-h-[40px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer ${
              compareRaw
                ? 'border-[#9B6B2F] bg-[#9B6B2F] text-white'
                : 'border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] hover:bg-[#ECE9E0]'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>{compareRaw ? 'Viewing Raw' : 'Compare Raw'}</span>
          </button>
          <button
            type="button"
            disabled={isApplying}
            onClick={onCancel}
            aria-label="Cancel formatting"
            className="min-h-[40px] min-w-[40px] rounded-xl text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0] flex items-center justify-center disabled:opacity-50 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Interactive Crop & Live Formatted Preview Stage */}
      <div className="flex-1 min-h-0 overflow-hidden flex items-center justify-center p-4 sm:p-6 select-none relative">
        <div
          ref={stageRef}
          className="relative inline-block max-w-full max-h-full touch-none shadow-2xl rounded-lg overflow-visible"
        >
          <img
            src={previewSrc}
            alt="Sheet music preview ready to format"
            draggable={false}
            className="block max-w-[92vw] max-h-[54vh] sm:max-h-[58vh] w-auto h-auto rounded-lg pointer-events-none select-none bg-white"
          />

          {/* Subtle processing indicator badge */}
          {isUpdatingPreview && (
            <div className="absolute top-2.5 right-2.5 z-20 px-2.5 py-1 rounded-full bg-[#101E38]/80 text-[#F7F6F2] text-[11px] font-medium inline-flex items-center gap-1.5 pointer-events-none">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>Updating…</span>
            </div>
          )}

          {/* Dimmed Outside Regions (4-Panel Mask) */}
          <div
            aria-hidden="true"
            className="absolute inset-0 pointer-events-none rounded-lg overflow-hidden"
          >
            <div
              className="absolute left-0 right-0 top-0 bg-[#101E38]/60"
              style={{ height: `${crop.y * 100}%` }}
            />
            <div
              className="absolute left-0 right-0 bottom-0 bg-[#101E38]/60"
              style={{ height: `${(1 - crop.y - crop.height) * 100}%` }}
            />
            <div
              className="absolute left-0 bg-[#101E38]/60"
              style={{
                top: `${crop.y * 100}%`,
                height: `${crop.height * 100}%`,
                width: `${crop.x * 100}%`,
              }}
            />
            <div
              className="absolute right-0 bg-[#101E38]/60"
              style={{
                top: `${crop.y * 100}%`,
                height: `${crop.height * 100}%`,
                width: `${(1 - crop.x - crop.width) * 100}%`,
              }}
            />
          </div>

          {/* Interactive Crop Selection Box */}
          <div
            onPointerDown={(e) => startDrag('move', e)}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            style={{
              left: `${crop.x * 100}%`,
              top: `${crop.y * 100}%`,
              width: `${crop.width * 100}%`,
              height: `${crop.height * 100}%`,
            }}
            className="absolute border-2 border-[#9B6B2F] shadow-[0_0_0_1px_rgba(255,255,255,0.75)] cursor-move touch-none"
          >
            {/* Horizontal Staff-Alignment Level Guides */}
            <div aria-hidden="true" className="absolute inset-0 pointer-events-none">
              <div className="absolute top-1/4 left-0 right-0 h-px bg-[#9B6B2F]/35" />
              <div className="absolute top-1/2 left-0 right-0 h-px bg-[#9B6B2F]/45" />
              <div className="absolute top-3/4 left-0 right-0 h-px bg-[#9B6B2F]/35" />
              <div className="absolute left-1/3 top-0 bottom-0 w-px bg-[#9B6B2F]/25" />
              <div className="absolute left-2/3 top-0 bottom-0 w-px bg-[#9B6B2F]/25" />
            </div>

            {/* Edge Drag Handles */}
            <div
              role="slider"
              aria-label="Adjust top crop edge"
              onPointerDown={(e) => startDrag('n', e)}
              onPointerMove={handlePointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="absolute -top-3.5 left-5 right-5 h-7 flex items-center justify-center cursor-ns-resize touch-none"
            >
              <span className="w-10 h-1.5 rounded-full bg-[#FDFCF9] shadow-sm border border-[#101E38]/40" />
            </div>
            <div
              role="slider"
              aria-label="Adjust bottom crop edge"
              onPointerDown={(e) => startDrag('s', e)}
              onPointerMove={handlePointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="absolute -bottom-3.5 left-5 right-5 h-7 flex items-center justify-center cursor-ns-resize touch-none"
            >
              <span className="w-10 h-1.5 rounded-full bg-[#FDFCF9] shadow-sm border border-[#101E38]/40" />
            </div>
            <div
              role="slider"
              aria-label="Adjust left crop edge"
              onPointerDown={(e) => startDrag('w', e)}
              onPointerMove={handlePointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="absolute -left-3.5 top-5 bottom-5 w-7 flex items-center justify-center cursor-ew-resize touch-none"
            >
              <span className="h-10 w-1.5 rounded-full bg-[#FDFCF9] shadow-sm border border-[#101E38]/40" />
            </div>
            <div
              role="slider"
              aria-label="Adjust right crop edge"
              onPointerDown={(e) => startDrag('e', e)}
              onPointerMove={handlePointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="absolute -right-3.5 top-5 bottom-5 w-7 flex items-center justify-center cursor-ew-resize touch-none"
            >
              <span className="h-10 w-1.5 rounded-full bg-[#FDFCF9] shadow-sm border border-[#101E38]/40" />
            </div>

            {/* Corner Drag Handles (44px Touch Hit Zones) */}
            <div
              role="slider"
              aria-label="Adjust top-left corner"
              onPointerDown={(e) => startDrag('nw', e)}
              onPointerMove={handlePointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="absolute -top-5 -left-5 w-11 h-11 flex items-center justify-center cursor-nwse-resize touch-none"
            >
              <span className="w-5 h-5 border-t-4 border-l-4 border-[#E3C086] rounded-tl-sm shadow-sm translate-x-1.5 translate-y-1.5" />
            </div>
            <div
              role="slider"
              aria-label="Adjust top-right corner"
              onPointerDown={(e) => startDrag('ne', e)}
              onPointerMove={handlePointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="absolute -top-5 -right-5 w-11 h-11 flex items-center justify-center cursor-nesw-resize touch-none"
            >
              <span className="w-5 h-5 border-t-4 border-r-4 border-[#E3C086] rounded-tr-sm shadow-sm -translate-x-1.5 translate-y-1.5" />
            </div>
            <div
              role="slider"
              aria-label="Adjust bottom-left corner"
              onPointerDown={(e) => startDrag('sw', e)}
              onPointerMove={handlePointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="absolute -bottom-5 -left-5 w-11 h-11 flex items-center justify-center cursor-nesw-resize touch-none"
            >
              <span className="w-5 h-5 border-b-4 border-l-4 border-[#E3C086] rounded-bl-sm shadow-sm translate-x-1.5 -translate-y-1.5" />
            </div>
            <div
              role="slider"
              aria-label="Adjust bottom-right corner"
              onPointerDown={(e) => startDrag('se', e)}
              onPointerMove={handlePointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="absolute -bottom-5 -right-5 w-11 h-11 flex items-center justify-center cursor-nwse-resize touch-none"
            >
              <span className="w-5 h-5 border-b-4 border-r-4 border-[#E3C086] rounded-br-sm shadow-sm -translate-x-1.5 -translate-y-1.5" />
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Readability Controls & Action Deck */}
      <div className="bg-[#FDFCF9] border-t border-[#DED9CE] px-4 sm:px-6 py-3.5 pb-safe space-y-3">
        {/* Preset Selector + Toggle Sliders */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {FORMAT_PRESETS.map((preset) => {
              const active = options.preset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={isApplying}
                  onClick={() => {
                    setCompareRaw(false);
                    setOptions((prev) => ({ ...prev, preset: preset.id }));
                  }}
                  title={preset.hint}
                  className={`min-h-[38px] px-3 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#101E38] text-[#F7F6F2]'
                      : 'border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] hover:bg-[#ECE9E0]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
            {activePresetInfo && (
              <span className="hidden md:inline text-xs text-[#4E5B73] ml-1.5">
                {activePresetInfo.hint}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowSliders((v) => !v)}
            className="min-h-[36px] px-2.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-xs font-medium text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{showSliders ? 'Hide Fine-Tune' : 'Fine-Tune'}</span>
          </button>
        </div>

        {/* Straighten, Paper White & Ink Contrast Sliders */}
        {showSliders && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-5 pt-1">
            <label className="space-y-1">
              <div className="flex items-center justify-between text-xs text-[#4E5B73]">
                <span className="font-medium text-[#101E38]">Straighten</span>
                <button
                  type="button"
                  onClick={() => setOptions((prev) => ({ ...prev, straightenDeg: 0 }))}
                  title="Reset straighten angle"
                  className="font-mono tabular-nums hover:text-[#101E38] cursor-pointer"
                >
                  {options.straightenDeg > 0 ? `+${options.straightenDeg.toFixed(1)}°` : `${options.straightenDeg.toFixed(1)}°`}
                </button>
              </div>
              <input
                type="range"
                min={-10}
                max={10}
                step={0.5}
                value={options.straightenDeg}
                onChange={(e) =>
                  setOptions((prev) => ({ ...prev, straightenDeg: Number(e.target.value) }))
                }
                className="w-full accent-[#101E38] cursor-pointer"
              />
            </label>

            <label className="space-y-1">
              <div className="flex items-center justify-between text-xs text-[#4E5B73]">
                <span className="font-medium text-[#101E38]">Paper Brightness</span>
                <button
                  type="button"
                  onClick={() => setOptions((prev) => ({ ...prev, brightness: 0 }))}
                  title="Reset paper brightness"
                  className="font-mono tabular-nums hover:text-[#101E38] cursor-pointer"
                >
                  {options.brightness > 0 ? `+${options.brightness}` : options.brightness}
                </button>
              </div>
              <input
                type="range"
                min={-30}
                max={30}
                step={2}
                value={options.brightness}
                onChange={(e) => {
                  setCompareRaw(false);
                  setOptions((prev) => ({ ...prev, brightness: Number(e.target.value) }));
                }}
                className="w-full accent-[#101E38] cursor-pointer"
              />
            </label>

            <label className="space-y-1">
              <div className="flex items-center justify-between text-xs text-[#4E5B73]">
                <span className="font-medium text-[#101E38]">Ink Darkness</span>
                <button
                  type="button"
                  onClick={() => setOptions((prev) => ({ ...prev, contrast: 0 }))}
                  title="Reset ink darkness"
                  className="font-mono tabular-nums hover:text-[#101E38] cursor-pointer"
                >
                  {options.contrast > 0 ? `+${options.contrast}` : options.contrast}
                </button>
              </div>
              <input
                type="range"
                min={-30}
                max={30}
                step={2}
                value={options.contrast}
                onChange={(e) => {
                  setCompareRaw(false);
                  setOptions((prev) => ({ ...prev, contrast: Number(e.target.value) }));
                }}
                className="w-full accent-[#101E38] cursor-pointer"
              />
            </label>
          </div>
        )}

        {/* Footer Confirm / Cancel Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-[#ECE9E0]">
          <div className="flex items-center gap-3 text-xs text-[#4E5B73]">
            <span className="font-mono tabular-nums">Crop area: {areaPercent}%</span>
            <button
              type="button"
              disabled={isApplying}
              onClick={handleResetAdjustments}
              className="inline-flex items-center gap-1 text-[#4E5B73] hover:text-[#101E38] font-medium cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
            {formatError && <span className="text-red-700 font-medium">{formatError}</span>}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={isApplying}
              onClick={onCancel}
              className="min-h-[44px] px-4 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-sm font-medium text-[#101E38] hover:bg-[#ECE9E0] disabled:opacity-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isApplying}
              onClick={() => void handleConfirmFormat()}
              className="min-h-[44px] px-5 rounded-xl bg-[#101E38] text-[#F7F6F2] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#1A2D52] disabled:opacity-60 cursor-pointer"
            >
              {isApplying ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              <span>{isApplying ? 'Formatting Sheet…' : 'Save Formatted Sheet'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
