import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { Loader2, LogOut, Plus, Search } from 'lucide-react';
import { auth } from './lib/firebase';
import {
  addPageToLesson,
  buildLessonIndexFields,
  createLessonWithFirstPage,
  createPracticeItemsBatch,
  createSampleMusicLesson,
  deleteLessonCascade,
  deleteLessonPage,
  deleteLessonPages,
  deletePracticeItem,
  ensureUserProfile,
  fetchLessonPages,
  fetchPracticeItems,
  fetchUserLessons,
  getTodayDateKey,
  reorderLessonPages,
  reorderLessons,
  resetDailyPracticeTicks,
  saveLessonPage,
  syncLessonIndex,
  togglePracticeItemForToday,
  updateLessonMetadata,
  updatePracticeItem,
} from './lib/folioRepository';
import type {
  ExtractedDiagram,
  Lesson,
  LessonPage,
  PageType,
  PracticeItem,
  ScoreData,
  UserProfile,
} from './types/folio';
import { useMetronome } from './hooks/useMetronome';
import { SignInCover } from './components/SignInCover';
import { FrontPageIndex } from './components/FrontPageIndex';
import { LessonWorkspace } from './components/LessonWorkspace';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { DiscreetMetronome } from './components/DiscreetMetronome';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';

/**
 * Root Folio application component managing authentication readiness, lesson index state,
 * multi-page lesson workspaces, site-wide search, and iPad PWA chrome.
 */
