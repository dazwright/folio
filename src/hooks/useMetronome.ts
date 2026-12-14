import { useCallback, useEffect, useRef, useState } from 'react';

export interface MetronomeController {
  bpm: number;
  beatsPerBar: number;
  isRunning: boolean;
  soundEnabled: boolean;
  currentBeat: number;
  pulseLit: boolean;
  isDownbeat: boolean;
  syncedScoreTitle: string | null;
  setBpm: (nextBpm: number) => void;
  setBeatsPerBar: (nextBeats: number) => void;
  setSoundEnabled: (enabled: boolean) => void;
  syncToScore: (scoreBpm: number, timeSignature?: string, scoreTitle?: string | null) => void;
  clearSyncedScore: () => void;
  toggle: () => void;
  stop: () => void;
  startWithBpm: (targetBpm: number) => void;
  tapTempo: () => void;
}

/**
 * Parses a musical time signature string (such as "3/4", "4/4", "6/8") into its beats-per-bar count.
 */
export function parseBeatsPerBarFromTimeSignature(timeSignature?: string): number {
  if (!timeSignature) return 4;
  const trimmed = timeSignature.trim();
  if (trimmed === 'C' || trimmed === 'C|') return trimmed === 'C|' ? 2 : 4;
  const match = /^(\d+)\s*\/\s*(\d+)$/.exec(trimmed);
  if (!match) return 4;
  const numerator = Number(match[1]);
  if (!Number.isFinite(numerator) || numerator < 1) return 4;
  return Math.min(12, Math.max(2, numerator));
}

/**
 * Schedules a single crisp acoustic woodblock click on a given Web Audio AudioContext at an exact
 * timestamp, shared by both the standalone metronome and score-synchronized playback.
 */
export function scheduleWoodblockClick(
  ctx: AudioContext,
  startTimeSec: number,
  accent: boolean
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(accent ? 1320 : 880, startTimeSec);
  gain.gain.setValueAtTime(accent ? 0.28 : 0.17, startTimeSec);
  gain.gain.exponentialRampToValueAtTime(0.001, startTimeSec + 0.042);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startTimeSec);
  osc.stop(startTimeSec + 0.048);
}

/**
 * Shared Web Audio metronome hook providing crisp accented woodblock sound, synchronized
 * optical pulse signals, and automatic tempo/meter linking with active sheet music scores.
 */
