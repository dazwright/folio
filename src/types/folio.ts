import type { Timestamp } from 'firebase/firestore';

/**
 * Supported modalities for a page inside a Folio music lesson.
 */
export type PageType = 'typed' | 'pencil' | 'scanned_note' | 'sheet_music';

/**
 * Available background paper ruling styles for notes and Apple Pencil sheets.
 */
export type PaperStyle = 'blank' | 'lined' | 'grid' | 'staff';

/**
 * A single sampled point along an Apple Pencil or touch ink stroke.
 */
export interface InkPoint {
  x: number;
  y: number;
  p: number;
}

/**
 * Vector stroke captured from Apple Pencil, stylus, or finger input.
 */
export interface InkStroke {
  id: string;
  color: string;
  width: number;
  tool: 'pen' | 'highlighter';
  points: InkPoint[];
}

/**
 * Cropped diagram extracted from a scanned handwritten note via intelligent OCR.
 */
export interface ExtractedDiagram {
  id: string;
  label: string;
  description: string;
  imageDataUrl: string;
  bbox: [number, number, number, number];
}

/**
 * Editable digital representation of a scanned or composed sheet music page.
 */
export interface ScoreData {
  title: string;
  composer: string;
  keySignature: string;
  timeSignature: string;
  tempo: number;
  abcNotation: string;
  transpose: number;
  practiceNotes: string;
}

/**
 * Private user preferences and sequential lesson numbering counter stored in Firestore.
 */
export interface UserProfile {
  uid: string;
  nextLessonNumber: number;
  defaultInstrument: string;
  seededSample: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

/**
 * A music lesson entry shown on the Folio Front Page Index.
 */
export interface Lesson {
  id: string;
  ownerId: string;
  sequenceNumber: number;
  title: string;
  instrument: string;
  summary: string;
  practiceNotes?: string;
  searchText: string;
  pageCount: number;
  sheetMusicCount: number;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

/**
 * An editable item in the Front Page Master Practice List with daily tick-off status.
 */
export interface PracticeItem {
  id: string;
  ownerId: string;
  text: string;
  lessonId: string;
  lessonTitle: string;
  targetBpm: number;
  completedDate: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

/**
 * An individual page inside a music lesson.
 */
export interface LessonPage {
  id: string;
  lessonId: string;
  ownerId: string;
  pageNumber: number;
  title: string;
  pageType: PageType;
  textContent: string;
  paperStyle: PaperStyle;
  inkStrokes: InkStroke[];
  scanImageDataUrl: string;
  diagrams: ExtractedDiagram[];
  scoreData: ScoreData;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

/**
 * Result item surfaced by the site-wide search across lessons and pages.
 */
export interface SearchMatch {
  lessonId: string;
  lessonTitle: string;
  lessonSequence: number;
  pageId?: string;
  pageNumber?: number;
  pageTitle?: string;
  pageType?: PageType;
  snippet: string;
}

/**
 * Default empty score object ensuring strict schema consistency across all page types.
 */
export function createEmptyScoreData(): ScoreData {
  return {
    title: '',
    composer: '',
    keySignature: 'C',
    timeSignature: '4/4',
    tempo: 96,
    abcNotation: '',
    transpose: 0,
    practiceNotes: '',
  };
}
