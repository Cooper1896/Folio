import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronRight,
  Columns2,
  ExternalLink,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  GitFork,
  Pencil,
  Plus,
  Sparkle,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import {
  Virtualizer,
  elementScroll,
  observeElementOffset,
  observeElementRect,
} from '@tanstack/react-virtual';
import type { VaultTreeNode } from '@shared/types/vault';
import { useFolioStore } from '@renderer/store';
import { cn } from '@renderer/lib/cn';
import { FolioClientError, getApi } from '@renderer/lib/api';
import { IconButton } from '@renderer/components/primitives/IconButton';
import { TagChip } from '@renderer/components/primitives/Chips';

interface FlatRow {
  depth: number;
  node: VaultTreeNode;
  expanded: boolean;
}

interface VirtSlice {
  totalSize: number;
  items: Array<{ index: number; start: number }>;
}

function hasAnyConflict(nodes: VaultTreeNode[]): boolean {
  for (const n of nodes) {
    if (n.hasConflictSibling) return true;
    if (n.children && hasAnyConflict(n.children)) return true;
  }
  return false;
}

function filterTreeByPathKeys(nodes: VaultTreeNode[], allowed: Set<string>): VaultTreeNode[] {
  const out: VaultTreeNode[] = [];
  for (const n of nodes) {
    if (n.kind === 'folder') {
      const children = n.children ? filterTreeByPathKeys(n.children, allowed) : [];
      if (children.length > 0) {
        out.push({ ...n, children });
      }
    } else if (n.kind === 'note' && allowed.has(n.pathKey)) {
      out.push(n);
    }
  }
  return out;
}

function parentFolderOf(relPath: string): string {
  const idx = relPath.lastIndexOf('/');
  return idx >= 0 ? relPath.slice(0, idx) : '';
}