export function useMetronome(initialBpm = 96, initialBeatsPerBar = 4): MetronomeController {
  const [bpm, setBpmState] = useState<number>(Math.min(240, Math.max(30, initialBpm)));
  const [beatsPerBar, setBeatsPerBarState] = useState<number>(initialBeatsPerBar);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [currentBeat, setCurrentBeat] = useState<number>(0);
  const [pulseLit, setPulseLit] = useState<boolean>(false);
  const [syncedScoreTitle, setSyncedScoreTitle] = useState<string | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const intervalRef = useRef<number | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const beatIndexRef = useRef<number>(0);
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  const beatsPerBarRef = useRef<number>(beatsPerBar);
  const tapTimesRef = useRef<number[]>([]);

  soundEnabledRef.current = soundEnabled;
  beatsPerBarRef.current = beatsPerBar;

  /**
   * Clamps and updates the metronome tempo in BPM.
   */
  const setBpm = useCallback((nextBpm: number) => {
    setBpmState(Math.min(240, Math.max(30, Math.round(nextBpm))));
  }, []);

  /**
   * Updates the beats-per-bar grouping (e.g., 2, 3, 4, or 6) and resets the measure counter.
   */
  const setBeatsPerBar = useCallback((nextBeats: number) => {
    setBeatsPerBarState(Math.min(12, Math.max(2, Math.round(nextBeats))));
    beatIndexRef.current = 0;
  }, []);

  /**
   * Synchronizes the metronome's tempo, beats per bar, and display label to an active sheet music score.
   */
  const syncToScore = useCallback(
    (scoreBpm: number, timeSignature?: string, scoreTitle?: string | null) => {
      if (Number.isFinite(scoreBpm) && scoreBpm > 0) {
        setBpmState(Math.min(240, Math.max(30, Math.round(scoreBpm))));
      }
      if (timeSignature) {
        setBeatsPerBarState(parseBeatsPerBarFromTimeSignature(timeSignature));
        beatIndexRef.current = 0;
      }
      setSyncedScoreTitle(scoreTitle?.trim() || null);
    },
    []
  );

  /**
   * Clears the linked sheet music label when navigating away from a score page.
   */
  const clearSyncedScore = useCallback(() => {
    setSyncedScoreTitle(null);
  }, []);

  /**
   * Synthesizes a discreet acoustic woodblock click immediately on the shared metronome context.
   */
  const playClickSound = useCallback((accent: boolean) => {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      audioCtxRef.current = new AudioCtx();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    scheduleWoodblockClick(ctx, ctx.currentTime, accent);
  }, []);

  /**
   * Clears active scheduling timers and dims the optical pulse LED cleanly.
   */
  const clearTimers = useCallback(() => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current);
      pulseTimerRef.current = null;
    }
    setPulseLit(false);
  }, []);

  useEffect(() => {
    if (!isRunning) {
      clearTimers();
      beatIndexRef.current = 0;
      setCurrentBeat(0);
      return;
    }

    const fireBeat = () => {
      const barSize = Math.max(1, beatsPerBarRef.current);
      const beatNumber = (beatIndexRef.current % barSize) + 1;
      const isFirstBeat = beatNumber === 1;
      beatIndexRef.current += 1;

      if (soundEnabledRef.current) {
        playClickSound(isFirstBeat);
      }

      setCurrentBeat(beatNumber);
      setPulseLit(true);
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
      }
      const pulseMs = Math.min(140, Math.max(70, Math.round((60000 / bpm) * 0.24)));
      pulseTimerRef.current = window.setTimeout(() => {
        setPulseLit(false);
      }, pulseMs);
    };

    fireBeat();
    const intervalMs = Math.round(60000 / Math.max(30, Math.min(240, bpm)));
    intervalRef.current = window.setInterval(fireBeat, intervalMs);

    return () => {
      clearTimers();
    };
  }, [isRunning, bpm, playClickSound, clearTimers]);

  /**
   * Toggles metronome playback on or off.
   */
  const toggle = useCallback(() => {
    setIsRunning((prev) => !prev);
  }, []);

  /**
   * Stops the metronome immediately.
   */
  const stop = useCallback(() => {
    setIsRunning(false);
  }, []);

  /**
   * Sets a specific target tempo and starts the metronome immediately.
   */
  const startWithBpm = useCallback((targetBpm: number) => {
    const clamped = Math.min(240, Math.max(30, Math.round(targetBpm)));
    setBpmState(clamped);
    beatIndexRef.current = 0;
    setIsRunning(true);
  }, []);

  /**
   * Calculates a new BPM from successive user taps.
   */
  const tapTempo = useCallback(() => {
    const now = performance.now();
    const recent = tapTimesRef.current.filter((t) => now - t < 2500);
    recent.push(now);
    tapTimesRef.current = recent.slice(-5);

    if (recent.length >= 2) {
      let totalDiff = 0;
      for (let i = 1; i < recent.length; i++) {
        totalDiff += recent[i] - recent[i - 1];
      }
      const avgMs = totalDiff / (recent.length - 1);
      if (avgMs > 180) {
        setBpm(60000 / avgMs);
      }
    }
  }, [setBpm]);

  return {
    bpm,
    beatsPerBar,
    isRunning,
    soundEnabled,
    currentBeat,
    pulseLit,
    isDownbeat: currentBeat === 1,
    syncedScoreTitle,
    setBpm,
    setBeatsPerBar,
    setSoundEnabled,
    syncToScore,
    clearSyncedScore,
    toggle,
    stop,
    startWithBpm,
    tapTempo,
  };
}
