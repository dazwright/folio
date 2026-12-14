import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  FileMusic,
  GripVertical,
  Layers,
  Maximize2,
  Pencil,
  PenTool,
  Plus,
  Save,
  ScanText,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Lesson,
  LessonPage,
  PageType,
  PracticeItem,
  ScoreData,
} from '../types/folio';
import type { MetronomeController } from '../hooks/useMetronome';
import { CombinedNotePage } from './CombinedNotePage';
import { ScannedNotePage } from './ScannedNotePage';
import { SheetMusicPage } from './SheetMusicPage';
import { PracticeModeOverlay } from './PracticeModeOverlay';
import { LessonPracticeNotesSection } from './LessonPracticeNotesSection';
import { MergeScoresModal } from './MergeScoresModal';

interface LessonWorkspaceProps {
  lesson: Lesson;
  pages: LessonPage[];
  masterPracticeItems: PracticeItem[];
  initialPageId?: string;
  loadingPages: boolean;
  onBackToIndex: () => void;
  onRenameLesson: (lesson: Lesson, newTitle: string, newInstrument: string) => Promise<void>;
  onSaveLessonPracticeNotes: (lesson: Lesson, practiceNotes: string) => Promise<void>;
  onAddExtractedPracticeItems: (
    items: { text: string; targetBpm: number }[],
    lesson: Lesson
  ) => Promise<number>;
  onAddPage: (
    pageType: PageType,
    overrides?: Partial<Pick<LessonPage, 'title' | 'textContent' | 'diagrams'>>
  ) => Promise<LessonPage | null>;
  onSavePage: (page: LessonPage) => Promise<void>;
  onDeletePage: (pageId: string) => Promise<void>;
  onReorderPages: (orderedPages: LessonPage[]) => Promise<void>;
  onMergeScorePages: (params: {
    mergedTitle: string;
    mergedScoreData: ScoreData;
    sourcePageIds: string[];
    removeSourcePages: boolean;
  }) => Promise<LessonPage | null>;
  metronome: MetronomeController;
}

/**
 * Returns the compact icon for a given page modality inside the page filmstrip.
 */
function renderPageTypeIcon(type: PageType) {
  switch (type) {
    case 'sheet_music':
      return <FileMusic className="w-3.5 h-3.5 text-[#9B6B2F] shrink-0" />;
    case 'pencil':
      return <PenTool className="w-3.5 h-3.5 shrink-0" />;
    case 'scanned_note':
      return <ScanText className="w-3.5 h-3.5 shrink-0" />;
    default:
      return <BookOpen className="w-3.5 h-3.5 shrink-0" />;
  }
}

/**
 * Multi-page workspace for an active Folio music lesson. Manages page switching,
 * adding pages of any modality, debounced autosave, inline lesson/page renaming,
 * and launching Full-Screen Practice Mode for scanned sheet music.
 */
