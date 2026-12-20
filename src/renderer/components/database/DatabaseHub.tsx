import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
  useDraggable,
  type DragEndEvent,
} from '@dnd-kit/core';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Filter,
  Layers,
  Pencil,
  Plus,
  Sparkle,
  Trash2,
  X,
} from 'lucide-react';
import { buildMonthGrid, formatMonthYear, toIsoDate } from '@shared/dates';
import type {
  AutoOrganizeProposal,
  DatabasePayload,
  DatabaseRow,
  DbColumnSchema,
  DbFilterRule,
  DbSortRule,
} from '@shared/types/db';
import { useFolioStore } from '@renderer/store';
import { getApi } from '@renderer/lib/api';
import { cn } from '@renderer/lib/cn';
import { SegmentedTabs } from '@renderer/components/primitives/Surfaces';
import { StatusPill, WikiChip } from '@renderer/components/primitives/Chips';
import { Checkbox } from '@renderer/components/primitives/Controls';
import { Button } from '@renderer/components/primitives/Button';
import { Modal } from '@renderer/components/primitives/Modal';

const DOT_TONE: Record<string, string> = {
  neutral: 'bg-outline',
  warning: 'bg-tertiary',
  primary: 'bg-primary',
  success: 'bg-secondary',
  danger: 'bg-error',
};

const BAR_TONE: Record<string, string> = {
  neutral: 'bg-outline',
  warning: 'bg-tertiary',
  primary: 'bg-primary',
  success: 'bg-secondary',
  danger: 'bg-error',
};

const FILTER_OPS: Array<{ op: DbFilterRule['op']; label: string; needsValue: boolean }> = [
  { op: 'contains', label: 'contains', needsValue: true },
  { op: 'eq', label: 'is', needsValue: true },
  { op: 'neq', label: 'is not', needsValue: true },
  { op: 'gt', label: '>', needsValue: true },
  { op: 'lt', label: '<', needsValue: true },
  { op: 'is_empty', label: 'is empty', needsValue: false },
  { op: 'is_not_empty', label: 'is not empty', needsValue: false },
];

function statusToneFor(
  value: string,
  options?: DbColumnSchema['options'],
): 'neutral' | 'warning' | 'primary' | 'success' | 'danger' {
  const opt = options?.find((o) => o.value.toLowerCase() === value.toLowerCase());
  if (opt) return opt.tone;
  const s = value.toLowerCase();
  if (s === 'done' || s === 'reviewed') return 'success';
  if (s === 'in progress' || s === 'reading') return 'warning';
  if (s === 'review') return 'primary';
  return 'neutral';
}

function formatCellValue(val: unknown): string {
  if (val === undefined || val === null || val === '') return '—';
  if (Array.isArray(val)) return val.map(String).join(', ');
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  return String(val);
}

