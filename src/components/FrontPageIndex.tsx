import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  FileMusic,
  GripVertical,
  Pencil,
  Plus,
  ScanText,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { Lesson, PageType, PracticeItem } from '../types/folio';
import { MasterPracticeList } from './MasterPracticeList';

interface FrontPageIndexProps {
  lessons: Lesson[];
  loading: boolean;
  isCreating: boolean;
  practiceItems: PracticeItem[];
  loadingPracticeItems: boolean;
  onOpenLesson: (lessonId: string) => void;
  onCreateLesson: (initialPageType?: PageType) => void;
  onRenameLesson: (lesson: Lesson, newTitle: string) => Promise<void>;
  onDeleteLesson: (lessonId: string) => Promise<void>;
  onReorderLessons: (orderedLessons: Lesson[]) => Promise<void>;
  onLoadSampleLesson: () => Promise<void>;
  onOpenSearch: () => void;
  onTogglePracticeItem: (item: PracticeItem) => Promise<void>;
  onAddPracticeItem: (text: string, targetBpm: number) => Promise<void>;
  onUpdatePracticeItem: (itemId: string, text: string, targetBpm: number) => Promise<void>;
  onDeletePracticeItem: (itemId: string) => Promise<void>;
  onResetPracticeToday: () => Promise<void>;
  onStartMetronomeAtBpm: (bpm: number) => void;
}

/**
 * Formats a Firestore Timestamp into a concise archival date string for the Front Page Index.
 */
function formatIndexDate(lesson: Lesson): string {
  const ts = lesson.createdAt;
  if (ts && typeof ts.toDate === 'function') {
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(ts.toDate());
  }
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date());
}

/**
 * Front Page Index of the Folio music lesson notebook. Displays the bookplate header,
 * quick lesson capture actions, and an interactive Table of Contents with inline renaming.
 */
