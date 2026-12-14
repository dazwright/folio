import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Crop,
  Eye,
  FileImage,
  Loader2,
  RefreshCw,
  ScanText,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ExtractedDiagram, LessonPage } from '../types/folio';
import { generateSafeId } from '../lib/folioRepository';
import { cropDiagramFromImage } from '../lib/imageUtils';
import { recognizeHandwritingNotes } from '../lib/ocrClient';
import { ScanCropModal } from './ScanCropModal';

interface ScannedNotePageProps {
  page: LessonPage;
  onChange: (updated: Partial<LessonPage>) => void;
}

interface PendingCropState {
  src: string;
  isObjectUrl: boolean;
}

/**
 * Intelligent OCR page for scanning handwritten or printed music lesson notes.
 * Lets the user crop captured photos before OCR so superfluous notes on the sheet are excluded,
 * then transcribes text cleanly while automatically cropping and preserving small diagrams inline.
 */
export const ScannedNotePage: React.FC<ScannedNotePageProps> = ({ page, onChange }) => {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'split' | 'transcribed' | 'original'>('split');
  const [pendingCrop, setPendingCrop] = useState<PendingCropState | null>(null);

  // Release temporary object URLs cleanly whenever pendingCrop changes or component unmounts
  useEffect(() => {
    return () => {
      if (pendingCrop?.isObjectUrl) {
        URL.revokeObjectURL(pendingCrop.src);
      }
    };
  }, [pendingCrop]);

  /**
   * Processes an image data URL through server-side intelligent OCR and crops any detected diagrams.
   */
  const runIntelligentOcr = async (ocrDataUrl: string, storageDataUrl: string) => {
    setIsScanning(true);
    setScanError(null);
    try {
      const result = await recognizeHandwritingNotes(ocrDataUrl, 'scanned_note');

      const extractedDiagrams: ExtractedDiagram[] = [];
      for (const item of result.diagrams ?? []) {
        const croppedUrl = await cropDiagramFromImage(ocrDataUrl, item.box_2d);
        if (croppedUrl) {
          extractedDiagrams.push({
            id: generateSafeId('dgm'),
            label: item.label || 'Note Diagram',
            description: item.description || '',
            imageDataUrl: croppedUrl,
            bbox: [
              item.box_2d?.[0] ?? 0,
              item.box_2d?.[1] ?? 0,
              item.box_2d?.[2] ?? 1000,
              item.box_2d?.[3] ?? 1000,
            ],
          });
        }
      }

      const updates: Partial<LessonPage> = {
        scanImageDataUrl: storageDataUrl,
        textContent: result.transcribedText || '',
        diagrams: extractedDiagrams,
      };
      if (result.suggestedTitle && page.title.startsWith('Scanned Notes')) {
        updates.title = result.suggestedTitle;
      }
      onChange(updates);
    } catch (err: unknown) {
      setScanError(err instanceof Error ? err.message : 'Intelligent OCR failed.');
    } finally {
      setIsScanning(false);
    }
  };

  /**
   * Captures a photo or uploaded file and opens the interactive crop modal before running OCR.
   */
  const handleFileSelection = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setScanError(null);
    const objectUrl = URL.createObjectURL(file);
    setPendingCrop({ src: objectUrl, isObjectUrl: true });
  };

  /**
   * Closes the crop modal and immediately submits the cropped image to intelligent OCR.
   */
  const handleCropConfirmed = (result: { ocrDataUrl: string; storageDataUrl: string }) => {
    setPendingCrop(null);
    void runIntelligentOcr(result.ocrDataUrl, result.storageDataUrl);
  };

  /**
   * Updates the label of an extracted diagram inline.
   */
  const handleUpdateDiagramLabel = (diagramId: string, newLabel: string) => {
    onChange({
      diagrams: page.diagrams.map((d) =>
        d.id === diagramId ? { ...d, label: newLabel } : d
      ),
    });
  };

  const hasScan = Boolean(page.scanImageDataUrl);

  return (
    <div className="space-y-5">
      {/* Interactive Crop Modal shown before OCR interpretation */}
      {pendingCrop && (
        <ScanCropModal
          imageSrc={pendingCrop.src}
          onCancel={() => setPendingCrop(null)}
          onConfirm={handleCropConfirmed}
        />
      )}

      {/* Hidden File & iPad Camera Inputs */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileSelection}
        className="hidden"
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileSelection}
        className="hidden"
      />

      {/* Action Toolbar */}
      <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isScanning}
            onClick={() => cameraInputRef.current?.click()}
            className="min-h-[44px] px-4 rounded-xl bg-[#101E38] text-[#F7F6F2] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#1A2D52] disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Camera className="w-4 h-4" />
            <span>{hasScan ? 'Rescan with Camera' : 'Scan with Camera'}</span>
          </button>
          <button
            type="button"
            disabled={isScanning}
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[44px] px-4 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#ECE9E0] disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>Upload Photo</span>
          </button>
          {hasScan && (
            <>
              <button
                type="button"
                disabled={isScanning}
                onClick={() =>
                  setPendingCrop({ src: page.scanImageDataUrl, isObjectUrl: false })
                }
                className="min-h-[44px] px-3.5 rounded-xl border border-[#DED9CE] text-xs font-medium text-[#101E38] hover:bg-[#ECE9E0] inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <Crop className="w-3.5 h-3.5" />
                <span>Crop &amp; Re-scan</span>
              </button>
              <button
                type="button"
                disabled={isScanning}
                onClick={() => void runIntelligentOcr(page.scanImageDataUrl, page.scanImageDataUrl)}
                className="min-h-[44px] px-3.5 rounded-xl border border-[#DED9CE] text-xs font-medium text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0] inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Re-run OCR</span>
              </button>
            </>
          )}
        </div>

        {hasScan && (
          <div className="inline-flex items-center p-1 rounded-xl bg-[#ECE9E0]">
            {(
              [
                { id: 'split', label: 'Split View' },
                { id: 'transcribed', label: 'Transcribed' },
                { id: 'original', label: 'Original Scan' },
              ] as const
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => setViewMode(mode.id)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  viewMode === mode.id
                    ? 'bg-[#FDFCF9] text-[#101E38] shadow-xs'
                    : 'text-[#4E5B73] hover:text-[#101E38]'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {scanError && (
        <div
          role="alert"
          className="px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
        >
          {scanError}
        </div>
      )}

      {/* Loading Indicator during Intelligent OCR */}
      {isScanning && (
        <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-10 flex flex-col items-center justify-center text-center space-y-3">
          <Loader2 className="w-8 h-8 text-[#101E38] animate-spin" />
          <div className="space-y-1">
            <p className="font-serif text-xl font-semibold text-[#101E38]">
              Reading handwritten notes &amp; detecting diagrams…
            </p>
            <p className="text-sm text-[#4E5B73]">
              Transcribing musical markings and extracting any embedded sketches.
            </p>
          </div>
        </div>
      )}

      {/* Empty Scan Capture Prompt */}
      {!isScanning && !hasScan && (
        <div className="bg-[#FDFCF9] border border-dashed border-[#C7C0B2] rounded-2xl p-10 sm:p-14 text-center space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-[#ECE9E0] text-[#101E38] mx-auto flex items-center justify-center">
            <ScanText className="w-7 h-7" />
          </div>
          <div className="max-w-lg mx-auto space-y-2">
            <h3 className="font-serif text-2xl font-semibold text-[#101E38]">
              Scan handwritten or printed lesson notes
            </h3>
            <p className="text-sm text-[#4E5B73] leading-relaxed">
              Intelligent OCR transcribes handwriting, chord symbols, and fingerings into
              searchable text — and automatically crops small diagrams like chord charts or
              keyboard sketches to keep inline.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="min-h-[48px] px-5 rounded-xl bg-[#101E38] text-[#F7F6F2] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#1A2D52] cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              <span>Take Photo</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[48px] px-5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#ECE9E0] cursor-pointer"
            >
              <FileImage className="w-4 h-4" />
              <span>Choose Image from iPad</span>
            </button>
          </div>
        </div>
      )}

      {/* Scanned Content: Transcribed Text + Cropped Diagrams + Original Image */}
      {!isScanning && hasScan && (
        <div
          className={`grid gap-6 ${
            viewMode === 'split' ? 'grid-cols-1 lg:grid-cols-12' : 'grid-cols-1'
          }`}
        >
          {(viewMode === 'split' || viewMode === 'transcribed') && (
            <div
              className={`${
                viewMode === 'split' ? 'lg:col-span-7' : ''
              } space-y-5`}
            >
              <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-5 sm:p-6 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-serif text-lg font-semibold text-[#101E38]">
                    Transcribed Notes
                  </h3>
                  <span className="text-xs text-[#4E5B73]">Editable &amp; searchable</span>
                </div>
                <textarea
                  value={page.textContent}
                  onChange={(e) => onChange({ textContent: e.target.value })}
                  rows={12}
                  placeholder="Transcribed note text will appear here…"
                  className="w-full min-h-[280px] bg-[#F7F6F2] border border-[#DED9CE] rounded-xl p-4 text-sm sm:text-base leading-relaxed text-[#101E38] whitespace-pre-wrap focus:outline-none focus:border-[#101E38]"
                />
              </div>

              {/* Extracted Inline Diagrams */}
              <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-serif text-lg font-semibold text-[#101E38]">
                      Extracted Diagrams
                    </h3>
                    <p className="text-xs text-[#4E5B73]">
                      Small sketches and musical diagrams cropped from your handwritten page
                    </p>
                  </div>
                  <span className="font-mono text-xs text-[#4E5B73] tabular-nums">
                    {page.diagrams.length} found
                  </span>
                </div>

                {page.diagrams.length === 0 ? (
                  <p className="text-sm text-[#4E5B73] py-4">
                    No separate small diagrams were detected in this scan. The original scan remains
                    available anytime for reference.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {page.diagrams.map((diagram) => (
                      <div
                        key={diagram.id}
                        className="border border-[#DED9CE] rounded-xl bg-[#F7F6F2] p-3.5 space-y-2.5"
                      >
                        {diagram.imageDataUrl && (
                          <img
                            src={diagram.imageDataUrl}
                            alt={diagram.label}
                            referrerPolicy="no-referrer"
                            className="w-full h-44 object-contain bg-white rounded-lg border border-[#ECE9E0]"
                          />
                        )}
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex-1 min-w-0 space-y-1">
                            <input
                              type="text"
                              value={diagram.label}
                              maxLength={140}
                              onChange={(e) =>
                                handleUpdateDiagramLabel(diagram.id, e.target.value)
                              }
                              className="w-full bg-transparent text-sm font-semibold text-[#101E38] border-b border-transparent focus:border-[#101E38] focus:outline-none"
                            />
                            {diagram.description && (
                              <p className="text-xs text-[#4E5B73] leading-relaxed">
                                {diagram.description}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              onChange({
                                diagrams: page.diagrams.filter((d) => d.id !== diagram.id),
                              })
                            }
                            aria-label={`Remove ${diagram.label}`}
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#4E5B73] hover:text-red-700 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {(viewMode === 'split' || viewMode === 'original') && (
            <div className={viewMode === 'split' ? 'lg:col-span-5' : ''}>
              <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between text-xs text-[#4E5B73]">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#101E38]">
                    <Eye className="w-3.5 h-3.5" />
                    Original Scanned Page
                  </span>
                  <span>Stored in Folio</span>
                </div>
                <img
                  src={page.scanImageDataUrl}
                  alt={`Original scan for ${page.title}`}
                  referrerPolicy="no-referrer"
                  className="w-full rounded-xl border border-[#ECE9E0] bg-white object-contain max-h-[680px]"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
