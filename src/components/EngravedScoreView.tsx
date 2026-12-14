import React, { useCallback, useEffect, useRef, useState } from 'react';
import abcjs from 'abcjs';
import { Loader2, Minus, Play, Plus, RotateCcw, Square, Volume2 } from 'lucide-react';
import {
  parseBeatsPerBarFromTimeSignature,
  scheduleWoodblockClick,
  type MetronomeController,
} from '../hooks/useMetronome';

interface EngravedScoreViewProps {
  abcNotation: string;
  transpose?: number;
  tempo?: number;
  timeSignature?: string;
  metronome?: MetronomeController;
  darkMode?: boolean;
  showPlaybackButton?: boolean;
  compact?: boolean;
}

// Persistent decoding AudioContext shared with abcjs so cached soundfont fetches never hit a closed context.
let sharedAbcjsDecodeCtx: AudioContext | null = null;
// Active stop callback across mounted score views so starting one score halts any other playing score.
let activeGlobalStopPlayback: (() => void) | null = null;

/**
 * Instantiates a new browser Web Audio AudioContext with Safari webkit fallback.
 */
function createBrowserAudioContext(): AudioContext {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  return new AudioCtx();
}

/**
 * Returns a persistent, open AudioContext used exclusively by abcjs for decoding soundfont samples
 * and rendering offline score buffers.
 */
function getAbcjsDecodeContext(): AudioContext {
  if (!sharedAbcjsDecodeCtx || sharedAbcjsDecodeCtx.state === 'closed') {
    sharedAbcjsDecodeCtx = createBrowserAudioContext();
  }
  return sharedAbcjsDecodeCtx;
}

/**
 * Safely suspends and closes a per-session playback AudioContext to guarantee immediate silence
 * across desktop browsers and iPadOS Safari.
 */
function disposeAudioContext(ctx: AudioContext | null): void {
  if (!ctx || ctx.state === 'closed') return;
  try {
    void ctx.suspend().catch(() => {});
  } catch {
    // Ignore suspend errors if context is already transitioning
  }
  try {
    void ctx.close().catch(() => {});
  } catch {
    // Ignore close errors if context is already closed
  }
}

/**
 * Ensures an ABC string contains a valid X:1 reference header so abcjs always engraves cleanly.
 */
function normalizeAbcString(rawAbc: string): string {
  const trimmed = rawAbc.trim();
  if (!trimmed) return '';
  if (/^X:\s*\d+/m.test(trimmed)) {
    return trimmed;
  }
  return `X:1\n${trimmed}`;
}

/**
 * Computes exact milliseconds per measure for a rendered ABC TuneObject at the requested BPM,
 * honoring the score's meter (e.g. 3/4, 4/4, 6/8) so score audio locks tightly to the metronome.
 */
function computeScoreMillisecondsPerMeasure(
  visualObj: abcjs.TuneObject,
  bpm: number,
  fallbackBeatsPerBar: number
): number {
  const safeBpm = Math.max(30, Math.min(240, bpm));
  if (typeof visualObj.millisecondsPerMeasure === 'function') {
    const measured = visualObj.millisecondsPerMeasure(safeBpm);
    if (Number.isFinite(measured) && measured > 0) {
      return measured;
    }
  }
  return (60000 / safeBpm) * Math.max(1, fallbackBeatsPerBar);
}

/**
 * Renders publication-grade engraved SVG sheet music from ABC notation using abcjs,
 * with real-time Web Audio playback, transposition, and sample-accurate metronome synchronization.
 */