export const FrontPageIndex: React.FC<FrontPageIndexProps> = ({
  lessons,
  loading,
  isCreating,
  practiceItems,
  loadingPracticeItems,
  onOpenLesson,
  onCreateLesson,
  onRenameLesson,
  onDeleteLesson,
  onReorderLessons,
  onLoadSampleLesson,
  onOpenSearch,
  onTogglePracticeItem,
  onAddPracticeItem,
  onUpdatePracticeItem,
  onDeletePracticeItem,
  onResetPracticeToday,
  onStartMetronomeAtBpm,
}) => {
  const [filterMode, setFilterMode] = useState<'all' | 'scores'>('all');
  const [editingLessonId, setEditingLessonId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [draggingLessonId, setDraggingLessonId] = useState<string | null>(null);
  const [draftVisibleIds, setDraftVisibleIds] = useState<string[] | null>(null);

  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const draftVisibleIdsRef = useRef<string[] | null>(null);
  const draggingLessonIdRef = useRef<string | null>(null);
  const activePointerIdRef = useRef<number | null>(null);

  const sortedLessons = useMemo(
    () => [...lessons].sort((a, b) => b.sequenceNumber - a.sequenceNumber),
    [lessons]
  );

  const baseVisibleLessons = useMemo(
    () =>
      filterMode === 'scores'
        ? sortedLessons.filter((l) => l.sheetMusicCount > 0)
        : sortedLessons,
    [sortedLessons, filterMode]
  );

  const visibleLessons = useMemo(() => {
    if (!draftVisibleIds) return baseVisibleLessons;
    const byId = new Map<string, Lesson>(baseVisibleLessons.map((l) => [l.id, l]));
    const ordered: Lesson[] = [];
    for (const id of draftVisibleIds) {
      const match = byId.get(id);
      if (match) ordered.push(match);
    }
    for (const lesson of baseVisibleLessons) {
      if (!draftVisibleIds.includes(lesson.id)) ordered.push(lesson);
    }
    return ordered;
  }, [baseVisibleLessons, draftVisibleIds]);

  /**
   * Moves the actively dragged lesson ID to a new vertical index inside the draft order list.
   */
  const moveDraggedLessonToIndex = (dragId: string, targetIndex: number) => {
    const current = draftVisibleIdsRef.current ?? baseVisibleLessons.map((l) => l.id);
    const fromIndex = current.indexOf(dragId);
    if (
      fromIndex < 0 ||
      targetIndex < 0 ||
      targetIndex >= current.length ||
      fromIndex === targetIndex
    ) {
      return;
    }
    const next = [...current];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(targetIndex, 0, moved);
    draftVisibleIdsRef.current = next;
    setDraftVisibleIds(next);
  };

  /**
   * Finalizes an active lesson drag gesture and persists the reordered full lesson list.
   */
  const commitDraftLessonOrder = () => {
    const finalVisibleIds = draftVisibleIdsRef.current;
    draggingLessonIdRef.current = null;
    draftVisibleIdsRef.current = null;
    activePointerIdRef.current = null;
    setDraggingLessonId(null);
    setDraftVisibleIds(null);

    if (!finalVisibleIds || finalVisibleIds.length !== baseVisibleLessons.length) return;
    const changed = finalVisibleIds.some((id, idx) => baseVisibleLessons[idx]?.id !== id);
    if (!changed) return;

    const byId = new Map<string, Lesson>(sortedLessons.map((l) => [l.id, l]));
    const visibleIdSet = new Set(finalVisibleIds);
    let visibleCursor = 0;

    // Splice the reordered visible lessons cleanly back into the exact slots they occupied
    const nextFullOrder = sortedLessons.map((lesson) => {
      if (!visibleIdSet.has(lesson.id)) return lesson;
      const replacement = byId.get(finalVisibleIds[visibleCursor]);
      visibleCursor += 1;
      return replacement ?? lesson;
    });

    void onReorderLessons(nextFullOrder);
  };

  /**
   * Starts touch, Apple Pencil, or mouse vertical dragging from a lesson row's grip handle.
   */
  const handleRowHandlePointerDown = (
    e: React.PointerEvent<HTMLSpanElement>,
    lessonId: string
  ) => {
    if (baseVisibleLessons.length < 2) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointerIdRef.current = e.pointerId;
    draggingLessonIdRef.current = lessonId;
    const initialIds = baseVisibleLessons.map((l) => l.id);
    draftVisibleIdsRef.current = initialIds;
    setDraggingLessonId(lessonId);
    setDraftVisibleIds(initialIds);
  };

  /**
   * Tracks vertical pointer movement across lesson rows and swaps order live.
   */
  const handleRowHandlePointerMove = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (activePointerIdRef.current !== e.pointerId || !draggingLessonIdRef.current) return;
    const dragId = draggingLessonIdRef.current;
    const current = draftVisibleIdsRef.current;
    if (!current) return;

    // Gently auto-scroll viewport when dragging near the top or bottom edge
    if (e.clientY < 72) {
      window.scrollBy(0, -14);
    } else if (e.clientY > window.innerHeight - 72) {
      window.scrollBy(0, 14);
    }

    const fromIndex = current.indexOf(dragId);
    if (fromIndex < 0) return;

    if (fromIndex > 0) {
      const prevEl = rowRefs.current[current[fromIndex - 1]];
      if (prevEl) {
        const rect = prevEl.getBoundingClientRect();
        if (e.clientY < rect.top + rect.height / 2) {
          moveDraggedLessonToIndex(dragId, fromIndex - 1);
          return;
        }
      }
    }

    if (fromIndex < current.length - 1) {
      const nextEl = rowRefs.current[current[fromIndex + 1]];
      if (nextEl) {
        const rect = nextEl.getBoundingClientRect();
        if (e.clientY > rect.top + rect.height / 2) {
          moveDraggedLessonToIndex(dragId, fromIndex + 1);
        }
      }
    }
  };

  /**
   * Completes pointer-based lesson dragging when the user releases the grip handle.
   */
  const handleRowHandlePointerUp = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    commitDraftLessonOrder();
  };

  /**
   * Starts desktop HTML5 drag-and-drop when dragging anywhere on a lesson row.
   */
  const handleRowDragStart = (e: React.DragEvent<HTMLDivElement>, lessonId: string) => {
    if (baseVisibleLessons.length < 2 || activePointerIdRef.current !== null) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', lessonId);
    draggingLessonIdRef.current = lessonId;
    const initialIds = baseVisibleLessons.map((l) => l.id);
    draftVisibleIdsRef.current = initialIds;
    setDraggingLessonId(lessonId);
    setDraftVisibleIds(initialIds);
  };

  /**
   * Updates vertical draft order as a desktop-dragged lesson moves over sibling rows.
   */
  const handleRowDragOver = (e: React.DragEvent<HTMLDivElement>, targetLessonId: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const dragId = draggingLessonIdRef.current;
    const current = draftVisibleIdsRef.current;
    if (!dragId || !current || dragId === targetLessonId) return;

    const fromIndex = current.indexOf(dragId);
    const targetIndex = current.indexOf(targetLessonId);
    if (fromIndex < 0 || targetIndex < 0) return;

    const targetRect = e.currentTarget.getBoundingClientRect();
    const midpoint = targetRect.top + targetRect.height / 2;
    if (fromIndex < targetIndex && e.clientY < midpoint) return;
    if (fromIndex > targetIndex && e.clientY > midpoint) return;

    moveDraggedLessonToIndex(dragId, targetIndex);
  };

  /**
   * Begins inline renaming for the selected lesson row.
   */
  const startRename = (lesson: Lesson, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingLessonId(lesson.id);
    setDraftTitle(lesson.title);
    setConfirmDeleteId(null);
  };

  /**
   * Commits an inline lesson title rename to Firestore.
   */
  const commitRename = async (lesson: Lesson) => {
    const cleaned = draftTitle.trim();
    if (cleaned && cleaned !== lesson.title) {
      await onRenameLesson(lesson, cleaned);
    }
    setEditingLessonId(null);
  };

  const totalPages = lessons.reduce((sum, l) => sum + (l.pageCount || 0), 0);
  const totalScores = lessons.reduce((sum, l) => sum + (l.sheetMusicCount || 0), 0);

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-8 pt-8 pb-20 space-y-10">
      {/* Editorial Front-Page Bookplate Header */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center pb-8 border-b border-[#DED9CE]">
        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center gap-4">
            <img
              src="/assets/aistudio/1797238212217_fe1851b6.jpg"
              alt="Folio Music Lesson Notebook emblem"
              referrerPolicy="no-referrer"
              className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl object-cover border border-[#DED9CE] bg-[#F7F6F2] shrink-0"
            />
            <div>
              <h1 className="font-serif text-3xl sm:text-5xl font-semibold tracking-tight text-[#101E38]">
                Lesson Index
              </h1>
              <p className="text-sm sm:text-base text-[#4E5B73] mt-1">
                {lessons.length} {lessons.length === 1 ? 'lesson' : 'lessons'}
                <span aria-hidden="true" className="mx-2">·</span>
                <span className="tabular-nums">{totalPages}</span>{' '}
                {totalPages === 1 ? 'page' : 'pages'}
                <span aria-hidden="true" className="mx-2">·</span>
                <span className="tabular-nums">{totalScores}</span>{' '}
                {totalScores === 1 ? 'score' : 'scores'}
              </p>
            </div>
          </div>
          <p className="text-sm sm:text-base text-[#4E5B73] max-w-2xl leading-relaxed">
            Tap any entry below to open its pages, add Apple Pencil annotations, scan handwritten
            notes with diagrams, or read formatted sheet music photos full screen.
          </p>
        </div>

        {/* Direct Quick-Start Actions for New Lesson */}
        <div className="lg:col-span-5 bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-[#101E38]">
              Start a New Lesson
            </span>
            <button
              type="button"
              onClick={onOpenSearch}
              className="min-h-[40px] inline-flex items-center gap-1.5 text-xs font-medium text-[#4E5B73] hover:text-[#101E38] transition-colors cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Search all notes</span>
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={isCreating}
              onClick={() => onCreateLesson('typed')}
              className="sm:col-span-2 min-h-[48px] flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-xl bg-[#101E38] text-[#F7F6F2] text-sm font-medium hover:bg-[#1A2D52] disabled:opacity-60 transition-colors cursor-pointer"
            >
              <BookOpen className="w-4 h-4 shrink-0" />
              <span className="truncate">Notes &amp; Apple Pencil</span>
            </button>
            <button
              type="button"
              disabled={isCreating}
              onClick={() => onCreateLesson('scanned_note')}
              className="min-h-[48px] flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] text-sm font-medium hover:bg-[#ECE9E0] disabled:opacity-60 transition-colors cursor-pointer"
            >
              <ScanText className="w-4 h-4 shrink-0" />
              <span className="truncate">Scan Notes</span>
            </button>
            <button
              type="button"
              disabled={isCreating}
              onClick={() => onCreateLesson('sheet_music')}
              className="min-h-[48px] flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] text-sm font-medium hover:bg-[#ECE9E0] disabled:opacity-60 transition-colors cursor-pointer"
            >
              <FileMusic className="w-4 h-4 text-[#9B6B2F] shrink-0" />
              <span className="truncate">Sheet Music</span>
            </button>
          </div>
        </div>
      </section>

      {/* Editable Daily Master Practice List on the Front Page */}
      <MasterPracticeList
        items={practiceItems}
        loading={loadingPracticeItems}
        onToggleToday={onTogglePracticeItem}
        onAddItem={onAddPracticeItem}
        onUpdateItem={onUpdatePracticeItem}
        onDeleteItem={onDeletePracticeItem}
        onResetToday={onResetPracticeToday}
        onOpenLesson={onOpenLesson}
        onStartMetronomeAtBpm={onStartMetronomeAtBpm}
      />

      {/* Filter Controls for Lesson Table of Contents */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#101E38]">
              Lessons
            </h2>
            {visibleLessons.length > 1 && (
              <p className="text-xs text-[#7C8699] mt-0.5">
                {draggingLessonId
                  ? 'Drop lesson in its new position…'
                  : 'Drag the grip handles to reorder lessons'}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center p-1 rounded-xl bg-[#ECE9E0]">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`min-h-[40px] px-4 py-1.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  filterMode === 'all'
                    ? 'bg-[#FDFCF9] text-[#101E38] shadow-xs'
                    : 'text-[#4E5B73] hover:text-[#101E38]'
                }`}
              >
                All Lessons
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('scores')}
                className={`min-h-[40px] px-4 py-1.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  filterMode === 'scores'
                    ? 'bg-[#FDFCF9] text-[#101E38] shadow-xs'
                    : 'text-[#4E5B73] hover:text-[#101E38]'
                }`}
              >
                With Sheet Music
              </button>
            </div>
          </div>
        </div>

        {/* Table of Contents List */}
        {loading ? (
          <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl divide-y divide-[#ECE9E0]">
            {[1, 2, 3].map((row) => (
              <div key={row} className="p-6 animate-pulse flex items-center gap-5">
                <div className="flex-1 space-y-2.5">
                  <div className="h-5 bg-[#ECE9E0] rounded w-1/3" />
                  <div className="h-4 bg-[#ECE9E0] rounded w-2/3" />
                </div>
              </div>
            ))}
          </div>
        ) : visibleLessons.length === 0 ? (
          <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl px-6 py-14 text-center space-y-5">
            <div className="max-w-md mx-auto space-y-2">
              <h2 className="font-serif text-2xl font-semibold text-[#101E38]">
                {filterMode === 'scores'
                  ? 'No lessons with sheet music yet'
                  : 'Your Folio notebook is ready'}
              </h2>
              <p className="text-sm text-[#4E5B73] leading-relaxed">
                {filterMode === 'scores'
                  ? 'Photograph or upload sheet music inside any lesson to crop, straighten, and format it for crisp reading and full-screen practice.'
                  : 'Create your first music lesson or load a sample piano lesson with a two-page Minuet sheet to explore practice mode.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                disabled={isCreating}
                onClick={() => onCreateLesson('typed')}
                className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#101E38] text-[#F7F6F2] text-sm font-medium hover:bg-[#1A2D52] transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Create New Lesson</span>
              </button>
              {lessons.length === 0 && (
                <button
                  type="button"
                  disabled={isCreating}
                  onClick={onLoadSampleLesson}
                  className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] text-sm font-medium hover:bg-[#ECE9E0] transition-colors cursor-pointer"
                >
                  <FileMusic className="w-4 h-4 text-[#9B6B2F]" />
                  <span>Load Sample Piano Lesson</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl divide-y divide-[#ECE9E0] overflow-hidden">
            {visibleLessons.map((lesson) => {
              const isEditing = editingLessonId === lesson.id;
              const isConfirmingDelete = confirmDeleteId === lesson.id;
              const isDragging = draggingLessonId === lesson.id;
              const canDrag = visibleLessons.length > 1 && !isEditing && !isConfirmingDelete;

              return (
                <div
                  key={lesson.id}
                  ref={(el) => {
                    rowRefs.current[lesson.id] = el;
                  }}
                  draggable={canDrag}
                  onDragStart={(e) => handleRowDragStart(e, lesson.id)}
                  onDragOver={(e) => handleRowDragOver(e, lesson.id)}
                  onDrop={(e) => {
                    e.preventDefault();
                    commitDraftLessonOrder();
                  }}
                  onDragEnd={() => commitDraftLessonOrder()}
                  onClick={() => {
                    if (!isEditing && !isConfirmingDelete && !draggingLessonId) {
                      onOpenLesson(lesson.id);
                    }
                  }}
                  className={`group px-4 sm:px-6 py-5 transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-4 select-none ${
                    isDragging
                      ? 'bg-[#FDFCF9] shadow-md ring-2 ring-[#9B6B2F] scale-[1.005] relative z-10'
                      : 'hover:bg-[#F7F6F2]/80'
                  }`}
                >
                  <div className="flex items-start gap-3 sm:gap-4 min-w-0 flex-1">
                    {visibleLessons.length > 1 && (
                      <span
                        role="button"
                        tabIndex={-1}
                        aria-label={`Drag to reorder ${lesson.title}`}
                        title="Drag to reorder"
                        onClick={(e) => e.stopPropagation()}
                        onPointerDown={(e) => handleRowHandlePointerDown(e, lesson.id)}
                        onPointerMove={handleRowHandlePointerMove}
                        onPointerUp={handleRowHandlePointerUp}
                        onPointerCancel={handleRowHandlePointerUp}
                        className="min-h-[44px] min-w-[32px] -ml-1 flex items-center justify-center rounded-lg text-[#9AA2B1] hover:text-[#101E38] hover:bg-[#ECE9E0]/80 touch-none cursor-grab active:cursor-grabbing shrink-0"
                      >
                        <GripVertical className="w-4 h-4" />
                      </span>
                    )}
                    <div className="min-w-0 flex-1 space-y-1.5">
                      {isEditing ? (
                        <div
                          className="flex items-center gap-2 max-w-lg"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="text"
                            value={draftTitle}
                            maxLength={160}
                            autoFocus
                            onChange={(e) => setDraftTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void commitRename(lesson);
                              if (e.key === 'Escape') setEditingLessonId(null);
                            }}
                            className="w-full min-h-[44px] px-3 py-1.5 rounded-lg border border-[#101E38] bg-white text-base font-serif font-semibold text-[#101E38] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => void commitRename(lesson)}
                            aria-label="Save lesson title"
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-[#101E38] text-white hover:bg-[#1A2D52] cursor-pointer"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingLessonId(null)}
                            aria-label="Cancel rename"
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-[#DED9CE] text-[#4E5B73] hover:text-[#101E38] cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <h2 className="font-serif text-xl sm:text-2xl font-semibold text-[#101E38] group-hover:text-[#1A3566] transition-colors truncate">
                          {lesson.title}
                        </h2>
                      )}

                      <p className="text-sm text-[#4E5B73] line-clamp-1">{lesson.summary}</p>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#4E5B73]">
                        <span>{formatIndexDate(lesson)}</span>
                        {lesson.instrument && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{lesson.instrument}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {lesson.pageCount} {lesson.pageCount === 1 ? 'page' : 'pages'}
                        </span>
                        {lesson.sheetMusicCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#9B6B2F] font-medium tabular-nums">
                              {lesson.sheetMusicCount}{' '}
                              {lesson.sheetMusicCount === 1 ? 'sheet score' : 'sheet scores'}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Row Actions */}
                  <div
                    className="flex items-center gap-1.5 self-end sm:self-center shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {isConfirmingDelete ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            void onDeleteLesson(lesson.id);
                            setConfirmDeleteId(null);
                          }}
                          className="min-h-[44px] px-3.5 py-2 rounded-xl bg-red-700 text-white text-xs font-medium hover:bg-red-800 cursor-pointer"
                        >
                          Delete Lesson
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[44px] px-3 py-2 rounded-xl border border-[#DED9CE] text-xs font-medium text-[#4E5B73] hover:text-[#101E38] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={(e) => startRename(lesson, e)}
                          title="Rename lesson"
                          aria-label={`Rename ${lesson.title}`}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0] transition-colors cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(lesson.id)}
                          title="Delete lesson"
                          aria-label={`Delete ${lesson.title}`}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#4E5B73] hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenLesson(lesson.id)}
                          aria-label={`Open ${lesson.title}`}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#101E38] hover:bg-[#ECE9E0] transition-colors cursor-pointer"
                        >
                          <ArrowRight className="w-5 h-5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
};
