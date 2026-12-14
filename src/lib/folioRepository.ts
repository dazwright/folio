import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  createEmptyScoreData,
  type ExtractedDiagram,
  type InkStroke,
  type Lesson,
  type LessonPage,
  type PageType,
  type PaperStyle,
  type PracticeItem,
  type ScoreData,
  type UserProfile,
} from '../types/folio';

/**
 * Returns today's local calendar date formatted as YYYY-MM-DD for daily practice tick-offs.
 */
export function getTodayDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Generates a Firestore-safe document ID matching the ^[a-zA-Z0-9_\-]+$ pattern.
 */
export function generateSafeId(prefix: string): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${randomPart}`;
}

/**
 * Formats a default lesson title with the date added and no automatic lesson number
 * (e.g., "Lesson — 14 Dec 2026").
 */
export function formatDefaultLessonTitle(date: Date = new Date()): string {
  const formattedDate = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
  return `Lesson — ${formattedDate}`;
}

/**
 * Clamps a string to the exact maximum length declared in firebase-blueprint.json.
 */
function clampString(value: string | undefined, maxLength: number): string {
  return (value ?? '').slice(0, maxLength);
}

/**
 * Sanitizes a ScoreData object to guarantee all fields match Firestore security rules.
 */
export function sanitizeScoreData(score?: Partial<ScoreData>): ScoreData {
  const base = createEmptyScoreData();
  const merged = { ...base, ...score };
  return {
    title: clampString(merged.title, 160),
    composer: clampString(merged.composer, 120),
    keySignature: clampString(merged.keySignature || 'C', 24),
    timeSignature: clampString(merged.timeSignature || '4/4', 16),
    tempo: Math.min(320, Math.max(20, Math.round(Number(merged.tempo) || 96))),
    abcNotation: clampString(merged.abcNotation, 30000),
    transpose: Math.min(12, Math.max(-12, Math.round(Number(merged.transpose) || 0))),
    practiceNotes: clampString(merged.practiceNotes, 4000),
  };
}

/**
 * Sanitizes an array of Apple Pencil ink strokes so every stroke stays within schema limits.
 */
export function sanitizeInkStrokes(strokes: InkStroke[]): InkStroke[] {
  return strokes
    .filter((s) => Array.isArray(s.points) && s.points.length > 0)
    .slice(0, 800)
    .map((stroke) => ({
      id: clampString(stroke.id || generateSafeId('stk'), 64),
      color: clampString(stroke.color || '#101E38', 32),
      width: Math.min(60, Math.max(0.5, Number(stroke.width) || 2.5)),
      tool: stroke.tool === 'highlighter' ? 'highlighter' : 'pen',
      points: stroke.points.slice(0, 1500).map((pt) => ({
        x: Math.round(pt.x * 10) / 10,
        y: Math.round(pt.y * 10) / 10,
        p: Math.round(Math.min(1, Math.max(0.1, pt.p)) * 100) / 100,
      })),
    }));
}

/**
 * Sanitizes extracted OCR diagram objects to guarantee bounded size and valid coordinates.
 */
export function sanitizeDiagrams(diagrams: ExtractedDiagram[]): ExtractedDiagram[] {
  return diagrams.slice(0, 12).map((d) => ({
    id: clampString(d.id || generateSafeId('dgm'), 64),
    label: clampString(d.label || 'Diagram', 140),
    description: clampString(d.description || '', 600),
    imageDataUrl: clampString(d.imageDataUrl || '', 140000),
    bbox: [
      Number(d.bbox?.[0] ?? 0),
      Number(d.bbox?.[1] ?? 0),
      Number(d.bbox?.[2] ?? 1000),
      Number(d.bbox?.[3] ?? 1000),
    ],
  }));
}

/**
 * Aggregates searchable text and short summary from a lesson's pages and practice notes for instant site-wide search.
 */
export function buildLessonIndexFields(
  lessonTitle: string,
  instrument: string,
  pages: LessonPage[],
  practiceNotes = ''
): { summary: string; searchText: string; pageCount: number; sheetMusicCount: number } {
  const parts: string[] = [lessonTitle, instrument, practiceNotes.trim()];
  let summaryCandidate = '';
  let sheetMusicCount = 0;

  for (const page of pages) {
    if (page.pageType === 'sheet_music') {
      sheetMusicCount += 1;
    }
    parts.push(page.title);
    if (page.textContent.trim()) {
      parts.push(page.textContent.trim());
      if (!summaryCandidate) {
        summaryCandidate = page.textContent.trim().replace(/\s+/g, ' ');
      }
    }
    if (page.scoreData.title) {
      parts.push(page.scoreData.title);
      if (!summaryCandidate) {
        summaryCandidate = `${page.scoreData.title}${page.scoreData.composer ? ` — ${page.scoreData.composer}` : ''}`;
      }
    }
    if (page.scoreData.composer) parts.push(page.scoreData.composer);
    if (page.scoreData.practiceNotes) parts.push(page.scoreData.practiceNotes);
    for (const d of page.diagrams) {
      parts.push(d.label, d.description);
    }
  }

  return {
    summary: clampString(summaryCandidate || 'Empty lesson — add typed notes, Apple Pencil ink, or sheet music.', 400),
    searchText: clampString(parts.filter(Boolean).join(' · '), 12000),
    pageCount: pages.length,
    sheetMusicCount,
  };
}

/**
 * Ensures the signed-in user has a private UserProfile document in Firestore and returns it.
 */
export async function ensureUserProfile(uid: string): Promise<UserProfile> {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }
    const newProfile: UserProfile = {
      uid,
      nextLessonNumber: 1,
      defaultInstrument: 'Piano',
      seededSample: false,
    };
    await setDoc(ref, {
      ...newProfile,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return newProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Updates the user's sequential lesson counter or default instrument preference.
 */
export async function updateUserProfile(
  uid: string,
  updates: Partial<Pick<UserProfile, 'nextLessonNumber' | 'defaultInstrument' | 'seededSample'>>
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (typeof updates.nextLessonNumber === 'number') {
      payload.nextLessonNumber = Math.max(1, Math.min(100000, Math.round(updates.nextLessonNumber)));
    }
    if (typeof updates.defaultInstrument === 'string') {
      payload.defaultInstrument = clampString(updates.defaultInstrument, 80);
    }
    if (typeof updates.seededSample === 'boolean') {
      payload.seededSample = updates.seededSample;
    }
    await updateDoc(doc(db, 'users', uid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Fetches all music lessons owned by the authenticated user, ordered newest sequence first.
 */
export async function fetchUserLessons(uid: string): Promise<Lesson[]> {
  const path = 'lessons';
  try {
    const q = query(
      collection(db, 'lessons'),
      where('ownerId', '==', uid),
      limit(200)
    );
    const snap = await getDocs(q);
    const lessons = snap.docs.map((d) => d.data() as Lesson);
    return lessons.sort((a, b) => b.sequenceNumber - a.sequenceNumber);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Creates a new music lesson sequentially named with the date added, plus its opening page.
 */
export async function createLessonWithFirstPage(
  uid: string,
  sequenceNumber: number,
  options?: {
    customTitle?: string;
    instrument?: string;
    initialPageType?: PageType;
    initialPageTitle?: string;
    initialText?: string;
    initialPracticeNotes?: string;
    initialScore?: Partial<ScoreData>;
  }
): Promise<{ lesson: Lesson; firstPage: LessonPage }> {
  const lessonId = generateSafeId('les');
  const pageId = generateSafeId('pg');
  const title = clampString(
    options?.customTitle?.trim() || formatDefaultLessonTitle(),
    160
  );
  const instrument = clampString(options?.instrument ?? 'Piano', 80);
  const practiceNotes = clampString(options?.initialPracticeNotes ?? '', 8000);
  const pageType: PageType = options?.initialPageType ?? 'typed';
  const pageTitle = clampString(
    options?.initialPageTitle ??
      (pageType === 'sheet_music'
        ? 'Scanned Score'
        : pageType === 'pencil'
          ? 'Handwritten Notes'
          : pageType === 'scanned_note'
            ? 'Scanned Lesson Notes'
            : 'Lesson Notes'),
    160
  );
  const scoreData = sanitizeScoreData(options?.initialScore);
  const textContent = clampString(options?.initialText ?? '', 60000);
  const paperStyle: PaperStyle =
    pageType === 'pencil' ? 'lined' : pageType === 'sheet_music' ? 'staff' : 'blank';

  const firstPage: LessonPage = {
    id: pageId,
    lessonId,
    ownerId: uid,
    pageNumber: 1,
    title: pageTitle,
    pageType,
    textContent,
    paperStyle,
    inkStrokes: [],
    scanImageDataUrl: '',
    diagrams: [],
    scoreData,
  };

  const indexFields = buildLessonIndexFields(title, instrument, [firstPage], practiceNotes);

  const lesson: Lesson = {
    id: lessonId,
    ownerId: uid,
    sequenceNumber,
    title,
    instrument,
    summary: indexFields.summary,
    practiceNotes,
    searchText: indexFields.searchText,
    pageCount: 1,
    sheetMusicCount: indexFields.sheetMusicCount,
  };

  try {
    await setDoc(doc(db, 'lessons', lessonId), {
      ...lesson,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `lessons/${lessonId}`);
  }

  try {
    await setDoc(doc(db, 'lessons', lessonId, 'pages', pageId), {
      ...firstPage,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `lessons/${lessonId}/pages/${pageId}`);
  }

  await updateUserProfile(uid, { nextLessonNumber: sequenceNumber + 1 });
  return { lesson, firstPage };
}

/**
 * Renames a lesson or updates its instrument, practice notes, and search index.
 */
export async function updateLessonMetadata(
  lessonId: string,
  updates: {
    title: string;
    instrument: string;
    summary: string;
    searchText: string;
    practiceNotes?: string;
  }
): Promise<void> {
  const path = `lessons/${lessonId}`;
  try {
    const payload: Record<string, unknown> = {
      title: clampString(updates.title.trim() || 'Untitled Lesson', 160),
      instrument: clampString(updates.instrument, 80),
      summary: clampString(updates.summary, 400),
      searchText: clampString(updates.searchText, 12000),
      updatedAt: serverTimestamp(),
    };
    if (updates.practiceNotes !== undefined) {
      payload.practiceNotes = clampString(updates.practiceNotes, 8000);
    }
    await updateDoc(doc(db, 'lessons', lessonId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Synchronizes a lesson's derived page counts, summary excerpt, and site-wide search index.
 */
export async function syncLessonIndex(lesson: Lesson, pages: LessonPage[]): Promise<Lesson> {
  const path = `lessons/${lesson.id}`;
  const indexFields = buildLessonIndexFields(
    lesson.title,
    lesson.instrument,
    pages,
    lesson.practiceNotes ?? ''
  );
  try {
    await updateDoc(doc(db, 'lessons', lesson.id), {
      summary: indexFields.summary,
      searchText: indexFields.searchText,
      pageCount: indexFields.pageCount,
      sheetMusicCount: indexFields.sheetMusicCount,
      updatedAt: serverTimestamp(),
    });
    return { ...lesson, ...indexFields };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Persists a custom drag-and-drop lesson order using a single atomic writeBatch.
 * Assigns descending positive sequenceNumber values (top lesson highest) so newly
 * created lessons appear at the top while updating only lessons whose order changed.
 */
export async function reorderLessons(orderedLessons: Lesson[]): Promise<Lesson[]> {
  const total = orderedLessons.length;
  const updated = orderedLessons.map((lesson, index) => ({
    ...lesson,
    sequenceNumber: Math.max(1, total - index),
  }));

  const changedLessons = updated.filter(
    (lesson, index) => orderedLessons[index].sequenceNumber !== lesson.sequenceNumber
  );
  if (changedLessons.length === 0) {
    return updated;
  }

  const path = 'lessons';
  try {
    const batch = writeBatch(db);
    for (const lesson of changedLessons) {
      batch.update(doc(db, 'lessons', lesson.id), {
        sequenceNumber: lesson.sequenceNumber,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return updated;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Deletes a lesson and all of its child pages cleanly from Firestore.
 */
export async function deleteLessonCascade(uid: string, lessonId: string): Promise<void> {
  const pagesPath = `lessons/${lessonId}/pages`;
  try {
    const pagesSnap = await getDocs(
      query(collection(db, 'lessons', lessonId, 'pages'), where('ownerId', '==', uid), limit(500))
    );
    const batch = writeBatch(db);
    pagesSnap.docs.forEach((p) => batch.delete(p.ref));
    batch.delete(doc(db, 'lessons', lessonId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, pagesPath);
  }
}

/**
 * Fetches all ordered pages inside a specific lesson.
 */
export async function fetchLessonPages(uid: string, lessonId: string): Promise<LessonPage[]> {
  const path = `lessons/${lessonId}/pages`;
  try {
    const q = query(
      collection(db, 'lessons', lessonId, 'pages'),
      where('ownerId', '==', uid),
      orderBy('pageNumber', 'asc'),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as LessonPage);
  } catch {
    // Fallback without composite index requirement by sorting client-side
    try {
      const fallbackQ = query(
        collection(db, 'lessons', lessonId, 'pages'),
        where('ownerId', '==', uid),
        limit(200)
      );
      const snap = await getDocs(fallbackQ);
      return snap.docs
        .map((d) => d.data() as LessonPage)
        .sort((a, b) => a.pageNumber - b.pageNumber);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }
}

/**
 * Appends a new page of any supported modality to an existing lesson.
 */
export async function addPageToLesson(
  uid: string,
  lessonId: string,
  pageNumber: number,
  pageType: PageType,
  overrides?: Partial<
    Pick<
      LessonPage,
      'title' | 'textContent' | 'paperStyle' | 'scanImageDataUrl' | 'diagrams' | 'scoreData'
    >
  >
): Promise<LessonPage> {
  const pageId = generateSafeId('pg');
  const path = `lessons/${lessonId}/pages/${pageId}`;
  const defaultTitles: Record<PageType, string> = {
    typed: `Notes — Page ${pageNumber}`,
    pencil: `Apple Pencil Sheet — Page ${pageNumber}`,
    scanned_note: `Scanned Notes — Page ${pageNumber}`,
    sheet_music: `Sheet Music — Page ${pageNumber}`,
  };
  const defaultPaper: Record<PageType, PaperStyle> = {
    typed: 'blank',
    pencil: 'lined',
    scanned_note: 'blank',
    sheet_music: 'staff',
  };

  const page: LessonPage = {
    id: pageId,
    lessonId,
    ownerId: uid,
    pageNumber,
    title: clampString(overrides?.title || defaultTitles[pageType], 160),
    pageType,
    textContent: clampString(overrides?.textContent ?? '', 60000),
    paperStyle: overrides?.paperStyle ?? defaultPaper[pageType],
    inkStrokes: [],
    scanImageDataUrl: clampString(overrides?.scanImageDataUrl ?? '', 450000),
    diagrams: sanitizeDiagrams(overrides?.diagrams ?? []),
    scoreData: sanitizeScoreData(overrides?.scoreData),
  };

  try {
    await setDoc(doc(db, 'lessons', lessonId, 'pages', pageId), {
      ...page,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return page;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/**
 * Persists edited page content (typed notes, Apple Pencil strokes, OCR diagrams, or score notation).
 */
export async function saveLessonPage(page: LessonPage): Promise<void> {
  const path = `lessons/${page.lessonId}/pages/${page.id}`;
  try {
    await updateDoc(doc(db, 'lessons', page.lessonId, 'pages', page.id), {
      title: clampString(page.title.trim() || `Page ${page.pageNumber}`, 160),
      textContent: clampString(page.textContent, 60000),
      paperStyle: page.paperStyle,
      inkStrokes: sanitizeInkStrokes(page.inkStrokes),
      scanImageDataUrl: clampString(page.scanImageDataUrl, 450000),
      diagrams: sanitizeDiagrams(page.diagrams),
      scoreData: sanitizeScoreData(page.scoreData),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Removes one or more pages from a lesson atomically and renumbers remaining pages sequentially.
 */
export async function deleteLessonPages(
  lessonId: string,
  pageIdsToDelete: string[],
  remainingPages: LessonPage[]
): Promise<LessonPage[]> {
  const path = `lessons/${lessonId}/pages`;
  try {
    const batch = writeBatch(db);
    for (const pageId of pageIdsToDelete) {
      batch.delete(doc(db, 'lessons', lessonId, 'pages', pageId));
    }
    const renumbered = remainingPages.map((p, idx) => ({ ...p, pageNumber: idx + 1 }));
    for (const p of renumbered) {
      batch.update(doc(db, 'lessons', lessonId, 'pages', p.id), {
        pageNumber: p.pageNumber,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return renumbered;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/**
 * Removes a single page from a lesson and renumbers remaining pages sequentially.
 */
export async function deleteLessonPage(
  lessonId: string,
  pageId: string,
  remainingPages: LessonPage[]
): Promise<LessonPage[]> {
  return deleteLessonPages(lessonId, [pageId], remainingPages);
}

/**
 * Persists a new drag-reordered page sequence for a lesson using a single atomic writeBatch,
 * updating only the pages whose pageNumber actually changed.
 */
export async function reorderLessonPages(
  lessonId: string,
  orderedPages: LessonPage[]
): Promise<LessonPage[]> {
  const path = `lessons/${lessonId}/pages`;
  const renumbered = orderedPages.map((page, index) => ({
    ...page,
    pageNumber: index + 1,
  }));

  const changedPages = renumbered.filter((page, index) => orderedPages[index].pageNumber !== page.pageNumber);
  if (changedPages.length === 0) {
    return renumbered;
  }

  try {
    const batch = writeBatch(db);
    for (const page of changedPages) {
      batch.update(doc(db, 'lessons', lessonId, 'pages', page.id), {
        pageNumber: page.pageNumber,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return renumbered;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Seeds a realistic, ready-to-practice sample music lesson with typed notes and two
 * multi-page sheet music scores so the musician can test Full-Screen Practice swipe immediately.
 */
export async function createSampleMusicLesson(
  uid: string,
  sequenceNumber: number
): Promise<{ lesson: Lesson; pages: LessonPage[] }> {
  const { lesson, firstPage } = await createLessonWithFirstPage(uid, sequenceNumber, {
    customTitle: 'Baroque Phrasing & Minuet in G',
    instrument: 'Piano',
    initialPageType: 'typed',
    initialPageTitle: 'Lesson Notes & Articulation Goals',
    initialPracticeNotes: [
      'Drill bars 1–8 left hand non-legato slowly at 72 bpm before combining hands.',
      'Practice G major 2-octave scale with crisp finger independence at 96 bpm.',
      'Smooth out the cadence modulation into D major in Part I.',
    ].join('\n'),
    initialText: [
      'Focus for this week:',
      '• Keep left-hand accompaniment light and detached (non-legato) in bars 1–8.',
      '• Shape the right-hand phrase toward bar 4 with a gentle crescendo into the F♯.',
      '• Practice ornaments slowly at ♩ = 72 before bringing tempo up to ♩ = 112.',
      '• Memorize the cadence modulation into D major before next Tuesday.',
    ].join('\n'),
  });

  const scorePage1 = await addPageToLesson(uid, lesson.id, 2, 'sheet_music', {
    title: 'Minuet in G Major — Page 1 (Section A)',
    scoreData: {
      title: 'Minuet in G Major (BWV Anh. 114) — Part I',
      composer: 'Christian Petzold / Notebook for Anna Magdalena Bach',
      keySignature: 'G',
      timeSignature: '3/4',
      tempo: 112,
      transpose: 0,
      practiceNotes: 'Observe crisp eighth-note articulation in measure 1; slight lift before the repeat.',
      abcNotation: `X:1