export function Sidebar() {
  const vault = useFolioStore((s) => s.vault);
  const vaultVersion = useFolioStore((s) => s.vaultVersion);
  const tree = useFolioStore((s) => s.tree);
  const expandedFolders = useFolioStore((s) => s.expandedFolders);
  const tags = useFolioStore((s) => s.tags);
  const activeTagFilter = useFolioStore((s) => s.activeTagFilter);
  const indexProgress = useFolioStore((s) => s.indexProgress);
  const docsByPath = useFolioStore((s) => s.docsByPath);
  const activeTab = useFolioStore((s) => s.tabs.find((t) => t.id === s.activeTabId));

  const toggleFolder = useFolioStore((s) => s.toggleFolder);
  const setActiveTagFilter = useFolioStore((s) => s.setActiveTagFilter);
  const openNoteTab = useFolioStore((s) => s.openNoteTab);
  const openViewTab = useFolioStore((s) => s.openViewTab);
  const createAndOpenNote = useFolioStore((s) => s.createAndOpenNote);
  const refreshTreeAndTags = useFolioStore((s) => s.refreshTreeAndTags);

  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; node: VaultTreeNode } | null>(null);
  const [taggedPathKeys, setTaggedPathKeys] = useState<Set<string> | null>(null);
  const [inlinePrompt, setInlinePrompt] = useState<{
    mode: 'rename' | 'new-folder';
    node: VaultTreeNode;
    value: string;
  } | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const [virtSlice, setVirtSlice] = useState<VirtSlice>({ totalSize: 0, items: [] });
  const virtRef = useRef<Virtualizer<HTMLDivElement, Element> | null>(null);

  // Load matching notes whenever activeTagFilter or vaultVersion changes
  useEffect(() => {
    if (!activeTagFilter) {
      setTaggedPathKeys(null);
      return;
    }
    let active = true;
    void getApi()
      .index.listNotes({ tag: activeTagFilter, limit: 500 })
      .then((res) => {
        if (!active) return;
        if (res.ok) {
          setTaggedPathKeys(new Set(res.data.map((n) => n.pathKey)));
        } else {
          setTaggedPathKeys(new Set());
        }
      });
    return () => {
      active = false;
    };
  }, [activeTagFilter, vaultVersion]);

  // Close context menu / inline prompt on Escape
  useEffect(() => {
    if (!ctxMenu && !inlinePrompt) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setCtxMenu(null);
        setInlinePrompt(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [ctxMenu, inlinePrompt]);

  const displayedTree = useMemo(() => {
    if (!activeTagFilter || !taggedPathKeys) return tree;
    return filterTreeByPathKeys(tree, taggedPathKeys);
  }, [tree, activeTagFilter, taggedPathKeys]);

  const flatRows = useMemo<FlatRow[]>(() => {
    const out: FlatRow[] = [];
    const walk = (nodes: VaultTreeNode[], depth: number) => {
      for (const node of nodes) {
        const isOpen = activeTagFilter ? true : expandedFolders[node.relPath] ?? true;
        out.push({ depth, node, expanded: isOpen });
        if (node.kind === 'folder' && isOpen && node.children) {
          walk(node.children, depth + 1);
        }
      }
    };
    walk(displayedTree, 0);
    return out;
  }, [displayedTree, expandedFolders, activeTagFilter]);

  const useVirt = flatRows.length > 80;

  useEffect(() => {
    if (!useVirt) {
      virtRef.current = null;
      return;
    }
    const syncState = (inst: Virtualizer<HTMLDivElement, Element>) => {
      setVirtSlice({
        totalSize: inst.getTotalSize(),
        items: inst.getVirtualItems().map((v) => ({ index: v.index, start: v.start })),
      });
    };
    const inst = new Virtualizer<HTMLDivElement, Element>({
      count: flatRows.length,
      getScrollElement: () => scrollRef.current,
      estimateSize: () => 30,
      overscan: 14,
      observeElementRect,
      observeElementOffset,
      scrollToFn: elementScroll,
      onChange: (instance) => syncState(instance),
    });
    virtRef.current = inst;
    const cleanup = inst._didMount();
    inst._willUpdate();
    syncState(inst);
    return () => {
      cleanup();
      virtRef.current = null;
    };
  }, [useVirt, flatRows.length]);

  const handleSubmitInlinePrompt = async () => {
    if (!inlinePrompt) return;
    const name = inlinePrompt.value.trim();
    const { mode, node } = inlinePrompt;
    if (!name) {
      setInlinePrompt(null);
      return;
    }
    setInlineError(null);

    try {
      if (mode === 'new-folder') {
        const baseFolder = node.kind === 'folder' ? node.relPath : parentFolderOf(node.relPath);
        const targetRel = baseFolder ? `${baseFolder}/${name}` : name;
        const res = await getApi().vault.createFolder({ relPath: targetRel });
        if (!res.ok) {
          setInlineError(res.error.message);
        } else {
          setInlinePrompt(null);
        }
        await refreshTreeAndTags();
      } else if (mode === 'rename') {
        const parent = parentFolderOf(node.relPath);
        let nextName = name;
        if (node.kind === 'note' && !/\.md$/i.test(nextName)) nextName = `${nextName}.md`;
        if (node.kind === 'database' && !/\.folio\.yaml$/i.test(nextName)) nextName = `${nextName}.folio.yaml`;
        const newRelPath = parent ? `${parent}/${nextName}` : nextName;
        if (newRelPath === node.relPath) {
          setInlinePrompt(null);
        } else {
          const res = await getApi().vault.renameEntry({
            oldRelPath: node.relPath,
            newRelPath,
            rewriteLinks: true,
          });
          if (!res.ok) {
            // Keep the prompt open and show a readable error instead of failing silently.
            setInlineError(res.error.message);
          } else {
            setInlinePrompt(null);
          }
          await refreshTreeAndTags();
        }
      }
    } catch (error) {
      const message =
        error instanceof FolioClientError
          ? error.error.message
          : 'The operation failed. Please try again.';
      setInlineError(message);
      await refreshTreeAndTags();
    }
  };

  const renderRow = (row: FlatRow) => {
    const { node, depth, expanded } = row;
    const isActive =
      (node.kind === 'note' && activeTab?.kind === 'note' && activeTab.targetPath === node.relPath) ||
      (node.kind === 'database' && activeTab?.kind === 'database' && activeTab.targetPath === node.relPath);

    return (
      <button
        key={node.pathKey}
        type="button"
        onClick={() => {
          if (node.kind === 'folder') toggleFolder(node.relPath);
          else if (node.kind === 'database') void openViewTab('database', { targetPath: node.relPath });
          else void openNoteTab(node.relPath);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setCtxMenu({
            x: Math.min(window.innerWidth - 208, e.clientX),
            y: Math.min(window.innerHeight - 280, e.clientY),
            node,
          });
        }}
        style={{ paddingLeft: `${8 + depth * 14}px` }}
        className={cn(
          'w-full h-[30px] pr-2 rounded-DEFAULT flex items-center gap-1.5 text-left state-transition focus-ring',
          isActive
            ? 'bg-sky-tint text-on-sky-tint'
            : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface',
        )}
      >
        {node.kind === 'folder' ? (
          <>
            {expanded ? (
              <ChevronDown size={13} strokeWidth={1.5} className="shrink-0 text-outline" />
            ) : (
              <ChevronRight size={13} strokeWidth={1.5} className="shrink-0 text-outline" />
            )}
            <Folder size={14} strokeWidth={1.5} className="shrink-0 text-outline" />
          </>
        ) : node.kind === 'database' ? (
          <Table2 size={14} strokeWidth={1.5} className={cn('shrink-0', isActive ? 'text-primary' : 'text-outline')} />
        ) : (
          <FileText size={14} strokeWidth={1.5} className={cn('shrink-0', isActive ? 'text-primary' : 'text-outline')} />
        )}
        <span className="font-label text-label-sm truncate flex-1">{node.name}</span>
        {node.isPinned && <span className="w-1.5 h-1.5 rounded-full bg-error shrink-0" />}
        {node.hasConflictSibling && (
          <span className="w-1.5 h-1.5 rounded-full bg-tertiary shrink-0" title="Sync conflict copy detected" />
        )}
      </button>
    );
  };

  const navItemClass = (active: boolean) =>
    cn(
      'flex items-center gap-2 px-2 py-1.5 rounded-DEFAULT font-label text-label-lg state-transition focus-ring w-full text-left',
      active
        ? 'bg-sky-tint text-on-sky-tint'
        : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface',
    );

  const hasConflict = useMemo(
    () =>
      hasAnyConflict(tree) ||
      Object.values(docsByPath).some((d) => d.saveState === 'conflict' || d.doc.conflictSiblingPath !== null),
    [tree, docsByPath],
  );
  const hasSaving = Object.values(docsByPath).some((d) => d.saveState === 'saving');

  const footerStatus =
    indexProgress.phase !== 'idle'
      ? {
          dot: 'bg-primary',
          textCls: 'text-primary',
          label:
            indexProgress.total > 0
              ? `Indexing ${indexProgress.completed}/${indexProgress.total}`
              : 'Indexing…',
        }
      : hasConflict
        ? { dot: 'bg-error', textCls: 'text-on-error-container', label: 'Conflict' }
        : hasSaving
          ? { dot: 'bg-tertiary', textCls: 'text-on-tertiary-container', label: 'Saving…' }
          : { dot: 'bg-secondary', textCls: 'text-on-secondary-container', label: 'Synced' };

  return (
    <aside
      aria-label="Vault navigation"
      className="w-[232px] h-full bg-surface-container border-r hairline p-gutter-md flex flex-col justify-between gap-gutter-md shrink-0 select-none overflow-hidden"
      onClick={() => setCtxMenu(null)}
    >
      <div className="flex flex-col gap-gutter-lg min-h-0 flex-1 overflow-hidden">
        {/* Brand / Vault Header */}
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2.5 h-2.5 rounded-full bg-primary shrink-0" />
            <span className="font-label text-label-lg text-on-surface truncate">
              {vault?.name ?? 'Folio Vault'}
            </span>
          </div>
          <IconButton
            size="sm"
            aria-label="New note"
            onClick={() => void createAndOpenNote()}
          >
            <Plus size={15} strokeWidth={1.5} />
          </IconButton>
        </div>

        {/* Workspace Views */}
        <nav aria-label="Workspace views" className="flex flex-col gap-0.5 shrink-0">
          <span className="px-2 pb-1 font-label text-label-sm text-on-surface-variant">Views</span>
          <button
            type="button"
            className={navItemClass(!activeTab || activeTab.kind === 'note' || activeTab.kind === 'split')}
            onClick={() => {
              const firstNote = useFolioStore.getState().tabs.find((t) => t.kind === 'note');
              if (firstNote) useFolioStore.getState().activateTab(firstNote.id);
              else void createAndOpenNote();
            }}
          >
            <FileText size={15} strokeWidth={1.5} className="shrink-0" />
            <span>Editor Workspace</span>
          </button>
          <button
            type="button"
            className={navItemClass(activeTab?.kind === 'daily')}
            onClick={() => void openViewTab('daily')}
          >
            <Calendar size={15} strokeWidth={1.5} className="shrink-0" />
            <span>Daily Notes</span>
          </button>
          <button
            type="button"
            className={navItemClass(activeTab?.kind === 'graph')}
            onClick={() => void openViewTab('graph')}
          >
            <GitFork size={15} strokeWidth={1.5} className="shrink-0" />
            <span>Knowledge Graph</span>
          </button>
          <button
            type="button"
            className={navItemClass(activeTab?.kind === 'database')}
            onClick={async () => {
              const res = await getApi().db.list();
              if (res.ok && res.data.length > 0) {
                const primary =
                  res.data.find((d) => d.name.includes('Roadmap')) ??
                  res.data.reduce((best, cur) => (cur.rowCount > best.rowCount ? cur : best), res.data[0]);
                void openViewTab('database', { targetPath: primary.relPath, title: primary.name });
              }
            }}
          >
            <Table2 size={15} strokeWidth={1.5} className="shrink-0" />
            <span>Database Hub</span>
          </button>
          <button
            type="button"
            className={navItemClass(activeTab?.kind === 'spotlight')}
            onClick={() => {
              const target =
                activeTab?.kind === 'note'
                  ? activeTab.targetPath
                  : useFolioStore.getState().tabs.find((t) => t.kind === 'note')?.targetPath;
              if (target) {
                void openViewTab('spotlight', { targetPath: target, title: 'AI Sentence Spotlight' });
              }
            }}
          >
            <Sparkle size={14} strokeWidth={1.5} className="shrink-0 text-primary" />
            <span>AI Spotlight</span>
          </button>
        </nav>

        {/* Scrollable Folders & Tags */}
        <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto thin-scrollbar pr-0.5 flex flex-col gap-gutter-md">
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center justify-between px-2 pb-1">
              <span className="font-label text-label-sm text-on-surface-variant">Folders</span>
              {activeTagFilter && (
                <button
                  type="button"
                  onClick={() => setActiveTagFilter(null)}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-sky-tint text-on-sky-tint font-mono text-[11px] hover:bg-primary-container state-transition"
                  title="Clear tag filter"
                >
                  <span>#{activeTagFilter}</span>
                  <X size={10} strokeWidth={1.5} />
                </button>
              )}
            </div>

            {activeTagFilter && flatRows.length === 0 ? (
              <div className="px-2 py-2 font-body text-body-md text-on-surface-variant">
                No notes match #{activeTagFilter}.
              </div>
            ) : useVirt ? (
              <div style={{ height: `${virtSlice.totalSize}px`, position: 'relative' }}>
                {virtSlice.items.map((vi) => {
                  const row = flatRows[vi.index];
                  if (!row) return null;
                  return (
                    <div
                      key={row.node.pathKey}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        transform: `translateY(${vi.start}px)`,
                      }}
                    >
                      {renderRow(row)}
                    </div>
                  );
                })}
              </div>
            ) : (
              flatRows.map(renderRow)
            )}
          </div>

          {tags.length > 0 && (
            <div className="flex flex-col gap-2 px-1 pt-2 border-t hairline">
              <span className="px-1 font-label text-label-sm text-on-surface-variant">Tags</span>
              <div className="flex flex-wrap gap-1">
                {tags.slice(0, 12).map((t) => (
                  <TagChip
                    key={t.tag}
                    tag={t.tag}
                    count={t.count}
                    active={activeTagFilter === t.tag}
                    onClick={() => setActiveTagFilter(t.tag)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Vault Footer */}
      <div className="pt-2 border-t hairline flex items-center justify-between px-1 shrink-0">
        <span className="font-mono text-mono-sm text-on-surface-variant tabular">
          {vault?.noteCount ?? 0} notes
        </span>
        <span className={cn('inline-flex items-center gap-1.5', footerStatus.textCls)}>
          <span className={cn('w-1.5 h-1.5 rounded-full', footerStatus.dot)} />
          <span className="font-label text-label-sm">{footerStatus.label}</span>
        </span>
      </div>

      {/* Tree Context Menu */}
      {ctxMenu && (
        <div
          data-folio-escape-layer="popup"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          className="fixed z-50 w-48 rounded-md glass-popover shadow-ambient p-1 animate-popover space-y-0.5"
          onClick={(e) => e.stopPropagation()}
        >
          {ctxMenu.node.kind === 'folder' && (
            <button
              type="button"
              className="w-full px-2 py-1.5 rounded-sm font-label text-label-sm text-on-surface hover:bg-surface-container flex items-center gap-2"
              onClick={() => {
                void createAndOpenNote(ctxMenu.node.relPath);
                setCtxMenu(null);
              }}
            >
              <FilePlus2 size={13} strokeWidth={1.5} />
              <span>New Note Inside</span>
            </button>
          )}
          <button
            type="button"
            className="w-full px-2 py-1.5 rounded-sm font-label text-label-sm text-on-surface hover:bg-surface-container flex items-center gap-2"
            onClick={() => {
              setInlinePrompt({ mode: 'new-folder', node: ctxMenu.node, value: '' });
              setCtxMenu(null);
            }}
          >
            <FolderPlus size={13} strokeWidth={1.5} />
            <span>New Folder</span>
          </button>
          {ctxMenu.node.kind !== 'folder' && (
            <button
              type="button"
              className="w-full px-2 py-1.5 rounded-sm font-label text-label-sm text-on-surface hover:bg-surface-container flex items-center gap-2"
              onClick={() => {
                if (ctxMenu.node.kind === 'database') {
                  void openViewTab('database', { targetPath: ctxMenu.node.relPath });
                } else {
                  void openNoteTab(ctxMenu.node.relPath, { inNewTab: true });
                }
                setCtxMenu(null);
              }}
            >
              <ExternalLink size={13} strokeWidth={1.5} />
              <span>Open in New Tab</span>
            </button>
          )}
          {ctxMenu.node.kind === 'note' && (
            <button
              type="button"
              className="w-full px-2 py-1.5 rounded-sm font-label text-label-sm text-on-surface hover:bg-surface-container flex items-center gap-2"
              onClick={() => {
                const activeNotePath =
                  activeTab?.kind === 'note' && activeTab.targetPath
                    ? activeTab.targetPath
                    : ctxMenu.node.relPath;
                void openViewTab('split', {
                  targetPath: activeNotePath,
                  secondaryPath: ctxMenu.node.relPath,
                  title: 'Split Focus Mode',
                });
                setCtxMenu(null);
              }}
            >
              <Columns2 size={13} strokeWidth={1.5} />
              <span>Open in Split Mode</span>
            </button>
          )}
          <button
            type="button"
            className="w-full px-2 py-1.5 rounded-sm font-label text-label-sm text-on-surface hover:bg-surface-container flex items-center gap-2"
            onClick={() => {
              setInlinePrompt({ mode: 'rename', node: ctxMenu.node, value: ctxMenu.node.name });
              setCtxMenu(null);
            }}
          >
            <Pencil size={13} strokeWidth={1.5} />
            <span>Rename</span>
          </button>
          <button
            type="button"
            className="w-full px-2 py-1.5 rounded-sm font-label text-label-sm text-on-surface hover:bg-surface-container flex items-center gap-2"
            onClick={() => {
              void getApi().app.revealInFileManager({ relPath: ctxMenu.node.relPath });
              setCtxMenu(null);
            }}
          >
            <FolderOpen size={13} strokeWidth={1.5} />
            <span>Reveal in File Manager</span>
          </button>
          <div className="my-0.5 border-t hairline" />
          <button
            type="button"
            className="w-full px-2 py-1.5 rounded-sm font-label text-label-sm text-on-error-container hover:bg-error-container flex items-center gap-2"
            onClick={async () => {
              const node = ctxMenu.node;
              setCtxMenu(null);
              await getApi().vault.trashEntry({ relPath: node.relPath });
              await refreshTreeAndTags();
            }}
          >
            <Trash2 size={13} strokeWidth={1.5} />
            <span>Move to Trash</span>
          </button>
        </div>
      )}

      {/* Inline Rename / New Folder Prompt */}
      {inlinePrompt && (
        <div
          data-folio-escape-layer="popup"
          className="fixed inset-0 z-50 flex items-center justify-center scrim"
          onClick={() => setInlinePrompt(null)}
        >
          <div
            className="w-80 rounded-md glass-popover shadow-modal p-gutter-md flex flex-col gap-3 animate-popover"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="font-title text-title-md text-on-surface">
              {inlinePrompt.mode === 'rename' ? `Rename ${inlinePrompt.node.name}` : 'New Folder'}
            </span>
            <input
              type="text"
              autoFocus
              value={inlinePrompt.value}
              onChange={(e) => setInlinePrompt({ ...inlinePrompt, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSubmitInlinePrompt();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setInlinePrompt(null);
                }
              }}
              placeholder={inlinePrompt.mode === 'rename' ? 'New name…' : 'Folder name…'}
              className="h-8 px-2.5 rounded-sm bg-surface border border-primary font-body text-body-md text-on-surface outline-none"
            />
            {inlineError && (
              <span role="alert" className="font-body text-label-sm text-on-error-container">
                {inlineError}
              </span>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setInlinePrompt(null)}
                className="px-2.5 py-1 rounded-sm font-label text-label-sm text-on-surface-variant hover:bg-surface-container"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleSubmitInlinePrompt()}
                className="px-3 py-1 rounded-sm bg-primary text-on-primary font-label text-label-sm"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
