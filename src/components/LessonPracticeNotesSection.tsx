import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, ListChecks, Loader2, Sparkles } from 'lucide-react';
import type { Lesson, PracticeItem } from '../types/folio';
import { extractPracticeItemsFromNotes } from '../lib/ocrClient';

interface LessonPracticeNotesSectionProps {
  lesson: Lesson;
  masterPracticeItems: PracticeItem[];
  onSavePracticeNotes: (lesson: Lesson, notes: string) => Promise<void>;
  onAddExtractedItems: (
    items: { text: string; targetBpm: number }[],
    lesson: Lesson
  ) => Promise<number>;
}

/**
 * Dedicated Practice Notes section rendered inside each music lesson workspace.
 * Persists free-form practice goals for the lesson and uses Gemini to intelligently
 * convert them into deduplicated items on the Front Page Master Practice List.
 */
export const LessonPracticeNotesSection: React.FC<LessonPracticeNotesSectionProps> = ({
  lesson,
  masterPracticeItems,
  onSavePracticeNotes,
  onAddExtractedItems,
}) => {
  const [notes, setNotes] = useState<string>(lesson.practiceNotes ?? '');
  const [expanded, setExpanded] = useState<boolean>(true);
  const [savingNotes, setSavingNotes] = useState<boolean>(false);
  const [extracting, setExtracting] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  const saveTimerRef = useRef<number | null>(null);
  const lessonRef = useRef<Lesson>(lesson);
  lessonRef.current = lesson;

  useEffect(() => {
    setNotes(lesson.practiceNotes ?? '');
    setFeedback(null);
  }, [lesson.id, lesson.practiceNotes]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  /**
   * Schedules a debounced Firestore save whenever the user edits the lesson's practice notes.
   */
  const handleNotesChange = (nextValue: string) => {
    setNotes(nextValue);
    setFeedback(null);
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(async () => {
      setSavingNotes(true);
      try {
        await onSavePracticeNotes(lessonRef.current, nextValue);
      } finally {
        setSavingNotes(false);
      }
    }, 1100);
  };

  /**
   * Saves any pending practice notes and calls the server-side intelligent extractor
   * to add new actionable tasks into the Front Page Master Practice List.
   */
  const handleTurnIntoPracticeList = async () => {
    const cleaned = notes.trim();
    if (!cleaned) {
      setFeedback({
        type: 'error',
        message: 'Add a few practice notes first before updating your Master Practice List.',
      });
      return;
    }

    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    setExtracting(true);
    setFeedback(null);
    try {
      await onSavePracticeNotes(lesson, cleaned);
      const existingTexts = masterPracticeItems.map((item) => item.text);
      const result = await extractPracticeItemsFromNotes(lesson.title, cleaned, existingTexts);

      const extracted = result.items ?? [];
      if (extracted.length === 0) {
        setFeedback({
          type: 'success',
          message: 'All practice goals from these notes are already on your Master Practice List.',
        });
        return;
      }

      const addedCount = await onAddExtractedItems(extracted, lesson);
      setFeedback({
        type: 'success',
        message: `Added ${addedCount} ${addedCount === 1 ? 'item' : 'items'} to your Front Page Practice List.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to extract practice items.',
      });
    } finally {
      setExtracting(false);
    }
  };

  const linkedItemsCount = masterPracticeItems.filter((item) => item.lessonId === lesson.id).length;

  return (
    <section className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl overflow-hidden">
      <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="min-h-[44px] flex items-center gap-2.5 text-left cursor-pointer"
        >
          <ListChecks className="w-4 h-4 text-[#9B6B2F] shrink-0" />
          <div>
            <span className="font-serif text-lg font-semibold text-[#101E38]">
              Lesson Practice Notes
            </span>
            <span className="text-xs text-[#4E5B73] ml-2.5">
              {linkedItemsCount > 0
                ? `${linkedItemsCount} on master list`
                : 'Turn into daily practice tasks'}
              {savingNotes ? ' · Saving…' : ''}
            </span>
          </div>
          {expanded ? (
            <ChevronUp className="w-4 h-4 text-[#4E5B73] ml-1" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[#4E5B73] ml-1" />
          )}
        </button>

        {expanded && (
          <button
            type="button"
            disabled={extracting || !notes.trim()}
            onClick={() => void handleTurnIntoPracticeList()}
            className="min-h-[44px] px-4 rounded-xl bg-[#101E38] text-[#F7F6F2] text-xs sm:text-sm font-medium inline-flex items-center gap-2 hover:bg-[#1A2D52] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            {extracting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4 text-[#E3C086]" />
            )}
            <span>{extracting ? 'Extracting…' : 'Update Master Practice List'}</span>
          </button>
        )}
      </div>

      {expanded && (
        <div className="px-5 pb-5 pt-1 space-y-3 border-t border-[#ECE9E0]">
          <textarea
            value={notes}
            maxLength={8000}
            onChange={(e) => handleNotesChange(e.target.value)}
            rows={4}
            placeholder="Jot down what to practice from this lesson (e.g., bars 12–16 left hand slowly at 72 bpm, G major arpeggios, smooth pedal change in bar 24)…"
            className="w-full bg-[#F7F6F2] border border-[#DED9CE] rounded-xl p-3.5 text-sm leading-relaxed text-[#101E38] placeholder:text-[#4E5B73]/65 focus:outline-none focus:border-[#101E38] resize-y"
          />

          {feedback && (
            <p
              role={feedback.type === 'error' ? 'alert' : 'status'}
              className={`text-xs font-medium ${
                feedback.type === 'error' ? 'text-red-700' : 'text-[#1B4D3E]'
              }`}
            >
              {feedback.message}
            </p>
          )}
        </div>
      )}
    </section>
  );
};
