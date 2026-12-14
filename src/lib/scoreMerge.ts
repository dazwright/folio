import type { LessonPage, ScoreData } from '../types/folio';

interface ParsedAbcScore {
  headers: Record<string, string>;
  directives: string[];
  hasExplicitVoices: boolean;
  voiceOrder: string[];
  voiceDeclarations: Record<string, string>;
  voiceBodies: Record<string, string[]>;
  singleBodyLines: string[];
}

/**
 * Extracts a canonical voice identifier from an ABC V: header line (e.g. "V:1 clef=treble" -> "1").
 */
function extractVoiceId(voiceHeaderLine: string): string {
  const remainder = voiceHeaderLine.slice(2).trim();
  const token = remainder.split(/\s+/)[0];
  return token || '1';
}

/**
 * Parses an ABC notation string into global headers, stylesheet directives, and either
 * single-voice music lines or per-voice music sections for accurate multi-page merging.
 */
function parseAbcScore(rawAbc: string): ParsedAbcScore {
  const lines = rawAbc.replace(/\r\n/g, '\n').split('\n');
  const headers: Record<string, string> = {};
  const directives: string[] = [];
  const voiceOrder: string[] = [];
  const voiceDeclarations: Record<string, string> = {};
  const voiceBodies: Record<string, string[]> = {};
  const singleBodyLines: string[] = [];

  let inBody = false;
  let currentVoiceId: string | null = null;
  let hasExplicitVoices = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('%%')) {
      if (!inBody) {
        directives.push(trimmed);
      }
      continue;
    }

    if (trimmed.startsWith('%')) {
      continue;
    }

    if (!inBody) {
      const headerMatch = /^([A-Za-z]):\s*(.*)$/.exec(trimmed);
      if (headerMatch) {
        const key = headerMatch[1].toUpperCase();
        const value = headerMatch[2].trim();
        if (key === 'V') {
          const voiceId = extractVoiceId(trimmed);
          hasExplicitVoices = true;
          if (!voiceOrder.includes(voiceId)) {
            voiceOrder.push(voiceId);
          }
          if (!voiceDeclarations[voiceId] || trimmed.length > voiceDeclarations[voiceId].length) {
            voiceDeclarations[voiceId] = trimmed;
          }
          continue;
        }
        headers[key] = value;
        if (key === 'K') {
          inBody = true;
        }
        continue;
      }
      inBody = true;
    }

    if (/^V:\s*/i.test(trimmed)) {
      const voiceId = extractVoiceId(trimmed);
      hasExplicitVoices = true;
      currentVoiceId = voiceId;
      if (!voiceOrder.includes(voiceId)) {
        voiceOrder.push(voiceId);
      }
      if (!voiceDeclarations[voiceId] || trimmed.length > voiceDeclarations[voiceId].length) {
        voiceDeclarations[voiceId] = trimmed;
      }
      if (!voiceBodies[voiceId]) {
        voiceBodies[voiceId] = [];
      }
      continue;
    }

    // Ignore stray top-level metadata headers repeated inside body sections
    if (/^[XTC]:\s*/i.test(trimmed)) {
      continue;
    }

    if (currentVoiceId) {
      voiceBodies[currentVoiceId].push(trimmed);
    } else {
      singleBodyLines.push(trimmed);
    }
  }

  return {
    headers,
    directives,
    hasExplicitVoices,
    voiceOrder,
    voiceDeclarations,
    voiceBodies,
    singleBodyLines,
  };
}

/**
 * Builds inline ABC field change tokens (such as [K:D] or [M:3/4]) when a subsequent score page
 * changes key signature, time signature, default note length, or tempo relative to the prior page.
 */
function buildInlineTransitionPrefix(
  prevHeaders: Record<string, string>,
  nextHeaders: Record<string, string>,
  includeTempo: boolean
): string {
  const tokens: string[] = [];
  if (nextHeaders.M && nextHeaders.M !== prevHeaders.M) {
    tokens.push(`[M:${nextHeaders.M}]`);
  }
  if (nextHeaders.L && nextHeaders.L !== prevHeaders.L) {
    tokens.push(`[L:${nextHeaders.L}]`);
  }
  if (includeTempo && nextHeaders.Q && nextHeaders.Q !== prevHeaders.Q) {
    tokens.push(`[Q:${nextHeaders.Q}]`);
  }
  if (nextHeaders.K && nextHeaders.K !== prevHeaders.K) {
    tokens.push(`[K:${nextHeaders.K}]`);
  }
  return tokens.join(' ');
}

/**
 * Suggests a clean combined title from the first selected sheet music page by stripping trailing
 * page or part suffixes such as "— Page 1" or "(Part I)".
 */
export function suggestMergedScoreTitle(pages: LessonPage[]): string {
  const first = pages[0];
  if (!first) return 'Merged Score';
  const raw = (first.scoreData.title || first.title || 'Merged Score').trim();
  const cleaned = raw
    .replace(/\s*[-–—]\s*(page|pg\.?|part|section)\s*[a-z0-9]+.*$/i, '')
    .replace(/\s*\((page|pg\.?|part|section)\s*[a-z0-9]+[^)]*\)\s*$/i, '')
    .trim();
  return cleaned ? `${cleaned} (Complete)` : `${raw} (Complete)`;
}

/**
 * Merges two or more ordered sheet music pages into a single continuous digital ScoreData object,
 * preserving grand-staff multi-voice alignment (e.g. V:1 treble + V:2 bass) and inline key/meter changes.
 */
