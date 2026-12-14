import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Crop,
  Download,
  FileImage,
  FileMusic,
  Layers,
  Loader2,
  Maximize2,
  Plus,
  SlidersHorizontal,
  Trash2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { LessonPage, ScoreData } from '../types/folio';
import type { MetronomeController } from '../hooks/useMetronome';
import { generateSafeId } from '../lib/folioRepository';
import {
  downloadImageDataUrl,
  getSheetImagesFromPage,
  MAX_SHEETS_PER_PAGE,
  packSheetImagesForPage,
  stitchSheetImagesToSingleJpeg,
  type SheetFormatPreset,
  type SheetImageEntry,
} from '../lib/sheetMusicFormatter';
import { SheetMusicFormatModal } from './SheetMusicFormatModal';

interface SheetMusicPageProps {
  page: LessonPage;
  onChange: (updated: Partial<LessonPage>) => void;
  onEnterPracticeMode: () => void;
  metronome: MetronomeController;
  canMergeScores?: boolean;
  onOpenMergeScores?: () => void;
}

type FormatTarget = { mode: 'replace'; index: number } | { mode: 'append' };

interface PendingFormatState {
  src: string;
  isObjectUrl: boolean;
  initialPreset: SheetFormatPreset;
  target: FormatTarget;
}

const TIME_SIGNATURES = ['4/4', '3/4', '2/4', '6/8', '3/8', '2/2', '9/8', '12/8'];

/**
 * Sheet music page designed to capture, crop, straighten, and enhance single or multi-page photos
 * of printed or handwritten music so they are crisp and easy to read on an iPad music stand, with
 * support for merging multiple pages into one continuous page and launching Full-Screen Practice Mode.
 */
