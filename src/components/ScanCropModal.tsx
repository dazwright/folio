import React, { useEffect, useRef, useState } from 'react';
import { Check, Crop, Loader2, Maximize2, RotateCw, X } from 'lucide-react';
import {
  createRotatedPreviewDataUrl,
  cropAndPrepareScannedImage,
  type NormalizedCropRect,
} from '../lib/imageUtils';

interface ScanCropModalProps {
  imageSrc: string;
  onCancel: () => void;
  onConfirm: (result: { ocrDataUrl: string; storageDataUrl: string }) => void;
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
  x: 0.05,
  y: 0.05,
  width: 0.9,
  height: 0.9,
};
const FULL_PAGE_CROP_RECT: NormalizedCropRect = {
  x: 0,
  y: 0,
  width: 1,
  height: 1,
};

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
 * Full-screen touch-friendly cropping modal allowing iPad and desktop users to select only the
 * relevant region of a scanned note page (and rotate if needed) before OCR interpretation.
 */
export const ScanCropModal: React.FC<ScanCropModalProps> = ({
  imageSrc,
  onCancel,
  onConfirm,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragSession | null>(null);

  const [crop, setCrop] = useState<NormalizedCropRect>(DEFAULT_CROP_RECT);
  const [rotationDeg, setRotationDeg] = useState(0);
  const [previewSrc, setPreviewSrc] = useState(imageSrc);
  const [isApplying, setIsApplying] = useState(false);
  const [cropError, setCropError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void createRotatedPreviewDataUrl(imageSrc, rotationDeg)
      .then((url) => {
        if (!cancelled) {
          setPreviewSrc(url);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPreviewSrc(imageSrc);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [imageSrc, rotationDeg]);

  // Allow Escape key to dismiss modal cleanly on keyboard/iPad external keyboard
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
   * Rotates the captured note photo by 90 degrees clockwise and resets the crop box to the page.
   */
  const handleRotate = () => {
    setRotationDeg((prev) => (prev + 90) % 360);
    setCrop(DEFAULT_CROP_RECT);
  };

  /**
   * Crops the full-resolution source photo to the selected region and hands it off to OCR.
   */
  const handleConfirmCrop = async () => {
    setIsApplying(true);
    setCropError(null);
    try {
      const prepared = await cropAndPrepareScannedImage(imageSrc, crop, rotationDeg);
      onConfirm(prepared);
    } catch (err: unknown) {
      setCropError(err instanceof Error ? err.message : 'Unable to crop image.');
      setIsApplying(false);
    }
  };

  const areaPercent = Math.max(1, Math.round(crop.width * crop.height * 100));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Crop scanned notes before interpreting"
      className="fixed inset-0 z-50 bg-[#101E38]/85 backdrop-blur-xs flex flex-col"
    >
      {/* Modal Header */}
      <div className="bg-[#FDFCF9] border-b border-[#DED9CE] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#ECE9E0] text-[#101E38] flex items-center justify-center shrink-0">
            <Crop className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="font-serif text-base sm:text-lg font-semibold text-[#101E38] truncate">
              Crop Notes Before Interpreting
            </h2>
            <p className="text-xs text-[#4E5B73] truncate">
              Drag corners or edges to keep only the notes you want included
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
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
            onClick={onCancel}
            aria-label="Cancel cropping"
            className="min-h-[40px] min-w-[40px] rounded-xl text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0] flex items-center justify-center disabled:opacity-50 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Interactive Cropping Stage */}
      <div className="flex-1 overflow-hidden flex items-center justify-center p-4 sm:p-8 select-none">
        <div
          ref={stageRef}
          className="relative inline-block max-w-full max-h-full touch-none shadow-2xl rounded-lg overflow-visible"
        >
          <img
            src={previewSrc}
            alt="Captured note page ready to crop"
            draggable={false}
            className="block max-w-[92vw] max-h-[68vh] w-auto h-auto rounded-lg pointer-events-none select-none"
          />

          {/* Dimmed Outside Regions (4-Panel Mask) */}
          <div
            aria-hidden="true"
            className="absolute inset-0 pointer-events-none rounded-lg overflow-hidden"
          >
            <div
              className="absolute left-0 right-0 top-0 bg-[#101E38]/65"
              style={{ height: `${crop.y * 100}%` }}
            />
            <div
              className="absolute left-0 right-0 bottom-0 bg-[#101E38]/65"
              style={{ height: `${(1 - crop.y - crop.height) * 100}%` }}
            />
            <div
              className="absolute left-0 bg-[#101E38]/65"
              style={{
                top: `${crop.y * 100}%`,
                height: `${crop.height * 100}%`,
                width: `${crop.x * 100}%`,
              }}
            />
            <div
              className="absolute right-0 bg-[#101E38]/65"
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
            className="absolute border-2 border-[#FDFCF9] shadow-[0_0_0_1px_rgba(16,30,56,0.45)] cursor-move touch-none"
          >
            {/* Subtle Rule-of-Thirds Alignment Guides */}
            <div aria-hidden="true" className="absolute inset-0 pointer-events-none">
              <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/35" />
              <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/35" />
              <div className="absolute top-1/3 left-0 right-0 h-px bg-white/35" />
              <div className="absolute top-2/3 left-0 right-0 h-px bg-white/35" />
            </div>

            {/* Edge Drag Handles (Generous Touch Hit Targets for iPad) */}
            <div
              role="slider"
              aria-label="Adjust top crop edge"
              onPointerDown={(e) => startDrag('n', e)}
              onPointerMove={handlePointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="absolute -top-3.5 left-5 right-5 h-7 flex items-center justify-center cursor-ns-resize touch-none"
            >
              <span className="w-10 h-1.5 rounded-full bg-[#FDFCF9] shadow-sm border border-[#101E38]/30" />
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
              <span className="w-10 h-1.5 rounded-full bg-[#FDFCF9] shadow-sm border border-[#101E38]/30" />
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
              <span className="h-10 w-1.5 rounded-full bg-[#FDFCF9] shadow-sm border border-[#101E38]/30" />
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
              <span className="h-10 w-1.5 rounded-full bg-[#FDFCF9] shadow-sm border border-[#101E38]/30" />
            </div>

            {/* Corner Drag Handles (44px Touch Hit Zones with Brass/Ivory Brackets) */}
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

      {/* Modal Footer Actions */}
      <div className="bg-[#FDFCF9] border-t border-[#DED9CE] px-4 sm:px-6 py-3.5 pb-safe flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 text-xs text-[#4E5B73]">
          <span className="font-mono tabular-nums">Selected area: {areaPercent}% of sheet</span>
          {cropError && <span className="text-red-700 font-medium">{cropError}</span>}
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
            onClick={() => void handleConfirmCrop()}
            className="min-h-[44px] px-5 rounded-xl bg-[#101E38] text-[#F7F6F2] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#1A2D52] disabled:opacity-60 cursor-pointer"
          >
            {isApplying ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            <span>{isApplying ? 'Preparing Crop…' : 'Crop & Interpret Notes'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