export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);

  const [lessons, setLessons] = useState<Lesson[]>([]);
  const [loadingLessons, setLoadingLessons] = useState(false);
  const [isCreatingLesson, setIsCreatingLesson] = useState(false);

  const [practiceItems, setPracticeItems] = useState<PracticeItem[]>([]);
  const [loadingPracticeItems, setLoadingPracticeItems] = useState(false);

  const [activeLessonId, setActiveLessonId] = useState<string | null>(null);
  const [targetPageId, setTargetPageId] = useState<string | undefined>(undefined);
  const [pagesByLesson, setPagesByLesson] = useState<Record<string, LessonPage[]>>({});
  const [loadingPages, setLoadingPages] = useState(false);

  const [searchOpen, setSearchOpen] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const metronome = useMetronome(96, 4);

  // Subscribe to Firebase Auth state changes
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setProfile(null);
        setLessons([]);
        setPracticeItems([]);
        setPagesByLesson({});
        setActiveLessonId(null);
        metronome.stop();
      }
    });
    return unsubscribe;
  }, [metronome.stop]);

  // Load user preferences, Front Page Lesson Index, and Master Practice List once authenticated
  useEffect(() => {
    if (!authReady || !user) return;
    let cancelled = false;

    const loadNotebook = async () => {
      setLoadingLessons(true);
      setLoadingPracticeItems(true);
      setBannerError(null);
      try {
        const [userProf, userLessons, userPracticeItems] = await Promise.all([
          ensureUserProfile(user.uid),
          fetchUserLessons(user.uid),
          fetchPracticeItems(user.uid),
        ]);
        if (!cancelled) {
          setProfile(userProf);
          setLessons(userLessons);
          setPracticeItems(userPracticeItems);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setBannerError(err instanceof Error ? err.message : 'Unable to load lessons.');
        }
      } finally {
        if (!cancelled) {
          setLoadingLessons(false);
          setLoadingPracticeItems(false);
        }
      }
    };

    void loadNotebook();
    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  // Global Cmd/Ctrl+K shortcut to open Site-Wide Search
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  /**
   * Computes the next sequential lesson number based on user profile and existing lessons.
   */
  const nextLessonNumber = Math.max(
    profile?.nextLessonNumber ?? 1,
    lessons.reduce((max, l) => Math.max(max, l.sequenceNumber), 0) + 1
  );

  /**
   * Loads pages for a given lesson (with in-memory caching for fast navigation and search).
   */
  const openLesson = useCallback(
    async (lessonId: string, jumpToPageId?: string) => {
      if (!user) return;
      setActiveLessonId(lessonId);
      setTargetPageId(jumpToPageId);

      if (!pagesByLesson[lessonId]) {
        setLoadingPages(true);
        try {
          const loaded = await fetchLessonPages(user.uid, lessonId);
          setPagesByLesson((prev) => ({ ...prev, [lessonId]: loaded }));
        } catch (err: unknown) {
          setBannerError(err instanceof Error ? err.message : 'Unable to load lesson pages.');
        } finally {
          setLoadingPages(false);
        }
      }
    },
    [user, pagesByLesson]
  );

  /**
   * Creates a new sequentially named music lesson with the date added and opens it immediately.
   */
  const handleCreateLesson = async (initialPageType: PageType = 'typed') => {
    if (!user || isCreatingLesson) return;
    setIsCreatingLesson(true);
    setBannerError(null);
    try {
      const seq = nextLessonNumber;
      const { lesson, firstPage } = await createLessonWithFirstPage(user.uid, seq, {
        instrument: profile?.defaultInstrument || 'Piano',
        initialPageType,
      });
      setLessons((prev) => [lesson, ...prev]);
      setPagesByLesson((prev) => ({ ...prev, [lesson.id]: [firstPage] }));
      setProfile((prev) => (prev ? { ...prev, nextLessonNumber: seq + 1 } : prev));
      setActiveLessonId(lesson.id);
      setTargetPageId(firstPage.id);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Unable to create lesson.');
    } finally {
      setIsCreatingLesson(false);
    }
  };

  /**
   * Loads an example 3-page piano lesson (notes + 2-page engraved Minuet) for instant exploration.
   */
  const handleLoadSampleLesson = async () => {
    if (!user || isCreatingLesson) return;
    setIsCreatingLesson(true);
    setBannerError(null);
    try {
      const seq = nextLessonNumber;
      const { lesson, pages } = await createSampleMusicLesson(user.uid, seq);
      const samplePracticeItems = await createPracticeItemsBatch(user.uid, [
        {
          text: 'Minuet bars 1–8 left hand non-legato slowly before combining hands',
          targetBpm: 72,
          lessonId: lesson.id,
          lessonTitle: lesson.title,
        },
        {
          text: 'G major 2-octave scale with crisp finger independence',
          targetBpm: 96,
          lessonId: lesson.id,
          lessonTitle: lesson.title,
        },
        {
          text: 'Smooth out the cadence modulation into D major in Part I',
          targetBpm: 88,
          lessonId: lesson.id,
          lessonTitle: lesson.title,
        },
      ]);
      setLessons((prev) => [lesson, ...prev]);
      setPracticeItems((prev) => [...samplePracticeItems, ...prev]);
      setPagesByLesson((prev) => ({ ...prev, [lesson.id]: pages }));
      setProfile((prev) =>
        prev ? { ...prev, nextLessonNumber: seq + 1, seededSample: true } : prev
      );
      setActiveLessonId(lesson.id);
      setTargetPageId(pages[0]?.id);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Unable to load sample lesson.');
    } finally {
      setIsCreatingLesson(false);
    }
  };

  /**
   * Renames a lesson (and optional instrument) and updates its cached search index.
   */
  const handleRenameLesson = async (
    lesson: Lesson,
    newTitle: string,
    newInstrument?: string
  ) => {
    const instrument = newInstrument !== undefined ? newInstrument : lesson.instrument;
    const loadedPages = pagesByLesson[lesson.id];
    const indexFields = loadedPages
      ? buildLessonIndexFields(newTitle, instrument, loadedPages, lesson.practiceNotes ?? '')
      : {
          summary: lesson.summary,
          searchText: `${newTitle} · ${instrument} · ${lesson.searchText}`.slice(0, 12000),
        };

    await updateLessonMetadata(lesson.id, {
      title: newTitle,
      instrument,
      summary: indexFields.summary,
      searchText: indexFields.searchText,
    });

    setLessons((prev) =>
      prev.map((item) =>
        item.id === lesson.id
          ? {
              ...item,
              title: newTitle,
              instrument,
              summary: indexFields.summary,
              searchText: indexFields.searchText,
            }
          : item
      )
    );
  };

  /**
   * Persists edits to a lesson's dedicated Practice Notes section and refreshes its search index.
   */
  const handleSaveLessonPracticeNotes = async (lesson: Lesson, practiceNotes: string) => {
    const loadedPages = pagesByLesson[lesson.id] ?? [];
    const indexFields = buildLessonIndexFields(
      lesson.title,
      lesson.instrument,
      loadedPages,
      practiceNotes
    );

    await updateLessonMetadata(lesson.id, {
      title: lesson.title,
      instrument: lesson.instrument,
      summary: indexFields.summary,
      searchText: indexFields.searchText,
      practiceNotes,
    });

    setLessons((prev) =>
      prev.map((item) =>
        item.id === lesson.id
          ? {
              ...item,
              practiceNotes,
              summary: indexFields.summary,
              searchText: indexFields.searchText,
            }
          : item
      )
    );
  };

  /**
   * Adds AI-extracted items from a lesson's practice notes to the Front Page Master Practice List.
   */
  const handleAddExtractedPracticeItems = async (
    extracted: { text: string; targetBpm: number }[],
    lesson: Lesson
  ): Promise<number> => {
    if (!user) return 0;
    const created = await createPracticeItemsBatch(
      user.uid,
      extracted.map((item) => ({
        text: item.text,
        targetBpm: item.targetBpm,
        lessonId: lesson.id,
        lessonTitle: lesson.title,
      }))
    );
    if (created.length > 0) {
      setPracticeItems((prev) => [...created, ...prev]);
    }
    return created.length;
  };

  /**
   * Manually adds a new practice item directly from the Front Page Master Practice List.
   */
  const handleAddManualPracticeItem = async (text: string, targetBpm: number) => {
    if (!user) return;
    const created = await createPracticeItemsBatch(user.uid, [{ text, targetBpm }]);
    if (created.length > 0) {
      setPracticeItems((prev) => [...created, ...prev]);
    }
  };

  /**
   * Toggles a practice item's daily completion tick for today's date.
   */
  const handleTogglePracticeItem = async (item: PracticeItem) => {
    const todayKey = getTodayDateKey();
    const isDoneToday = item.completedDate === todayKey;
    const nextDate = await togglePracticeItemForToday(item.id, isDoneToday);
    setPracticeItems((prev) =>
      prev.map((entry) => (entry.id === item.id ? { ...entry, completedDate: nextDate } : entry))
    );
  };

  /**
   * Saves inline edits to a practice item's text or target tempo.
   */
  const handleUpdatePracticeItem = async (itemId: string, text: string, targetBpm: number) => {
    await updatePracticeItem(itemId, text, targetBpm);
    setPracticeItems((prev) =>
      prev.map((entry) => (entry.id === itemId ? { ...entry, text, targetBpm } : entry))
    );
  };

  /**
   * Permanently removes an item from the Master Practice List.
   */
  const handleDeletePracticeItem = async (itemId: string) => {
    await deletePracticeItem(itemId);
    setPracticeItems((prev) => prev.filter((entry) => entry.id !== itemId));
  };

  /**
   * Clears today's tick-offs across the Master Practice List for another practice pass.
   */
  const handleResetPracticeToday = async () => {
    await resetDailyPracticeTicks(practiceItems);
    const todayKey = getTodayDateKey();
    setPracticeItems((prev) =>
      prev.map((entry) =>
        entry.completedDate === todayKey ? { ...entry, completedDate: '' } : entry
      )
    );
  };

  /**
   * Reorders lessons on the Front Page optimistically and persists updated ordering to Firestore.
   */
  const handleReorderLessons = async (orderedLessons: Lesson[]) => {
    const previousLessons = lessons;
    const total = orderedLessons.length;
    const optimistic = orderedLessons.map((lesson, idx) => ({
      ...lesson,
      sequenceNumber: Math.max(1, total - idx),
    }));
    setLessons(optimistic);

    try {
      const persisted = await reorderLessons(orderedLessons);
      setLessons(persisted);
    } catch (err: unknown) {
      setLessons(previousLessons);
      setBannerError(err instanceof Error ? err.message : 'Unable to reorder lessons.');
    }
  };

  /**
   * Deletes a lesson and all of its child pages cleanly from Firestore and local state.
   */
  const handleDeleteLesson = async (lessonId: string) => {
    if (!user) return;
    await deleteLessonCascade(user.uid, lessonId);
    setLessons((prev) => prev.filter((l) => l.id !== lessonId));
    setPagesByLesson((prev) => {
      const next = { ...prev };
      delete next[lessonId];
      return next;
    });
    if (activeLessonId === lessonId) {
      setActiveLessonId(null);
    }
  };

  /**
   * Appends a new page to the currently open lesson and updates the lesson index summary.
   */
  const handleAddPage = async (
    pageType: PageType,
    overrides?: Partial<Pick<LessonPage, 'title' | 'textContent' | 'diagrams'>>
  ): Promise<LessonPage | null> => {
    if (!user || !activeLessonId) return null;
    const lesson = lessons.find((l) => l.id === activeLessonId);
    if (!lesson) return null;

    const currentPages = pagesByLesson[activeLessonId] ?? [];
    const created = await addPageToLesson(
      user.uid,
      activeLessonId,
      currentPages.length + 1,
      pageType,
      overrides
    );
    const updatedPages = [...currentPages, created];
    setPagesByLesson((prev) => ({ ...prev, [activeLessonId]: updatedPages }));

    const synced = await syncLessonIndex(lesson, updatedPages);
    setLessons((prev) => prev.map((l) => (l.id === synced.id ? synced : l)));
    return created;
  };

  /**
   * Persists changes to a lesson page and refreshes the parent lesson's search & summary index.
   */
  const handleSavePage = async (updatedPage: LessonPage) => {
    await saveLessonPage(updatedPage);

    const existingPages = pagesByLesson[updatedPage.lessonId] ?? [];
    const nextPages = existingPages.map((p) => (p.id === updatedPage.id ? updatedPage : p));
    setPagesByLesson((prev) => ({ ...prev, [updatedPage.lessonId]: nextPages }));

    const lesson = lessons.find((l) => l.id === updatedPage.lessonId);
    if (lesson) {
      const synced = await syncLessonIndex(lesson, nextPages);
      setLessons((prev) => prev.map((l) => (l.id === synced.id ? synced : l)));
    }
  };

  /**
   * Removes a page from the active lesson, renumbers remaining pages, and syncs lesson counts.
   */
  const handleDeletePage = async (pageId: string) => {
    if (!activeLessonId) return;
    const lesson = lessons.find((l) => l.id === activeLessonId);
    const currentPages = pagesByLesson[activeLessonId] ?? [];
    if (!lesson || currentPages.length <= 1) return;

    const remaining = currentPages.filter((p) => p.id !== pageId);
    const renumbered = await deleteLessonPage(activeLessonId, pageId, remaining);
    setPagesByLesson((prev) => ({ ...prev, [activeLessonId]: renumbered }));
    setTargetPageId(renumbered[0]?.id);

    const synced = await syncLessonIndex(lesson, renumbered);
    setLessons((prev) => prev.map((l) => (l.id === synced.id ? synced : l)));
  };

  /**
   * Creates a new merged multi-sheet music page from selected sheet music pages, optionally
   * removes the original source pages, syncs the lesson index, and returns the merged page.
   */
  const handleMergeScorePages = async (params: {
    mergedTitle: string;
    scanImageDataUrl: string;
    diagrams: ExtractedDiagram[];
    scoreData: ScoreData;
    sourcePageIds: string[];
    removeSourcePages: boolean;
  }): Promise<LessonPage | null> => {
    if (!user || !activeLessonId) return null;
    const lesson = lessons.find((l) => l.id === activeLessonId);
    if (!lesson) return null;

    const currentPages = pagesByLesson[activeLessonId] ?? [];
    const created = await addPageToLesson(
      user.uid,
      activeLessonId,
      currentPages.length + 1,
      'sheet_music',
      {
        title: params.mergedTitle,
        scanImageDataUrl: params.scanImageDataUrl,
        diagrams: params.diagrams,
        scoreData: params.scoreData,
      }
    );

    let nextPages = [...currentPages, created];

    if (params.removeSourcePages && params.sourcePageIds.length > 0) {
      const removeSet = new Set(params.sourcePageIds);
      const remaining = nextPages.filter((p) => !removeSet.has(p.id));
      nextPages = await deleteLessonPages(activeLessonId, params.sourcePageIds, remaining);
    }

    const finalMergedPage = nextPages.find((p) => p.id === created.id) ?? created;
    setPagesByLesson((prev) => ({ ...prev, [activeLessonId]: nextPages }));

    const synced = await syncLessonIndex(lesson, nextPages);
    setLessons((prev) => prev.map((l) => (l.id === synced.id ? synced : l)));
    return finalMergedPage;
  };

  /**
   * Reorders pages inside the active lesson optimistically and persists new page numbers to Firestore.
   */
  const handleReorderPages = async (orderedPages: LessonPage[]) => {
    if (!activeLessonId) return;
    const lessonId = activeLessonId;
    const previousPages = pagesByLesson[lessonId] ?? [];
    const optimistic = orderedPages.map((p, idx) => ({ ...p, pageNumber: idx + 1 }));
    setPagesByLesson((prev) => ({ ...prev, [lessonId]: optimistic }));

    try {
      const persisted = await reorderLessonPages(lessonId, orderedPages);
      setPagesByLesson((prev) => ({ ...prev, [lessonId]: persisted }));
    } catch (err: unknown) {
      setPagesByLesson((prev) => ({ ...prev, [lessonId]: previousPages }));
      setBannerError(err instanceof Error ? err.message : 'Unable to reorder lesson pages.');
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F7F6F2] flex items-center justify-center">
        <Loader2 className="w-7 h-7 text-[#101E38] animate-spin" />
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <SignInCover />
        <OfflineIndicator />
      </>
    );
  }

  const activeLesson = activeLessonId
    ? lessons.find((l) => l.id === activeLessonId) ?? null
    : null;
  const activePages = activeLessonId ? pagesByLesson[activeLessonId] ?? [] : [];

  return (
    <div className="min-h-screen bg-[#F7F6F2] text-[#101E38] flex flex-col">
      {/* Three-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-[#F7F6F2]/92 backdrop-blur-md border-b border-[#DED9CE]">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveLessonId(null)}
            className="min-h-[44px] inline-flex items-center gap-2.5 font-serif text-xl font-semibold tracking-tight text-[#101E38] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img
              src="/assets/aistudio/1797238212217_fe1851b6.jpg"
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-lg object-cover border border-[#DED9CE]"
            />
            <span>Folio</span>
          </button>

          {/* Zone 2: Clean Single-Line Navigation Links */}
          <nav
            aria-label="Primary navigation"
            className="flex items-center gap-5 sm:gap-7 overflow-x-auto"
          >
            <button
              type="button"
              onClick={() => setActiveLessonId(null)}
              className={`min-h-[44px] text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                !activeLesson
                  ? 'text-[#101E38] underline underline-offset-8 decoration-[#101E38]'
                  : 'text-[#4E5B73] hover:text-[#101E38]'
              }`}
            >
              Index
            </button>

            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="min-h-[44px] inline-flex items-center gap-1.5 text-sm font-medium text-[#4E5B73] hover:text-[#101E38] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Search className="w-4 h-4" />
              <span>Search</span>
            </button>

            <div className="flex items-center">
              <PWAInstallButton variant="nav" />
            </div>

            <button
              type="button"
              onClick={() => void signOut(auth)}
              title="Sign out"
              className="min-h-[44px] inline-flex items-center gap-1.5 text-sm font-medium text-[#4E5B73] hover:text-[#101E38] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden md:inline">Sign Out</span>
            </button>
          </nav>

          {/* Zone 3: Single Primary Action CTA */}
          <div className="shrink-0">
            <button
              type="button"
              disabled={isCreatingLesson}
              onClick={() => void handleCreateLesson('typed')}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#101E38] text-[#F7F6F2] text-sm font-medium inline-flex items-center gap-1.5 hover:bg-[#1A2D52] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>New Lesson</span>
            </button>
          </div>
        </div>
      </header>

      {bannerError && (
        <div className="max-w-6xl w-full mx-auto px-4 sm:px-8 pt-4">
          <div
            role="alert"
            className="px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800 flex items-center justify-between gap-4"
          >
            <span>{bannerError}</span>
            <button
              type="button"
              onClick={() => setBannerError(null)}
              className="text-xs font-semibold underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Main Content View: Front Page Index or Active Multi-Page Lesson */}
      <div className="flex-1">
        {activeLesson ? (
          <LessonWorkspace
            key={activeLesson.id}
            lesson={activeLesson}
            pages={activePages}
            masterPracticeItems={practiceItems}
            initialPageId={targetPageId}
            loadingPages={loadingPages}
            onBackToIndex={() => setActiveLessonId(null)}
            onRenameLesson={handleRenameLesson}
            onSaveLessonPracticeNotes={handleSaveLessonPracticeNotes}
            onAddExtractedPracticeItems={handleAddExtractedPracticeItems}
            onAddPage={handleAddPage}
            onSavePage={handleSavePage}
            onDeletePage={handleDeletePage}
            onReorderPages={handleReorderPages}
            onMergeScorePages={handleMergeScorePages}
            metronome={metronome}
          />
        ) : (
          <FrontPageIndex
            lessons={lessons}
            loading={loadingLessons}
            isCreating={isCreatingLesson}
            practiceItems={practiceItems}
            loadingPracticeItems={loadingPracticeItems}
            onOpenLesson={(lessonId) => void openLesson(lessonId)}
            onCreateLesson={(pageType) => void handleCreateLesson(pageType)}
            onRenameLesson={(lesson, newTitle) => handleRenameLesson(lesson, newTitle)}
            onDeleteLesson={handleDeleteLesson}
            onReorderLessons={handleReorderLessons}
            onLoadSampleLesson={handleLoadSampleLesson}
            onOpenSearch={() => setSearchOpen(true)}
            onTogglePracticeItem={handleTogglePracticeItem}
            onAddPracticeItem={handleAddManualPracticeItem}
            onUpdatePracticeItem={handleUpdatePracticeItem}
            onDeletePracticeItem={handleDeletePracticeItem}
            onResetPracticeToday={handleResetPracticeToday}
            onStartMetronomeAtBpm={metronome.startWithBpm}
          />
        )}
      </div>

      {/* Site-Wide Search Modal */}
      <GlobalSearchModal
        isOpen={searchOpen}
        onClose={() => setSearchOpen(false)}
        lessons={lessons}
        pagesByLesson={pagesByLesson}
        onSelectMatch={(lessonId, pageId) => void openLesson(lessonId, pageId)}
      />

      {/* Discreet Global Metronome (Sound + Pulsating Light) */}
      <DiscreetMetronome metronome={metronome} />

      {/* Offline Status Toast for iPad Practice */}
      <OfflineIndicator />
    </div>
  );
}
