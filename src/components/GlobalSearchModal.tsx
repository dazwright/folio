import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, BookOpen, FileMusic, PenTool, ScanText, Search, X } from 'lucide-react';
import type { Lesson, LessonPage, PageType, SearchMatch } from '../types/folio';

interface GlobalSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  lessons: Lesson[];
  pagesByLesson: Record<string, LessonPage[]>;
  onSelectMatch: (lessonId: string, pageId?: string) => void;
}

/**
 * Builds a concise context excerpt around the first matching query term inside a block of text.
 */
function buildSnippet(sourceText: string, normalizedQuery: string): string {
  const cleaned = sourceText.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  const idx = cleaned.toLowerCase().indexOf(normalizedQuery);
  if (idx === -1) return cleaned.slice(0, 120);
  const start = Math.max(0, idx - 36);
  const end = Math.min(cleaned.length, idx + normalizedQuery.length + 72);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < cleaned.length ? '…' : '';
  return `${prefix}${cleaned.slice(start, end)}${suffix}`;
}

/**
 * Returns the icon matching a page modality for fast visual scanning of search hits.
 */
function getPageIcon(pageType?: PageType) {
  switch (pageType) {
    case 'sheet_music':
      return <FileMusic className="w-4 h-4 text-[#9B6B2F] shrink-0" />;
    case 'pencil':
      return <PenTool className="w-4 h-4 text-[#4E5B73] shrink-0" />;
    case 'scanned_note':
      return <ScanText className="w-4 h-4 text-[#4E5B73] shrink-0" />;
    default:
      return <BookOpen className="w-4 h-4 text-[#4E5B73] shrink-0" />;
  }
}

/**
 * Site-wide search modal that queries across every lesson title, instrument, typed note,
 * interpreted Apple Pencil note, scanned OCR transcription, diagram label, and sheet music score.
 */
export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  isOpen,
  onClose,
  lessons,
  pagesByLesson,
  onSelectMatch,
}) => {
  const [queryText, setQueryText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
      return () => window.clearTimeout(timer);
    }
    setQueryText('');
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const matches = useMemo<SearchMatch[]>(() => {
    const q = queryText.trim().toLowerCase();
    if (!q) {
      return lessons.slice(0, 8).map((lesson) => ({
        lessonId: lesson.id,
        lessonTitle: lesson.title,
        lessonSequence: lesson.sequenceNumber,
        snippet: lesson.summary,
      }));
    }

    const results: SearchMatch[] = [];

    for (const lesson of lessons) {
      const loadedPages = pagesByLesson[lesson.id];
      let matchedSpecificPage = false;

      if (loadedPages && loadedPages.length > 0) {
        for (const page of loadedPages) {
          const diagramText = page.diagrams.map((d) => `${d.label} ${d.description}`).join(' ');
          const searchablePageText = [
            page.title,
            page.textContent,
            page.scoreData.title,
            page.scoreData.composer,
            page.scoreData.keySignature,
            page.scoreData.practiceNotes,
            diagramText,
          ]
            .filter(Boolean)
            .join(' · ');

          if (searchablePageText.toLowerCase().includes(q)) {
            matchedSpecificPage = true;
            results.push({
              lessonId: lesson.id,
              lessonTitle: lesson.title,
              lessonSequence: lesson.sequenceNumber,
              pageId: page.id,
              pageNumber: page.pageNumber,
              pageTitle: page.title,
              pageType: page.pageType,
              snippet: buildSnippet(searchablePageText, q),
            });
          }
        }
      }

      const lessonBlob = `${lesson.title} ${lesson.instrument} ${lesson.searchText}`;
      if (!matchedSpecificPage && lessonBlob.toLowerCase().includes(q)) {
        results.push({
          lessonId: lesson.id,
          lessonTitle: lesson.title,
          lessonSequence: lesson.sequenceNumber,
          snippet: buildSnippet(lesson.searchText || lesson.summary, q),
        });
      }
    }

    return results.slice(0, 30);
  }, [lessons, pagesByLesson, queryText]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[#101E38]/40 backdrop-blur-xs px-4 pt-12 sm:pt-20 pb-6"
      role="dialog"
      aria-modal="true"
      aria-label="Search Folio notebook"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[80vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-5 py-3.5 border-b border-[#DED9CE]">
          <Search className="w-5 h-5 text-[#4E5B73] shrink-0" />
          <input
            ref={inputRef}
            type="search"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search all lessons, notes, composers, keys, or diagrams…"
            className="w-full bg-transparent text-base text-[#101E38] placeholder:text-[#4E5B73]/70 focus:outline-none min-h-[44px]"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto divide-y divide-[#ECE9E0]">
          {matches.length === 0 ? (
            <div className="px-6 py-12 text-center space-y-2">
              <p className="font-serif text-lg text-[#101E38]">No matching lessons or pages</p>
              <p className="text-sm text-[#4E5B73]">
                Try searching a lesson title, musical key, composer, or phrase from your notes.
              </p>
            </div>
          ) : (
            matches.map((match, idx) => (
              <button
                key={`${match.lessonId}_${match.pageId ?? 'lesson'}_${idx}`}
                type="button"
                onClick={() => {
                  onSelectMatch(match.lessonId, match.pageId);
                  onClose();
                }}
                className="w-full text-left px-5 py-4 hover:bg-[#F7F6F2] transition-colors flex items-start justify-between gap-4 min-h-[60px] cursor-pointer"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 text-xs text-[#4E5B73]">
                    <span className="truncate font-medium text-[#101E38]">{match.lessonTitle}</span>
                    {match.pageNumber && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="whitespace-nowrap">Page {match.pageNumber}</span>
                      </>
                    )}
                  </div>
                  {match.pageTitle && (
                    <div className="flex items-center gap-2 text-sm font-medium text-[#101E38]">
                      {getPageIcon(match.pageType)}
                      <span className="truncate">{match.pageTitle}</span>
                    </div>
                  )}
                  <p className="text-sm text-[#4E5B73] line-clamp-2">{match.snippet}</p>
                </div>
                <ArrowRight className="w-4 h-4 text-[#4E5B73] shrink-0 mt-1" />
              </button>
            ))
          )}
        </div>

        <div className="px-5 py-2.5 border-t border-[#DED9CE] bg-[#F7F6F2] flex items-center justify-between text-xs text-[#4E5B73]">
          <span>
            {queryText.trim()
              ? `${matches.length} result${matches.length === 1 ? '' : 's'} across your notebook`
              : 'Recent lessons — type to search all notes & scores'}
          </span>
          <span className="hidden sm:inline font-mono">ESC to close</span>
        </div>
      </div>
    </div>
  );
};
