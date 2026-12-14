import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Minus, Play, Plus, Square, Volume2, VolumeX } from 'lucide-react';
import type { MetronomeController } from '../hooks/useMetronome';

interface DiscreetMetronomeProps {
  metronome: MetronomeController;
}

const BEAT_GROUPINGS = [
  { beats: 2, label: '2/4' },
  { beats: 3, label: '3/4' },
  { beats: 4, label: '4/4' },
  { beats: 6, label: '6/8' },
];

/**
 * Discreet floating metronome docked unobtrusively at the bottom-right corner of Folio.
 * Pairs crisp acoustic clicks with a gentle pulsating optical light indicator, and expands
 * on demand for BPM tuning, time signature accents, sound mute, and tap tempo.
 */
export const DiscreetMetronome: React.FC<DiscreetMetronomeProps> = ({ metronome }) => {
  const [expanded, setExpanded] = useState(false);

  const {
    bpm,
    beatsPerBar,
    isRunning,
    soundEnabled,
    currentBeat,
    pulseLit,
    isDownbeat,
    syncedScoreTitle,
    setBpm,
    setBeatsPerBar,
    setSoundEnabled,
    toggle,
    tapTempo,
  } = metronome;

  return (
    <aside
      aria-label="Discreet metronome"
      className="fixed bottom-4 right-4 z-40 pb-safe flex flex-col items-end gap-2"
    >
      {/* Expanded Discreet Control Panel */}
      {expanded && (
        <div className="w-72 rounded-2xl bg-[#FDFCF9]/96 backdrop-blur-md border border-[#DED9CE] shadow-lg p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-serif text-base font-semibold text-[#101E38]">Metronome</h3>
              <p className="text-xs text-[#4E5B73] truncate">
                {syncedScoreTitle
                  ? `Linked to ${syncedScoreTitle}`
                  : soundEnabled
                    ? 'Sound & pulsating light'
                    : 'Silent pulsating light'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSoundEnabled(!soundEnabled)}
              aria-label={soundEnabled ? 'Mute metronome sound' : 'Enable metronome sound'}
              title={soundEnabled ? 'Sound on' : 'Light only (muted)'}
              className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border transition-colors cursor-pointer shrink-0 ${
                soundEnabled
                  ? 'border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] hover:bg-[#ECE9E0]'
                  : 'border-[#101E38] bg-[#101E38] text-[#F7F6F2]'
              }`}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
          </div>

          {/* Pulsating Optical Beat Lamp Strip */}
          <div
            aria-hidden="true"
            className="flex items-center justify-center gap-3 py-2.5 px-3 rounded-xl bg-[#F7F6F2] border border-[#ECE9E0]"
          >
            {Array.from({ length: beatsPerBar }, (_, idx) => {
              const beatNum = idx + 1;
              const lit = isRunning && pulseLit && currentBeat === beatNum;
              const isAccent = beatNum === 1;
              return (
                <span
                  key={beatNum}
                  className={`rounded-full transition-all duration-100 ${
                    isAccent ? 'w-3.5 h-3.5' : 'w-2.5 h-2.5'
                  } ${
                    lit
                      ? isAccent
                        ? 'bg-[#C88424] scale-125 shadow-[0_0_14px_rgba(200,132,36,0.9)]'
                        : 'bg-[#101E38] scale-115 shadow-[0_0_10px_rgba(16,30,56,0.5)]'
                      : 'bg-[#DED9CE]'
                  }`}
                />
              );
            })}
          </div>

          {/* Tempo Controls */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                aria-label="Decrease tempo by 2 BPM"
                onClick={() => setBpm(bpm - 2)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] hover:bg-[#ECE9E0] cursor-pointer"
              >
                <Minus className="w-4 h-4" />
              </button>
              <div className="text-center">
                <span className="font-mono text-2xl font-semibold text-[#101E38] tabular-nums">
                  {bpm}
                </span>
                <span className="text-xs text-[#4E5B73] ml-1.5">BPM</span>
              </div>
              <button
                type="button"
                aria-label="Increase tempo by 2 BPM"
                onClick={() => setBpm(bpm + 2)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-[#101E38] hover:bg-[#ECE9E0] cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            <input
              type="range"
              aria-label="Metronome tempo slider"
              min={30}
              max={240}
              value={bpm}
              onChange={(e) => setBpm(Number(e.target.value))}
              className="w-full accent-[#101E38] cursor-pointer"
            />
          </div>

          {/* Time Signature & Tap Tempo Row */}
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center p-0.5 rounded-xl bg-[#ECE9E0]">
              {BEAT_GROUPINGS.map((group) => (
                <button
                  key={group.label}
                  type="button"
                  onClick={() => setBeatsPerBar(group.beats)}
                  className={`min-h-[34px] px-2.5 rounded-lg text-xs font-mono font-medium transition-colors cursor-pointer ${
                    beatsPerBar === group.beats
                      ? 'bg-[#FDFCF9] text-[#101E38] shadow-xs'
                      : 'text-[#4E5B73] hover:text-[#101E38]'
                  }`}
                >
                  {group.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={tapTempo}
              className="min-h-[36px] px-3 rounded-xl border border-[#DED9CE] bg-[#F7F6F2] text-xs font-medium text-[#101E38] hover:bg-[#ECE9E0] active:scale-95 transition-all cursor-pointer"
            >
              Tap
            </button>
          </div>
        </div>
      )}

      {/* Discreet Docked Bar */}
      <div className="flex items-center gap-1.5 pl-3 pr-1.5 py-1 rounded-2xl bg-[#FDFCF9]/94 backdrop-blur-md border border-[#DED9CE] shadow-md">
        {/* Live Pulsating Optical Light */}
        <span
          aria-hidden="true"
          className={`w-3 h-3 rounded-full transition-all duration-100 shrink-0 ${
            isRunning && pulseLit
              ? isDownbeat
                ? 'bg-[#C88424] scale-125 shadow-[0_0_14px_rgba(200,132,36,0.95)]'
                : 'bg-[#101E38] scale-110 shadow-[0_0_9px_rgba(16,30,56,0.55)]'
              : isRunning
                ? 'bg-[#C88424]/30'
                : 'bg-[#DED9CE]'
          }`}
        />

        <button
          type="button"
          onClick={toggle}
          aria-label={isRunning ? 'Stop metronome' : 'Start metronome'}
          className="min-h-[40px] px-2.5 rounded-xl inline-flex items-center gap-1.5 text-xs font-medium text-[#101E38] hover:bg-[#ECE9E0] transition-colors cursor-pointer"
        >
          {isRunning ? (
            <Square className="w-3.5 h-3.5 fill-current" />
          ) : (
            <Play className="w-3.5 h-3.5 fill-current" />
          )}
          <span className="font-mono tabular-nums">{bpm}</span>
        </button>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-label={expanded ? 'Collapse metronome controls' : 'Expand metronome controls'}
          className="min-h-[40px] min-w-[36px] flex items-center justify-center rounded-xl text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0] transition-colors cursor-pointer"
        >
          {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
        </button>
      </div>
    </aside>
  );
};