export const EngravedScoreView: React.FC<EngravedScoreViewProps> = ({
  abcNotation,
  transpose = 0,
  tempo = 96,
  timeSignature,
  metronome,
  darkMode = false,
  showPlaybackButton = false,
  compact = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const visualObjRef = useRef<abcjs.TuneObject | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const playbackSessionRef = useRef(0);

  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [withMetronomeClick, setWithMetronomeClick] = useState(true);
  const [playbackBeat, setPlaybackBeat] = useState(0);
  const [playbackPulseLit, setPlaybackPulseLit] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);

  const effectiveBpm = metronome ? metronome.bpm : tempo;
  const effectiveBeatsPerBar = metronome
    ? metronome.beatsPerBar
    : parseBeatsPerBarFromTimeSignature(timeSignature);

  /**
   * Immediately halts any active or loading score audio playback, cancels beat animations,
   * disconnects audio nodes, and closes the dedicated playback AudioContext.
   */
  const stopPlayback = useCallback(() => {
    playbackSessionRef.current += 1;

    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }

    const source = sourceNodeRef.current;
    sourceNodeRef.current = null;
    if (source) {
      source.onended = null;
      try {
        source.stop(0);
      } catch {
        // Ignore stop errors if the buffer source has already finished
      }
      try {
        source.disconnect();
      } catch {
        // Ignore disconnect errors if already detached
      }
    }

    const gain = gainNodeRef.current;
    gainNodeRef.current = null;
    if (gain) {
      try {
        gain.gain.value = 0;
        gain.disconnect();
      } catch {
        // Ignore gain cleanup errors
      }
    }

    const ctx = playbackCtxRef.current;
    playbackCtxRef.current = null;
    disposeAudioContext(ctx);

    if (activeGlobalStopPlayback === stopPlayback) {
      activeGlobalStopPlayback = null;
    }

    setIsLoadingAudio(false);
    setIsPlaying(false);
    setPlaybackBeat(0);
    setPlaybackPulseLit(false);
  }, []);

  useEffect(() => {
    stopPlayback();
    const el = containerRef.current;
    if (!el) return;

    const normalized = normalizeAbcString(abcNotation);
    if (!normalized) {
      el.innerHTML = '';
      visualObjRef.current = null;
      return;
    }

    const rendered = abcjs.renderAbc(el, normalized, {
      responsive: 'resize',
      visualTranspose: transpose,
      add_classes: true,
      staffwidth: compact ? 680 : 880,
      paddingleft: 10,
      paddingright: 10,
      paddingtop: 12,
      paddingbottom: 12,
    });

    visualObjRef.current = rendered[0] ?? null;

    return () => {
      stopPlayback();
    };
  }, [abcNotation, transpose, compact, stopPlayback]);

  /**
   * Toggles Web Audio playback for the engraved score at the metronome's live BPM,
   * optionally locking sample-accurate metronome clicks and optical beat lights to the score audio.
   */
  const handleTogglePlayback = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();

    if (isPlaying || isLoadingAudio) {
      stopPlayback();
      return;
    }
    if (!visualObjRef.current) return;

    // Ensure no other mounted score view or standalone metronome overlaps with score playback
    if (activeGlobalStopPlayback && activeGlobalStopPlayback !== stopPlayback) {
      activeGlobalStopPlayback();
    }
    if (metronome?.isRunning) {
      metronome.stop();
    }

    const sessionId = ++playbackSessionRef.current;
    const visualObj = visualObjRef.current;
    const playBpm = effectiveBpm;
    const beatsInBar = Math.max(
      1,
      Math.round(
        (typeof visualObj.getBeatsPerMeasure === 'function'
          ? visualObj.getBeatsPerMeasure()
          : 0) || effectiveBeatsPerBar
      )
    );
    const msPerMeasure = computeScoreMillisecondsPerMeasure(visualObj, playBpm, beatsInBar);

    setAudioError(null);
    setIsLoadingAudio(true);

    // Create and unlock the dedicated playback AudioContext synchronously within the user gesture
    let playbackCtx: AudioContext | null = null;
    try {
      playbackCtx = createBrowserAudioContext();
      playbackCtxRef.current = playbackCtx;
      activeGlobalStopPlayback = stopPlayback;
      if (playbackCtx.state === 'suspended') {
        void playbackCtx.resume().catch(() => {});
      }

      const decodeCtx = getAbcjsDecodeContext();
      if (decodeCtx.state === 'suspended') {
        void decodeCtx.resume().catch(() => {});
      }

      const synth = new abcjs.synth.CreateSynth();
      await synth.init({
        audioContext: decodeCtx,
        visualObj,
        millisecondsPerMeasure: msPerMeasure,
        options: {
          midiTranspose: transpose,
        },
      });

      if (playbackSessionRef.current !== sessionId) {
        disposeAudioContext(playbackCtx);
        return;
      }

      await synth.prime();

      if (playbackSessionRef.current !== sessionId) {
        disposeAudioContext(playbackCtx);
        return;
      }

      const renderedBuffer = synth.getAudioBuffer();
      if (!renderedBuffer || renderedBuffer.duration <= 0) {
        stopPlayback();
        setAudioError('No playable notes found in this score.');
        return;
      }

      if (playbackCtx.state === 'suspended') {
        await playbackCtx.resume();
      }

      if (playbackSessionRef.current !== sessionId) {
        disposeAudioContext(playbackCtx);
        return;
      }

      const startAt = playbackCtx.currentTime + 0.04;
      const gainNode = playbackCtx.createGain();
      gainNode.gain.value = 1;
      gainNode.connect(playbackCtx.destination);

      const sourceNode = playbackCtx.createBufferSource();
      sourceNode.buffer = renderedBuffer;
      sourceNode.connect(gainNode);
      sourceNode.onended = () => {
        if (playbackSessionRef.current === sessionId) {
          stopPlayback();
        }
      };

      const beatDurationSec = msPerMeasure / 1000 / beatsInBar;
      const shouldSyncMetronome = Boolean(metronome && withMetronomeClick && beatDurationSec > 0.1);

      if (shouldSyncMetronome && metronome?.soundEnabled) {
        // Schedule sample-accurate clicks across the rendered score duration (leaving off trailing reverb tail)
        const activeDurationSec = Math.max(0.1, renderedBuffer.duration - 0.18);
        const totalBeats = Math.min(2000, Math.ceil(activeDurationSec / beatDurationSec));
        for (let b = 0; b < totalBeats; b += 1) {
          scheduleWoodblockClick(playbackCtx, startAt + b * beatDurationSec, b % beatsInBar === 0);
        }
      }

      gainNodeRef.current = gainNode;
      sourceNodeRef.current = sourceNode;
      setIsLoadingAudio(false);
      setIsPlaying(true);
      sourceNode.start(startAt);

      // Drive the score's optical beat lamp in exact lockstep with playbackCtx.currentTime
      if (shouldSyncMetronome) {
        const activeCtx = playbackCtx;
        const tickOpticalPulse = () => {
          if (playbackSessionRef.current !== sessionId || activeCtx.state === 'closed') {
            return;
          }
          const elapsed = activeCtx.currentTime - startAt;
          if (elapsed >= 0 && elapsed < renderedBuffer.duration) {
            const beatFloat = elapsed / beatDurationSec;
            const beatIdx = Math.floor(beatFloat);
            const beatFraction = beatFloat - beatIdx;
            const beatNum = (beatIdx % beatsInBar) + 1;
            setPlaybackBeat(beatNum);
            setPlaybackPulseLit(beatFraction < 0.28);
          } else {
            setPlaybackPulseLit(false);
          }
          rafIdRef.current = window.requestAnimationFrame(tickOpticalPulse);
        };
        rafIdRef.current = window.requestAnimationFrame(tickOpticalPulse);
      }
    } catch (err: unknown) {
      if (playbackSessionRef.current === sessionId) {
        stopPlayback();
        setAudioError(err instanceof Error ? err.message : 'Unable to start audio playback.');
      } else {
        disposeAudioContext(playbackCtx);
      }
    }
  };

  if (!abcNotation.trim()) {
    return (
      <div className="py-12 text-center text-sm text-[#4E5B73]">
        No digital notation yet. Scan a sheet music page or type ABC notation to engrave.
      </div>
    );
  }

  const isActive = isPlaying || isLoadingAudio;
  const activeLampBeat = isPlaying && withMetronomeClick ? playbackBeat : metronome?.currentBeat ?? 0;
  const activeLampLit =
    isPlaying && withMetronomeClick
      ? playbackPulseLit
      : Boolean(metronome?.isRunning && metronome?.pulseLit);
  const lampCount = Math.min(8, Math.max(2, effectiveBeatsPerBar));
  const tempoDiffersFromScore = Boolean(metronome && Math.round(metronome.bpm) !== Math.round(tempo));

  return (
    <div className="space-y-3">
      {showPlaybackButton && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="flex flex-wrap items-center justify-between gap-2.5"
        >
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={(e) => void handleTogglePlayback(e)}
              className={`min-h-[44px] px-4 rounded-xl text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer ${
                isActive
                  ? 'bg-[#9B6B2F] text-white hover:bg-[#825824]'
                  : darkMode
                    ? 'bg-white/10 text-[#F7F6F2] hover:bg-white/20'
                    : 'border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] hover:bg-[#ECE9E0]'
              }`}
            >
              {isLoadingAudio ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : isPlaying ? (
                <Square className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
              <span>
                {isLoadingAudio
                  ? 'Stop Loading'
                  : isPlaying
                    ? 'Stop Playback'
                    : 'Listen to Score'}
              </span>
            </button>

            {metronome && (
              <>
                {/* Toggle whether Listen to Score includes synchronized metronome clicks & pulse */}
                <button
                  type="button"
                  disabled={isActive}
                  onClick={() => setWithMetronomeClick((prev) => !prev)}
                  title="Play synchronized metronome beat along with the score"
                  className={`min-h-[44px] px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border transition-colors disabled:opacity-55 cursor-pointer ${
                    withMetronomeClick
                      ? darkMode
                        ? 'border-[#E3C086]/60 bg-[#9B6B2F]/25 text-[#F7F6F2]'
                        : 'border-[#9B6B2F]/45 bg-[#9B6B2F]/10 text-[#101E38]'
                      : darkMode
                        ? 'border-white/15 bg-white/5 text-white/70 hover:bg-white/10'
                        : 'border-[#DED9CE] bg-[#F7F6F2] text-[#4E5B73] hover:text-[#101E38]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-2 h-2 rounded-full ${
                      withMetronomeClick ? 'bg-[#C88424]' : 'bg-[#C7C0B2]'
                    }`}
                  />
                  <span>{withMetronomeClick ? 'Click Sync: On' : 'Click Sync: Off'}</span>
                </button>

                {/* Connected Live Metronome Controls & Pulsating Beat Lamps */}
                <div
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border ${
                    darkMode
                      ? 'border-white/15 bg-white/5 text-[#F7F6F2]'
                      : 'border-[#DED9CE] bg-[#F7F6F2] text-[#101E38]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (isActive) stopPlayback();
                      metronome.toggle();
                    }}
                    aria-label={metronome.isRunning ? 'Stop metronome' : 'Start metronome for this score'}
                    className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      metronome.isRunning
                        ? 'bg-[#9B6B2F] text-white'
                        : darkMode
                          ? 'hover:bg-white/10 text-[#F7F6F2]'
                          : 'hover:bg-[#ECE9E0] text-[#101E38]'
                    }`}
                  >
                    {metronome.isRunning ? (
                      <Square className="w-3 h-3 fill-current" />
                    ) : (
                      <Play className="w-3 h-3 fill-current" />
                    )}
                    <span>Metronome</span>
                  </button>

                  {/* Live Optical Beat Lamps */}
                  <div
                    aria-hidden="true"
                    className="flex items-center gap-1 px-1"
                  >
                    {Array.from({ length: lampCount }, (_, idx) => {
                      const beatNum = idx + 1;
                      const lit = activeLampLit && activeLampBeat === beatNum;
                      const isAccent = beatNum === 1;
                      return (
                        <span
                          key={beatNum}
                          className={`rounded-full transition-all duration-75 ${
                            isAccent ? 'w-2.5 h-2.5' : 'w-2 h-2'
                          } ${
                            lit
                              ? isAccent
                                ? 'bg-[#C88424] scale-125 shadow-[0_0_10px_rgba(200,132,36,0.95)]'
                                : darkMode
                                  ? 'bg-[#E3C086] scale-115 shadow-[0_0_8px_rgba(227,192,134,0.8)]'
                                  : 'bg-[#101E38] scale-115 shadow-[0_0_8px_rgba(16,30,56,0.55)]'
                              : darkMode
                                ? 'bg-white/25'
                                : 'bg-[#D5CFC2]'
                          }`}
                        />
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    aria-label="Slow down linked tempo"
                    onClick={() => metronome.setBpm(metronome.bpm - 4)}
                    className="min-h-[34px] min-w-[30px] flex items-center justify-center rounded-lg hover:bg-black/5 cursor-pointer"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-mono text-xs tabular-nums min-w-[56px] text-center">
                    ♩={metronome.bpm}
                  </span>
                  <button
                    type="button"
                    aria-label="Speed up linked tempo"
                    onClick={() => metronome.setBpm(metronome.bpm + 4)}
                    className="min-h-[34px] min-w-[30px] flex items-center justify-center rounded-lg hover:bg-black/5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>

                  {tempoDiffersFromScore && (
                    <button
                      type="button"
                      onClick={() => metronome.setBpm(tempo)}
                      title={`Reset metronome to score tempo (${tempo} BPM)`}
                      className={`min-h-[34px] px-2 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                        darkMode
                          ? 'text-[#E3C086] hover:bg-white/10'
                          : 'text-[#9B6B2F] hover:bg-[#ECE9E0]'
                      }`}
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{tempo}</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </div>

          {audioError && <span className="text-xs text-red-600">{audioError}</span>}
        </div>
      )}

      <div
        ref={containerRef}
        className={`folio-score-svg w-full overflow-x-auto ${darkMode ? 'folio-score-dark' : ''}`}
      />
    </div>
  );
};
