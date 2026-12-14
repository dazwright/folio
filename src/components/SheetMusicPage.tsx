import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Download,
  Edit3,
  Eye,
  FileMusic,
  Layers,
  Loader2,
  Maximize2,
  Minus,
  Plus,
  RefreshCw,
  Upload,
} from 'lucide-react';
import type { LessonPage, ScoreData } from '../types/folio';
import type { MetronomeController } from '../hooks/useMetronome';
import { convertScoreToMusicXml, downloadTextFile, prepareScannedImage } from '../lib/imageUtils';
import { recognizeSheetMusicScore } from '../lib/ocrClient';
import { EngravedScoreView } from './EngravedScoreView';

interface SheetMusicPageProps {
  page: LessonPage;
  onChange: (updated: Partial<LessonPage>) => void;
  onEnterPracticeMode: () => void;
  metronome: MetronomeController;
  canMergeScores?: boolean;
  onOpenMergeScores?: () => void;
}

const KEY_SIGNATURES = [
  'C', 'G', 'D', 'A', 'E', 'B', 'F', 'Bb', 'Eb', 'Ab', 'Db',
  'Am', 'Em', 'Bm', 'F#m', 'Dm', 'Gm', 'Cm', 'Fm',
];

const TIME_SIGNATURES = ['4/4', '3/4', '2/4', '6/8', '3/8', '2/2', '9/8', '12/8'];

const QUICK_NOTATION_TOKENS = [
  { label: 'Bar |', token: ' | ' },
  { label: 'Repeat :|', token: ' :|\n' },
  { label: 'End |]', token: ' |]' },
  { label: 'Sharp ^', token: '^' },
  { label: 'Flat _', token: '_' },
  { label: 'Nat =', token: '=' },
  { label: 'Rest z2', token: ' z2 ' },
  { label: 'Chord [CEG]', token: ' [CEG]2 ' },
  { label: 'mf', token: ' !mf! ' },
  { label: 'p', token: ' !p! ' },
  { label: 'f', token: ' !f! ' },
];

const STARTER_TEMPLATE_ABC = `X:1
T:Scale & Arpeggio Study
C:Lesson Exercise
M:4/4
L:1/8
Q:1/4=96
K:C
!mf! CDEF GABc | dcBA GFED | [CEG]4 [DFA]4 | [EGB]4 [CEG]4 |]`;

/**
 * Updates or inserts a single ABC header field (such as T:, C:, M:, Q:, K:) inside ABC notation text.
 */
function syncAbcHeader(abc: string, prefix: string, value: string): string {
  const regex = new RegExp(`^${prefix}:.*$`, 'm');
  if (regex.test(abc)) {
    return abc.replace(regex, `${prefix}:${value}`);
  }
  return `${prefix}:${value}\n${abc}`;
}

/**
 * Sheet music page supporting camera/photo scanning with Optical Music Recognition (OMR),
 * automatic conversion into editable digital notation (ABC + MusicXML export), live transposition,
 * audio playback, and one-tap launch into Full-Screen Practice Mode.
 */
