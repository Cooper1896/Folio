import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Pencil, Sparkle, X } from 'lucide-react';
import { buildMonthGrid, formatLongDate, formatMonthYear, parseDailyDateFromPath } from '@shared/dates';
import type { VaultTreeNode } from '@shared/types/vault';
import { useFolioStore } from '@renderer/store';
import { getApi } from '@renderer/lib/api';
import { cn } from '@renderer/lib/cn';
import { formatRelativeTime } from '@renderer/lib/format';
import { AICard } from '@renderer/components/primitives/Surfaces';
import { Checkbox } from '@renderer/components/primitives/Controls';
import { Button } from '@renderer/components/primitives/Button';
import { WikiChip } from '@renderer/components/primitives/Chips';

function extractMorningIntention(bodyMarkdown: string): string {
  const lines = bodyMarkdown.split(/\r?\n/);
  const startIdx = lines.findIndex((l) => /^#\s+Morning Intention\s*$/i.test(l.trim()));
  if (startIdx === -1) return '';
  const bodyLines: string[] = [];
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^#{1,6}\s+/.test(lines[i].trim())) break;
    bodyLines.push(lines[i]);
  }
  return bodyLines.join('\n').trim();
}

function replaceMorningIntention(bodyMarkdown: string, nextIntention: string): string {
  const eol = bodyMarkdown.includes('\r\n') ? '\r\n' : '\n';
  const lines = bodyMarkdown.split(/\r?\n/);
  const startIdx = lines.findIndex((l) => /^#\s+Morning Intention\s*$/i.test(l.trim()));
  const cleaned = nextIntention.trim();

  if (startIdx === -1) {
    const prefix = cleaned ? `# Morning Intention${eol}${eol}${cleaned}${eol}${eol}` : `# Morning Intention${eol}${eol}`;
    return `${prefix}${bodyMarkdown}`;
  }

  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^#{1,6}\s+/.test(lines[i].trim())) {
      endIdx = i;
      break;
    }
  }

  const before = lines.slice(0, startIdx + 1);
  const after = lines.slice(endIdx);
  const inserted = cleaned ? ['', cleaned, ''] : ['', ''];
  return [...before, ...inserted, ...after].join(eol);
}

function collectDailyDatesFromTree(nodes: VaultTreeNode[], out: Set<string>): void {
  for (const node of nodes) {
    if (node.kind === 'folder' && node.children) {
      collectDailyDatesFromTree(node.children, out);
    } else if (node.kind === 'note') {
      const iso = parseDailyDateFromPath(node.relPath);
      if (iso) out.add(iso);
    }
  }
}

function RichWikiText({
  text,
  onOpenWiki,
}: {
  text: string;
  onOpenWiki: (rawTarget: string) => void;
}) {
  const parts = text.split(/(\[\[[^\]]+\]\])/g);
  return (
    <>
      {parts.map((part, idx) => {
        if (part.startsWith('[[') && part.endsWith(']]')) {
          const inner = part.slice(2, -2);
          const [rawTarget, alias] = inner.split('|');
          const targetStem = rawTarget.split('#')[0].trim();
          const label = (alias ?? targetStem).trim();
          return (
            <WikiChip
              key={idx}
              label={label}
              className="text-[12px] mx-0.5"
              onClick={(e) => {
                e.stopPropagation();
                onOpenWiki(rawTarget.trim());
              }}
            />
          );
        }
        return <Fragment key={idx}>{part}</Fragment>;
      })}
    </>
  );
}