export function mergeScorePages(pages: LessonPage[], mergedTitle: string): ScoreData {
  const validPages = pages.filter((p) => p.scoreData.abcNotation.trim().length > 0);
  if (validPages.length === 0) {
    throw new Error('Select at least one sheet music page with digital notation to merge.');
  }

  const firstScore = validPages[0].scoreData;
  const parsedList = validPages.map((p) => parseAbcScore(p.scoreData.abcNotation));
  const firstParsed = parsedList[0];

  const finalTitle = mergedTitle.trim() || suggestMergedScoreTitle(validPages);
  const composer =
    validPages.find((p) => p.scoreData.composer.trim())?.scoreData.composer.trim() ||
    firstParsed.headers.C ||
    '';
  const timeSignature = firstScore.timeSignature || firstParsed.headers.M || '4/4';
  const keySignature = firstScore.keySignature || firstParsed.headers.K || 'C';
  const tempo = firstScore.tempo || 96;
  const defaultLength = firstParsed.headers.L || '1/8';

  const headerLines: string[] = [
    'X:1',
    `T:${finalTitle}`,
    ...(composer ? [`C:${composer}`] : []),
    `M:${timeSignature}`,
    `L:${defaultLength}`,
    `Q:1/4=${tempo}`,
    ...firstParsed.directives,
    `K:${keySignature}`,
  ];

  const anyMultiVoice = parsedList.some((parsed) => parsed.hasExplicitVoices);
  const bodySections: string[] = [];

  if (anyMultiVoice) {
    // Collect unified voice order and richest declarations (e.g. "V:1 clef=treble")
    const unifiedVoiceOrder: string[] = [];
    const unifiedVoiceDecls: Record<string, string> = {};

    for (const parsed of parsedList) {
      const pageVoices = parsed.voiceOrder.length > 0 ? parsed.voiceOrder : ['1'];
      for (const vid of pageVoices) {
        if (!unifiedVoiceOrder.includes(vid)) {
          unifiedVoiceOrder.push(vid);
        }
        const decl = parsed.voiceDeclarations[vid] || `V:${vid}`;
        if (!unifiedVoiceDecls[vid] || decl.length > unifiedVoiceDecls[vid].length) {
          unifiedVoiceDecls[vid] = decl;
        }
      }
    }

    for (let vIdx = 0; vIdx < unifiedVoiceOrder.length; vIdx += 1) {
      const vid = unifiedVoiceOrder[vIdx];
      const mergedLinesForVoice: string[] = [unifiedVoiceDecls[vid] || `V:${vid}`];
      let prevHeaders = {
        M: timeSignature,
        L: defaultLength,
        Q: `1/4=${tempo}`,
        K: keySignature,
      };

      for (let pIdx = 0; pIdx < parsedList.length; pIdx += 1) {
        const parsed = parsedList[pIdx];
        const linesForPage =
          parsed.voiceBodies[vid] ??
          (vIdx === 0 && !parsed.hasExplicitVoices ? parsed.singleBodyLines : []);

        if (linesForPage.length === 0) continue;

        const currentHeaders = {
          M: parsed.headers.M || validPages[pIdx].scoreData.timeSignature || prevHeaders.M,
          L: parsed.headers.L || prevHeaders.L,
          Q: parsed.headers.Q || `1/4=${validPages[pIdx].scoreData.tempo || tempo}`,
          K: parsed.headers.K || validPages[pIdx].scoreData.keySignature || prevHeaders.K,
        };

        if (pIdx > 0) {
          const transition = buildInlineTransitionPrefix(prevHeaders, currentHeaders, vIdx === 0);
          if (transition) {
            mergedLinesForVoice.push(transition);
          }
        }
        mergedLinesForVoice.push(...linesForPage);
        prevHeaders = currentHeaders;
      }

      if (mergedLinesForVoice.length > 1) {
        bodySections.push(mergedLinesForVoice.join('\n'));
      }
    }
  } else {
    const mergedLines: string[] = [];
    let prevHeaders = {
      M: timeSignature,
      L: defaultLength,
      Q: `1/4=${tempo}`,
      K: keySignature,
    };

    for (let pIdx = 0; pIdx < parsedList.length; pIdx += 1) {
      const parsed = parsedList[pIdx];
      if (parsed.singleBodyLines.length === 0) continue;

      const currentHeaders = {
        M: parsed.headers.M || validPages[pIdx].scoreData.timeSignature || prevHeaders.M,
        L: parsed.headers.L || prevHeaders.L,
        Q: parsed.headers.Q || `1/4=${validPages[pIdx].scoreData.tempo || tempo}`,
        K: parsed.headers.K || validPages[pIdx].scoreData.keySignature || prevHeaders.K,
      };

      if (pIdx > 0) {
        const transition = buildInlineTransitionPrefix(prevHeaders, currentHeaders, true);
        if (transition) {
          mergedLines.push(transition);
        }
      }
      mergedLines.push(...parsed.singleBodyLines);
      prevHeaders = currentHeaders;
    }

    if (mergedLines.length > 0) {
      bodySections.push(mergedLines.join('\n'));
    }
  }

  // Deduplicate and combine practice notes from all merged pages
  const combinedNotes = Array.from(
    new Set(
      validPages
        .map((p) => p.scoreData.practiceNotes.trim())
        .filter((note) => note.length > 0)
    )
  ).join('\n');

  return {
    title: finalTitle,
    composer,
    keySignature,
    timeSignature,
    tempo,
    transpose: firstScore.transpose || 0,
    practiceNotes: combinedNotes,
    abcNotation: `${headerLines.join('\n')}\n${bodySections.join('\n')}`,
  };
}
