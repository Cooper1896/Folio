import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Calendar,
  CornerDownLeft,
  Database,
  Eye,
  FileText,
  FolderOpen,
  GitFork,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Search,
  Settings,
  Sparkle,
  Table2,
} from 'lucide-react';
import type { SearchHit } from '@shared/types/index';
import { useFolioStore } from '@renderer/store';
import { getApi } from '@renderer/lib/api';
import { cn } from '@renderer/lib/cn';
import { modLabel } from '@renderer/lib/platform';
import { isImeKeyEvent } from '@renderer/lib/shortcuts';
import { Modal } from '@renderer/components/primitives/Modal';
import { TagChip, WikiChip } from '@renderer/components/primitives/Chips';

interface PaletteCommand {
  id: string;
  label: string;
  shortcut: string;
  icon: React.ReactNode;
  run: () => void;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function renderHighlightedSnippet(snippetHtml: string): React.ReactNode {
  if (!snippetHtml) return null;
  const parts = snippetHtml.split(/(<mark>[\s\S]*?<\/mark>)/gi);
  return parts.map((part, idx) => {
    if (/^<mark>[\s\S]*<\/mark>$/i.test(part)) {
      const inner = part.slice(6, -7);
      return (
        <mark key={idx} className="bg-sky-tint text-on-sky-tint rounded-sm px-0.5 font-medium">
          {decodeHtmlEntities(inner)}
        </mark>
      );
    }
    return <Fragment key={idx}>{decodeHtmlEntities(part)}</Fragment>;
  });
}

function renderInstantAnswerText(
  text: string,
  onOpenWiki: (rawTarget: string) => void,
): React.ReactNode {
  const parts = text.split(/(\[\[[^\]]+\]\])/g);
  return parts.map((part, idx) => {
    if (part.startsWith('[[') && part.endsWith(']]')) {
      const inner = part.slice(2, -2);
      const [rawTarget, alias] = inner.split('|');
      const targetStem = rawTarget.split('#')[0].trim();
      const label = (alias ?? targetStem).trim();
      return (
        <WikiChip
          key={idx}
          label={label}
          className="text-[11px] mx-0.5"
          onClick={() => onOpenWiki(rawTarget.trim())}
        />
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function HitRow({
  hit,
  selected,
  onHover,
  onClick,
}: {
  hit: SearchHit;
  selected: boolean;
  onHover: () => void;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onMouseEnter={onHover}
      onClick={onClick}
      className={cn(
        'w-full px-2 py-1.5 rounded-DEFAULT flex items-center justify-between gap-2 text-left state-transition',
        selected ? 'bg-sky-tint text-on-sky-tint' : 'text-on-surface hover:bg-surface-container',
      )}
    >
      <span className="flex items-start gap-2 min-w-0 flex-1">
        {hit.kind === 'database' ? (
          <Table2 size={14} strokeWidth={1.5} className="shrink-0 mt-0.5" />
        ) : (
          <FileText size={14} strokeWidth={1.5} className="shrink-0 mt-0.5" />
        )}
        <span className="flex flex-col min-w-0 flex-1">
          <span className="font-label text-label-lg truncate">{hit.title}</span>
          {hit.snippetHtml && (
            <span className="font-body text-label-sm text-on-surface-variant truncate">
              {renderHighlightedSnippet(hit.snippetHtml)}
            </span>
          )}
        </span>
      </span>
      {selected && <CornerDownLeft size={13} strokeWidth={1.5} className="shrink-0" />}
    </button>
  );
}

function VirtualizedHitsList({
  hits,
  selectedIndex,
  scrollRef,
  onHover,
  onSelect,
}: {
  hits: SearchHit[];
  selectedIndex: number;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onHover: (idx: number) => void;
  onSelect: (hit: SearchHit) => void;
}) {
  'use no memo';
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: hits.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 48,
    overscan: 10,
  });

  useEffect(() => {
    if (selectedIndex >= 0 && selectedIndex < hits.length) {
      virtualizer.scrollToIndex(selectedIndex, { align: 'auto' });
    }
  }, [selectedIndex, hits.length, virtualizer]);

  return (
    <div style={{ height: `${virtualizer.getTotalSize()}px`, position: 'relative', width: '100%' }}>
      {virtualizer.getVirtualItems().map((vi) => {
        const hit = hits[vi.index];
        if (!hit) return null;
        return (
          <div
            key={hit.pathKey}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: `${vi.size}px`,
              transform: `translateY(${vi.start}px)`,
            }}
          >
            <HitRow
              hit={hit}
              selected={vi.index === selectedIndex}
              onHover={() => onHover(vi.index)}
              onClick={() => onSelect(hit)}
            />
          </div>
        );
      })}
    </div>
  );
}

export function CommandPalette() {
  const palette = useFolioStore((s) => s.palette);
  const aiStatus = useFolioStore((s) => s.aiStatus);
  const stream = useFolioStore((s) =>
    s.palette.instantStreamId ? s.streamsById[s.palette.instantStreamId] : undefined,
  );
  const closePalette = useFolioStore((s) => s.closePalette);
  const setPaletteFilter = useFolioStore((s) => s.setPaletteFilter);
  const setPaletteQuery = useFolioStore((s) => s.setPaletteQuery);
  const setPaletteSelectedIndex = useFolioStore((s) => s.setPaletteSelectedIndex);
  const runAskVaultInstant = useFolioStore((s) => s.runAskVaultInstant);
  const openNoteTab = useFolioStore((s) => s.openNoteTab);
  const openViewTab = useFolioStore((s) => s.openViewTab);
  const openSettings = useFolioStore((s) => s.openSettings);
  const createAndOpenNote = useFolioStore((s) => s.createAndOpenNote);
  const toggleLeftSidebar = useFolioStore((s) => s.toggleLeftSidebar);
  const toggleRightInspector = useFolioStore((s) => s.toggleRightInspector);
  const focusMode = useFolioStore((s) => s.focusMode);
  const setFocusMode = useFolioStore((s) => s.setFocusMode);
  const pickAndOpenVault = useFolioStore((s) => s.pickAndOpenVault);
  const tabs = useFolioStore((s) => s.tabs);
  const activeTabId = useFolioStore((s) => s.activeTabId);

  const inputRef = useRef<HTMLInputElement>(null);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const [lastCompEnd, setLastCompEnd] = useState(0);
  const [userNavigated, setUserNavigated] = useState(false);
  const [firstDb, setFirstDb] = useState<{ relPath: string; name: string } | null>(null);
  const askTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (palette.isOpen) {
      setUserNavigated(false);
      requestAnimationFrame(() => inputRef.current?.focus());
      void getApi()
        .db.list()
        .then((res) => {
          if (res.ok && res.data[0]) {
            setFirstDb({ relPath: res.data[0].relPath, name: res.data[0].name });
          } else {
            setFirstDb(null);
          }
        });
    } else if (askTimerRef.current) {
      window.clearTimeout(askTimerRef.current);
      askTimerRef.current = null;
    }
  }, [palette.isOpen]);

  useEffect(() => {
    return () => {
      if (askTimerRef.current) {
        window.clearTimeout(askTimerRef.current);
        askTimerRef.current = null;
      }
    };
  }, []);

  const commands = useMemo<PaletteCommand[]>(() => {
    const mod = modLabel();
    const activeNotePath =
      tabs.find((t) => t.id === activeTabId && t.kind === 'note')?.targetPath ??
      tabs.find((t) => t.kind === 'note')?.targetPath;
    return [
      {
        id: 'spotlight',
        label: 'Open AI Sentence Spotlight',
        shortcut: `${mod}J`,
        icon: <Sparkle size={14} strokeWidth={1.5} className="text-primary" />,
        run: () => {
          closePalette();
          if (activeNotePath) void openViewTab('spotlight', { targetPath: activeNotePath });
        },
      },
      {
        id: 'daily',
        label: 'Open Daily Notes & AI Briefing',
        shortcut: `${mod}D`,
        icon: <Calendar size={14} strokeWidth={1.5} />,
        run: () => {
          closePalette();
          void openViewTab('daily');
        },
      },
      {
        id: 'graph',
        label: 'Open Global Knowledge Graph',
        shortcut: `${mod}G`,
        icon: <GitFork size={14} strokeWidth={1.5} />,
        run: () => {
          closePalette();
          void openViewTab('graph');
        },
      },
      {
        id: 'database',
        label: firstDb ? `Database Hub (${firstDb.name})` : 'Database Hub',
        shortcut: '',
        icon: <Database size={14} strokeWidth={1.5} />,
        run: () => {
          if (firstDb) {
            closePalette();
            void openViewTab('database', { targetPath: firstDb.relPath, title: firstDb.name });
          } else {
            setPaletteFilter('databases');
          }
        },
      },
      {
        id: 'new',
        label: 'Create New Note',
        shortcut: `${mod}N`,
        icon: <FileText size={14} strokeWidth={1.5} />,
        run: () => {
          closePalette();
          void createAndOpenNote();
        },
      },
      {
        id: 'sidebar',
        label: 'Toggle Sidebar',
        shortcut: `${mod}\\`,
        icon: <PanelLeft size={14} strokeWidth={1.5} />,
        run: () => {
          closePalette();
          toggleLeftSidebar();
        },
      },
      {
        id: 'inspector',
        label: 'Toggle Inspector',
        shortcut: `${mod}⇧\\`,
        icon: <PanelRight size={14} strokeWidth={1.5} />,
        run: () => {
          closePalette();
          toggleRightInspector();
        },
      },
      {
        id: 'focus',
        label: 'Toggle Focus Mode',
        shortcut: `${mod}⇧F`,
        icon: <Eye size={14} strokeWidth={1.5} />,
        run: () => {
          closePalette();
          setFocusMode(!focusMode);
        },
      },
      {
        id: 'switch-vault',
        label: 'Switch Vault',
        shortcut: '',
        icon: <FolderOpen size={14} strokeWidth={1.5} />,
        run: () => {
          closePalette();
          void pickAndOpenVault(false);
        },
      },
      {
        id: 'rebuild-index',
        label: 'Rebuild Index',
        shortcut: '',
        icon: <RefreshCw size={14} strokeWidth={1.5} />,
        run: () => {
          closePalette();
          void getApi().index.rebuild({ reEmbed: false });
        },
      },
      {
        id: 'settings',
        label: 'Open Preferences & AI Engine',
        shortcut: `${mod},`,
        icon: <Settings size={14} strokeWidth={1.5} />,
        run: () => {
          closePalette();
          openSettings('ai-engine');
        },
      },
    ];
  }, [
    tabs,
    activeTabId,
    firstDb,
    focusMode,
    closePalette,
    openViewTab,
    setPaletteFilter,
    createAndOpenNote,
    toggleLeftSidebar,
    toggleRightInspector,
    setFocusMode,
    pickAndOpenVault,
    openSettings,
  ]);

  const filteredCommands = useMemo(() => {
    const q = palette.query.trim().toLowerCase();
    return q ? commands.filter((c) => c.label.toLowerCase().includes(q)) : commands;
  }, [commands, palette.query]);

  const handleQueryChange = (val: string) => {
    setUserNavigated(false);
    void setPaletteQuery(val);
    if (askTimerRef.current) {
      window.clearTimeout(askTimerRef.current);
      askTimerRef.current = null;
    }
    if (palette.filter === 'ask_ai' && aiStatus.chatConfigured && val.trim().length >= 5) {
      askTimerRef.current = window.setTimeout(() => {
        askTimerRef.current = null;
        void runAskVaultInstant(val);
      }, 420);
    }
  };

  const openHit = (hit: SearchHit) => {
    closePalette();
    if (hit.kind === 'database') {
      void openViewTab('database', { targetPath: hit.relPath, title: hit.title });
    } else {
      void openNoteTab(hit.relPath);
    }
  };

  const handleOpenWikiTarget = async (rawTarget: string) => {
    const allSources = stream?.citations ?? palette.instantSources;
    const stemLower = rawTarget.split('#')[0].trim().toLowerCase();
    const matched = allSources.find(
      (c) =>
        c.noteTitle.toLowerCase() === stemLower ||
        c.noteRelPath.toLowerCase().endsWith(`/${stemLower}.md`) ||
        c.noteRelPath.toLowerCase() === `${stemLower}.md`,
    );
    if (matched) {
      closePalette();
      void openNoteTab(matched.noteRelPath);
      return;
    }
    const res = await getApi().index.resolveWikiLink({ fromRelPath: '', rawTarget });
    if (res.ok && res.data.resolvedRelPath) {
      closePalette();
      void openNoteTab(res.data.resolvedRelPath);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (isImeKeyEvent(e, lastCompEnd)) return;
    const total = palette.filter === 'commands' ? filteredCommands.length : palette.searchHits.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (total > 0) {
        setUserNavigated(true);
        setPaletteSelectedIndex((palette.selectedIndex + 1) % total);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (total > 0) {
        setUserNavigated(true);
        setPaletteSelectedIndex((palette.selectedIndex - 1 + total) % total);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (palette.filter === 'commands') {
        filteredCommands[palette.selectedIndex]?.run();
        return;
      }
      if (
        palette.filter === 'ask_ai' &&
        aiStatus.chatConfigured &&
        palette.query.trim().length > 0 &&
        !userNavigated
      ) {
        if (askTimerRef.current) {
          window.clearTimeout(askTimerRef.current);
          askTimerRef.current = null;
        }
        void runAskVaultInstant(palette.query);
        return;
      }
      const hit = palette.searchHits[palette.selectedIndex];
      if (hit) {
        openHit(hit);
      } else if (palette.filter === 'ask_ai' && aiStatus.chatConfigured && palette.query.trim()) {
        if (askTimerRef.current) {
          window.clearTimeout(askTimerRef.current);
          askTimerRef.current = null;
        }
        void runAskVaultInstant(palette.query);
      }
    }
  };

  const filterChips: Array<{ id: typeof palette.filter; label: string; icon?: React.ReactNode }> = [
    { id: 'ask_ai', label: 'Ask AI', icon: <Sparkle size={12} strokeWidth={1.5} className="text-primary" /> },
    { id: 'notes', label: 'Notes' },
    { id: 'commands', label: 'Commands' },
    { id: 'databases', label: 'Databases' },
  ];

  const previewTags = Array.isArray(palette.previewNote?.frontmatter.tags)
    ? palette.previewNote.frontmatter.tags.map(String)
    : [];

  const isVirtualized = palette.filter !== 'commands' && palette.searchHits.length > 50;

  return (
    <Modal
      open={palette.isOpen}
      onClose={closePalette}
      alignTop
      maxWidthClass="max-w-[620px]"
      ariaLabel="Unified Search and Ask Vault AI"
    >
      <div className="w-full rounded-lg glass-popover shadow-palette overflow-hidden flex flex-col">
        {/* Input Row */}
        <div className="px-gutter-md py-gutter-md border-b hairline flex items-center gap-gutter-sm">
          <Search size={16} strokeWidth={1.5} className="text-primary shrink-0" />
          <input
            ref={inputRef}
            type="search"
            value={palette.query}
            onChange={(e) => handleQueryChange(e.target.value)}
            onCompositionEnd={() => setLastCompEnd(performance.now())}
            onKeyDown={handleKeyDown}
            placeholder="Search notes, ask Vault AI, or run commands..."
            className="w-full border-0 bg-transparent p-0 font-body text-body-lg text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-0"
          />
          <button
            type="button"
            onClick={closePalette}
            className="px-2 py-0.5 rounded-sm bg-surface-container text-on-surface-variant font-mono text-mono-sm hover:text-on-surface"
          >
            ESC
          </button>
        </div>

        {/* Filter Chips */}
        <div className="px-gutter-md py-2 border-b hairline flex items-center gap-1.5 bg-surface-container-low/60">
          {filterChips.map((chip) => {
            const active = palette.filter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => {
                  setUserNavigated(false);
                  setPaletteFilter(chip.id);
                }}
                className={cn(
                  'inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-label text-label-sm state-transition',
                  active
                    ? 'bg-sky-tint text-on-sky-tint'
                    : 'bg-surface border hairline text-on-surface-variant hover:text-on-surface',
                )}
              >
                {chip.icon}
                <span>{chip.label}</span>
              </button>
            );
          })}
        </div>

        {/* Instant AI Answer Card (when Ask AI chip active & query entered) */}
        {palette.filter === 'ask_ai' && (palette.query.trim().length > 0 || stream?.text) && (
          <div className="p-2 border-b hairline bg-surface-container-low/40">
            <div className={cn('ai-border-card rounded-md p-3 flex flex-col gap-1.5', stream?.active && 'ai-shimmer-active')}>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-label text-label-sm text-primary">
                  <Sparkle size={13} strokeWidth={1.5} />
                  <span>Instant AI Answer</span>
                </span>
                <span className="font-mono text-mono-sm text-on-surface-variant">
                  {(stream?.citations.length ?? palette.instantSources.length) || 0} vault sources
                </span>
              </div>
              {!aiStatus.chatConfigured ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="font-body text-body-md text-on-surface-variant">
                    Connect local Ollama or an API key to answer vault questions.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      closePalette();
                      openSettings('ai-engine');
                    }}
                    className="px-2.5 py-1 rounded-sm bg-primary text-on-primary font-label text-label-sm shrink-0"
                  >
                    Configure
                  </button>
                </div>
              ) : (
                <>
                  <p className="font-body text-body-md text-on-surface leading-relaxed">
                    {stream?.text
                      ? renderInstantAnswerText(stream.text, (t) => void handleOpenWikiTarget(t))
                      : stream?.active
                        ? 'Searching vault context…'
                        : 'Press Enter to ask Vault AI.'}
                    {stream?.active && <span className="stream-caret" />}
                  </p>
                  {(stream?.citations ?? palette.instantSources).length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {(stream?.citations ?? palette.instantSources).slice(0, 4).map((c) => (
                        <WikiChip
                          key={c.noteRelPath}
                          label={c.noteTitle}
                          className="text-[11px]"
                          onClick={() => {
                            closePalette();
                            void openNoteTab(c.noteRelPath);
                          }}
                        />
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* Categorized Results + Right Live Preview Pane (1.2fr / 1fr) */}
        <div className="grid grid-cols-1 md:grid-cols-[1.2fr_1fr] min-h-[240px] max-h-[380px]">
          <div
            ref={listScrollRef}
            className="p-2 border-r hairline overflow-y-auto thin-scrollbar flex flex-col gap-1"
          >
            {palette.filter !== 'commands' && (
              <>
                <span className="px-2 font-mono text-mono-sm text-on-surface-variant">
                  {palette.filter === 'databases' ? 'Databases' : 'Notes'}
                </span>
                {isVirtualized ? (
                  <VirtualizedHitsList
                    hits={palette.searchHits}
                    selectedIndex={palette.selectedIndex}
                    scrollRef={listScrollRef}
                    onHover={(idx) => {
                      setUserNavigated(true);
                      setPaletteSelectedIndex(idx);
                    }}
                    onSelect={openHit}
                  />
                ) : (
                  palette.searchHits.map((hit, idx) => (
                    <HitRow
                      key={hit.pathKey}
                      hit={hit}
                      selected={idx === palette.selectedIndex}
                      onHover={() => {
                        setUserNavigated(true);
                        setPaletteSelectedIndex(idx);
                      }}
                      onClick={() => openHit(hit)}
                    />
                  ))
                )}
                {palette.searchHits.length === 0 && (
                  <div className="px-2 py-4 font-body text-body-md text-on-surface-variant">
                    No matching notes found.
                  </div>
                )}
              </>
            )}

            {(palette.filter === 'commands' || (palette.filter === 'ask_ai' && filteredCommands.length > 0)) && (
              <div className={cn('flex flex-col gap-0.5', palette.filter === 'ask_ai' && 'pt-2 border-t hairline mt-1')}>
                <span className="px-2 font-mono text-mono-sm text-on-surface-variant">Commands</span>
                {(palette.filter === 'commands' ? filteredCommands : filteredCommands.slice(0, 3)).map((cmd, idx) => {
                  const selected = palette.filter === 'commands' && idx === palette.selectedIndex;
                  return (
                    <button
                      key={cmd.id}
                      type="button"
                      onMouseEnter={() => {
                        if (palette.filter === 'commands') {
                          setUserNavigated(true);
                          setPaletteSelectedIndex(idx);
                        }
                      }}
                      onClick={cmd.run}
                      className={cn(
                        'w-full px-2 py-2 rounded-DEFAULT flex items-center justify-between gap-2 text-left state-transition',
                        selected
                          ? 'bg-sky-tint text-on-sky-tint'
                          : 'text-on-surface hover:bg-surface-container',
                      )}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        {cmd.icon}
                        <span className="font-label text-label-lg truncate">{cmd.label}</span>
                      </span>
                      {cmd.shortcut && (
                        <kbd className="font-mono text-mono-sm text-on-surface-variant shrink-0">
                          {cmd.shortcut}
                        </kbd>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Live Note Preview */}
          <aside
            aria-label="Live note preview"
            className="p-gutter-md bg-surface-container-low/70 flex flex-col gap-2 overflow-y-auto thin-scrollbar"
          >
            {palette.previewNote ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="font-mono text-mono-sm text-primary">Preview</span>
                  <span className="font-mono text-mono-sm text-on-surface-variant truncate max-w-[140px]">
                    {palette.previewNote.relPath.includes('/')
                      ? palette.previewNote.relPath.slice(0, palette.previewNote.relPath.lastIndexOf('/'))
                      : 'Root'}
                  </span>
                </div>
                <h2 className="font-display text-headline-lg text-on-surface leading-snug">
                  {palette.previewNote.title}
                </h2>
                <p className="font-body text-body-md text-on-surface-variant line-clamp-6">
                  {palette.previewNote.bodyMarkdown
                    .replace(/^#+\s*/gm, '')
                    .replace(/!\[\[[^\]]+\]\]/g, '')
                    .replace(/`([^`]+)`/g, '$1')
                    .trim()}
                </p>
                <div className="mt-auto pt-2 border-t hairline flex flex-wrap gap-1">
                  {previewTags.slice(0, 3).map((tg) => (
                    <TagChip key={tg} tag={tg} />
                  ))}
                  <span className="px-2 py-0.5 rounded-full bg-surface-container font-mono text-mono-sm text-on-surface-variant tabular">
                    {palette.previewNote.wordCount} words
                  </span>
                </div>
              </>
            ) : (
              <div className="h-full flex items-center justify-center font-mono text-mono-sm text-on-surface-variant">
                Select a note to preview
              </div>
            )}
          </aside>
        </div>
      </div>
    </Modal>
  );
}