T:Minuet in G Major (Part I)
C:C. Petzold (BWV Anh. 114)
M:3/4
L:1/8
Q:1/4=112
K:G
V:1 clef=treble
!mf! d2 GA Bc | d2 G2 G2 | e2 cd ef | g2 G2 G2 |
c2 dc BA | B2 cB AG | F2 GA BG | A6 |
d2 GA Bc | d2 G2 G2 | e2 cd ef | g2 G2 G2 |
c2 dc BA | B2 cB AG | A2 BA GF | G6 :|
V:2 clef=bass
[G,4B,4D4] A,2 | B,6 | C6 | B,6 |
A,6 | G,6 | D,2 B,,2 G,,2 | D,2 D,,2 C,2 |
B,,4 A,,2 | G,,2 B,,2 G,,2 | C,6 | B,,2 C,2 B,,2 |
A,,4 F,,2 | G,,4 B,,2 | C,2 D,2 D,,2 | G,,4 G,2 :|`,
    },
  });

  const scorePage2 = await addPageToLesson(uid, lesson.id, 3, 'sheet_music', {
    title: 'Minuet in G Major — Page 2 (Section B)',
    scoreData: {
      title: 'Minuet in G Major (BWV Anh. 114) — Part II',
      composer: 'Christian Petzold / Notebook for Anna Magdalena Bach',
      keySignature: 'G',
      timeSignature: '3/4',
      tempo: 112,
      transpose: 0,
      practiceNotes: 'Bring out the descending scale motif in bars 17–20; gentle ritardando on the final cadence.',
      abcNotation: `X:1
