import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  FileMusic,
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
import { EngravedScoreView } from './EngravedScoreView';

interface PracticeModeOverlayProps {
  lessonTitle: string;
  pages: LessonPage[];
  initialIndex: number;
  metronome: MetronomeController;
  onClose: () => void;
}

/**
 * Full-screen iPad music-stand practice viewer supporting effortless left/right swipe page turns,
 * left/right edge tap zones, Bluetooth pedal / arrow keys, synchronized metronome & score playback,
 * engraved vs. original scan toggling, and low-glare dark stand mode.
 */
export const PracticeModeOverlay: React.FC<PracticeModeOverlayProps> = ({
  lessonTitle,
  pages,
  initialIndex,
  metronome,
  onClose,
}) => {
  const overlayRef = useRef<HTMLDivElement>(null);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  const [currentIndex, setCurrentIndex] = useState(
    Math.min(Math.max(0, initialIndex), Math.max(0, pages.length - 1))
  );
  const [direction, setDirection] = useState<1 | -1>(1);
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [showHud, setShowHud] = useState(true);
  const [nightMode, setNightMode] = useState(false);
  const [displaySource, setDisplaySource] = useState<'engraved' | 'scan'>('engraved');

  const currentPage = pages[currentIndex];
  const lastSyncedPageIdRef = useRef<string | null>(null);

  // Sync shared metronome tempo and time signature when swiping to a different score page
  useEffect(() => {
    if (currentPage) {
      const scoreTitle = currentPage.scoreData.title || currentPage.title;
      const isInitialEntrySameScore =
        lastSyncedPageIdRef.current === null && metronome.syncedScoreTitle === scoreTitle;
      if (!isInitialEntrySameScore && lastSyncedPageIdRef.current !== currentPage.id) {
        metronome.syncToScore(
          currentPage.scoreData.tempo || 96,
          currentPage.scoreData.timeSignature || '4/4',
          scoreTitle
        );
      }
      lastSyncedPageIdRef.current = currentPage.id;
    }
    if (currentPage && !currentPage.scoreData.abcNotation.trim() && currentPage.scanImageDataUrl) {
      setDisplaySource('scan');
    } else {
      setDisplaySource('engraved');
    }
  }, [currentIndex, currentPage, metronome.syncedScoreTitle, metronome.syncToScore]);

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
   * Advances to the next sheet music page if available.
   */
  const goNext = useCallback(() => {
    setCurrentIndex((idx) => {
      if (idx < pages.length - 1) {
        setDirection(1);
        return idx + 1;
      }
      return idx;
    });
  }, [pages.length]);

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
   * Follows horizontal swipe motion while preserving vertical scrolling for tall scores.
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

  if (!currentPage) return null;

  const canShowOriginalScan = Boolean(currentPage.scanImageDataUrl);
  const canShowEngraved = Boolean(currentPage.scoreData.abcNotation.trim());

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
                {currentPage.scoreData.title || currentPage.title}
              </p>
              <p className={`text-xs truncate ${nightMode ? 'text-white/60' : 'text-[#4E5B73]'}`}>
                {lessonTitle} · Page {currentIndex + 1} of {pages.length}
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

            {/* Engraved vs Original Scan Toggle */}
            {canShowEngraved && canShowOriginalScan && (
              <div
                className={`inline-flex items-center p-0.5 rounded-xl ${
                  nightMode ? 'bg-white/10' : 'bg-[#ECE9E0]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setDisplaySource('engraved')}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                    displaySource === 'engraved'
                      ? nightMode
                        ? 'bg-white text-[#101E38]'
                        : 'bg-[#FDFCF9] text-[#101E38]'
                      : ''
                  }`}
                >
                  <FileMusic className="w-3.5 h-3.5" />
                  <span>Digital</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDisplaySource('scan')}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                    displaySource === 'scan'
                      ? nightMode
                        ? 'bg-white text-[#101E38]'
                        : 'bg-[#FDFCF9] text-[#101E38]'
                      : ''
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Scan</span>
                </button>
              </div>
            )}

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

      {/* Main Full-Screen Swipeable Score Canvas */}
      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className="relative flex-1 overflow-y-auto flex items-start justify-center pt-20 pb-24 px-4 sm:px-14"
      >
        {/* Invisible Edge Tap Zones for Instant Music-Stand Page Turns */}
        {pages.length > 1 && (
          <>
            <button
              type="button"
              aria-label="Previous score page"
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
              aria-label="Next score page"
              disabled={currentIndex === pages.length - 1}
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
              key={currentPage.id}
              initial={{ opacity: 0, x: direction * 48 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: direction * -48 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-4"
            >
              {displaySource === 'scan' && canShowOriginalScan ? (
                <img
                  src={currentPage.scanImageDataUrl}
                  alt={currentPage.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-auto max-h-[84vh] object-contain mx-auto rounded-lg"
                />
              ) : (
                <div className="py-2">
                  <EngravedScoreView
                    abcNotation={currentPage.scoreData.abcNotation}
                    transpose={currentPage.scoreData.transpose}
                    tempo={currentPage.scoreData.tempo}
                    timeSignature={currentPage.scoreData.timeSignature}
                    metronome={metronome}
                    darkMode={nightMode}
                    showPlaybackButton={showHud}
                  />
                </div>
              )}

              {currentPage.scoreData.practiceNotes && (
                <p
                  className={`text-xs sm:text-sm text-center max-w-2xl mx-auto pt-2 ${
                    nightMode ? 'text-white/65' : 'text-[#4E5B73]'
                  }`}
                >
                  {currentPage.scoreData.practiceNotes}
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
              {pages.map((p, idx) => (
                <button
                  key={p.id}
                  type="button"
                  aria-label={`Go to score page ${idx + 1}`}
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
            disabled={currentIndex === pages.length - 1}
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