export const LessonWorkspace: React.FC<LessonWorkspaceProps> = ({
  lesson,
  pages,
  masterPracticeItems,
  initialPageId,
  loadingPages,
  onBackToIndex,
  onRenameLesson,
  onSaveLessonPracticeNotes,
  onAddExtractedPracticeItems,
  onAddPage,
  onSavePage,
  onDeletePage,
  onReorderPages,
  onMergeScorePages,
  metronome,
}) => {
  const [activePageId, setActivePageId] = useState<string>(initialPageId || pages[0]?.id || '');
  const [localPage, setLocalPage] = useState<LessonPage | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [showAddPageMenu, setShowAddPageMenu] = useState(false);
  const [editingLessonHeader, setEditingLessonHeader] = useState(false);
  const [draftLessonTitle, setDraftLessonTitle] = useState(lesson.title);
  const [draftInstrument, setDraftInstrument] = useState(lesson.instrument);
  const [confirmDeletePage, setConfirmDeletePage] = useState(false);
  const [practiceOpen, setPracticeOpen] = useState(false);
  const [mergeModalOpen, setMergeModalOpen] = useState(false);
  const [draggingPageId, setDraggingPageId] = useState<string | null>(null);
  const [draftOrderIds, setDraftOrderIds] = useState<string[] | null>(null);

  const autosaveTimerRef = useRef<number | null>(null);
  const localPageRef = useRef<LessonPage | null>(null);
  const appliedInitialPageRef = useRef<string | undefined>(undefined);
  const filmstripRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const draftOrderRef = useRef<string[] | null>(null);
  const draggingPageIdRef = useRef<string | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  localPageRef.current = localPage;

  // Apply explicit navigation target (from Search or Lesson creation) once per new initialPageId
  useEffect(() => {
    if (!initialPageId || initialPageId === appliedInitialPageRef.current) return;
    const match = pages.find((p) => p.id === initialPageId);
    if (match) {
      appliedInitialPageRef.current = initialPageId;
      setActivePageId(match.id);
      setLocalPage(match);
      setIsDirty(false);
      setConfirmDeletePage(false);
    }
  }, [initialPageId, pages]);

  // Keep active page valid when pages finish loading, reorder, change lesson, or a page is deleted
  useEffect(() => {
    if (pages.length === 0) {
      setActivePageId('');
      setLocalPage(null);
      return;
    }

    const currentMatch = pages.find((p) => p.id === activePageId);
    if (!currentMatch) {
      const fallback = pages.find((p) => p.id === initialPageId) ?? pages[0];
      setActivePageId(fallback.id);
      setLocalPage(fallback);
      setIsDirty(false);
      setConfirmDeletePage(false);
    } else if (!localPageRef.current || localPageRef.current.id !== currentMatch.id) {
      setLocalPage(currentMatch);
      setIsDirty(false);
      setConfirmDeletePage(false);
    } else if (localPageRef.current.pageNumber !== currentMatch.pageNumber) {
      setLocalPage((prev) => (prev ? { ...prev, pageNumber: currentMatch.pageNumber } : prev));
    }
  }, [pages, activePageId, initialPageId]);

  useEffect(() => {
    setDraftLessonTitle(lesson.title);
    setDraftInstrument(lesson.instrument);
  }, [lesson.title, lesson.instrument]);

  /**
   * Flushes any pending unsaved page edits immediately to Firestore.
   */
  const flushSave = async (pageToSave?: LessonPage | null) => {
    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    const target = pageToSave ?? localPageRef.current;
    if (!target) return;
    setIsSaving(true);
    try {
      await onSavePage(target);
      setIsDirty(false);
    } finally {
      setIsSaving(false);
    }
  };

  /**
   * Handles local edits to the active page and schedules a debounced 1.2s cloud save.
   */
  const handlePagePatch = (patch: Partial<LessonPage>) => {
    setLocalPage((prev) => {
      if (!prev) return prev;
      const next = { ...prev, ...patch };
      localPageRef.current = next;
      setIsDirty(true);

      if (autosaveTimerRef.current) {
        window.clearTimeout(autosaveTimerRef.current);
      }
      autosaveTimerRef.current = window.setTimeout(() => {
        void flushSave(localPageRef.current);
      }, 1200);

      return next;
    });
  };

  // Clear pending debounce timer on unmount
  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current) {
        window.clearTimeout(autosaveTimerRef.current);
      }
    };
  }, []);

  /**
   * Switches to another page in the lesson after flushing any unsaved edits.
   */
  const handleSelectPage = async (targetPageId: string) => {
    if (targetPageId === activePageId) return;
    if (isDirty) {
      try {
        await flushSave();
      } catch (err) {
        console.error('Failed to flush page before switching:', err);
      }
    }
    const found = pages.find((p) => p.id === targetPageId);
    if (found) {
      setActivePageId(found.id);
      setLocalPage(found);
      setIsDirty(false);
      setConfirmDeletePage(false);
    }
  };

  /**
   * Creates a new page of the selected modality and navigates straight to it.
   */
  const handleCreateNewPage = async (
    pageType: PageType,
    overrides?: Partial<Pick<LessonPage, 'title' | 'textContent' | 'diagrams'>>
  ) => {
    setShowAddPageMenu(false);
    if (isDirty) {
      try {
        await flushSave();
      } catch (err) {
        console.error('Failed to flush page before adding new page:', err);
      }
    }
    const created = await onAddPage(pageType, overrides);
    if (created) {
      setActivePageId(created.id);
      setLocalPage(created);
      setIsDirty(false);
      setConfirmDeletePage(false);
    }
  };

  /**
   * Saves updated lesson title and instrument metadata.
   */
  const handleCommitLessonHeader = async () => {
    const cleaned = draftLessonTitle.trim();
    if (cleaned) {
      await onRenameLesson(lesson, cleaned, draftInstrument.trim());
    }
    setEditingLessonHeader(false);
  };

  const sheetMusicPages = useMemo(
    () =>
      pages
        .map((p) => (localPage && p.id === localPage.id ? localPage : p))
        .filter((p) => p.pageType === 'sheet_music' && (p.scoreData.abcNotation.trim() || p.scanImageDataUrl)),
    [pages, localPage]
  );

  const digitalSheetMusicPages = useMemo(
    () => sheetMusicPages.filter((p) => p.scoreData.abcNotation.trim().length > 0),
    [sheetMusicPages]
  );

  /**
   * Flushes any pending edits and opens the Merge Scores modal for multi-page sheet music.
   */
  const handleOpenMergeScores = async () => {
    if (isDirty) {
      try {
        await flushSave();
      } catch (err) {
        console.error('Failed to flush edits before merging scores:', err);
      }
    }
    setMergeModalOpen(true);
  };

  /**
   * Persists the merged continuous sheet music page and navigates directly to it.
   */
  const handleConfirmMergeScores = async (params: {
    mergedTitle: string;
    mergedScoreData: ScoreData;
    sourcePageIds: string[];
    removeSourcePages: boolean;
  }) => {
    const mergedPage = await onMergeScorePages(params);
    if (mergedPage) {
      setActivePageId(mergedPage.id);
      setLocalPage(mergedPage);
      setIsDirty(false);
      setConfirmDeletePage(false);
    }
  };

  const displayedPages = useMemo(() => {
    if (!draftOrderIds) return pages;
    const byId = new Map<string, LessonPage>(pages.map((p) => [p.id, p]));
    const ordered: LessonPage[] = [];
    for (const id of draftOrderIds) {
      const found = byId.get(id);
      if (found) ordered.push(found);
    }
    for (const p of pages) {
      if (!draftOrderIds.includes(p.id)) ordered.push(p);
    }
    return ordered;
  }, [pages, draftOrderIds]);

  /**
   * Moves a dragged page ID to a target index inside the current draft order array.
   */
  const moveDraggedPageToIndex = (dragId: string, targetIndex: number) => {
    const current = draftOrderRef.current ?? pages.map((p) => p.id);
    const fromIndex = current.indexOf(dragId);
    if (fromIndex < 0 || targetIndex < 0 || targetIndex >= current.length || fromIndex === targetIndex) {
      return;
    }
    const next = [...current];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(targetIndex, 0, moved);
    draftOrderRef.current = next;
    setDraftOrderIds(next);
  };

  /**
   * Finalizes an active drag operation and persists the reordered pages if the order changed.
   */
  const commitDraftPageOrder = () => {
    const finalIds = draftOrderRef.current;
    draggingPageIdRef.current = null;
    draftOrderRef.current = null;
    activePointerIdRef.current = null;
    setDraggingPageId(null);
    setDraftOrderIds(null);

    if (!finalIds || finalIds.length !== pages.length) return;
    const changed = finalIds.some((id, idx) => pages[idx]?.id !== id);
    if (!changed) return;

    const byId = new Map<string, LessonPage>(pages.map((p) => [p.id, p]));
    const reordered = finalIds
      .map((id, idx) => {
        const page = byId.get(id);
        return page ? { ...page, pageNumber: idx + 1 } : null;
      })
      .filter((p): p is LessonPage => p !== null);

    if (reordered.length === pages.length) {
      const activeNewIndex = reordered.findIndex((p) => p.id === localPageRef.current?.id);
      if (activeNewIndex >= 0) {
        setLocalPage((prev) => (prev ? { ...prev, pageNumber: activeNewIndex + 1 } : prev));
      }
      void onReorderPages(reordered);
    }
  };

  /**
   * Begins touch/Apple Pencil/mouse pointer dragging from a page tab's grip handle.
   */
  const handleHandlePointerDown = (
    e: React.PointerEvent<HTMLSpanElement>,
    pageId: string
  ) => {
    if (pages.length < 2) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointerIdRef.current = e.pointerId;
    draggingPageIdRef.current = pageId;
    const initialIds = pages.map((p) => p.id);
    draftOrderRef.current = initialIds;
    setDraggingPageId(pageId);
    setDraftOrderIds(initialIds);
  };

  /**
   * Tracks horizontal pointer movement across page tabs and swaps positions live.
   */
  const handleHandlePointerMove = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (activePointerIdRef.current !== e.pointerId || !draggingPageIdRef.current) return;
    const dragId = draggingPageIdRef.current;
    const current = draftOrderRef.current;
    if (!current) return;

    // Gently auto-scroll the filmstrip when dragging near its left or right edge
    const strip = filmstripRef.current;
    if (strip) {
      const stripRect = strip.getBoundingClientRect();
      if (e.clientX < stripRect.left + 44) {
        strip.scrollLeft -= 12;
      } else if (e.clientX > stripRect.right - 44) {
        strip.scrollLeft += 12;
      }
    }

    const fromIndex = current.indexOf(dragId);
    if (fromIndex < 0) return;

    if (fromIndex > 0) {
      const prevEl = tabRefs.current[current[fromIndex - 1]];
      if (prevEl) {
        const rect = prevEl.getBoundingClientRect();
        if (e.clientX < rect.left + rect.width / 2) {
          moveDraggedPageToIndex(dragId, fromIndex - 1);
          return;
        }
      }
    }

    if (fromIndex < current.length - 1) {
      const nextEl = tabRefs.current[current[fromIndex + 1]];
      if (nextEl) {
        const rect = nextEl.getBoundingClientRect();
        if (e.clientX > rect.left + rect.width / 2) {
          moveDraggedPageToIndex(dragId, fromIndex + 1);
        }
      }
    }
  };

  /**
   * Completes pointer-based page dragging when the user lifts their finger or mouse.
   */
  const handleHandlePointerUp = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    commitDraftPageOrder();
  };

  /**
   * Starts desktop HTML5 drag-and-drop when dragging anywhere on a page tab.
   */
  const handleTabDragStart = (e: React.DragEvent<HTMLDivElement>, pageId: string) => {
    if (pages.length < 2 || activePointerIdRef.current !== null) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', pageId);
    draggingPageIdRef.current = pageId;
    const initialIds = pages.map((p) => p.id);
    draftOrderRef.current = initialIds;
    setDraggingPageId(pageId);
    setDraftOrderIds(initialIds);
  };

  /**
   * Repositions the dragged page tab as the desktop cursor moves over another tab.
   */
  const handleTabDragOver = (e: React.DragEvent<HTMLDivElement>, targetPageId: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const dragId = draggingPageIdRef.current;
    const current = draftOrderRef.current;
    if (!dragId || !current || dragId === targetPageId) return;

    const fromIndex = current.indexOf(dragId);
    const targetIndex = current.indexOf(targetPageId);
    if (fromIndex < 0 || targetIndex < 0) return;

    const targetRect = e.currentTarget.getBoundingClientRect();
    const midpoint = targetRect.left + targetRect.width / 2;
    if (fromIndex < targetIndex && e.clientX < midpoint) return;
    if (fromIndex > targetIndex && e.clientX > midpoint) return;

    moveDraggedPageToIndex(dragId, targetIndex);
  };

  const activeIndex = displayedPages.findIndex((p) => p.id === activePageId);
  const practiceInitialIndex = useMemo(() => {
    const idx = sheetMusicPages.findIndex((p) => p.id === activePageId);
    return idx >= 0 ? idx : 0;
  }, [sheetMusicPages, activePageId]);

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-8 pt-6 pb-20 space-y-6">
      {/* Lesson Workspace Header */}
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-[#DED9CE]">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <button
            type="button"
            onClick={async () => {
              if (isDirty) await flushSave();
              onBackToIndex();
            }}
            aria-label="Back to Lesson Index"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-[#DED9CE] bg-[#FDFCF9] text-[#101E38] hover:bg-[#ECE9E0] transition-colors shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <div className="min-w-0 flex-1">
            {editingLessonHeader ? (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={draftLessonTitle}
                  maxLength={160}
                  autoFocus
                  onChange={(e) => setDraftLessonTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleCommitLessonHeader();
                    if (e.key === 'Escape') setEditingLessonHeader(false);
                  }}
                  className="min-h-[44px] flex-1 min-w-[200px] px-3 rounded-xl border border-[#101E38] bg-white font-serif text-lg font-semibold text-[#101E38] focus:outline-none"
                />
                <input
                  type="text"
                  value={draftInstrument}
                  maxLength={80}
                  placeholder="Instrument"
                  onChange={(e) => setDraftInstrument(e.target.value)}
                  className="min-h-[44px] w-36 px-3 rounded-xl border border-[#DED9CE] bg-white text-sm text-[#101E38] focus:outline-none focus:border-[#101E38]"
                />
                <button
                  type="button"
                  onClick={() => void handleCommitLessonHeader()}
                  aria-label="Save lesson details"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-[#101E38] text-white cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setEditingLessonHeader(false)}
                  aria-label="Cancel editing lesson details"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-[#DED9CE] text-[#4E5B73] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-[#101E38] truncate">
                    {lesson.title}
                  </h1>
                  <button
                    type="button"
                    onClick={() => setEditingLessonHeader(true)}
                    title="Rename lesson"
                    aria-label="Rename lesson"
                    className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0] transition-colors shrink-0 cursor-pointer"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#4E5B73]">
                  {lesson.instrument && (
                    <>
                      <span>{lesson.instrument}</span>
                      <span aria-hidden="true">·</span>
                    </>
                  )}
                  <span className="tabular-nums">
                    {pages.length} {pages.length === 1 ? 'page' : 'pages'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{isSaving ? 'Saving…' : isDirty ? 'Unsaved changes' : 'Saved'}</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Workspace Actions */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {sheetMusicPages.length > 0 && (
            <button
              type="button"
              onClick={async () => {
                if (isDirty) await flushSave();
                setPracticeOpen(true);
              }}
              className="min-h-[44px] px-4 rounded-xl bg-[#9B6B2F] text-white text-sm font-medium inline-flex items-center gap-2 hover:bg-[#825824] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Maximize2 className="w-4 h-4" />
              <span>
                Practice {sheetMusicPages.length > 1 ? `(${sheetMusicPages.length} Scores)` : 'Score'}
              </span>
            </button>
          )}

          {digitalSheetMusicPages.length >= 2 && (
            <button
              type="button"
              onClick={() => void handleOpenMergeScores()}
              className="min-h-[44px] px-3.5 rounded-xl border border-[#DED9CE] bg-[#FDFCF9] text-sm font-medium text-[#101E38] hover:bg-[#ECE9E0] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Layers className="w-4 h-4 text-[#9B6B2F]" />
              <span>Merge Scores</span>
            </button>
          )}

          {isDirty && (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void flushSave()}
              className="min-h-[44px] px-3.5 rounded-xl border border-[#DED9CE] bg-[#FDFCF9] text-sm font-medium text-[#101E38] hover:bg-[#ECE9E0] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>Save</span>
            </button>
          )}

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowAddPageMenu((v) => !v)}
              className="min-h-[44px] px-4 rounded-xl bg-[#101E38] text-[#F7F6F2] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#1A2D52] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Add Page</span>
            </button>

            {showAddPageMenu && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setShowAddPageMenu(false)}
                />
                <div className="absolute right-0 mt-2 w-72 rounded-2xl bg-[#FDFCF9] border border-[#DED9CE] shadow-xl p-2 z-40 space-y-1">
                  <button
                    type="button"
                    onClick={() => void handleCreateNewPage('typed')}
                    className="w-full min-h-[48px] px-3.5 py-2.5 rounded-xl text-left flex items-center gap-3 hover:bg-[#F7F6F2] transition-colors cursor-pointer"
                  >
                    <PenTool className="w-4 h-4 text-[#101E38] shrink-0" />
                    <div>
                      <p className="text-sm font-medium text-[#101E38]">Notes &amp; Apple Pencil</p>
                      <p className="text-xs text-[#4E5B73]">
                        Type notes, sketch with Pencil &amp; interpret ink
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateNewPage('scanned_note')}
                    className="w-full min-h-[48px] px-3.5 py-2.5 rounded-xl text-left flex items-center gap-3 hover:bg-[#F7F6F2] transition-colors cursor-pointer"
                  >
                    <ScanText className="w-4 h-4 text-[#101E38] shrink-0" />
                    <div>
                      <p className="text-sm font-medium text-[#101E38]">Scan Handwritten Notes</p>
                      <p className="text-xs text-[#4E5B73]">
                        Crop photo, intelligent OCR + diagram cropping
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateNewPage('sheet_music')}
                    className="w-full min-h-[48px] px-3.5 py-2.5 rounded-xl text-left flex items-center gap-3 hover:bg-[#F7F6F2] transition-colors cursor-pointer"
                  >
                    <FileMusic className="w-4 h-4 text-[#9B6B2F] shrink-0" />
                    <div>
                      <p className="text-sm font-medium text-[#101E38]">Scan Sheet Music</p>
                      <p className="text-xs text-[#4E5B73]">
                        Editable digital score &amp; practice view
                      </p>
                    </div>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Dedicated Lesson Practice Notes Section */}
      <LessonPracticeNotesSection
        lesson={lesson}
        masterPracticeItems={masterPracticeItems}
        onSavePracticeNotes={onSaveLessonPracticeNotes}
        onAddExtractedItems={onAddExtractedPracticeItems}
      />

      {/* Multi-Page Navigation Filmstrip with Drag-to-Reorder */}
      {!loadingPages && displayedPages.length > 0 && (
        <div className="space-y-1.5">
          <nav
            aria-label="Lesson pages"
            className="flex items-center gap-2 pb-1"
          >
            <button
              type="button"
              disabled={activeIndex <= 0}
              onClick={() => {
                if (activeIndex > 0) void handleSelectPage(displayedPages[activeIndex - 1].id);
              }}
              aria-label="Previous page"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-[#DED9CE] bg-[#FDFCF9] text-[#101E38] hover:bg-[#ECE9E0] disabled:opacity-35 shrink-0 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div
              ref={filmstripRef}
              className="flex items-center gap-1.5 overflow-x-auto flex-1 py-0.5"
            >
              {displayedPages.map((p, index) => {
                const isActive = p.id === activePageId;
                const isDragging = p.id === draggingPageId;
                const displayTitle = isActive && localPage ? localPage.title : p.title;
                return (
                  <div
                    key={p.id}
                    ref={(el) => {
                      tabRefs.current[p.id] = el;
                    }}
                    draggable={displayedPages.length > 1}
                    onDragStart={(e) => handleTabDragStart(e, p.id)}
                    onDragOver={(e) => handleTabDragOver(e, p.id)}
                    onDrop={(e) => {
                      e.preventDefault();
                      commitDraftPageOrder();
                    }}
                    onDragEnd={() => commitDraftPageOrder()}
                    className={`min-h-[44px] rounded-xl inline-flex items-center text-xs sm:text-sm font-medium transition-all whitespace-nowrap shrink-0 max-w-[240px] select-none ${
                      isActive
                        ? 'bg-[#101E38] text-[#F7F6F2]'
                        : 'bg-[#FDFCF9] border border-[#DED9CE] text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0]'
                    } ${
                      isDragging
                        ? 'scale-[1.03] shadow-md ring-2 ring-[#9B6B2F] opacity-95 z-10'
                        : ''
                    }`}
                  >
                    {displayedPages.length > 1 && (
                      <span
                        role="button"
                        tabIndex={-1}
                        aria-label={`Drag to reorder page ${index + 1}: ${displayTitle}`}
                        title="Drag to reorder"
                        onPointerDown={(e) => handleHandlePointerDown(e, p.id)}
                        onPointerMove={handleHandlePointerMove}
                        onPointerUp={handleHandlePointerUp}
                        onPointerCancel={handleHandlePointerUp}
                        className={`min-h-[44px] pl-2 pr-1 inline-flex items-center justify-center touch-none cursor-grab active:cursor-grabbing ${
                          isActive ? 'text-[#F7F6F2]/70 hover:text-white' : 'text-[#7C8699] hover:text-[#101E38]'
                        }`}
                      >
                        <GripVertical className="w-3.5 h-3.5" />
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleSelectPage(p.id)}
                      className={`min-h-[44px] ${
                        displayedPages.length > 1 ? 'pl-1 pr-3.5' : 'px-3.5'
                      } inline-flex items-center gap-2 min-w-0 cursor-pointer`}
                    >
                      <span className="font-mono text-xs opacity-70 tabular-nums">
                        {index + 1}.
                      </span>
                      {renderPageTypeIcon(p.pageType)}
                      <span className="truncate">{displayTitle}</span>
                    </button>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              disabled={activeIndex < 0 || activeIndex >= displayedPages.length - 1}
              onClick={() => {
                if (activeIndex >= 0 && activeIndex < displayedPages.length - 1) {
                  void handleSelectPage(displayedPages[activeIndex + 1].id);
                }
              }}
              aria-label="Next page"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-[#DED9CE] bg-[#FDFCF9] text-[#101E38] hover:bg-[#ECE9E0] disabled:opacity-35 shrink-0 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </nav>
          {displayedPages.length > 1 && (
            <p className="text-[11px] text-[#7C8699] pl-12">
              {draggingPageId
                ? 'Drop page in its new position…'
                : 'Drag the grip handles to reorder pages'}
            </p>
          )}
        </div>
      )}

      {/* Active Page Title Bar & Content Editor */}
      {loadingPages ? (
        <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-10 animate-pulse space-y-4">
          <div className="h-6 bg-[#ECE9E0] rounded w-1/3" />
          <div className="h-64 bg-[#ECE9E0] rounded-xl" />
        </div>
      ) : localPage ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              type="text"
              value={localPage.title}
              maxLength={160}
              onChange={(e) => handlePagePatch({ title: e.target.value })}
              placeholder="Page heading…"
              className="flex-1 min-w-[200px] min-h-[44px] bg-transparent font-serif text-xl sm:text-2xl font-semibold text-[#101E38] border-b border-transparent hover:border-[#DED9CE] focus:border-[#101E38] focus:outline-none transition-colors"
            />

            {pages.length > 1 && (
              <div className="shrink-0">
                {confirmDeletePage ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        setConfirmDeletePage(false);
                        await onDeletePage(localPage.id);
                      }}
                      className="min-h-[40px] px-3 rounded-xl bg-red-700 text-white text-xs font-medium hover:bg-red-800 cursor-pointer"
                    >
                      Remove Page {localPage.pageNumber}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeletePage(false)}
                      className="min-h-[40px] px-3 rounded-xl border border-[#DED9CE] text-xs font-medium text-[#4E5B73] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeletePage(true)}
                    aria-label="Delete current page"
                    className="min-h-[40px] px-3 rounded-xl text-xs font-medium text-[#4E5B73] hover:text-red-700 hover:bg-red-50 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Page</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {(localPage.pageType === 'typed' || localPage.pageType === 'pencil') && (
            <CombinedNotePage key={localPage.id} page={localPage} onChange={handlePagePatch} />
          )}

          {localPage.pageType === 'scanned_note' && (
            <ScannedNotePage key={localPage.id} page={localPage} onChange={handlePagePatch} />
          )}

          {localPage.pageType === 'sheet_music' && (
            <SheetMusicPage
              key={localPage.id}
              page={localPage}
              onChange={handlePagePatch}
              metronome={metronome}
              canMergeScores={digitalSheetMusicPages.length >= 2}
              onOpenMergeScores={() => void handleOpenMergeScores()}
              onEnterPracticeMode={async () => {
                if (isDirty) await flushSave();
                setPracticeOpen(true);
              }}
            />
          )}
        </section>
      ) : null}

      {/* Merge Multiple Sheet Music Pages Modal */}
      {mergeModalOpen && digitalSheetMusicPages.length >= 2 && (
        <MergeScoresModal
          scorePages={digitalSheetMusicPages}
          onClose={() => setMergeModalOpen(false)}
          onConfirmMerge={handleConfirmMergeScores}
        />
      )}

      {/* Full-Screen Sheet Music Practice Overlay */}
      {practiceOpen && sheetMusicPages.length > 0 && (
        <PracticeModeOverlay
          lessonTitle={lesson.title}
          pages={sheetMusicPages}
          initialIndex={practiceInitialIndex}
          metronome={metronome}
          onClose={() => setPracticeOpen(false)}
        />
      )}
    </main>
  );
};