T:Minuet in G Major (Part II)
C:C. Petzold (BWV Anh. 114)
M:3/4
L:1/8
Q:1/4=112
K:G
V:1 clef=treble
!f! b2 ga bg | a2 de fd | g2 ef gd | ^c2 Bc A2 |
AB ^cd ef | g2 f2 e2 | f2 A2 ^c2 | d6 |
!p! d2 GF G2 | e2 GF G2 | d2 c2 B2 | AG FG A2 |
DE FG AB | c2 B2 A2 | Bd G2 F2 | G6 :|
V:2 clef=bass
G,6 | F,6 | E,2 G,2 E,2 | A,4 G,2 |
F,4 D,2 | E,2 D,2 ^C,2 | D,2 F,2 A,2 | D,2 C,2 B,,2 |
B,,4 G,,2 | C,4 E,2 | B,,2 A,,2 G,,2 | D,4 C,2 |
B,,6 | A,,2 G,,2 F,,2 | G,,2 D,2 D,,2 | G,,6 :|`,
    },
  });

  const allPages = [firstPage, scorePage1, scorePage2];
  const syncedLesson = await syncLessonIndex(lesson, allPages);
  await updateUserProfile(uid, { seededSample: true });
  return { lesson: syncedLesson, pages: allPages };
}

/**
 * Fetches all items in the authenticated user's Master Practice List.
 */
export async function fetchPracticeItems(uid: string): Promise<PracticeItem[]> {
  const path = 'practiceItems';
  try {
    const q = query(
      collection(db, 'practiceItems'),
      where('ownerId', '==', uid),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as PracticeItem)
      .sort((a, b) => {
        const aTime = a.createdAt && typeof a.createdAt.toMillis === 'function' ? a.createdAt.toMillis() : 0;
        const bTime = b.createdAt && typeof b.createdAt.toMillis === 'function' ? b.createdAt.toMillis() : 0;
        return bTime - aTime;
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Adds one or more new actionable practice items to the user's Master Practice List in Firestore.
 */
export async function createPracticeItemsBatch(
  uid: string,
  items: { text: string; targetBpm?: number; lessonId?: string; lessonTitle?: string }[]
): Promise<PracticeItem[]> {
  const validItems = items
    .map((item) => ({
      text: clampString(item.text.trim(), 240),
      targetBpm: Math.min(320, Math.max(0, Math.round(Number(item.targetBpm) || 0))),
      lessonId: clampString(item.lessonId ?? '', 128),
      lessonTitle: clampString(item.lessonTitle ?? '', 160),
    }))
    .filter((item) => item.text.length > 0);

  if (validItems.length === 0) return [];

  const path = 'practiceItems';
  try {
    const batch = writeBatch(db);
    const created: PracticeItem[] = [];

    for (const item of validItems) {
      const id = generateSafeId('prc');
      const record: PracticeItem = {
        id,
        ownerId: uid,
        text: item.text,
        lessonId: item.lessonId,
        lessonTitle: item.lessonTitle,
        targetBpm: item.targetBpm,
        completedDate: '',
      };
      batch.set(doc(db, 'practiceItems', id), {
        ...record,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      created.push(record);
    }

    await batch.commit();
    return created;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/**
 * Toggles a practice item's daily tick-off state between today's date key and unticked.
 */
export async function togglePracticeItemForToday(
  itemId: string,
  currentlyCompletedToday: boolean
): Promise<string> {
  const path = `practiceItems/${itemId}`;
  const nextCompletedDate = currentlyCompletedToday ? '' : getTodayDateKey();
  try {
    await updateDoc(doc(db, 'practiceItems', itemId), {
      completedDate: nextCompletedDate,
      updatedAt: serverTimestamp(),
    });
    return nextCompletedDate;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Edits the text description or optional target tempo of an existing practice item.
 */
export async function updatePracticeItem(
  itemId: string,
  text: string,
  targetBpm: number
): Promise<void> {
  const path = `practiceItems/${itemId}`;
  try {
    await updateDoc(doc(db, 'practiceItems', itemId), {
      text: clampString(text.trim() || 'Practice item', 240),
      targetBpm: Math.min(320, Math.max(0, Math.round(Number(targetBpm) || 0))),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Permanently removes a practice item that is no longer needed from the Master Practice List.
 */
export async function deletePracticeItem(itemId: string): Promise<void> {
  const path = `practiceItems/${itemId}`;
  try {
    await deleteDoc(doc(db, 'practiceItems', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/**
 * Clears today's daily tick-off status across all ticked items so the user can start another pass.
 */
export async function resetDailyPracticeTicks(items: PracticeItem[]): Promise<void> {
  const today = getTodayDateKey();
  const toReset = items.filter((item) => item.completedDate === today);
  if (toReset.length === 0) return;

  const path = 'practiceItems';
  try {
    const batch = writeBatch(db);
    for (const item of toReset) {
      batch.update(doc(db, 'practiceItems', item.id), {
        completedDate: '',
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
