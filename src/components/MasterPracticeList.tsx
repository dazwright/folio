import React, { useMemo, useState } from 'react';
import {
  Check,
  Circle,
  CircleCheckBig,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type { PracticeItem } from '../types/folio';
import { getTodayDateKey } from '../lib/folioRepository';

interface MasterPracticeListProps {
  items: PracticeItem[];
  loading: boolean;
  onToggleToday: (item: PracticeItem) => Promise<void>;
  onAddItem: (text: string, targetBpm: number) => Promise<void>;
  onUpdateItem: (itemId: string, text: string, targetBpm: number) => Promise<void>;
  onDeleteItem: (itemId: string) => Promise<void>;
  onResetToday: () => Promise<void>;
  onOpenLesson: (lessonId: string) => void;
  onStartMetronomeAtBpm: (bpm: number) => void;
}

/**
 * Editable Master Practice List shown on the Folio Front Page.
 * Supports daily tick-offs (automatically fresh each calendar day), inline editing,
 * removal of completed/retired items, direct lesson jumps, and one-tap metronome tempo launch.
 */
export const MasterPracticeList: React.FC<MasterPracticeListProps> = ({
  items,
  loading,
  onToggleToday,
  onAddItem,
  onUpdateItem,
  onDeleteItem,
  onResetToday,
  onOpenLesson,
  onStartMetronomeAtBpm,
}) => {
  const todayKey = getTodayDateKey();
  const formattedToday = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date());

  const [filter, setFilter] = useState<'all' | 'remaining' | 'done'>('all');
  const [newText, setNewText] = useState('');
  const [newBpm, setNewBpm] = useState('');
  const [isAdding, setIsAdding] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [editBpm, setEditBpm] = useState('');

  const completedTodayCount = useMemo(
    () => items.filter((item) => item.completedDate === todayKey).length,
    [items, todayKey]
  );

  const filteredItems = useMemo(() => {
    if (filter === 'remaining') {
      return items.filter((item) => item.completedDate !== todayKey);
    }
    if (filter === 'done') {
      return items.filter((item) => item.completedDate === todayKey);
    }
    return items;
  }, [items, filter, todayKey]);

  const progressPercent =
    items.length > 0 ? Math.round((completedTodayCount / items.length) * 100) : 0;

  /**
   * Submits a manually entered item to the Master Practice List.
   */
  const handleCreateManual = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newText.trim();
    if (!cleaned || isAdding) return;

    setIsAdding(true);
    try {
      const parsedBpm = Number(newBpm);
      const validBpm = Number.isFinite(parsedBpm) && parsedBpm >= 30 && parsedBpm <= 240 ? parsedBpm : 0;
      await onAddItem(cleaned, validBpm);
      setNewText('');
      setNewBpm('');
    } finally {
      setIsAdding(false);
    }
  };

  /**
   * Opens inline editing for a practice list item.
   */
  const beginEdit = (item: PracticeItem) => {
    setEditingId(item.id);
    setEditText(item.text);
    setEditBpm(item.targetBpm > 0 ? String(item.targetBpm) : '');
  };

  /**
   * Saves inline edits for a practice list item.
   */
  const commitEdit = async (itemId: string) => {
    const cleaned = editText.trim();
    if (cleaned) {
      const parsedBpm = Number(editBpm);
      const validBpm = Number.isFinite(parsedBpm) && parsedBpm >= 30 && parsedBpm <= 240 ? parsedBpm : 0;
      await onUpdateItem(itemId, cleaned, validBpm);
    }
    setEditingId(null);
  };

  return (
    <section aria-labelledby="master-practice-heading" className="space-y-4">
      {/* Header & Daily Progress */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2
            id="master-practice-heading"
            className="font-serif text-2xl sm:text-3xl font-semibold text-[#101E38]"
          >
            Daily Practice List
          </h2>
          <p className="text-xs sm:text-sm text-[#4E5B73] mt-0.5">
            <span>{formattedToday}</span>
            <span aria-hidden="true" className="mx-2">·</span>
            <span className="tabular-nums">
              {completedTodayCount} of {items.length} done today
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {completedTodayCount > 0 && (
            <button
              type="button"
              onClick={() => void onResetToday()}
              className="min-h-[40px] px-3 rounded-xl text-xs font-medium text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Today</span>
            </button>
          )}

          <div className="inline-flex items-center p-1 rounded-xl bg-[#ECE9E0]">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'remaining', label: 'To Practice' },
                { id: 'done', label: 'Done Today' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  filter === tab.id
                    ? 'bg-[#FDFCF9] text-[#101E38] shadow-xs'
                    : 'text-[#4E5B73] hover:text-[#101E38]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Subtle Daily Completion Progress Hairline */}
      <div className="bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl overflow-hidden">
        {items.length > 0 && (
          <div className="h-1 bg-[#ECE9E0] w-full">
            <div
              className="h-full bg-[#9B6B2F] transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        )}

        {/* Practice Checklist Rows */}
        {loading ? (
          <div className="p-6 space-y-3 animate-pulse">
            <div className="h-5 bg-[#ECE9E0] rounded w-2/3" />
            <div className="h-5 bg-[#ECE9E0] rounded w-1/2" />
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="px-6 py-8 text-center space-y-1">
            <p className="font-serif text-lg text-[#101E38]">
              {items.length === 0
                ? 'No items on your Master Practice List yet'
                : filter === 'remaining'
                  ? 'Everything ticked off for today'
                  : 'No items ticked off yet today'}
            </p>
            <p className="text-xs sm:text-sm text-[#4E5B73]">
              {items.length === 0
                ? 'Add practice notes inside any lesson to extract tasks automatically, or add one below.'
                : 'Daily ticks reset automatically tomorrow so your routine stays ready.'}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[#ECE9E0]">
            {filteredItems.map((item) => {
              const doneToday = item.completedDate === todayKey;
              const isEditing = editingId === item.id;

              return (
                <li
                  key={item.id}
                  className="px-4 sm:px-6 py-3.5 flex items-start justify-between gap-3 hover:bg-[#F7F6F2]/70 transition-colors"
                >
                  {isEditing ? (
                    <div className="flex-1 flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={editText}
                        maxLength={240}
                        autoFocus
                        onChange={(e) => setEditText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void commitEdit(item.id);
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                        className="flex-1 min-w-[200px] min-h-[42px] px-3 rounded-xl border border-[#101E38] bg-white text-sm text-[#101E38] focus:outline-none"
                      />
                      <input
                        type="number"
                        min={30}
                        max={240}
                        value={editBpm}
                        placeholder="BPM"
                        onChange={(e) => setEditBpm(e.target.value)}
                        className="w-24 min-h-[42px] px-3 rounded-xl border border-[#DED9CE] bg-white text-sm font-mono tabular-nums text-[#101E38] focus:outline-none focus:border-[#101E38]"
                      />
                      <button
                        type="button"
                        onClick={() => void commitEdit(item.id)}
                        aria-label="Save practice item"
                        className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl bg-[#101E38] text-white cursor-pointer"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        aria-label="Cancel edit"
                        className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl border border-[#DED9CE] text-[#4E5B73] cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => void onToggleToday(item)}
                          aria-label={
                            doneToday
                              ? `Uncheck ${item.text} for today`
                              : `Tick off ${item.text} for today`
                          }
                          className="min-h-[44px] min-w-[44px] -ml-2 -my-1.5 flex items-center justify-center rounded-xl text-[#101E38] hover:bg-[#ECE9E0] transition-colors shrink-0 cursor-pointer"
                        >
                          {doneToday ? (
                            <CircleCheckBig className="w-5 h-5 text-[#1B4D3E]" />
                          ) : (
                            <Circle className="w-5 h-5 text-[#9EA6B5]" />
                          )}
                        </button>

                        <div className="min-w-0 flex-1 pt-1 space-y-1">
                          <p
                            className={`text-sm sm:text-base leading-snug transition-colors ${
                              doneToday ? 'line-through text-[#4E5B73]/70' : 'text-[#101E38]'
                            }`}
                          >
                            {item.text}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#4E5B73]">
                            {item.lessonTitle && item.lessonId && (
                              <button
                                type="button"
                                onClick={() => onOpenLesson(item.lessonId)}
                                className="hover:text-[#101E38] hover:underline truncate max-w-[240px] cursor-pointer"
                              >
                                {item.lessonTitle}
                              </button>
                            )}
                            {item.targetBpm > 0 && (
                              <>
                                {item.lessonTitle && <span aria-hidden="true">·</span>}
                                <button
                                  type="button"
                                  onClick={() => onStartMetronomeAtBpm(item.targetBpm)}
                                  title="Start discreet metronome at this tempo"
                                  className="inline-flex items-center gap-1 font-mono text-[#9B6B2F] hover:text-[#101E38] tabular-nums cursor-pointer"
                                >
                                  <Play className="w-3 h-3 fill-current" />
                                  <span>{item.targetBpm} BPM</span>
                                </button>
                              </>
                            )}
                            {doneToday && (
                              <>
                                {(item.lessonTitle || item.targetBpm > 0) && (
                                  <span aria-hidden="true">·</span>
                                )}
                                <span className="text-[#1B4D3E] font-medium">Done today</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Edit & Remove Controls */}
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => beginEdit(item)}
                          title="Edit practice item"
                          aria-label={`Edit ${item.text}`}
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0] transition-colors cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteItem(item.id)}
                          title="Remove from practice list"
                          aria-label={`Remove ${item.text}`}
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#4E5B73] hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {/* Quick Manual Add Row */}
        <form
          onSubmit={(e) => void handleCreateManual(e)}
          className="px-4 sm:px-6 py-3.5 border-t border-[#ECE9E0] bg-[#F7F6F2]/60 flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            value={newText}
            maxLength={240}
            onChange={(e) => setNewText(e.target.value)}
            placeholder="Add a practice item manually (e.g., Sight-read 8 bars in F major)…"
            className="flex-1 min-w-[200px] min-h-[44px] px-3.5 rounded-xl border border-[#DED9CE] bg-[#FDFCF9] text-sm text-[#101E38] placeholder:text-[#4E5B73]/65 focus:outline-none focus:border-[#101E38]"
          />
          <input
            type="number"
            min={30}
            max={240}
            value={newBpm}
            onChange={(e) => setNewBpm(e.target.value)}
            placeholder="BPM"
            aria-label="Optional target BPM"
            className="w-24 min-h-[44px] px-3 rounded-xl border border-[#DED9CE] bg-[#FDFCF9] text-sm font-mono tabular-nums text-[#101E38] placeholder:text-[#4E5B73]/65 focus:outline-none focus:border-[#101E38]"
          />
          <button
            type="submit"
            disabled={!newText.trim() || isAdding}
            className="min-h-[44px] px-4 rounded-xl bg-[#101E38] text-[#F7F6F2] text-sm font-medium inline-flex items-center gap-1.5 hover:bg-[#1A2D52] disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Add</span>
          </button>
        </form>
      </div>
    </section>
  );
};