export const SheetMusicPage: React.FC<SheetMusicPageProps> = ({
  page,
  onChange,
  onEnterPracticeMode,
  metronome,
  canMergeScores = false,
  onOpenMergeScores,
}) => {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abcEditorRef = useRef<HTMLTextAreaElement>(null);

  const [viewMode, setViewMode] = useState<'engraved' | 'edit' | 'scan'>('engraved');
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const score = page.scoreData;
  const hasScore = Boolean(score.abcNotation.trim());
  const hasScan = Boolean(page.scanImageDataUrl);

  // Sync the shared metronome's tempo and time signature whenever a sheet music page loads or its tempo/meter changes
  useEffect(() => {
    if (!hasScore && !hasScan) return;
    metronome.syncToScore(
      score.tempo || 96,
      score.timeSignature || '4/4',
      score.title || page.title
    );
    return () => {
      metronome.clearSyncedScore();
    };
  }, [
    page.id,
    page.title,
    hasScore,
    hasScan,
    score.tempo,
    score.timeSignature,
    score.title,
    metronome.syncToScore,
    metronome.clearSyncedScore,
  ]);

  /**
   * Applies partial edits to scoreData and keeps synchronized ABC headers in step.
   */
  const updateScoreField = (patch: Partial<ScoreData>) => {
    let nextAbc = patch.abcNotation ?? score.abcNotation;
    if (nextAbc.trim()) {
      if (patch.title !== undefined) nextAbc = syncAbcHeader(nextAbc, 'T', patch.title);
      if (patch.composer !== undefined) nextAbc = syncAbcHeader(nextAbc, 'C', patch.composer);
      if (patch.timeSignature !== undefined) {
        nextAbc = syncAbcHeader(nextAbc, 'M', patch.timeSignature);
      }
      if (patch.tempo !== undefined) {
        nextAbc = syncAbcHeader(nextAbc, 'Q', `1/4=${patch.tempo}`);
      }
      if (patch.keySignature !== undefined) {
        nextAbc = syncAbcHeader(nextAbc, 'K', patch.keySignature);
      }
    }

    onChange({
      scoreData: {
        ...score,
        ...patch,
        abcNotation: nextAbc,
      },
    });
  };

  /**
   * Sends a scanned sheet music image to the server-side OMR endpoint and populates the digital score.
   */
  const runSheetMusicOcr = async (ocrDataUrl: string, storageDataUrl: string) => {
    setIsScanning(true);
    setScanError(null);
    try {
      const result = await recognizeSheetMusicScore(ocrDataUrl);
      const updates: Partial<LessonPage> = {
        scanImageDataUrl: storageDataUrl,
        scoreData: {
          title: result.title || 'Scanned Piece',
          composer: result.composer || '',
          keySignature: result.keySignature || 'C',
          timeSignature: result.timeSignature || '4/4',
          tempo: Math.min(320, Math.max(20, Number(result.tempo) || 96)),
          abcNotation: result.abcNotation || STARTER_TEMPLATE_ABC,
          transpose: 0,
          practiceNotes: result.practiceNotes || '',
        },
      };
      if (result.title && (page.title.startsWith('Sheet Music') || page.title === 'Scanned Score')) {
        updates.title = result.title;
      }
      onChange(updates);
      setViewMode('engraved');
    } catch (err: unknown) {
      setScanError(err instanceof Error ? err.message : 'Sheet music recognition failed.');
    } finally {
      setIsScanning(false);
    }
  };

  /**
   * Prepares an uploaded or camera-captured score image and triggers OMR conversion.
   */
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      setIsScanning(true);
      setScanError(null);
      const { ocrDataUrl, storageDataUrl } = await prepareScannedImage(file);
      await runSheetMusicOcr(ocrDataUrl, storageDataUrl);
    } catch (err: unknown) {
      setIsScanning(false);
      setScanError(err instanceof Error ? err.message : 'Could not read image file.');
    }
  };

  /**
   * Inserts a quick musical notation token at the active cursor position inside the ABC editor.
   */
  const insertNotationToken = (token: string) => {
    const el = abcEditorRef.current;
    if (!el) {
      updateScoreField({ abcNotation: `${score.abcNotation}${token}` });
      return;
    }
    const start = el.selectionStart ?? score.abcNotation.length;
    const end = el.selectionEnd ?? score.abcNotation.length;
    const next = score.abcNotation.slice(0, start) + token + score.abcNotation.slice(end);
    updateScoreField({ abcNotation: next });
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  /**
   * Exports the converted score as a standard MusicXML (.musicxml) file.
   */
  const handleExportMusicXml = () => {
    const safeName = (score.title || page.title || 'folio-score')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');
    const xml = convertScoreToMusicXml(score);
    downloadTextFile(`${safeName}.musicxml`, xml, 'application/vnd.recordare.musicxml+xml');
  };

  /**
   * Exports the converted score as a plain ABC notation (.abc) file.
   */
  const handleExportAbc = () => {
    const safeName = (score.title || page.title || 'folio-score')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');
    downloadTextFile(`${safeName}.abc`, score.abcNotation, 'text/plain;charset=utf-8');
  };

  return (
    <div className="space-y-5">
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => void handleFileChange(e)}
        className="hidden"
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={(e) => void handleFileChange(e)}
        className="hidden"
      />

      {/* Primary Sheet Music Toolbar */}
      <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(hasScore || hasScan) && (
            <button
              type="button"
              onClick={onEnterPracticeMode}
              className="min-h-[44px] px-4 rounded-xl bg-[#101E38] text-[#F7F6F2] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#1A2D52] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Maximize2 className="w-4 h-4" />
              <span>Practice Full Screen</span>
            </button>
          )}

          <button
            type="button"
            disabled={isScanning}
            onClick={() => cameraInputRef.current?.click()}
            className="min-h-[44px] px-3.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] text-xs sm:text-sm font-medium inline-flex items-center gap-2 hover:bg-[#ECE9E0] disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Camera className="w-4 h-4" />
            <span>{hasScan ? 'Rescan Score' : 'Scan Sheet Music'}</span>
          </button>

          <button
            type="button"
            disabled={isScanning}
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[44px] px-3.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] text-xs sm:text-sm font-medium inline-flex items-center gap-2 hover:bg-[#ECE9E0] disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>Upload Score</span>
          </button>

          {hasScan && (
            <button
              type="button"
              disabled={isScanning}
              onClick={() => void runSheetMusicOcr(page.scanImageDataUrl, page.scanImageDataUrl)}
              className="min-h-[44px] px-3 rounded-xl border border-[#DED9CE] text-xs font-medium text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0] inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Re-convert</span>
            </button>
          )}

          {canMergeScores && onOpenMergeScores && (
            <button
              type="button"
              disabled={isScanning}
              onClick={onOpenMergeScores}
              className="min-h-[44px] px-3.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 hover:bg-[#ECE9E0] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Layers className="w-4 h-4 text-[#9B6B2F]" />
              <span>Merge Pages</span>
            </button>
          )}
        </div>

        {(hasScore || hasScan) && (
          <div className="inline-flex items-center p-1 rounded-xl bg-[#ECE9E0]">
            <button
              type="button"
              onClick={() => setViewMode('engraved')}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                viewMode === 'engraved'
                  ? 'bg-[#FDFCF9] text-[#101E38] shadow-xs'
                  : 'text-[#4E5B73] hover:text-[#101E38]'
              }`}
            >
              <FileMusic className="w-3.5 h-3.5" />
              <span>Engraved</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('edit')}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                viewMode === 'edit'
                  ? 'bg-[#FDFCF9] text-[#101E38] shadow-xs'
                  : 'text-[#4E5B73] hover:text-[#101E38]'
              }`}
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Edit Digital</span>
            </button>
            {hasScan && (
              <button
                type="button"
                onClick={() => setViewMode('scan')}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  viewMode === 'scan'
                    ? 'bg-[#FDFCF9] text-[#101E38] shadow-xs'
                    : 'text-[#4E5B73] hover:text-[#101E38]'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Original Scan</span>
              </button>
            )}
          </div>
        )}
      </div>

      {scanError && (
        <div
          role="alert"
          className="px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
        >
          {scanError}
        </div>
      )}

      {isScanning && (
        <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-10 flex flex-col items-center justify-center text-center space-y-3">
          <Loader2 className="w-8 h-8 text-[#101E38] animate-spin" />
          <div className="space-y-1">
            <p className="font-serif text-xl font-semibold text-[#101E38]">
              Converting sheet music into editable notation…
            </p>
            <p className="text-sm text-[#4E5B73]">
              Reading staves, key signature, meter, pitches, and rhythms via Optical Music
              Recognition.
            </p>
          </div>
        </div>
      )}

      {/* Empty Sheet Music State */}
      {!isScanning && !hasScore && !hasScan && (
        <div className="bg-[#FDFCF9] border border-dashed border-[#C7C0B2] rounded-2xl p-10 sm:p-14 text-center space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-[#ECE9E0] text-[#9B6B2F] mx-auto flex items-center justify-center">
            <FileMusic className="w-7 h-7" />
          </div>
          <div className="max-w-lg mx-auto space-y-2">
            <h3 className="font-serif text-2xl font-semibold text-[#101E38]">
              Scan sheet music into an editable score
            </h3>
            <p className="text-sm text-[#4E5B73] leading-relaxed">
              Capture printed or handwritten sheet music with your iPad camera to automatically
              convert it into an editable digital format with audio playback, transposition,
              MusicXML export, and full-screen swipe practice.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="min-h-[48px] px-5 rounded-xl bg-[#101E38] text-[#F7F6F2] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#1A2D52] cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              <span>Scan Sheet Music</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[48px] px-5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#ECE9E0] cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>Upload Score Image</span>
            </button>
            <button
              type="button"
              onClick={() => {
                updateScoreField({
                  title: 'Scale & Arpeggio Study',
                  composer: 'Lesson Exercise',
                  keySignature: 'C',
                  timeSignature: '4/4',
                  tempo: 96,
                  abcNotation: STARTER_TEMPLATE_ABC,
                });
                setViewMode('edit');
              }}
              className="min-h-[48px] px-5 rounded-xl border border-[#DED9CE] text-[#4E5B73] text-sm font-medium hover:text-[#101E38] hover:bg-[#ECE9E0] cursor-pointer"
            >
              Start Blank Digital Score
            </button>
          </div>
        </div>
      )}

      {/* Engraved View */}
      {!isScanning && (hasScore || hasScan) && viewMode === 'engraved' && (
        <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#ECE9E0] pb-4">
            <div className="space-y-1">
              <h3 className="font-serif text-2xl font-semibold text-[#101E38]">
                {score.title || page.title}
              </h3>
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#4E5B73]">
                {score.composer && (
                  <>
                    <span>{score.composer}</span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span>Key of {score.keySignature}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{score.timeSignature}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">♩ = {score.tempo}</span>
                {score.transpose !== 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#9B6B2F] font-medium">
                      Transposed {score.transpose > 0 ? `+${score.transpose}` : score.transpose} st
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1 border border-[#DED9CE] rounded-xl px-2 py-1 bg-[#F7F6F2]">
                <span className="text-xs text-[#4E5B73] px-1">Transpose</span>
                <button
                  type="button"
                  aria-label="Transpose down one semitone"
                  onClick={() => updateScoreField({ transpose: Math.max(-12, score.transpose - 1) })}
                  className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg hover:bg-[#ECE9E0] cursor-pointer"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="font-mono text-xs w-7 text-center tabular-nums">
                  {score.transpose > 0 ? `+${score.transpose}` : score.transpose}
                </span>
                <button
                  type="button"
                  aria-label="Transpose up one semitone"
                  onClick={() => updateScoreField({ transpose: Math.min(12, score.transpose + 1) })}
                  className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg hover:bg-[#ECE9E0] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={handleExportMusicXml}
                disabled={!hasScore}
                className="min-h-[44px] px-3.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-xs font-medium text-[#101E38] hover:bg-[#ECE9E0] inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>MusicXML</span>
              </button>
              <button
                type="button"
                onClick={handleExportAbc}
                disabled={!hasScore}
                className="min-h-[44px] px-3.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-xs font-medium text-[#101E38] hover:bg-[#ECE9E0] inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>ABC</span>
              </button>
            </div>
          </div>

          <EngravedScoreView
            abcNotation={score.abcNotation}
            transpose={score.transpose}
            tempo={score.tempo}
            timeSignature={score.timeSignature}
            metronome={metronome}
            showPlaybackButton
          />

          {score.practiceNotes && (
            <div className="pt-4 border-t border-[#ECE9E0] space-y-1">
              <h4 className="text-xs font-semibold text-[#4E5B73]">Practice &amp; Performance Notes</h4>
              <p className="text-sm text-[#101E38] leading-relaxed">{score.practiceNotes}</p>
            </div>
          )}
        </div>
      )}

      {/* Interactive Digital Score Editor View */}
      {!isScanning && (hasScore || hasScan) && viewMode === 'edit' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-5 sm:p-6 space-y-4">
            <h3 className="font-serif text-lg font-semibold text-[#101E38]">
              Edit Digital Score
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 text-xs font-medium text-[#4E5B73]">
                <span>Piece Title</span>
                <input
                  type="text"
                  value={score.title}
                  maxLength={160}
                  onChange={(e) => updateScoreField({ title: e.target.value })}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-sm text-[#101E38] focus:outline-none focus:border-[#101E38]"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-[#4E5B73]">
                <span>Composer</span>
                <input
                  type="text"
                  value={score.composer}
                  maxLength={120}
                  onChange={(e) => updateScoreField({ composer: e.target.value })}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-sm text-[#101E38] focus:outline-none focus:border-[#101E38]"
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <label className="space-y-1 text-xs font-medium text-[#4E5B73]">
                <span>Key</span>
                <select
                  value={score.keySignature}
                  onChange={(e) => updateScoreField({ keySignature: e.target.value })}
                  className="w-full min-h-[42px] px-2.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-sm text-[#101E38] focus:outline-none focus:border-[#101E38]"
                >
                  {KEY_SIGNATURES.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs font-medium text-[#4E5B73]">
                <span>Meter</span>
                <select
                  value={score.timeSignature}
                  onChange={(e) => updateScoreField({ timeSignature: e.target.value })}
                  className="w-full min-h-[42px] px-2.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-sm text-[#101E38] focus:outline-none focus:border-[#101E38]"
                >
                  {TIME_SIGNATURES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs font-medium text-[#4E5B73]">
                <span>Tempo (BPM)</span>
                <input
                  type="number"
                  min={20}
                  max={320}
                  value={score.tempo}
                  onChange={(e) =>
                    updateScoreField({
                      tempo: Math.min(320, Math.max(20, Number(e.target.value) || 96)),
                    })
                  }
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-sm font-mono tabular-nums text-[#101E38] focus:outline-none focus:border-[#101E38]"
                />
              </label>
            </div>

            {/* Quick Notation Insert Bar */}
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-[#4E5B73]">Quick Insert Notation</span>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_NOTATION_TOKENS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => insertNotationToken(item.token)}
                    className="min-h-[36px] px-2.5 rounded-lg border border-[#DED9CE] bg-[#F7F6F2] text-xs font-mono text-[#101E38] hover:bg-[#ECE9E0] cursor-pointer"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="block space-y-1 text-xs font-medium text-[#4E5B73]">
              <span>ABC Digital Score Notation</span>
              <textarea
                ref={abcEditorRef}
                value={score.abcNotation}
                onChange={(e) => updateScoreField({ abcNotation: e.target.value })}
                rows={12}
                spellCheck={false}
                className="w-full font-mono text-xs sm:text-sm leading-relaxed p-3.5 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] focus:outline-none focus:border-[#101E38]"
              />
            </label>

            <label className="block space-y-1 text-xs font-medium text-[#4E5B73]">
              <span>Practice Notes</span>
              <textarea
                value={score.practiceNotes}
                onChange={(e) => updateScoreField({ practiceNotes: e.target.value })}
                rows={3}
                placeholder="Fingerings, dynamics, tricky bar transitions…"
                className="w-full text-sm p-3 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] focus:outline-none focus:border-[#101E38]"
              />
            </label>
          </div>

          <div className="lg:col-span-6 bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#ECE9E0] pb-3">
              <h3 className="font-serif text-lg font-semibold text-[#101E38]">Live Engraving</h3>
              <span className="text-xs text-[#4E5B73]">Updates as you edit</span>
            </div>
            <EngravedScoreView
              abcNotation={score.abcNotation}
              transpose={score.transpose}
              tempo={score.tempo}
              timeSignature={score.timeSignature}
              metronome={metronome}
              showPlaybackButton
              compact
            />
          </div>
        </div>
      )}

      {/* Original Scanned Sheet Image View */}
      {!isScanning && hasScan && viewMode === 'scan' && (
        <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between text-xs text-[#4E5B73]">
            <span className="font-medium text-[#101E38]">Original Scanned Sheet Music</span>
            <span>Available in Full-Screen Practice Mode</span>
          </div>
          <img
            src={page.scanImageDataUrl}
            alt={`Scanned sheet music for ${page.title}`}
            referrerPolicy="no-referrer"
            className="w-full rounded-xl border border-[#ECE9E0] bg-white object-contain max-h-[820px]"
          />
        </div>
      )}
    </div>
  );
};
