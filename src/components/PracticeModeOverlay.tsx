import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Minus,
  Moon,
  Plus,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { LessonPage } from '../types/folio';
import type { MetronomeController } from '../hooks/useMetronome';
import { getSheetImagesFromPage } from '../lib/sheetMusicFormatter';

interface PracticeModeOverlayProps {
  lessonTitle: string;
  pages: LessonPage[];
  initialPageId?: string;
  metronome: MetronomeController;
  onClose: () => void;
}

interface PracticeSlide {
  key: string;
  pageId: string;
  title: string;
  sheetMeta: string;
  imageDataUrl: string;
  tempo: number;
  timeSignature: string;
  practiceNotes: string;
}

/**
 * Full-screen iPad music-stand practice viewer for formatted sheet music photos.
 * Expands merged multi-sheet pages into seamless swipeable slides and supports edge tap zones,
 * Bluetooth pedal / arrow keys, fit-to-page vs fit-to-width zoom, dark stand mode, and metronome.
 */
export const PracticeModeOverlay: React.FC<PracticeModeOverlayProps> = ({
  lessonTitle,
  pages,
  initialPageId,
  metronome,
  onClose,
}) => {
  const overlayRef = useRef<HTMLDivElement>(null);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  const slides = useMemo<PracticeSlide[]>(() => {
    const result: PracticeSlide[] = [];
    for (const page of pages) {
      const pageSheets = getSheetImagesFromPage(page);
      const baseTitle = page.scoreData.title || page.title;
      pageSheets.forEach((sheet, sheetIdx) => {
        result.push({
          key: `${page.id}_${sheet.id}_${sheetIdx}`,
          pageId: page.id,
          title: baseTitle,
          sheetMeta:
            pageSheets.length > 1 ? `Sheet ${sheetIdx + 1} of ${pageSheets.length}` : '',
          imageDataUrl: sheet.imageDataUrl,
          tempo: page.scoreData.tempo || 96,
          timeSignature: page.scoreData.timeSignature || '4/4',
          practiceNotes: page.scoreData.practiceNotes || '',
        });
      });
    }
    return result;
  }, [pages]);

  const initialSlideIndex = useMemo(() => {
    if (!initialPageId) return 0;
    const found = slides.findIndex((s) => s.pageId === initialPageId);
    return found >= 0 ? found : 0;
  }, [slides, initialPageId]);

  const [currentIndex, setCurrentIndex] = useState(
    Math.min(Math.max(0, initialSlideIndex), Math.max(0, slides.length - 1))
  );
  const [direction, setDirection] = useState<1 | -1>(1);
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [showHud, setShowHud] = useState(true);
  const [nightMode, setNightMode] = useState(false);
  const [fitMode, setFitMode] = useState<'page' | 'width'>('page');

  const currentSlide = slides[currentIndex];
  const lastSyncedPageIdRef = useRef<string | null>(null);

  // Sync shared metronome tempo and time signature when swiping to a slide from a different page
  useEffect(() => {
    if (!currentSlide) return;
    const isInitialEntrySameScore =
      lastSyncedPageIdRef.current === null && metronome.syncedScoreTitle === currentSlide.title;
    if (!isInitialEntrySameScore && lastSyncedPageIdRef.current !== currentSlide.pageId) {
      metronome.syncToScore(
        currentSlide.tempo,
        currentSlide.timeSignature,
        currentSlide.title
      );
    }
    lastSyncedPageIdRef.current = currentSlide.pageId;
  }, [currentIndex, currentSlide, metronome.syncedScoreTitle, metronome.syncToScore]);

  // Attempt native browser Fullscreen API cleanly on mount (graceful fallback on iPad Safari)
  useEffect(() => {
    const el = overlayRef.current;
    if (el && typeof el.requestFullscreen === 'function') {
      void el.requestFullscreen().catch(() => {
        // Standalone iPad PWA or restricted iframe — full-viewport overlay already fills screen
      });
    }
    return () => {
      if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
        void document.exitFullscreen().catch(() => {});
      }
    };
  }, []);

  /**
   * Advances to the next sheet music slide if available.
   */
  const goNext = useCallback(() => {
    setCurrentIndex((idx) => {
      if (idx < slides.length - 1) {
        setDirection(1);
        return idx + 1;
      }
      return idx;
    });
  }, [slides.length]);

  /**
   * Returns to the previous sheet music page if available.
   */
  const goPrev = useCallback(() => {
    setCurrentIndex((idx) => {
      if (idx > 0) {
        setDirection(-1);
        return idx - 1;
      }
      return idx;
    });
  }, []);

  // Keyboard & Bluetooth music-stand foot-pedal navigation (AirTurn / PageFlip standard keys)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        goNext();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        goPrev();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [goNext, goPrev, onClose]);

  /**
   * Begins tracking a touch swipe gesture for seamless practice page turns.
   */
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    swipeStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    setDragOffsetX(0);
  };

  /**
   * Follows horizontal swipe motion while preserving vertical scrolling for zoomed sheets.
   */
  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!swipeStartRef.current || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - swipeStartRef.current.x;
    const dy = e.touches[0].clientY - swipeStartRef.current.y;
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 12) {
      setDragOffsetX(Math.max(-140, Math.min(140, dx * 0.45)));
    }
  };

  /**
   * Completes a touch swipe and turns the page when the horizontal gesture passes threshold.
   */
  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!swipeStartRef.current) return;
    const endTouch = e.changedTouches[0];
    const dx = endTouch.clientX - swipeStartRef.current.x;
    const dy = endTouch.clientY - swipeStartRef.current.y;
    swipeStartRef.current = null;
    setDragOffsetX(0);

    if (Math.abs(dx) > 54 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0) {
        goNext();
      } else {
        goPrev();
      }
    }
  };

  if (!currentSlide) return null;

  return (
    <div
      ref={overlayRef}
      className={`fixed inset-0 z-50 flex flex-col select-none transition-colors duration-200 ${
        nightMode ? 'bg-[#12161F] text-[#F7F6F2]' : 'bg-[#FDFCF9] text-[#101E38]'
      }`}
    >
      {/* Top Floating Practice Controls (Auto-Hideable) */}
      <div
        className={`fixed top-0 left-0 right-0 z-30 transition-all duration-200 ${
          showHud ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-full pointer-events-none'
        }`}
      >
        <div
          className={`px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 border-b backdrop-blur-md ${
            nightMode
              ? 'bg-[#12161F]/90 border-white/10'
              : 'bg-[#FDFCF9]/92 border-[#DED9CE]'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className={`min-h-[44px] px-3.5 rounded-xl inline-flex items-center gap-1.5 text-sm font-medium transition-colors cursor-pointer ${
                nightMode
                  ? 'bg-white/10 text-[#F7F6F2] hover:bg-white/20'
                  : 'bg-[#ECE9E0] text-[#101E38] hover:bg-[#DED9CE]'
              }`}
            >
              <X className="w-4 h-4" />
              <span>Exit</span>
            </button>
            <div className="min-w-0">
              <p className="font-serif text-base sm:text-lg font-semibold truncate">
                {currentSlide.title}
              </p>
              <p className={`text-xs truncate ${nightMode ? 'text-white/60' : 'text-[#4E5B73]'}`}>
                {lessonTitle}
                {currentSlide.sheetMeta ? ` · ${currentSlide.sheetMeta}` : ''} · Slide{' '}
                {currentIndex + 1} of {slides.length}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Built-in Discreet Practice Metronome (Sound + Pulsating Light) */}
            <div
              className={`inline-flex items-center gap-1 rounded-xl px-2 py-1 border ${
                nightMode ? 'border-white/15 bg-white/5' : 'border-[#DED9CE] bg-[#F7F6F2]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`w-2.5 h-2.5 rounded-full mx-1 transition-all duration-100 ${
                  metronome.isRunning && metronome.pulseLit
                    ? metronome.isDownbeat
                      ? 'bg-[#C88424] scale-125 shadow-[0_0_12px_rgba(200,132,36,0.95)]'
                      : 'bg-[#E3C086] scale-110 shadow-[0_0_8px_rgba(227,192,134,0.7)]'
                    : metronome.isRunning
                      ? 'bg-[#C88424]/35'
                      : nightMode
                        ? 'bg-white/20'
                        : 'bg-[#DED9CE]'
                }`}
              />
              <button
                type="button"
                onClick={metronome.toggle}
                className={`min-h-[36px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  metronome.isRunning
                    ? 'bg-[#9B6B2F] text-white'
                    : nightMode
                      ? 'text-[#F7F6F2] hover:bg-white/10'
                      : 'text-[#101E38] hover:bg-[#ECE9E0]'
                }`}
              >
                <span>{metronome.isRunning ? 'Stop' : 'Metro'}</span>
              </button>
              <button
                type="button"
                aria-label={metronome.soundEnabled ? 'Mute metronome click' : 'Unmute metronome click'}
                onClick={() => metronome.setSoundEnabled(!metronome.soundEnabled)}
                className="min-h-[36px] min-w-[32px] flex items-center justify-center rounded-lg hover:bg-black/5 cursor-pointer"
              >
                {metronome.soundEnabled ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 opacity-60" />
                )}
              </button>
              <button
                type="button"
                aria-label="Decrease BPM"
                onClick={() => metronome.setBpm(metronome.bpm - 4)}
                className="min-h-[36px] min-w-[32px] flex items-center justify-center rounded-lg hover:bg-black/5 cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="font-mono text-xs w-10 text-center tabular-nums">
                {metronome.bpm}
              </span>
              <button
                type="button"
                aria-label="Increase BPM"
                onClick={() => metronome.setBpm(metronome.bpm + 4)}
                className="min-h-[36px] min-w-[32px] flex items-center justify-center rounded-lg hover:bg-black/5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Fit Page vs Fit Width Reading Toggle */}
            <button
              type="button"
              onClick={() => setFitMode((m) => (m === 'page' ? 'width' : 'page'))}
              title={fitMode === 'page' ? 'Switch to full width scrolling' : 'Fit whole page on screen'}
              className={`min-h-[44px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                nightMode
                  ? 'border-white/15 bg-white/10 text-[#F7F6F2] hover:bg-white/20'
                  : 'border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] hover:bg-[#ECE9E0]'
              }`}
            >
              {fitMode === 'page' ? (
                <>
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>Fill Width</span>
                </>
              ) : (
                <>
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span>Fit Page</span>
                </>
              )}
            </button>

            {/* Stand Lighting Toggle */}
            <button
              type="button"
              onClick={() => setNightMode((v) => !v)}
              aria-label="Toggle night stand mode"
              className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                nightMode
                  ? 'border-white/15 bg-white/10 text-[#F7F6F2]'
                  : 'border-[#DED9CE] bg-[#F7F6F2] text-[#101E38]'
              }`}
            >
              {nightMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>

      {/* Main Full-Screen Swipeable Sheet Music Canvas */}
      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className={`relative flex-1 overflow-y-auto flex justify-center px-3 sm:px-14 transition-all duration-200 ${
          showHud ? 'pt-20 pb-24' : 'pt-4 pb-4'
        } ${fitMode === 'page' ? 'items-center' : 'items-start'}`}
      >
        {/* Invisible Edge Tap Zones for Instant Music-Stand Page Turns */}
        {slides.length > 1 && (
          <>
            <button
              type="button"
              aria-label="Previous sheet music page"
              disabled={currentIndex === 0}
              onClick={goPrev}
              className="fixed left-0 top-20 bottom-20 w-[13%] sm:w-[9%] z-20 flex items-center justify-start pl-2 sm:pl-4 opacity-0 hover:opacity-100 focus:opacity-100 disabled:pointer-events-none transition-opacity cursor-pointer"
            >
              <span
                className={`w-11 h-11 rounded-full flex items-center justify-center shadow-md ${
                  nightMode ? 'bg-white/15 text-white' : 'bg-[#101E38]/10 text-[#101E38]'
                }`}
              >
                <ChevronLeft className="w-6 h-6" />
              </span>
            </button>

            <button
              type="button"
              aria-label="Next sheet music page"
              disabled={currentIndex === slides.length - 1}
              onClick={goNext}
              className="fixed right-0 top-20 bottom-20 w-[13%] sm:w-[9%] z-20 flex items-center justify-end pr-2 sm:pr-4 opacity-0 hover:opacity-100 focus:opacity-100 disabled:pointer-events-none transition-opacity cursor-pointer"
            >
              <span
                className={`w-11 h-11 rounded-full flex items-center justify-center shadow-md ${
                  nightMode ? 'bg-white/15 text-white' : 'bg-[#101E38]/10 text-[#101E38]'
                }`}
              >
                <ChevronRight className="w-6 h-6" />
              </span>
            </button>
          </>
        )}

        {/* Animated Page Turn Container */}
        <div
          onClick={() => setShowHud((v) => !v)}
          className="w-full max-w-5xl mx-auto"
          style={{
            transform: dragOffsetX !== 0 ? `translateX(${dragOffsetX}px)` : undefined,
            transition: dragOffsetX === 0 ? 'transform 160ms ease-out' : 'none',
          }}
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={currentSlide.key}
              initial={{ opacity: 0, x: direction * 48 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: direction * -48 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-4"
            >
              <img
                src={currentSlide.imageDataUrl}
                alt={`${currentSlide.title}${currentSlide.sheetMeta ? ` — ${currentSlide.sheetMeta}` : ''}`}
                referrerPolicy="no-referrer"
                className={`mx-auto rounded-lg object-contain transition-all duration-200 ${
                  fitMode === 'page'
                    ? showHud
                      ? 'max-h-[78vh] w-auto max-w-full'
                      : 'max-h-[94vh] w-auto max-w-full'
                    : 'w-full h-auto'
                } ${nightMode ? 'folio-sheet-night' : 'shadow-sm'}`}
              />

              {currentSlide.practiceNotes && (
                <p
                  className={`text-xs sm:text-sm text-center max-w-2xl mx-auto pt-2 ${
                    nightMode ? 'text-white/65' : 'text-[#4E5B73]'
                  }`}
                >
                  {currentSlide.practiceNotes}
                </p>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* Bottom Floating Page-Turn Bar */}
      <div
        className={`fixed bottom-0 left-0 right-0 z-30 pb-safe transition-all duration-200 ${
          showHud ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-full pointer-events-none'
        }`}
      >
        <div
          className={`px-4 sm:px-6 py-3 flex items-center justify-between gap-4 border-t backdrop-blur-md ${
            nightMode
              ? 'bg-[#12161F]/90 border-white/10'
              : 'bg-[#FDFCF9]/92 border-[#DED9CE]'
          }`}
        >
          <button
            type="button"
            disabled={currentIndex === 0}
            onClick={goPrev}
            className={`min-h-[44px] px-4 rounded-xl inline-flex items-center gap-1.5 text-sm font-medium disabled:opacity-35 cursor-pointer ${
              nightMode ? 'bg-white/10 hover:bg-white/20' : 'bg-[#ECE9E0] hover:bg-[#DED9CE]'
            }`}
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Previous</span>
          </button>

          <div className="flex flex-col items-center gap-1.5">
            <div className="flex items-center gap-2">
              {slides.map((slide, idx) => (
                <button
                  key={slide.key}
                  type="button"
                  aria-label={`Go to sheet ${idx + 1}`}
                  onClick={() => {
                    setDirection(idx >= currentIndex ? 1 : -1);
                    setCurrentIndex(idx);
                  }}
                  className={`h-2.5 rounded-full transition-all cursor-pointer ${
                    idx === currentIndex
                      ? 'w-7 bg-[#9B6B2F]'
                      : nightMode
                        ? 'w-2.5 bg-white/30 hover:bg-white/50'
                        : 'w-2.5 bg-[#DED9CE] hover:bg-[#101E38]/40'
                  }`}
                />
              ))}
            </div>
            <span className={`text-xs ${nightMode ? 'text-white/55' : 'text-[#4E5B73]'}`}>
              Swipe left/right, tap screen edges, or use foot pedal · Tap center to hide controls
            </span>
          </div>

          <button
            type="button"
            disabled={currentIndex === slides.length - 1}
            onClick={goNext}
            className={`min-h-[44px] px-4 rounded-xl inline-flex items-center gap-1.5 text-sm font-medium disabled:opacity-35 cursor-pointer ${
              nightMode ? 'bg-white/10 hover:bg-white/20' : 'bg-[#ECE9E0] hover:bg-[#DED9CE]'
            }`}
          >
            <span>Next</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