function KanbanCard({
  row,
  statusTone,
  onOpen,
}: {
  row: DatabaseRow;
  statusTone: string;
  onOpen: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: row.noteRelPath,
  });
  const style = transform
    ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`, zIndex: 40 }
    : undefined;

  const progress = Math.max(0, Math.min(100, Number(row.cells.progress ?? 0)));
  const aiSummary = typeof row.cells.ai_summary === 'string' ? row.cells.ai_summary : '';
  const relations = Array.isArray(row.cells.relations)
    ? row.cells.relations.map((r) => String(r).replace(/^\[\[|\]\]$/g, ''))
    : [];

  return (
    <article
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      onClick={onOpen}
      className={cn(
        'kanban-lift rounded-md bg-surface border hairline shadow-ambient p-gutter-md flex flex-col gap-2 cursor-pointer select-none',
        isDragging && 'opacity-80 shadow-lift ring-2 ring-primary/30',
      )}
    >
      {row.isPinned ? (
        <span className="self-start px-2 py-0.5 rounded-sm bg-error-container text-on-error-container font-mono text-mono-sm">
          Pinned
        </span>
      ) : relations[0] ? (
        <span className="self-start px-2 py-0.5 rounded-sm bg-sky-tint text-on-sky-tint font-mono text-mono-sm truncate max-w-full">
          [[{relations[0]}]]
        </span>
      ) : null}

      <h3 className="font-title text-title-md text-on-surface leading-snug">{row.title}</h3>

      {aiSummary && (
        <p className="flex items-start gap-1.5 font-body text-body-md text-on-surface-variant">
          <Sparkle size={13} strokeWidth={1.5} className="text-primary shrink-0 mt-1" />
          <span className="line-clamp-2">{aiSummary}</span>
        </p>
      )}

      <div className="h-1 rounded-full bg-surface-container overflow-hidden">
        <div className={cn('h-full', BAR_TONE[statusTone] ?? 'bg-primary')} style={{ width: `${progress}%` }} />
      </div>

      <div className="flex items-center justify-between font-mono text-mono-sm text-on-surface-variant tabular">
        <span>{progress}%</span>
        <span>{row.linkCount} links</span>
      </div>
    </article>
  );
}

function KanbanColumn({
  id,
  title,
  tone,
  rows,
  onOpenNote,
}: {
  id: string;
  title: string;
  tone: string;
  rows: DatabaseRow[];
  onOpenNote: (relPath: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });

  return (
    <section
      ref={setNodeRef}
      className={cn(
        'rounded-md bg-surface-container-low/70 p-gutter-sm flex flex-col gap-gutter-sm min-h-[260px] border transition-colors',
        isOver ? 'border-primary/40 bg-sky-tint/40' : 'border-transparent',
      )}
    >
      <header className="flex items-center justify-between px-1 py-1">
        <div className="flex items-center gap-2">
          <span className={cn('w-2 h-2 rounded-full', DOT_TONE[tone] ?? 'bg-outline')} />
          <h2 className="font-label text-label-lg text-on-surface">{title}</h2>
        </div>
        <span className="font-mono text-mono-sm text-on-surface-variant tabular">{rows.length}</span>
      </header>
      <div className="flex flex-col gap-gutter-sm">
        {rows.map((r) => (
          <KanbanCard
            key={r.notePathKey}
            row={r}
            statusTone={tone}
            onOpen={() => onOpenNote(r.noteRelPath)}
          />
        ))}
      </div>
    </section>
  );
}

function CellEditor({
  col,
  value,
  onCommit,
  onCancel,
}: {
  col: DbColumnSchema;
  value: unknown;
  onCommit: (next: unknown) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(() => {
    if (col.type === 'progress' || col.type === 'number') {
      return value !== undefined && value !== null ? String(value) : '0';
    }
    if (Array.isArray(value)) return value.map(String).join(', ');
    return value !== undefined && value !== null ? String(value) : '';
  });

  if (col.type === 'select') {
    const opts = col.options ?? [];
    const current = String(value ?? '');
    const hasCurrent = current !== '' && opts.some((o) => o.value === current);
    return (
      <select
        autoFocus
        value={current}
        onChange={(e) => onCommit(e.target.value)}
        onBlur={onCancel}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onCancel();
          }
        }}
        className="w-full h-7 px-1.5 rounded-sm bg-surface border border-primary shadow-focus font-label text-label-sm text-on-surface focus:outline-none"
      >
        <option value="">—</option>
        {!hasCurrent && current && <option value={current}>{current}</option>}
        {opts.map((o) => (
          <option key={o.value} value={o.value}>
            {o.value}
          </option>
        ))}
      </select>
    );
  }

  if (col.type === 'date') {
    return (
      <input
        type="date"
        autoFocus
        value={draft.slice(0, 10)}
        onChange={(e) => {
          setDraft(e.target.value);
          onCommit(e.target.value);
        }}
        onBlur={onCancel}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onCancel();
          }
        }}
        className="w-full h-7 px-1.5 rounded-sm bg-surface border border-primary shadow-focus font-mono text-mono-sm text-on-surface focus:outline-none"
      />
    );
  }

  if (col.type === 'progress' || col.type === 'number') {
    const commitNum = () => {
      const parsed = Number(draft);
      if (Number.isNaN(parsed)) {
        onCancel();
        return;
      }
      const next = col.type === 'progress' ? Math.max(0, Math.min(100, Math.round(parsed))) : parsed;
      onCommit(next);
    };
    return (
      <input
        type="number"
        autoFocus
        min={col.type === 'progress' ? 0 : undefined}
        max={col.type === 'progress' ? 100 : undefined}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commitNum}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            commitNum();
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            onCancel();
          }
        }}
        className="w-full h-7 px-1.5 rounded-sm bg-surface border border-primary shadow-focus font-mono text-mono-sm text-on-surface focus:outline-none tabular"
      />
    );
  }

  const commitText = () => {
    if (col.type === 'title') {
      const trimmed = draft.trim();
      if (!trimmed) {
        onCancel();
        return;
      }
      onCommit(trimmed);
      return;
    }
    if (col.type === 'tags' || col.type === 'multi_select' || col.type === 'relation') {
      const arr = draft
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      onCommit(arr);
      return;
    }
    onCommit(draft);
  };

  return (
    <input
      type="text"
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commitText}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          commitText();
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          onCancel();
        }
      }}
      className="w-full h-7 px-1.5 rounded-sm bg-surface border border-primary shadow-focus font-body text-body-md text-on-surface focus:outline-none"
    />
  );
}

function TableView({
  payload,
  visibleColumnIds,
  runningCells,
  onOpenNote,
  onAutofill,
  onUpdateCell,
}: {
  payload: DatabasePayload;
  visibleColumnIds?: string[];
  runningCells: Record<string, boolean>;
  onOpenNote: (relPath: string) => void;
  onAutofill: (colId: string) => void;
  onUpdateCell: (noteRelPath: string, columnId: string, value: unknown) => void;
}) {
  'use no memo';
  const scrollRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<{ noteRelPath: string; columnId: string } | null>(null);

  const columns = useMemo(() => {
    if (!visibleColumnIds || visibleColumnIds.length === 0) return payload.columns;
    const byId = new Map(payload.columns.map((c) => [c.id, c]));
    const ordered = visibleColumnIds.map((id) => byId.get(id)).filter((c): c is DbColumnSchema => Boolean(c));
    return ordered.length > 0 ? ordered : payload.columns;
  }, [payload.columns, visibleColumnIds]);

  const gridTemplateColumns = useMemo(
    () =>
      columns
        .map((col, idx) => {
          const w = col.width ?? 140;
          return idx === 0 ? `minmax(${w}px, 1.35fr)` : `minmax(${w}px, 1fr)`;
        })
        .join(' '),
    [columns],
  );

  const totalMinWidth = useMemo(
    () => columns.reduce((sum, col) => sum + (col.width ?? 140), 0),
    [columns],
  );

  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: payload.rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 32,
    overscan: 16,
  });

  const handleOpenWikiTarget = async (rawTarget: string) => {
    const clean = rawTarget.replace(/^\[\[|\]\]$/g, '');
    const res = await getApi().index.resolveWikiLink({ fromRelPath: '', rawTarget: clean });
    if (res.ok && res.data.resolvedRelPath) {
      onOpenNote(res.data.resolvedRelPath);
    }
  };

  return (
    <div
      ref={scrollRef}
      role="table"
      aria-label={payload.name}
      className="rounded-md bg-surface border hairline overflow-auto max-h-[calc(100vh-260px)] thin-scrollbar"
    >
      <div style={{ minWidth: `${totalMinWidth}px` }}>
        {/* Sticky Header */}
        <div role="rowgroup" className="sticky top-0 z-10 bg-surface-container-low border-b hairline">
          <div role="row" style={{ display: 'grid', gridTemplateColumns }} className="h-9 items-center">
            {columns.map((col) => (
              <div
                key={col.id}
                role="columnheader"
                className="px-3 font-mono text-mono-sm font-medium text-on-surface-variant whitespace-nowrap flex items-center justify-between gap-2 overflow-hidden"
              >
                <span className="inline-flex items-center gap-1 truncate">
                  {col.type === 'ai_autofill' && (
                    <Sparkle size={13} strokeWidth={1.5} className="text-primary shrink-0" />
                  )}
                  <span className="truncate">{col.name}</span>
                </span>
                {col.type === 'ai_autofill' && (
                  <button
                    type="button"
                    onClick={() => onAutofill(col.id)}
                    className="text-[11px] text-primary hover:underline shrink-0"
                  >
                    Run
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Virtualized Rows */}
        {payload.rows.length === 0 ? (
          <div className="px-4 py-8 text-center font-body text-body-md text-on-surface-variant">
            No entries match the current filters.
          </div>
        ) : (
          <div
            role="rowgroup"
            style={{ height: `${virtualizer.getTotalSize()}px`, position: 'relative' }}
          >
            {virtualizer.getVirtualItems().map((vi) => {
              const row = payload.rows[vi.index];
              if (!row) return null;
              return (
                <div
                  key={row.notePathKey}
                  role="row"
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: `${vi.size}px`,
                    transform: `translateY(${vi.start}px)`,
                    display: 'grid',
                    gridTemplateColumns,
                  }}
                  className="border-b hairline hover:bg-surface-container/60 state-transition items-center group"
                >
                  {columns.map((col) => {
                    const val = col.type === 'title' ? row.title : row.cells[col.id];
                    const isEditing =
                      editing?.noteRelPath === row.noteRelPath && editing?.columnId === col.id;
                    const isRunning = Boolean(runningCells[`${row.noteRelPath}::${col.id}`]);
                    const editable =
                      col.type === 'title' ||
                      col.type === 'select' ||
                      col.type === 'progress' ||
                      col.type === 'number' ||
                      col.type === 'checkbox' ||
                      col.type === 'date' ||
                      col.type === 'text' ||
                      col.type === 'tags' ||
                      col.type === 'multi_select';

                    return (
                      <div
                        key={col.id}
                        role="cell"
                        onClick={() => {
                          if (col.type === 'checkbox') {
                            onUpdateCell(row.noteRelPath, col.id, !val);
                          } else if (col.type !== 'title' && editable && !isEditing) {
                            setEditing({ noteRelPath: row.noteRelPath, columnId: col.id });
                          }
                        }}
                        className={cn(
                          'px-3 h-full flex items-center min-w-0 font-body text-body-md text-on-surface',
                          editable && col.type !== 'title' && 'cursor-pointer hover:bg-surface-container',
                        )}
                      >
                        {isEditing ? (
                          <CellEditor
                            col={col}
                            value={val}
                            onCommit={(next) => {
                              setEditing(null);
                              onUpdateCell(row.noteRelPath, col.id, next);
                            }}
                            onCancel={() => setEditing(null)}
                          />
                        ) : col.type === 'title' ? (
                          <div className="flex items-center justify-between gap-1.5 w-full min-w-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenNote(row.noteRelPath);
                              }}
                              className="truncate font-label text-label-lg text-on-surface hover:text-primary hover:underline text-left"
                            >
                              {row.title}
                            </button>
                            <button
                              type="button"
                              aria-label={`Edit ${row.title}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditing({ noteRelPath: row.noteRelPath, columnId: col.id });
                              }}
                              className="opacity-0 group-hover:opacity-100 w-5 h-5 rounded-sm flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high shrink-0 state-transition"
                            >
                              <Pencil size={11} strokeWidth={1.5} />
                            </button>
                          </div>
                        ) : col.type === 'checkbox' ? (
                          <Checkbox
                            checked={Boolean(val)}
                            onToggle={() => onUpdateCell(row.noteRelPath, col.id, !val)}
                            label={col.name}
                          />
                        ) : col.type === 'select' && val ? (
                          <StatusPill
                            label={String(val)}
                            tone={statusToneFor(String(val), col.options)}
                            showDot
                          />
                        ) : col.type === 'progress' ? (
                          <div className="flex items-center gap-2 font-mono text-mono-sm tabular w-full">
                            <div className="w-16 h-1.5 rounded-full bg-surface-container-high overflow-hidden shrink-0">
                              <div
                                className="h-full bg-primary"
                                style={{ width: `${Math.max(0, Math.min(100, Number(val ?? 0)))}%` }}
                              />
                            </div>
                            <span>{Number(val ?? 0)}%</span>
                          </div>
                        ) : col.type === 'relation' && Array.isArray(val) ? (
                          <div className="flex items-center gap-1 overflow-hidden">
                            {val.slice(0, 2).map((item, i) => (
                              <WikiChip
                                key={i}
                                label={String(item).replace(/^\[\[|\]\]$/g, '')}
                                className="text-[11px]"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleOpenWikiTarget(String(item));
                                }}
                              />
                            ))}
                          </div>
                        ) : col.type === 'ai_autofill' && isRunning ? (
                          <div className="h-3 w-24 rounded-sm skeleton-bar" />
                        ) : (
                          <span
                            className={cn(
                              col.type === 'ai_autofill' && 'text-on-surface-variant',
                              col.type === 'date' && 'font-mono text-mono-sm tabular',
                              'truncate block w-full',
                            )}
                          >
                            {formatCellValue(val)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function CalendarView({
  payload,
  dateColumnId,
  statusCol,
  onOpenNote,
}: {
  payload: DatabasePayload;
  dateColumnId: string;
  statusCol?: DbColumnSchema;
  onOpenNote: (relPath: string) => void;
}) {
  const now = new Date();
  const [calYear, setCalYear] = useState(() => now.getFullYear());
  const [calMonth, setCalMonth] = useState(() => now.getMonth());
  const today = toIsoDate(now);

  const gridCells = useMemo(() => buildMonthGrid(calYear, calMonth), [calYear, calMonth]);

  const { byDate, unscheduled } = useMemo(() => {
    const map = new Map<string, DatabaseRow[]>();
    const none: DatabaseRow[] = [];
    for (const row of payload.rows) {
      const raw = row.cells[dateColumnId];
      const str = typeof raw === 'string' ? raw.trim().slice(0, 10) : '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
        const list = map.get(str) ?? [];
        list.push(row);
        map.set(str, list);
      } else {
        none.push(row);
      }
    }
    return { byDate: map, unscheduled: none };
  }, [payload.rows, dateColumnId]);

  const shiftMonth = (delta: number) => {
    const dt = new Date(calYear, calMonth + delta, 1);
    setCalYear(dt.getFullYear());
    setCalMonth(dt.getMonth());
  };

  return (
    <div className="flex flex-col gap-gutter-md">
      <div className="rounded-md bg-surface border hairline overflow-hidden">
        <div className="px-gutter-md py-gutter-sm border-b hairline flex items-center justify-between bg-surface-container-low">
          <h2 className="font-title text-title-md text-on-surface">{formatMonthYear(calYear, calMonth)}</h2>
          <div className="flex items-center gap-1">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                const t = new Date();
                setCalYear(t.getFullYear());
                setCalMonth(t.getMonth());
              }}
            >
              Today
            </Button>
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => shiftMonth(-1)}
              className="w-7 h-7 rounded-sm flex items-center justify-center text-on-surface-variant hover:bg-surface-container"
            >
              <ChevronLeft size={15} strokeWidth={1.5} />
            </button>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => shiftMonth(1)}
              className="w-7 h-7 rounded-sm flex items-center justify-center text-on-surface-variant hover:bg-surface-container"
            >
              <ChevronRight size={15} strokeWidth={1.5} />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-7 border-b hairline bg-surface-container-low/50">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
            <div
              key={d}
              className="px-2 py-1.5 font-mono text-mono-sm text-on-surface-variant text-center border-r last:border-r-0 hairline"
            >
              {d}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7">
          {gridCells.map((cell, idx) => {
            const items = byDate.get(cell.isoDate) ?? [];
            const isToday = cell.isoDate === today;
            const isLastRow = idx >= 35;
            return (
              <div
                key={cell.isoDate}
                className={cn(
                  'min-h-[96px] p-1.5 border-r hairline flex flex-col gap-1',
                  !isLastRow && 'border-b',
                  (idx + 1) % 7 === 0 && 'border-r-0',
                  !cell.inCurrentMonth && 'bg-surface-container-low/50',
                )}
              >
                <div className="flex items-center justify-between px-0.5">
                  <span
                    className={cn(
                      'w-6 h-6 rounded-full inline-flex items-center justify-center font-mono text-mono-sm tabular',
                      isToday
                        ? 'bg-primary text-on-primary'
                        : cell.inCurrentMonth
                          ? 'text-on-surface'
                          : 'text-on-surface-variant/50',
                    )}
                  >
                    {cell.day}
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  {items.map((row) => {
                    const statusVal = statusCol ? String(row.cells[statusCol.id] ?? '') : '';
                    const tone = statusToneFor(statusVal, statusCol?.options);
                    return (
                      <button
                        key={row.notePathKey}
                        type="button"
                        onClick={() => onOpenNote(row.noteRelPath)}
                        className="w-full text-left px-1.5 py-0.5 rounded-sm bg-sky-tint/80 hover:bg-primary-container text-on-sky-tint font-label text-label-sm flex items-center gap-1.5 truncate state-transition"
                        title={row.title}
                      >
                        <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', DOT_TONE[tone] ?? 'bg-primary')} />
                        <span className="truncate">{row.title}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {unscheduled.length > 0 && (
        <div className="rounded-md bg-surface border hairline p-gutter-md flex flex-col gap-2">
          <span className="font-mono text-mono-sm text-on-surface-variant">
            Unscheduled ({unscheduled.length})
          </span>
          <div className="flex flex-wrap gap-1.5">
            {unscheduled.map((row) => (
              <button
                key={row.notePathKey}
                type="button"
                onClick={() => onOpenNote(row.noteRelPath)}
                className="px-2.5 py-1 rounded-sm bg-surface-container-low border hairline hover:border-hairline-strong font-label text-label-sm text-on-surface state-transition"
              >
                {row.title}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function AutoOrganizeDialog({
  open,
  loading,
  proposals,
  columns,
  onClose,
  onApply,
}: {
  open: boolean;
  loading: boolean;
  proposals: AutoOrganizeProposal[];
  columns: DbColumnSchema[];
  onClose: () => void;
  onApply: (accepted: Array<{ noteRelPath: string; patch: Record<string, unknown> }>) => void;
}) {
  const [selectedPaths, setSelectedPaths] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (open && proposals.length > 0) {
      setSelectedPaths(Object.fromEntries(proposals.map((p) => [p.noteRelPath, true])));
    } else if (!open) {
      setSelectedPaths({});
    }
  }, [open, proposals]);

  const colNameById = useMemo(
    () => new Map(columns.map((c) => [c.id, c.name])),
    [columns],
  );

  const selectedProposals = proposals.filter((p) => selectedPaths[p.noteRelPath]);

  return (
    <Modal open={open} onClose={onClose} maxWidthClass="max-w-[600px]" ariaLabel="AI Auto-Organize Proposals">
      <div className="rounded-lg bg-surface border hairline shadow-modal p-gutter-lg space-y-gutter-md">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-title text-title-md text-on-surface">
            <Sparkle size={14} strokeWidth={1.5} className="text-primary" />
            <span>AI Auto-Organize Proposals</span>
          </span>
          <button
            type="button"
            aria-label="Close proposals"
            onClick={onClose}
            className="text-on-surface-variant hover:text-on-surface"
          >
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        {loading ? (
          <p className="font-mono text-mono-sm text-on-surface-variant">Analyzing rows…</p>
        ) : proposals.length === 0 ? (
          <p className="font-body text-body-md text-on-surface-variant">
            All entries look well-organized right now.
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between font-mono text-mono-sm text-on-surface-variant">
              <span>
                {selectedProposals.length} of {proposals.length} selected
              </span>
              <button
                type="button"
                onClick={() => {
                  const allChecked = selectedProposals.length === proposals.length;
                  setSelectedPaths(Object.fromEntries(proposals.map((p) => [p.noteRelPath, !allChecked])));
                }}
                className="text-primary hover:underline"
              >
                {selectedProposals.length === proposals.length ? 'Deselect all' : 'Select all'}
              </button>
            </div>
            <div className="space-y-2 max-h-[360px] overflow-y-auto thin-scrollbar">
              {proposals.map((p) => {
                const checked = Boolean(selectedPaths[p.noteRelPath]);
                const entries = Object.entries(p.changes);
                return (
                  <div
                    key={p.noteRelPath}
                    className={cn(
                      'rounded-md border p-3 space-y-2 state-transition',
                      checked ? 'bg-surface-container-low hairline' : 'bg-surface border-hairline opacity-65',
                    )}
                  >
                    <div className="flex items-start gap-2.5">
                      <Checkbox
                        checked={checked}
                        onToggle={() =>
                          setSelectedPaths((prev) => ({ ...prev, [p.noteRelPath]: !prev[p.noteRelPath] }))
                        }
                        label={`Select ${p.title}`}
                        className="mt-0.5"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="font-label text-label-lg text-on-surface">{p.title}</div>
                        <div className="font-body text-body-md text-on-surface-variant">{p.reason}</div>
                        {entries.length > 0 && (
                          <div className="flex flex-col gap-1 pt-1">
                            {entries.map(([colId, diff]) => (
                              <div
                                key={colId}
                                className="flex flex-wrap items-center gap-1.5 font-mono text-mono-sm"
                              >
                                <span className="text-on-surface-variant">
                                  {colNameById.get(colId) ?? colId}:
                                </span>
                                <span className="px-1.5 py-0.5 rounded-sm bg-error-container text-on-error-container line-through">
                                  {formatCellValue(diff.from)}
                                </span>
                                <span className="text-on-surface-variant">→</span>
                                <span className="px-1.5 py-0.5 rounded-sm bg-secondary-container text-on-secondary-container">
                                  {formatCellValue(diff.to)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          {proposals.length > 0 && (
            <Button
              variant="primary"
              size="sm"
              disabled={selectedProposals.length === 0}
              onClick={() =>
                onApply(
                  selectedProposals.map((p) => ({
                    noteRelPath: p.noteRelPath,
                    patch: Object.fromEntries(Object.entries(p.changes).map(([k, v]) => [k, v.to])),
                  })),
                )
              }
            >
              Apply Selected ({selectedProposals.length})
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

export function DatabaseHub({ relPath }: { relPath: string }) {
  const payload = useFolioStore((s) => s.databasesByPath[relPath]);
  const activeViewId = useFolioStore((s) => s.activeViewIdByDb[relPath]);
  const runtimeFilters = useFolioStore((s) => s.runtimeFiltersByDb[relPath]);
  const runtimeSorts = useFolioStore((s) => s.runtimeSortsByDb[relPath]);
  const autofillJobs = useFolioStore((s) => s.autofillJobs);
  const aiConfigured = useFolioStore((s) => s.aiStatus.chatConfigured);
  const loadDatabase = useFolioStore((s) => s.loadDatabase);
  const setDatabaseView = useFolioStore((s) => s.setDatabaseView);
  const setDatabaseFilters = useFolioStore((s) => s.setDatabaseFilters);
  const setDatabaseSorts = useFolioStore((s) => s.setDatabaseSorts);
  const updateDatabaseCell = useFolioStore((s) => s.updateDatabaseCell);
  const createDatabaseEntry = useFolioStore((s) => s.createDatabaseEntry);
  const runDatabaseAutofill = useFolioStore((s) => s.runDatabaseAutofill);
  const openAutoOrganize = useFolioStore((s) => s.openAutoOrganize);
  const applyAutoOrganize = useFolioStore((s) => s.applyAutoOrganize);
  const closeAutoOrganize = useFolioStore((s) => s.closeAutoOrganize);
  const organizeModal = useFolioStore((s) => s.organizeModal);
  const openNoteTab = useFolioStore((s) => s.openNoteTab);
  const openSettings = useFolioStore((s) => s.openSettings);

  const [newEntryOpen, setNewEntryOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [openMenu, setOpenMenu] = useState<'filter' | 'sort' | 'group' | null>(null);
  const [groupByByView, setGroupByByView] = useState<Record<string, string | null>>({});
  const toolbarRef = useRef<HTMLDivElement>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  useEffect(() => {
    void loadDatabase(relPath);
  }, [relPath, loadDatabase]);

  useEffect(() => {
    if (!openMenu) return;
    const onDocDown = (ev: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(ev.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  const activeView = useMemo(() => {
    if (!payload) return undefined;
    return payload.views.find((v) => v.id === activeViewId) ?? payload.views[0];
  }, [payload, activeViewId]);

  const viewKey = `${relPath}::${activeView?.id ?? 'default'}`;
  const groupColId =
    viewKey in groupByByView ? groupByByView[viewKey] : (activeView?.groupBy ?? 'status');

  const groupCol = useMemo(() => {
    if (!payload) return undefined;
    return (
      payload.columns.find((c) => c.id === groupColId) ??
      payload.columns.find((c) => c.type === 'select')
    );
  }, [payload, groupColId]);

  const statusGroups = useMemo(() => {
    if (groupCol?.options && groupCol.options.length > 0) return groupCol.options;
    if (groupCol && payload) {
      const seen = new Set<string>();
      const derived: Array<{ value: string; tone: 'neutral' | 'primary' | 'success' | 'warning' | 'danger' }> = [];
      for (const r of payload.rows) {
        const v = String(r.cells[groupCol.id] ?? 'Uncategorized');
        if (!seen.has(v.toLowerCase())) {
          seen.add(v.toLowerCase());
          derived.push({ value: v, tone: statusToneFor(v) });
        }
      }
      if (derived.length > 0) return derived;
    }
    return [
      { value: 'Backlog', tone: 'neutral' as const },
      { value: 'In Progress', tone: 'warning' as const },
      { value: 'Review', tone: 'primary' as const },
      { value: 'Done', tone: 'success' as const },
    ];
  }, [groupCol, payload]);

  if (!payload) {
    return (
      <div className="flex-1 bg-surface flex items-center justify-center font-mono text-mono-sm text-on-surface-variant">
        Loading database…
      </div>
    );
  }

  const activeFilters = runtimeFilters ?? activeView?.filter ?? [];
  const activeSorts = runtimeSorts ?? activeView?.sort ?? [];

  const handleKanbanDrop = (e: DragEndEvent) => {
    if (!e.over || !groupCol) return;
    const noteRelPath = String(e.active.id);
    const nextGroupVal = String(e.over.id);
    void updateDatabaseCell(payload.dbId, relPath, noteRelPath, groupCol.id, nextGroupVal);
  };

  const handleAutofill = (colId: string) => {
    if (!aiConfigured) {
      openSettings('ai-engine');
      return;
    }
    void runDatabaseAutofill(payload.dbId, colId, true);
  };

  const colMap = new Map(payload.columns.map((c) => [c.id, c]));
  const firstSort = activeSorts[0];
  const firstSortLabel = firstSort
    ? `${colMap.get(firstSort.columnId)?.name ?? firstSort.columnId} ${firstSort.dir === 'asc' ? '↑' : '↓'}`
    : 'None';

  const groupableCols = payload.columns.filter((c) => c.type === 'select' || c.type === 'tags');
  const runningCells = autofillJobs[payload.dbId]?.runningCells ?? {};
  const dateColId = activeView?.dateColumn ?? payload.columns.find((c) => c.type === 'date')?.id ?? 'due';
  const statusCol = payload.columns.find((c) => c.id === 'status') ?? payload.columns.find((c) => c.type === 'select');

  return (
    <main className="flex-1 min-h-0 bg-surface px-gutter-xl py-gutter-lg overflow-y-auto thin-scrollbar">
      <div className="max-w-[1160px] w-full mx-auto flex flex-col gap-gutter-lg pb-16">
        {/* Editorial Header + View Switcher Pills (Screen F lines 54-73) */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-gutter-md">
          <div className="flex flex-col gap-1">
            <span className="font-mono text-mono-sm text-on-surface-variant tabular">
              Database · {payload.rows.length} linked notes
            </span>
            <h1 className="font-display text-display-lg text-on-surface">{payload.name}</h1>
          </div>

          <SegmentedTabs
            layoutId={`db-view-${payload.dbId}`}
            ariaLabel="Database views"
            value={activeView?.id ?? ''}
            onChange={(vid) => {
              setOpenMenu(null);
              setDatabaseView(relPath, vid);
            }}
            options={payload.views.map((v) => ({
              value: v.id,
              label: v.name,
            }))}
          />
        </div>

        {/* Interactive Toolbar + AI Auto-Organize */}
        <div
          ref={toolbarRef}
          className="relative flex flex-wrap items-center justify-between gap-2 pb-gutter-sm border-b hairline"
        >
          <div className="flex items-center gap-2">
            {/* Filter Trigger + Popover */}
            <div className="relative">
              <button
                type="button"
                aria-expanded={openMenu === 'filter'}
                onClick={() => setOpenMenu((m) => (m === 'filter' ? null : 'filter'))}
                className={cn(
                  'px-2.5 py-1 rounded-sm border inline-flex items-center gap-1.5 font-label text-label-sm state-transition',
                  activeFilters.length > 0
                    ? 'bg-sky-tint border-primary/30 text-on-sky-tint'
                    : 'bg-surface-container-low hairline text-on-surface-variant hover:text-on-surface',
                )}
              >
                <Filter size={13} strokeWidth={1.5} />
                <span>Filter{activeFilters.length > 0 ? ` (${activeFilters.length})` : ''}</span>
              </button>

              {openMenu === 'filter' && (
                <div className="animate-popover absolute top-full left-0 mt-1.5 w-[420px] max-w-[90vw] rounded-md glass-popover shadow-lift p-3 z-30 flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-mono-sm text-on-surface-variant">Filter Rules</span>
                    {activeFilters.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void setDatabaseFilters(relPath, [])}
                        className="font-mono text-mono-sm text-primary hover:underline"
                      >
                        Clear all
                      </button>
                    )}
                  </div>
                  {activeFilters.length === 0 ? (
                    <span className="font-body text-body-md text-on-surface-variant">No active filters.</span>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {activeFilters.map((rule, idx) => {
                        const opMeta = FILTER_OPS.find((o) => o.op === rule.op) ?? FILTER_OPS[0];
                        return (
                          <div key={idx} className="flex items-center gap-1.5">
                            <select
                              aria-label="Filter column"
                              value={rule.columnId}
                              onChange={(e) => {
                                const next = activeFilters.map((r, i) =>
                                  i === idx ? { ...r, columnId: e.target.value } : r,
                                );
                                void setDatabaseFilters(relPath, next);
                              }}
                              className="h-7 px-1.5 rounded-sm bg-surface border hairline font-label text-label-sm text-on-surface"
                            >
                              {payload.columns.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                            <select
                              aria-label="Filter operator"
                              value={rule.op}
                              onChange={(e) => {
                                const next = activeFilters.map((r, i) =>
                                  i === idx ? { ...r, op: e.target.value as DbFilterRule['op'] } : r,
                                );
                                void setDatabaseFilters(relPath, next);
                              }}
                              className="h-7 px-1.5 rounded-sm bg-surface border hairline font-label text-label-sm text-on-surface"
                            >
                              {FILTER_OPS.map((o) => (
                                <option key={o.op} value={o.op}>
                                  {o.label}
                                </option>
                              ))}
                            </select>
                            {opMeta.needsValue && (
                              <input
                                type="text"
                                aria-label="Filter value"
                                value={String(rule.value ?? '')}
                                onChange={(e) => {
                                  const next = activeFilters.map((r, i) =>
                                    i === idx ? { ...r, value: e.target.value } : r,
                                  );
                                  void setDatabaseFilters(relPath, next);
                                }}
                                placeholder="Value…"
                                className="flex-1 min-w-0 h-7 px-2 rounded-sm bg-surface border hairline font-body text-body-md text-on-surface"
                              />
                            )}
                            <button
                              type="button"
                              aria-label="Remove filter"
                              onClick={() => {
                                void setDatabaseFilters(
                                  relPath,
                                  activeFilters.filter((_, i) => i !== idx),
                                );
                              }}
                              className="w-7 h-7 rounded-sm flex items-center justify-center text-on-surface-variant hover:text-error hover:bg-surface-container"
                            >
                              <Trash2 size={13} strokeWidth={1.5} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const defaultCol = payload.columns.find((c) => c.type === 'select')?.id ?? payload.columns[0]?.id ?? 'title';
                      void setDatabaseFilters(relPath, [
                        ...activeFilters,
                        { columnId: defaultCol, op: 'contains', value: '' },
                      ]);
                    }}
                    className="self-start inline-flex items-center gap-1 font-label text-label-sm text-primary hover:underline pt-1"
                  >
                    <Plus size={12} strokeWidth={1.5} />
                    <span>Add filter rule</span>
                  </button>
                </div>
              )}
            </div>

            {/* Sort Trigger + Popover */}
            <div className="relative">
              <button
                type="button"
                aria-expanded={openMenu === 'sort'}
                onClick={() => setOpenMenu((m) => (m === 'sort' ? null : 'sort'))}
                className={cn(
                  'px-2.5 py-1 rounded-sm border inline-flex items-center gap-1.5 font-label text-label-sm state-transition',
                  activeSorts.length > 0
                    ? 'bg-sky-tint border-primary/30 text-on-sky-tint'
                    : 'bg-surface-container-low hairline text-on-surface-variant hover:text-on-surface',
                )}
              >
                <ArrowUpDown size={13} strokeWidth={1.5} />
                <span>Sort: {firstSortLabel}</span>
              </button>

              {openMenu === 'sort' && (
                <div className="animate-popover absolute top-full left-0 mt-1.5 w-80 max-w-[90vw] rounded-md glass-popover shadow-lift p-3 z-30 flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-mono-sm text-on-surface-variant">Sort Order</span>
                    {activeSorts.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void setDatabaseSorts(relPath, [])}
                        className="font-mono text-mono-sm text-primary hover:underline"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  {activeSorts.length === 0 ? (
                    <span className="font-body text-body-md text-on-surface-variant">Default order.</span>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {activeSorts.map((rule, idx) => (
                        <div key={idx} className="flex items-center gap-1.5">
                          <select
                            aria-label="Sort column"
                            value={rule.columnId}
                            onChange={(e) => {
                              const next = activeSorts.map((r, i) =>
                                i === idx ? { ...r, columnId: e.target.value } : r,
                              );
                              void setDatabaseSorts(relPath, next);
                            }}
                            className="flex-1 h-7 px-1.5 rounded-sm bg-surface border hairline font-label text-label-sm text-on-surface"
                          >
                            {payload.columns.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => {
                              const next: DbSortRule[] = activeSorts.map((r, i) =>
                                i === idx ? { ...r, dir: r.dir === 'asc' ? 'desc' : 'asc' } : r,
                              );
                              void setDatabaseSorts(relPath, next);
                            }}
                            className="h-7 px-2 rounded-sm bg-surface border hairline inline-flex items-center gap-1 font-mono text-mono-sm text-on-surface hover:bg-surface-container"
                          >
                            {rule.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
                            <span>{rule.dir.toUpperCase()}</span>
                          </button>
                          <button
                            type="button"
                            aria-label="Remove sort"
                            onClick={() =>
                              void setDatabaseSorts(
                                relPath,
                                activeSorts.filter((_, i) => i !== idx),
                              )
                            }
                            className="w-7 h-7 rounded-sm flex items-center justify-center text-on-surface-variant hover:text-error hover:bg-surface-container"
                          >
                            <Trash2 size={13} strokeWidth={1.5} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const nextCol =
                        payload.columns.find((c) => !activeSorts.some((s) => s.columnId === c.id))?.id ??
                        payload.columns[0]?.id ??
                        'title';
                      void setDatabaseSorts(relPath, [...activeSorts, { columnId: nextCol, dir: 'asc' }]);
                    }}
                    className="self-start inline-flex items-center gap-1 font-label text-label-sm text-primary hover:underline pt-1"
                  >
                    <Plus size={12} strokeWidth={1.5} />
                    <span>Add sort</span>
                  </button>
                </div>
              )}
            </div>

            {/* Group Trigger + Popover */}
            <div className="relative">
              <button
                type="button"
                aria-expanded={openMenu === 'group'}
                onClick={() => setOpenMenu((m) => (m === 'group' ? null : 'group'))}
                className={cn(
                  'px-2.5 py-1 rounded-sm border inline-flex items-center gap-1.5 font-label text-label-sm state-transition',
                  groupCol
                    ? 'bg-surface-container-low hairline text-on-surface hover:border-hairline-strong'
                    : 'bg-surface-container-low hairline text-on-surface-variant hover:text-on-surface',
                )}
              >
                <Layers size={13} strokeWidth={1.5} />
                <span>Group: {groupCol?.name ?? 'None'}</span>
              </button>

              {openMenu === 'group' && (
                <div className="animate-popover absolute top-full left-0 mt-1.5 w-56 rounded-md glass-popover shadow-lift p-2 z-30 flex flex-col gap-0.5">
                  <span className="px-2 py-1 font-mono text-mono-sm text-on-surface-variant">Group By</span>
                  {groupableCols.map((col) => {
                    const active = groupCol?.id === col.id;
                    return (
                      <button
                        key={col.id}
                        type="button"
                        onClick={() => {
                          setGroupByByView((prev) => ({ ...prev, [viewKey]: col.id }));
                          setOpenMenu(null);
                          if (activeView) {
                            void getApi()
                              .db.saveViewSpec({
                                dbId: payload.dbId,
                                view: { ...activeView, groupBy: col.id },
                              })
                              .then(() => loadDatabase(relPath));
                          }
                        }}
                        className={cn(
                          'w-full text-left px-2 py-1.5 rounded-sm font-label text-label-sm state-transition',
                          active ? 'bg-sky-tint text-on-sky-tint' : 'text-on-surface hover:bg-surface-container',
                        )}
                      >
                        {col.name}
                      </button>
                    );
                  })}
                  {activeView?.type !== 'kanban' && (
                    <button
                      type="button"
                      onClick={() => {
                        setGroupByByView((prev) => ({ ...prev, [viewKey]: null }));
                        setOpenMenu(null);
                      }}
                      className={cn(
                        'w-full text-left px-2 py-1.5 rounded-sm font-label text-label-sm state-transition',
                        !groupColId ? 'bg-sky-tint text-on-sky-tint' : 'text-on-surface-variant hover:bg-surface-container',
                      )}
                    >
                      None
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (!aiConfigured) openSettings('ai-engine');
                else void openAutoOrganize(payload.dbId);
              }}
              className="px-3 py-1 rounded-full bg-sky-tint text-on-sky-tint hover:bg-primary-container font-label text-label-sm inline-flex items-center gap-1.5 state-transition"
            >
              <Sparkle size={13} strokeWidth={1.5} className="text-primary" />
              <span>AI Auto-Organize</span>
            </button>
            <button
              type="button"
              onClick={() => setNewEntryOpen(true)}
              className="px-3 py-1 rounded-full bg-primary text-on-primary hover:bg-on-sky-tint font-label text-label-sm inline-flex items-center gap-1.5 state-transition"
            >
              <Plus size={13} strokeWidth={1.5} />
              <span>New Entry</span>
            </button>
          </div>
        </div>

        {/* Active View Body */}
        {activeView?.type === 'kanban' && (
          <DndContext sensors={sensors} onDragEnd={handleKanbanDrop}>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-gutter-md items-start">
              {statusGroups.map((g) => (
                <KanbanColumn
                  key={g.value}
                  id={g.value}
                  title={g.value}
                  tone={g.tone}
                  rows={payload.rows.filter(
                    (r) =>
                      String(r.cells[groupCol?.id ?? 'status'] ?? statusGroups[0]?.value ?? 'Backlog').toLowerCase() ===
                      g.value.toLowerCase(),
                  )}
                  onOpenNote={(rp) => void openNoteTab(rp)}
                />
              ))}
            </div>
          </DndContext>
        )}

        {activeView?.type === 'table' && (
          <TableView
            payload={payload}
            visibleColumnIds={activeView.visibleColumns}
            runningCells={runningCells}
            onOpenNote={(rp) => void openNoteTab(rp)}
            onAutofill={handleAutofill}
            onUpdateCell={(noteRelPath, columnId, value) =>
              void updateDatabaseCell(payload.dbId, relPath, noteRelPath, columnId, value)
            }
          />
        )}

        {activeView?.type === 'gallery' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-gutter-md">
            {payload.rows.map((row) => (
              <button
                key={row.notePathKey}
                type="button"
                onClick={() => void openNoteTab(row.noteRelPath)}
                className="text-left kanban-lift rounded-md bg-surface border hairline shadow-ambient p-gutter-md flex flex-col gap-2"
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <StatusPill
                    label={String(row.cells[statusCol?.id ?? 'status'] ?? 'Backlog')}
                    tone={statusToneFor(String(row.cells[statusCol?.id ?? 'status'] ?? ''), statusCol?.options)}
                    showDot
                  />
                  <span className="font-mono text-mono-sm text-on-surface-variant tabular">
                    {row.linkCount} links
                  </span>
                </div>
                <h3 className="font-title text-title-md text-on-surface">{row.title}</h3>
                <p className="font-body text-body-md text-on-surface-variant line-clamp-3">
                  {typeof row.cells.ai_summary === 'string' && row.cells.ai_summary
                    ? row.cells.ai_summary
                    : row.excerpt}
                </p>
              </button>
            ))}
          </div>
        )}

        {activeView?.type === 'calendar' && (
          <CalendarView
            payload={payload}
            dateColumnId={dateColId}
            statusCol={statusCol}
            onOpenNote={(rp) => void openNoteTab(rp)}
          />
        )}
      </div>

      {/* New Entry Modal */}
      <Modal
        open={newEntryOpen}
        onClose={() => setNewEntryOpen(false)}
        maxWidthClass="max-w-[420px]"
        ariaLabel="Create Database Entry"
      >
        <div className="rounded-lg bg-surface border hairline shadow-modal p-gutter-lg space-y-gutter-md">
          <h2 className="font-title text-title-md text-on-surface">New Entry in {payload.name}</h2>
          <input
            type="text"
            autoFocus
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newTitle.trim()) {
                void createDatabaseEntry(payload.dbId, relPath, newTitle.trim());
                setNewTitle('');
                setNewEntryOpen(false);
              }
            }}
            placeholder="Entry title…"
            className="w-full h-9 px-3 rounded-sm bg-surface border hairline-strong font-body text-body-md text-on-surface focus:outline-none focus:border-primary"
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setNewEntryOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                if (!newTitle.trim()) return;
                void createDatabaseEntry(payload.dbId, relPath, newTitle.trim());
                setNewTitle('');
                setNewEntryOpen(false);
              }}
            >
              Create
            </Button>
          </div>
        </div>
      </Modal>

      {/* AI Auto-Organize Proposal Modal */}
      <AutoOrganizeDialog
        open={organizeModal.open}
        loading={organizeModal.loading}
        proposals={organizeModal.proposals}
        columns={payload.columns}
        onClose={closeAutoOrganize}
        onApply={(accepted) => void applyAutoOrganize(payload.dbId, relPath, accepted)}
      />
    </main>
  );
}