export function DailyView({ date }: { date: string }) {
  const bundle = useFolioStore((s) => s.daily.bundle);
  const briefingStreamId = useFolioStore((s) => s.daily.briefingStreamId);
  const briefingStream = useFolioStore((s) => (briefingStreamId ? s.streamsById[briefingStreamId] : undefined));
  const aiStatus = useFolioStore((s) => s.aiStatus);
  const settings = useFolioStore((s) => s.settings);
  const tree = useFolioStore((s) => s.tree);
  const loadDailyBundle = useFolioStore((s) => s.loadDailyBundle);
  const loadDocument = useFolioStore((s) => s.loadDocument);
  const toggleDailyTask = useFolioStore((s) => s.toggleDailyTask);
  const generateDailyBriefing = useFolioStore((s) => s.generateDailyBriefing);
  const toggleBriefingCollapsed = useFolioStore((s) => s.toggleBriefingCollapsed);
  const openNoteTab = useFolioStore((s) => s.openNoteTab);
  const openSettings = useFolioStore((s) => s.openSettings);

  const [calYear, setCalYear] = useState(() => Number(date.slice(0, 4)));
  const [calMonth, setCalMonth] = useState(() => Number(date.slice(5, 7)) - 1);
  const [dotsCache, setDotsCache] = useState<Record<string, 'primary' | 'secondary' | 'tertiary'>>({});
  const [editingIntention, setEditingIntention] = useState(false);
  const [intentionDraft, setIntentionDraft] = useState('');
  const [savingIntention, setSavingIntention] = useState(false);
  const [intentionError, setIntentionError] = useState<string | null>(null);
  const autoBriefedDateRef = useRef<string | null>(null);

  useEffect(() => {
    void loadDailyBundle(date);
    setCalYear(Number(date.slice(0, 4)));
    setCalMonth(Number(date.slice(5, 7)) - 1);
    setEditingIntention(false);
    setIntentionError(null);
  }, [date, loadDailyBundle]);

  useEffect(() => {
    if (bundle?.calendarMonthDots) {
      setDotsCache((prev) => ({ ...prev, ...bundle.calendarMonthDots }));
    }
  }, [bundle?.calendarMonthDots]);

  useEffect(() => {
    if (
      settings?.features.dailyAutoBriefing &&
      aiStatus.chatConfigured &&
      bundle &&
      bundle.date === date &&
      !briefingStream?.active &&
      (!bundle.cachedBriefing || bundle.cachedBriefing.isStale) &&
      autoBriefedDateRef.current !== date
    ) {
      autoBriefedDateRef.current = date;
      void generateDailyBriefing(false);
    }
  }, [
    settings?.features.dailyAutoBriefing,
    aiStatus.chatConfigured,
    bundle,
    date,
    briefingStream?.active,
    generateDailyBriefing,
  ]);

  const treeDailyDates = useMemo(() => {
    const out = new Set<string>();
    collectDailyDatesFromTree(tree, out);
    return out;
  }, [tree]);

  const gridCells = buildMonthGrid(calYear, calMonth);
  const doneCount = bundle?.syncedTasks.filter((t) => t.checked).length ?? 0;
  const totalTasks = bundle?.syncedTasks.length ?? 0;

  const shiftMonth = (delta: number) => {
    const dt = new Date(calYear, calMonth + delta, 1);
    setCalYear(dt.getFullYear());
    setCalMonth(dt.getMonth());
  };

  const briefingText = briefingStream?.text || bundle?.cachedBriefing?.contentMd || '';
  const bodyMarkdown = bundle?.note.bodyMarkdown ?? '';
  const morningIntention = useMemo(
    () => (bodyMarkdown ? extractMorningIntention(bodyMarkdown) : ''),
    [bodyMarkdown],
  );

  const handleOpenWikiTarget = async (rawTarget: string) => {
    const citations = briefingStream?.citations ?? bundle?.cachedBriefing?.citations ?? [];
    const stemLower = rawTarget.split('#')[0].trim().toLowerCase();
    const cited = citations.find(
      (c) =>
        c.noteTitle.toLowerCase() === stemLower ||
        c.noteRelPath.toLowerCase().endsWith(`/${stemLower}.md`) ||
        c.noteRelPath.toLowerCase() === `${stemLower}.md`,
    );
    if (cited) {
      void openNoteTab(cited.noteRelPath);
      return;
    }
    const res = await getApi().index.resolveWikiLink({
      fromRelPath: bundle?.note.relPath ?? '',
      rawTarget,
    });
    if (res.ok && res.data.resolvedRelPath) {
      void openNoteTab(res.data.resolvedRelPath);
    }
  };

  const saveMorningIntention = async () => {
    if (!bundle || savingIntention) return;
    setSavingIntention(true);
    setIntentionError(null);
    const nextBody = replaceMorningIntention(bundle.note.bodyMarkdown, intentionDraft);
    const res = await getApi().vault.writeNote({
      relPath: bundle.note.relPath,
      bodyMarkdown: nextBody,
      expectedBaseHash: bundle.note.contentHash,
    });
    setSavingIntention(false);
    if (!res.ok) {
      setIntentionError(res.error.message || 'Failed to save morning intention.');
      return;
    }
    if (res.data.status === 'conflict') {
      setIntentionError('This daily note was modified on disk. Copy your text, cancel or reload, and try again.');
      return;
    }
    setEditingIntention(false);
    await loadDailyBundle(date);
    if (useFolioStore.getState().docsByPath[bundle.note.relPath]) {
      await loadDocument(bundle.note.relPath);
    }
  };

  return (
    <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_320px] overflow-hidden">
      {/* Main Journal Stream */}
      <main className="bg-surface px-gutter-xl py-gutter-lg overflow-y-auto thin-scrollbar">
        <div className="max-w-[700px] mx-auto flex flex-col gap-gutter-lg pb-16">
          <header className="flex flex-col gap-1">
            <span className="font-mono text-mono-sm text-on-surface-variant">
              Week {bundle?.isoWeek ?? '—'} · Daily Journal
            </span>
            <h1 className="font-display text-display-lg text-on-surface">
              {formatLongDate(bundle?.date ?? date)}
            </h1>
          </header>

          {/* Collapsible AI Daily Briefing Card */}
          <AICard shimmer={briefingStream?.active} className="flex flex-col gap-gutter-sm">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-primary">
                <Sparkle size={14} strokeWidth={1.5} />
                <span className="font-title text-title-md text-on-surface">AI Daily Briefing</span>
              </span>
              <div className="flex items-center gap-2">
                {aiStatus.chatConfigured ? (
                  <button
                    type="button"
                    onClick={() => void generateDailyBriefing(true)}
                    className="px-2 py-0.5 rounded-sm text-primary hover:bg-sky-tint font-mono text-mono-sm state-transition"
                  >
                    {briefingText ? 'Refresh' : 'Generate'}
                  </button>
                ) : (
                  <Button variant="tint" size="sm" onClick={() => openSettings('ai-engine')}>
                    Connect AI
                  </Button>
                )}
                {bundle?.cachedBriefing && (
                  <button
                    type="button"
                    onClick={() => void toggleBriefingCollapsed()}
                    className="px-2 py-0.5 rounded-sm text-on-surface-variant hover:bg-surface-container font-mono text-mono-sm state-transition"
                  >
                    {bundle.cachedBriefing.collapsed ? 'Expand' : 'Collapse'}
                  </button>
                )}
              </div>
            </div>

            {!bundle?.cachedBriefing?.collapsed && (
              <div className="flex flex-col gap-1.5">
                {briefingText ? (
                  <p className="font-body text-body-md text-on-surface leading-relaxed">
                    <RichWikiText text={briefingText} onOpenWiki={(t) => void handleOpenWikiTarget(t)} />
                    {briefingStream?.active && <span className="stream-caret" />}
                  </p>
                ) : (
                  <p className="font-body text-body-md text-on-surface-variant">
                    {totalTasks - doneCount} unfinished tasks synced across your vault.{' '}
                    {aiStatus.chatConfigured
                      ? 'Click Generate to synthesize today’s AI briefing.'
                      : 'Configure Ollama or an API key for an AI morning briefing.'}
                  </p>
                )}
                {bundle?.onThisDay[0] && (
                  <button
                    type="button"
                    onClick={() => void openNoteTab(bundle.onThisDay[0].note.relPath)}
                    className="self-start font-mono text-mono-sm text-on-surface-variant hover:text-primary"
                  >
                    Related past note: {bundle.onThisDay[0].note.title} ({bundle.onThisDay[0].year})
                  </button>
                )}
              </div>
            )}
          </AICard>

          {/* Editable Morning Intention */}
          <section className="rounded-md bg-sky-tint/60 border hairline p-gutter-md flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-sm text-on-sky-tint">Morning Intention</span>
              {!editingIntention && bundle && (
                <button
                  type="button"
                  aria-label="Edit morning intention"
                  onClick={() => {
                    setIntentionDraft(morningIntention);
                    setIntentionError(null);
                    setEditingIntention(true);
                  }}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm text-on-sky-tint hover:bg-primary-container/60 font-mono text-mono-sm state-transition"
                >
                  <Pencil size={12} strokeWidth={1.5} />
                  <span>Edit</span>
                </button>
              )}
            </div>

            {editingIntention ? (
              <div className="flex flex-col gap-2">
                <textarea
                  autoFocus
                  rows={3}
                  value={intentionDraft}
                  onChange={(e) => setIntentionDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void saveMorningIntention();
                    } else if (e.key === 'Escape') {
                      e.stopPropagation();
                      setIntentionError(null);
                      setEditingIntention(false);
                    }
                  }}
                  placeholder="Write today's morning intention…"
                  className="w-full rounded-sm bg-surface border hairline-strong px-2.5 py-2 font-body text-body-lg text-on-surface focus:outline-none focus:border-primary resize-y"
                />
                {intentionError && (
                  <div className="rounded-sm bg-error-container text-on-error-container px-2.5 py-1.5 font-mono text-mono-sm flex items-center justify-between gap-2">
                    <span>{intentionError}</span>
                    <button
                      type="button"
                      onClick={() => void loadDailyBundle(date)}
                      className="underline shrink-0"
                    >
                      Reload disk
                    </button>
                  </div>
                )}
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setIntentionError(null);
                      setEditingIntention(false);
                    }}
                    disabled={savingIntention}
                  >
                    <X size={13} strokeWidth={1.5} />
                    <span>Cancel</span>
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={savingIntention}
                    loadingLabel="Saving"
                    onClick={() => void saveMorningIntention()}
                  >
                    <Check size={13} strokeWidth={1.5} />
                    <span>Save</span>
                  </Button>
                </div>
              </div>
            ) : (
              <div
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (!bundle) return;
                  setIntentionDraft(morningIntention);
                  setIntentionError(null);
                  setEditingIntention(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (!bundle) return;
                    setIntentionDraft(morningIntention);
                    setIntentionError(null);
                    setEditingIntention(true);
                  }
                }}
                className="cursor-text rounded-sm hover:bg-surface/40 px-1 -mx-1 py-0.5 state-transition"
              >
                {morningIntention ? (
                  <p className="font-body text-body-lg text-on-surface leading-relaxed">
                    <RichWikiText text={morningIntention} onOpenWiki={(t) => void handleOpenWikiTarget(t)} />
                  </p>
                ) : (
                  <p className="font-body text-body-md text-on-surface-variant italic">
                    Click to set today&apos;s morning intention…
                  </p>
                )}
              </div>
            )}
          </section>

          {/* Synced Tasks */}
          <section className="flex flex-col gap-gutter-sm">
            <div className="flex items-center justify-between border-b hairline pb-1.5">
              <h2 className="font-title text-title-md text-on-surface">Synced Tasks</h2>
              <span className="font-mono text-mono-sm text-on-secondary-container tabular">
                {doneCount} / {totalTasks} done
              </span>
            </div>
            {(bundle?.syncedTasks ?? []).length === 0 ? (
              <span className="font-body text-body-md text-on-surface-variant">No open tasks for today.</span>
            ) : (
              bundle?.syncedTasks.map((task) => (
                <div key={task.taskId} className="flex items-center justify-between gap-3 py-1">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Checkbox
                      checked={task.checked}
                      onToggle={() =>
                        void toggleDailyTask(task.noteRelPath, task.blockId, task.itemOrdinal, !task.checked)
                      }
                      label={task.text}
                    />
                    <button
                      type="button"
                      onClick={() => void openNoteTab(task.noteRelPath)}
                      className={cn(
                        'font-body text-body-md truncate text-left hover:text-primary hover:underline state-transition',
                        task.checked ? 'line-through text-on-surface-variant' : 'text-on-surface',
                      )}
                      title={`Open ${task.noteTitle}`}
                    >
                      {task.text}
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {task.noteRelPath !== bundle?.note.relPath && (
                      <button
                        type="button"
                        onClick={() => void openNoteTab(task.noteRelPath)}
                        className="font-mono text-mono-sm text-on-surface-variant hover:text-primary truncate max-w-[140px]"
                      >
                        {task.noteTitle}
                      </button>
                    )}
                    {task.isCarryOver && (
                      <span className="font-mono text-mono-sm text-on-tertiary-container bg-tertiary-container px-2 py-0.5 rounded-full">
                        Carry-over
                      </span>
                    )}
                  </div>
                </div>
              ))
            )}
          </section>

          {/* Today's Linked Notes */}
          <section className="flex flex-col gap-gutter-sm">
            <h2 className="font-title text-title-md text-on-surface border-b hairline pb-1.5">
              Today&apos;s Linked Notes
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
              {(bundle?.todaysLinkedNotes ?? []).map((n) => (
                <button
                  key={n.pathKey}
                  type="button"
                  onClick={() => void openNoteTab(n.relPath)}
                  className="text-left rounded-md bg-surface border hairline shadow-ambient p-gutter-md flex flex-col gap-1 hover:border-hairline-strong state-transition"
                >
                  <span className="font-title text-title-md text-primary truncate">{n.title}</span>
                  <span className="font-mono text-mono-sm text-on-surface-variant">
                    {formatRelativeTime(n.updatedAt)} · {n.backlinkCount} backlinks
                  </span>
                </button>
              ))}
            </div>
          </section>
        </div>
      </main>

      {/* Right Monthly Mini Calendar & On This Day */}
      <aside
        aria-label="Calendar and memories"
        className="bg-surface-container-low border-l hairline p-gutter-md flex flex-col gap-gutter-lg overflow-y-auto thin-scrollbar"
      >
        <section className="rounded-md bg-surface border hairline shadow-ambient p-gutter-md flex flex-col gap-gutter-sm">
          <div className="flex items-center justify-between">
            <h2 className="font-title text-title-md text-on-surface">{formatMonthYear(calYear, calMonth)}</h2>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                aria-label="Previous month"
                onClick={() => shiftMonth(-1)}
                className="w-6 h-6 rounded-sm flex items-center justify-center text-on-surface-variant hover:bg-surface-container"
              >
                <ChevronLeft size={14} strokeWidth={1.5} />
              </button>
              <button
                type="button"
                aria-label="Next month"
                onClick={() => shiftMonth(1)}
                className="w-6 h-6 rounded-sm flex items-center justify-center text-on-surface-variant hover:bg-surface-container"
              >
                <ChevronRight size={14} strokeWidth={1.5} />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center font-mono text-mono-sm text-on-surface-variant">
            {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
              <span key={i}>{d}</span>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1 text-center font-mono text-mono-sm tabular">
            {gridCells.map((cell) => {
              const selected = cell.isoDate === (bundle?.date ?? date);
              const dot =
                dotsCache[cell.isoDate] ??
                bundle?.calendarMonthDots[cell.isoDate] ??
                (treeDailyDates.has(cell.isoDate) ? 'primary' : undefined);
              return (
                <button
                  key={cell.isoDate}
                  type="button"
                  onClick={() => void loadDailyBundle(cell.isoDate)}
                  className={cn(
                    'h-8 rounded-full flex flex-col items-center justify-center gap-0.5 state-transition',
                    selected
                      ? 'bg-primary text-on-primary'
                      : cell.inCurrentMonth
                        ? 'text-on-surface hover:bg-surface-container'
                        : 'text-on-surface-variant/50 hover:bg-surface-container',
                  )}
                >
                  <span className="leading-none">{cell.day}</span>
                  {!selected && dot && (
                    <span
                      className={cn(
                        'w-1 h-1 rounded-full',
                        dot === 'secondary' ? 'bg-secondary' : dot === 'tertiary' ? 'bg-tertiary' : 'bg-primary',
                      )}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {bundle?.onThisDay.map((entry) => (
          <button
            key={entry.note.pathKey}
            type="button"
            onClick={() => void openNoteTab(entry.note.relPath)}
            className="text-left rounded-md bg-surface border hairline shadow-ambient p-gutter-md flex flex-col gap-gutter-sm hover:border-hairline-strong state-transition"
          >
            <div className="flex items-center justify-between w-full">
              <span className="font-label text-label-sm text-on-error-container">On This Day</span>
              <span className="font-mono text-mono-sm text-on-surface-variant tabular">{entry.year}</span>
            </div>
            <h3 className="font-title text-title-md text-on-surface">{entry.note.title}</h3>
            <p className="font-body text-body-md text-on-surface-variant line-clamp-3">
              {entry.quote}
            </p>
          </button>
        ))}
      </aside>
    </div>
  );
}