export const SheetMusicPage: React.FC<SheetMusicPageProps> = ({
  page,
  onChange,
  onEnterPracticeMode,
  metronome,
  canMergeScores = false,
  onOpenMergeScores,
}) => {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingInputTargetRef = useRef<FormatTarget>({ mode: 'append' });

  const [pendingFormat, setPendingFormat] = useState<PendingFormatState | null>(null);
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [showDetails, setShowDetails] = useState<boolean>(false);
  const [isUpdatingSheets, setIsUpdatingSheets] = useState<boolean>(false);
  const [isDownloading, setIsDownloading] = useState<boolean>(false);
  const [sheetError, setSheetError] = useState<string | null>(null);

  const score = page.scoreData;
  const sheets = useMemo(() => getSheetImagesFromPage(page), [page]);
  const hasScan = sheets.length > 0;
  const canAddMoreSheets = sheets.length < MAX_SHEETS_PER_PAGE;

  // Release temporary object URLs cleanly whenever pendingFormat changes or component unmounts
  useEffect(() => {
    return () => {
      if (pendingFormat?.isObjectUrl) {
        URL.revokeObjectURL(pendingFormat.src);
      }
    };
  }, [pendingFormat]);

  // Sync the discreet metronome's tempo and time signature when viewing a sheet music page
  useEffect(() => {
    if (!hasScan) return;
    metronome.syncToScore(
      score.tempo || 96,
      score.timeSignature || '4/4',
      score.title || page.title
    );
    return () => {
      metronome.clearSyncedScore();
    };
  }, [
    page.id,
    page.title,
    hasScan,
    score.tempo,
    score.timeSignature,
    score.title,
    metronome.syncToScore,
    metronome.clearSyncedScore,
  ]);

  /**
   * Applies partial edits to piece metadata (title, composer, meter, tempo, practice notes)
   * while keeping Firestore ScoreData schema fields intact.
   */
  const updateScoreField = (patch: Partial<ScoreData>) => {
    onChange({
      scoreData: {
        ...score,
        ...patch,
      },
    });
  };

  /**
   * Packs an updated list of sheet images within Firestore size budgets and persists to the page.
   */
  const commitSheets = async (nextSheets: SheetImageEntry[]) => {
    setIsUpdatingSheets(true);
    setSheetError(null);
    try {
      const { scanImageDataUrl, diagrams } = await packSheetImagesForPage(nextSheets);
      onChange({
        scanImageDataUrl,
        diagrams,
        scoreData: {
          ...score,
          abcNotation: '',
          transpose: 0,
        },
      });
    } catch (err: unknown) {
      setSheetError(err instanceof Error ? err.message : 'Unable to update sheet music images.');
    } finally {
      setIsUpdatingSheets(false);
    }
  };

  /**
   * Launches the camera or file picker targeting either a new appended sheet or replacing an existing sheet.
   */
  const triggerPhotoPicker = (source: 'camera' | 'file', target: FormatTarget) => {
    pendingInputTargetRef.current = target;
    if (source === 'camera') {
      cameraInputRef.current?.click();
    } else {
      fileInputRef.current?.click();
    }
  };

  /**
   * Opens the interactive sheet music formatter modal immediately after a photo is chosen or captured.
   */
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setSheetError(null);
    const objectUrl = URL.createObjectURL(file);
    setPendingFormat({
      src: objectUrl,
      isObjectUrl: true,
      initialPreset: 'clean',
      target: pendingInputTargetRef.current,
    });
  };

  /**
   * Applies the newly formatted image to the targeted sheet slot (append or replace).
   */
  const handleFormatConfirmed = async (formattedDataUrl: string) => {
    const target = pendingFormat?.target ?? { mode: 'append' };
    setPendingFormat(null);

    let nextSheets: SheetImageEntry[];
    if (target.mode === 'replace' && target.index >= 0 && target.index < sheets.length) {
      nextSheets = sheets.map((sheet, idx) =>
        idx === target.index ? { ...sheet, imageDataUrl: formattedDataUrl } : sheet
      );
    } else {
      nextSheets = [
        ...sheets,
        {
          id: generateSafeId('sht'),
          label: `Sheet ${sheets.length + 1}`,
          imageDataUrl: formattedDataUrl,
        },
      ];
    }

    await commitSheets(nextSheets);
  };

  /**
   * Moves an individual sheet earlier or later inside a multi-sheet merged page.
   */
  const handleMoveSheet = async (index: number, delta: -1 | 1) => {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= sheets.length) return;
    const nextSheets = [...sheets];
    const [moved] = nextSheets.splice(index, 1);
    nextSheets.splice(targetIndex, 0, moved);
    await commitSheets(nextSheets);
  };

  /**
   * Removes an individual sheet from a multi-sheet page.
   */
  const handleRemoveSheet = async (index: number) => {
    if (sheets.length <= 1) return;
    const nextSheets = sheets.filter((_, idx) => idx !== index);
    await commitSheets(nextSheets);
  };

  /**
   * Downloads the formatted sheet music page (stitching multiple sheets into one vertical JPEG).
   */
  const handleDownloadSheet = async () => {
    if (!hasScan || isDownloading) return;
    setIsDownloading(true);
    setSheetError(null);
    try {
      const safeName = (score.title || page.title || 'folio-sheet-music')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      const finalDataUrl =
        sheets.length === 1
          ? sheets[0].imageDataUrl
          : await stitchSheetImagesToSingleJpeg(sheets.map((s) => s.imageDataUrl));
      downloadImageDataUrl(`${safeName || 'folio-sheet-music'}.jpg`, finalDataUrl);
    } catch (err: unknown) {
      setSheetError(err instanceof Error ? err.message : 'Unable to export combined sheet image.');
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Interactive Sheet Music Photo Formatter Modal */}
      {pendingFormat && (
        <SheetMusicFormatModal
          imageSrc={pendingFormat.src}
          initialPreset={pendingFormat.initialPreset}
          onCancel={() => setPendingFormat(null)}
          onConfirm={(url) => void handleFormatConfirmed(url)}
        />
      )}

      {/* Hidden Camera & File Inputs */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileChange}
        className="hidden"
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Primary Sheet Music Toolbar */}
      <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {hasScan && (
            <button
              type="button"
              disabled={isUpdatingSheets}
              onClick={onEnterPracticeMode}
              className="min-h-[44px] px-4 rounded-xl bg-[#101E38] text-[#F7F6F2] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#1A2D52] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Maximize2 className="w-4 h-4" />
              <span>Practice Full Screen</span>
            </button>
          )}

          {hasScan && sheets.length === 1 && (
            <button
              type="button"
              disabled={isUpdatingSheets}
              onClick={() =>
                setPendingFormat({
                  src: sheets[0].imageDataUrl,
                  isObjectUrl: false,
                  initialPreset: 'original',
                  target: { mode: 'replace', index: 0 },
                })
              }
              className="min-h-[44px] px-3.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] text-xs sm:text-sm font-medium inline-flex items-center gap-2 hover:bg-[#ECE9E0] disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Crop className="w-4 h-4 text-[#9B6B2F]" />
              <span>Crop &amp; Format</span>
            </button>
          )}

          {canAddMoreSheets && (
            <>
              <button
                type="button"
                disabled={isUpdatingSheets}
                onClick={() =>
                  triggerPhotoPicker('camera', hasScan ? { mode: 'append' } : { mode: 'append' })
                }
                className="min-h-[44px] px-3.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] text-xs sm:text-sm font-medium inline-flex items-center gap-2 hover:bg-[#ECE9E0] disabled:opacity-50 transition-colors cursor-pointer"
              >
                {hasScan ? <Plus className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
                <span>{hasScan ? 'Add Sheet (Camera)' : 'Take Photo'}</span>
              </button>

              <button
                type="button"
                disabled={isUpdatingSheets}
                onClick={() => triggerPhotoPicker('file', { mode: 'append' })}
                className="min-h-[44px] px-3.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] text-xs sm:text-sm font-medium inline-flex items-center gap-2 hover:bg-[#ECE9E0] disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>{hasScan ? 'Add Sheet (Upload)' : 'Upload Photo'}</span>
              </button>
            </>
          )}

          {canMergeScores && onOpenMergeScores && (
            <button
              type="button"
              disabled={isUpdatingSheets}
              onClick={onOpenMergeScores}
              className="min-h-[44px] px-3.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 hover:bg-[#ECE9E0] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Layers className="w-4 h-4 text-[#9B6B2F]" />
              <span>Merge Pages</span>
            </button>
          )}
        </div>

        {hasScan && (
          <div className="flex flex-wrap items-center gap-2">
            {/* Reading Zoom Controls */}
            <div className="inline-flex items-center gap-0.5 p-1 rounded-xl bg-[#ECE9E0]">
              <button
                type="button"
                aria-label="Zoom out sheet music"
                disabled={zoomPercent <= 70}
                onClick={() => setZoomPercent((z) => Math.max(70, z - 15))}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#101E38] hover:bg-[#FDFCF9] disabled:opacity-35 cursor-pointer"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoomPercent(100)}
                title="Reset zoom to fit width"
                className="min-h-[36px] px-2 rounded-lg font-mono text-xs text-[#101E38] hover:bg-[#FDFCF9] tabular-nums cursor-pointer"
              >
                {zoomPercent}%
              </button>
              <button
                type="button"
                aria-label="Zoom in sheet music"
                disabled={zoomPercent >= 200}
                onClick={() => setZoomPercent((z) => Math.min(200, z + 15))}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#101E38] hover:bg-[#FDFCF9] disabled:opacity-35 cursor-pointer"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              disabled={isDownloading || isUpdatingSheets}
              onClick={() => void handleDownloadSheet()}
              title={
                sheets.length > 1
                  ? 'Download all merged sheets as one combined JPEG'
                  : 'Download formatted sheet music image'
              }
              className="min-h-[44px] px-3 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-xs font-medium text-[#101E38] hover:bg-[#ECE9E0] inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {isDownloading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">
                {sheets.length > 1 ? 'Save Combined' : 'Save Image'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowDetails((v) => !v)}
              className={`min-h-[44px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                showDetails
                  ? 'border-[#101E38] bg-[#101E38] text-[#F7F6F2]'
                  : 'border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] hover:bg-[#ECE9E0]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Details</span>
              {showDetails ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        )}
      </div>

      {sheetError && (
        <div
          role="alert"
          className="px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
        >
          {sheetError}
        </div>
      )}

      {/* Collapsible Piece Details & Practice Notes (synced with discreet metronome & search) */}
      {hasScan && showDetails && (
        <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-[#ECE9E0] pb-2.5">
            <h3 className="font-serif text-base font-semibold text-[#101E38]">
              Piece Details &amp; Metronome Link
            </h3>
            <span className="text-xs text-[#4E5B73]">
              Tempo &amp; meter sync automatically with the metronome
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="space-y-1 text-xs font-medium text-[#4E5B73]">
              <span>Piece Title</span>
              <input
                type="text"
                value={score.title}
                maxLength={160}
                placeholder={page.title}
                onChange={(e) => updateScoreField({ title: e.target.value })}
                className="w-full min-h-[42px] px-3 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-sm text-[#101E38] focus:outline-none focus:border-[#101E38]"
              />
            </label>

            <label className="space-y-1 text-xs font-medium text-[#4E5B73]">
              <span>Composer</span>
              <input
                type="text"
                value={score.composer}
                maxLength={120}
                placeholder="Optional"
                onChange={(e) => updateScoreField({ composer: e.target.value })}
                className="w-full min-h-[42px] px-3 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-sm text-[#101E38] focus:outline-none focus:border-[#101E38]"
              />
            </label>

            <label className="space-y-1 text-xs font-medium text-[#4E5B73]">
              <span>Time Signature</span>
              <select
                value={score.timeSignature}
                onChange={(e) => updateScoreField({ timeSignature: e.target.value })}
                className="w-full min-h-[42px] px-2.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-sm text-[#101E38] focus:outline-none focus:border-[#101E38]"
              >
                {TIME_SIGNATURES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs font-medium text-[#4E5B73]">
              <span>Practice Tempo (BPM)</span>
              <input
                type="number"
                min={20}
                max={320}
                value={score.tempo}
                onChange={(e) =>
                  updateScoreField({
                    tempo: Math.min(320, Math.max(20, Number(e.target.value) || 96)),
                  })
                }
                className="w-full min-h-[42px] px-3 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-sm font-mono tabular-nums text-[#101E38] focus:outline-none focus:border-[#101E38]"
              />
            </label>
          </div>

          <label className="block space-y-1 text-xs font-medium text-[#4E5B73]">
            <span>Performance &amp; Reading Notes</span>
            <textarea
              value={score.practiceNotes}
              onChange={(e) => updateScoreField({ practiceNotes: e.target.value })}
              rows={2}
              placeholder="Fingerings, dynamics, page-turn reminders, tricky bars…"
              className="w-full text-sm p-3 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] focus:outline-none focus:border-[#101E38]"
            />
          </label>
        </div>
      )}

      {/* Empty Sheet Music Photo State */}
      {!hasScan && (
        <div className="bg-[#FDFCF9] border border-dashed border-[#C7C0B2] rounded-2xl p-10 sm:p-14 text-center space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-[#ECE9E0] text-[#9B6B2F] mx-auto flex items-center justify-center">
            <FileMusic className="w-7 h-7" />
          </div>
          <div className="max-w-lg mx-auto space-y-2">
            <h3 className="font-serif text-2xl font-semibold text-[#101E38]">
              Format photos of your sheet music for reading
            </h3>
            <p className="text-sm text-[#4E5B73] leading-relaxed">
              Take a photo with your iPad camera or upload existing images. Folio crops away the
              background, straightens tilted staves, removes shadows, and sharpens ink contrast —
              and lets you combine multipage scores onto a single readable page.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => triggerPhotoPicker('camera', { mode: 'append' })}
              className="min-h-[48px] px-5 rounded-xl bg-[#101E38] text-[#F7F6F2] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#1A2D52] cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              <span>Take Photo of Music</span>
            </button>
            <button
              type="button"
              onClick={() => triggerPhotoPicker('file', { mode: 'append' })}
              className="min-h-[48px] px-5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#ECE9E0] cursor-pointer"
            >
              <FileImage className="w-4 h-4" />
              <span>Upload Music Photo</span>
            </button>
          </div>
        </div>
      )}

      {/* Formatted Sheet Music Reader View (Single or Multi-Sheet Continuous Stack) */}
      {hasScan && (
        <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ECE9E0] pb-3">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-serif text-xl sm:text-2xl font-semibold text-[#101E38]">
                  {score.title || page.title}
                </h3>
                {sheets.length > 1 && (
                  <span className="font-mono text-xs font-medium px-2.5 py-0.5 rounded-full bg-[#ECE9E0] text-[#9B6B2F] tabular-nums">
                    {sheets.length} sheets merged
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#4E5B73]">
                {score.composer && (
                  <>
                    <span>{score.composer}</span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span className="font-mono tabular-nums">{score.timeSignature}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">♩ = {score.tempo}</span>
              </div>
            </div>

            {isUpdatingSheets && (
              <span className="text-xs text-[#4E5B73] inline-flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Updating sheets…</span>
              </span>
            )}
          </div>

          <div className="space-y-5">
            {sheets.map((sheet, idx) => (
              <div key={`${sheet.id}_${idx}`} className="space-y-2">
                {/* Per-Sheet Action Strip (always shown when multi-sheet, subtle replace on single) */}
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <span className="text-xs font-mono text-[#4E5B73] tabular-nums">
                    {sheets.length > 1
                      ? `Sheet ${idx + 1} of ${sheets.length}`
                      : 'Formatted Sheet Music'}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {sheets.length > 1 && (
                      <>
                        <button
                          type="button"
                          disabled={idx === 0 || isUpdatingSheets}
                          onClick={() => void handleMoveSheet(idx, -1)}
                          aria-label={`Move sheet ${idx + 1} up`}
                          title="Move sheet earlier"
                          className="min-h-[34px] min-w-[34px] rounded-lg border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] hover:bg-[#ECE9E0] disabled:opacity-30 flex items-center justify-center cursor-pointer"
                        >
                          <ChevronUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === sheets.length - 1 || isUpdatingSheets}
                          onClick={() => void handleMoveSheet(idx, 1)}
                          aria-label={`Move sheet ${idx + 1} down`}
                          title="Move sheet later"
                          className="min-h-[34px] min-w-[34px] rounded-lg border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] hover:bg-[#ECE9E0] disabled:opacity-30 flex items-center justify-center cursor-pointer"
                        >
                          <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      disabled={isUpdatingSheets}
                      onClick={() =>
                        setPendingFormat({
                          src: sheet.imageDataUrl,
                          isObjectUrl: false,
                          initialPreset: 'original',
                          target: { mode: 'replace', index: idx },
                        })
                      }
                      className="min-h-[34px] px-2.5 rounded-lg border border-[#DED9CE] bg-[#F7F6F2] text-xs font-medium text-[#101E38] hover:bg-[#ECE9E0] inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                    >
                      <Crop className="w-3 h-3 text-[#9B6B2F]" />
                      <span>Format</span>
                    </button>

                    <button
                      type="button"
                      disabled={isUpdatingSheets}
                      onClick={() => triggerPhotoPicker('file', { mode: 'replace', index: idx })}
                      className="min-h-[34px] px-2.5 rounded-lg border border-[#DED9CE] bg-[#F7F6F2] text-xs font-medium text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0] inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                    >
                      <Upload className="w-3 h-3" />
                      <span>Replace</span>
                    </button>

                    {sheets.length > 1 && (
                      <button
                        type="button"
                        disabled={isUpdatingSheets}
                        onClick={() => void handleRemoveSheet(idx)}
                        aria-label={`Remove sheet ${idx + 1}`}
                        title="Remove sheet from merged page"
                        className="min-h-[34px] min-w-[34px] rounded-lg border border-[#DED9CE] bg-[#F7F6F2] text-[#4E5B73] hover:text-red-700 hover:bg-red-50 flex items-center justify-center disabled:opacity-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="w-full overflow-auto rounded-xl border border-[#ECE9E0] bg-white p-2 sm:p-4 flex justify-center">
                  <img
                    src={sheet.imageDataUrl}
                    alt={`${score.title || page.title} — Sheet ${idx + 1}`}
                    referrerPolicy="no-referrer"
                    style={{
                      width: `${zoomPercent}%`,
                      maxWidth: zoomPercent <= 100 ? '100%' : 'none',
                    }}
                    className="h-auto object-contain rounded-lg shadow-xs transition-[width] duration-150"
                  />
                </div>
              </div>
            ))}
          </div>

          {score.practiceNotes && (
            <div className="pt-3 border-t border-[#ECE9E0] space-y-1">
              <h4 className="text-xs font-semibold text-[#4E5B73]">
                Performance &amp; Reading Notes
              </h4>
              <p className="text-sm text-[#101E38] leading-relaxed whitespace-pre-wrap">
                {score.practiceNotes}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
