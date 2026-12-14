import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  FileMusic,
  Layers,
  Loader2,
  X,
} from 'lucide-react';
import type { ExtractedDiagram, LessonPage, ScoreData } from '../types/folio';
import {
  getSheetImagesFromPage,
  MAX_SHEETS_PER_PAGE,
  mergeSheetMusicPagesPayload,
  suggestMergedSheetTitle,
} from '../lib/sheetMusicFormatter';

interface MergeSheetImagesModalProps {
  sheetPages: LessonPage[];
  onClose: () => void;
  onConfirmMerge: (params: {
    mergedTitle: string;
    scanImageDataUrl: string;
    diagrams: ExtractedDiagram[];
    scoreData: ScoreData;
    sourcePageIds: string[];
    removeSourcePages: boolean;
  }) => Promise<void>;
}

/**
 * Interactive modal for selecting, ordering, previewing, and merging multiple formatted sheet music
 * pages in a lesson into one continuous multi-sheet page for unified reading and practice.
 */
export const MergeSheetImagesModal: React.FC<MergeSheetImagesModalProps> = ({
  sheetPages,
  onClose,
  onConfirmMerge,
}) => {
  const [orderedIds, setOrderedIds] = useState<string[]>(() => sheetPages.map((p) => p.id));
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(sheetPages.map((p) => p.id))
  );
  const [mergedTitle, setMergedTitle] = useState<string>(() =>
    suggestMergedSheetTitle(sheetPages)
  );
  const [removeSourcePages, setRemoveSourcePages] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [isMerging, setIsMerging] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const pageMap = useMemo(
    () => new Map(sheetPages.map((page) => [page.id, page])),
    [sheetPages]
  );

  const orderedPages = useMemo(
    () =>
      orderedIds
        .map((id) => pageMap.get(id))
        .filter((page): page is LessonPage => Boolean(page)),
    [orderedIds, pageMap]
  );

  const selectedOrderedPages = useMemo(
    () => orderedPages.filter((page) => selectedIds.has(page.id)),
    [orderedPages, selectedIds]
  );

  const combinedPreviewSheets = useMemo(
    () => selectedOrderedPages.flatMap((page) => getSheetImagesFromPage(page)),
    [selectedOrderedPages]
  );

  const exceedsSheetLimit = combinedPreviewSheets.length > MAX_SHEETS_PER_PAGE;

  // Allow Escape key to close cleanly when idle
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isMerging) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMerging, onClose]);

  /**
   * Toggles whether a sheet music page is included in the merged page.
   */
  const toggleSelection = (pageId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(pageId)) {
        next.delete(pageId);
      } else {
        next.add(pageId);
      }
      return next;
    });
  };

  /**
   * Moves a sheet music page earlier or later in the merge sequence.
   */
  const movePageOrder = (index: number, delta: -1 | 1) => {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= orderedIds.length) return;
    setOrderedIds((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
  };

  /**
   * Merges the selected sheet images into a single Firestore-safe page payload and persists it.
   */
  const handleConfirm = async () => {
    if (selectedOrderedPages.length < 2 || exceedsSheetLimit || isMerging) return;
    setIsMerging(true);
    setErrorMessage(null);
    try {
      const payload = await mergeSheetMusicPagesPayload(selectedOrderedPages, mergedTitle);
      await onConfirmMerge({
        mergedTitle: payload.title,
        scanImageDataUrl: payload.scanImageDataUrl,
        diagrams: payload.diagrams,
        scoreData: payload.scoreData,
        sourcePageIds: selectedOrderedPages.map((p) => p.id),
        removeSourcePages,
      });
      onClose();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to merge sheet music pages.');
      setIsMerging(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Merge sheet music photos into one page"
      className="fixed inset-0 z-50 bg-[#101E38]/70 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-2xl max-h-[90vh] bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-[#DED9CE] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#ECE9E0] text-[#9B6B2F] flex items-center justify-center shrink-0">
              <Layers className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-serif text-lg sm:text-xl font-semibold text-[#101E38] truncate">
                Merge Sheet Music Pages
              </h2>
              <p className="text-xs text-[#4E5B73]">
                Combine multipage score photos into one continuous page in this lesson
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isMerging}
            onClick={onClose}
            aria-label="Close merge sheets modal"
            className="min-h-[40px] min-w-[40px] rounded-xl text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0] flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Configuration Body */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-5">
          {/* Merged Sheet Title */}
          <label className="block space-y-1.5 text-xs font-medium text-[#4E5B73]">
            <span>Merged Page Title</span>
            <input
              type="text"
              value={mergedTitle}
              maxLength={160}
              onChange={(e) => setMergedTitle(e.target.value)}
              placeholder="e.g. Minuet in G Major (Complete)"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-sm font-medium text-[#101E38] focus:outline-none focus:border-[#101E38]"
            />
          </label>

          {/* Page Selection & Ordering List with Thumbnails */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-[#4E5B73]">
              <span className="font-medium text-[#101E38]">
                Select &amp; Order Pages ({selectedOrderedPages.length} selected ·{' '}
                {combinedPreviewSheets.length}{' '}
                {combinedPreviewSheets.length === 1 ? 'sheet' : 'sheets'})
              </span>
              <span>Use arrows to set page order</span>
            </div>

            <div className="space-y-2">
              {orderedPages.map((page, idx) => {
                const isSelected = selectedIds.has(page.id);
                const selectedRank = isSelected
                  ? selectedOrderedPages.findIndex((p) => p.id === page.id) + 1
                  : null;
                const pageSheets = getSheetImagesFromPage(page);
                const thumbSrc = pageSheets[0]?.imageDataUrl;

                return (
                  <div
                    key={page.id}
                    className={`rounded-xl border p-2.5 sm:p-3 flex items-center justify-between gap-3 transition-colors ${
                      isSelected
                        ? 'border-[#101E38]/35 bg-[#F7F6F2]'
                        : 'border-[#DED9CE] bg-[#FDFCF9] opacity-65'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSelection(page.id)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <span
                        className={`w-6 h-6 rounded-lg flex items-center justify-center border shrink-0 transition-colors ${
                          isSelected
                            ? 'bg-[#101E38] border-[#101E38] text-white'
                            : 'border-[#C7C0B2] bg-white'
                        }`}
                      >
                        {isSelected && <Check className="w-3.5 h-3.5" />}
                      </span>

                      {thumbSrc && (
                        <img
                          src={thumbSrc}
                          alt=""
                          aria-hidden="true"
                          className="w-11 h-14 object-cover rounded-lg border border-[#DED9CE] bg-white shrink-0"
                        />
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <FileMusic className="w-3.5 h-3.5 text-[#9B6B2F] shrink-0" />
                          <p className="text-sm font-semibold text-[#101E38] truncate">
                            {page.scoreData.title || page.title}
                          </p>
                        </div>
                        <p className="text-xs text-[#4E5B73] truncate">
                          Page {page.pageNumber}
                          {pageSheets.length > 1 ? ` · ${pageSheets.length} sheets` : ' · 1 sheet'}
                          {page.scoreData.composer ? ` · ${page.scoreData.composer}` : ''}
                        </p>
                      </div>

                      {selectedRank !== null && (
                        <span className="font-mono text-xs text-[#9B6B2F] font-semibold px-2 py-0.5 rounded-md bg-[#ECE9E0] shrink-0">
                          Part {selectedRank}
                        </span>
                      )}
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => movePageOrder(idx, -1)}
                        aria-label={`Move ${page.title} earlier`}
                        className="min-h-[38px] min-w-[38px] rounded-lg border border-[#DED9CE] bg-[#FDFCF9] text-[#101E38] hover:bg-[#ECE9E0] disabled:opacity-30 flex items-center justify-center cursor-pointer"
                      >
                        <ChevronUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === orderedPages.length - 1}
                        onClick={() => movePageOrder(idx, 1)}
                        aria-label={`Move ${page.title} later`}
                        className="min-h-[38px] min-w-[38px] rounded-lg border border-[#DED9CE] bg-[#FDFCF9] text-[#101E38] hover:bg-[#ECE9E0] disabled:opacity-30 flex items-center justify-center cursor-pointer"
                      >
                        <ChevronDown className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Keep vs Replace Source Pages Option */}
          <div className="rounded-xl border border-[#DED9CE] bg-[#F7F6F2] p-3.5 space-y-2">
            <p className="text-xs font-semibold text-[#101E38]">After Merging</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRemoveSourcePages(false)}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-left text-xs transition-colors cursor-pointer ${
                  !removeSourcePages
                    ? 'border-[#101E38] bg-[#FDFCF9] text-[#101E38]'
                    : 'border-[#DED9CE] text-[#4E5B73] hover:bg-[#FDFCF9]'
                }`}
              >
                <p className="font-semibold">Keep individual pages</p>
                <p className="opacity-75">Adds the merged page alongside the originals</p>
              </button>
              <button
                type="button"
                onClick={() => setRemoveSourcePages(true)}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-left text-xs transition-colors cursor-pointer ${
                  removeSourcePages
                    ? 'border-[#101E38] bg-[#FDFCF9] text-[#101E38]'
                    : 'border-[#DED9CE] text-[#4E5B73] hover:bg-[#FDFCF9]'
                }`}
              >
                <p className="font-semibold">Replace individual pages</p>
                <p className="opacity-75">Removes the separate source pages after merging</p>
              </button>
            </div>
          </div>

          {/* Optional Stacked Visual Preview */}
          {combinedPreviewSheets.length >= 2 && (
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => setShowPreview((v) => !v)}
                className="min-h-[40px] px-3.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-xs font-medium text-[#101E38] hover:bg-[#ECE9E0] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{showPreview ? 'Hide Combined Preview' : 'Preview Combined Sheets'}</span>
              </button>

              {showPreview && (
                <div className="rounded-xl border border-[#DED9CE] bg-white p-3 max-h-[340px] overflow-y-auto space-y-3">
                  {combinedPreviewSheets.map((sheet, idx) => (
                    <div key={`${sheet.id}_${idx}`} className="space-y-1">
                      <p className="text-[11px] font-mono text-[#4E5B73]">
                        Sheet {idx + 1} of {combinedPreviewSheets.length}
                      </p>
                      <img
                        src={sheet.imageDataUrl}
                        alt={sheet.label}
                        className="w-full h-auto rounded-lg border border-[#ECE9E0]"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {exceedsSheetLimit && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900"
            >
              A single merged page can hold up to {MAX_SHEETS_PER_PAGE} sheets. Please deselect
              some pages ({combinedPreviewSheets.length} selected).
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800"
            >
              {errorMessage}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-5 sm:px-6 py-4 border-t border-[#DED9CE] bg-[#F7F6F2] flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-[#4E5B73]">
            {selectedOrderedPages.length < 2
              ? 'Select at least 2 sheet music pages to merge.'
              : `Ready to merge ${combinedPreviewSheets.length} sheets into one continuous page.`}
          </p>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={isMerging}
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-xl border border-[#DED9CE] bg-[#FDFCF9] text-sm font-medium text-[#101E38] hover:bg-[#ECE9E0] disabled:opacity-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={selectedOrderedPages.length < 2 || exceedsSheetLimit || isMerging}
              onClick={() => void handleConfirm()}
              className="min-h-[44px] px-5 rounded-xl bg-[#101E38] text-[#F7F6F2] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#1A2D52] disabled:opacity-45 cursor-pointer"
            >
              {isMerging ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Layers className="w-4 h-4" />
              )}
              <span>{isMerging ? 'Merging…' : 'Merge into One Page'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
