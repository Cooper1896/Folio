import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  FileText,
  GitFork,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  Settings,
  Sparkle,
  Table2,
  X,
  Calendar,
} from 'lucide-react';
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, horizontalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useFolioStore, type WorkspaceTab } from '@renderer/store';
import { cn } from '@renderer/lib/cn';
import { isMac, isWin, modLabel } from '@renderer/lib/platform';
import { IconButton } from '@renderer/components/primitives/IconButton';

function TabIcon({ kind, active }: { kind: WorkspaceTab['kind']; active: boolean }) {
  const cls = cn('shrink-0', active ? 'text-primary' : 'text-on-surface-variant');
  switch (kind) {
    case 'graph':
      return <GitFork size={14} strokeWidth={1.5} className={cls} />;
    case 'database':
      return <Table2 size={14} strokeWidth={1.5} className={cls} />;
    case 'daily':
      return <Calendar size={14} strokeWidth={1.5} className={cls} />;
    case 'spotlight':
      return <Sparkle size={14} strokeWidth={1.5} className={cls} />;
    case 'split':
      return <Columns2 size={14} strokeWidth={1.5} className={cls} />;
    default:
      return <FileText size={14} strokeWidth={1.5} className={cls} />;
  }
}

function SortableTab({ tab, active }: { tab: WorkspaceTab; active: boolean }) {
  const activateTab = useFolioStore((s) => s.activateTab);
  const closeTab = useFolioStore((s) => s.closeTab);
  const isDirty = useFolioStore((s) => (tab.targetPath ? s.docsByPath[tab.targetPath]?.isDirty ?? false : false));

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: tab.id,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      role="tab"
      aria-selected={active}
      onClick={() => activateTab(tab.id)}
      onAuxClick={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          void closeTab(tab.id);
        }
      }}
      className={cn(
        'group app-no-drag h-[32px] max-w-[220px] px-3 rounded-DEFAULT flex items-center gap-2 cursor-pointer select-none state-transition focus-ring shrink-0',
        active
          ? 'bg-surface border hairline shadow-ambient text-on-surface'
          : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface',
        isDragging && 'border-dashed border-primary bg-sky-tint text-on-sky-tint -translate-y-0.5 shadow-ambient z-20',
      )}
    >
      <TabIcon kind={tab.kind} active={active} />
      <span className="font-label text-label-sm truncate">{tab.title}</span>
      {isDirty && (
        <span className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" title="Unsaved changes" />
      )}
      <button
        type="button"
        aria-label={`Close ${tab.title}`}
        onClick={(e) => {
          e.stopPropagation();
          void closeTab(tab.id);
        }}
        className={cn(
          'w-4 h-4 rounded-sm flex items-center justify-center text-outline hover:text-on-surface hover:bg-surface-container-high state-transition shrink-0',
          active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
        )}
      >
        <X size={12} strokeWidth={1.5} />
      </button>
    </div>
  );
}

export function TabBar() {
  const tabs = useFolioStore((s) => s.tabs);
  const activeTabId = useFolioStore((s) => s.activeTabId);
  const leftOpen = useFolioStore((s) => s.leftSidebarOpen);
  const rightOpen = useFolioStore((s) => s.rightInspectorOpen);
  const navBackLen = useFolioStore((s) => s.navBackStack.length);
  const navFwdLen = useFolioStore((s) => s.navForwardStack.length);

  const toggleLeft = useFolioStore((s) => s.toggleLeftSidebar);
  const toggleRight = useFolioStore((s) => s.toggleRightInspector);
  const navigateHistory = useFolioStore((s) => s.navigateHistory);
  const reorderTabs = useFolioStore((s) => s.reorderTabs);
  const createAndOpenNote = useFolioStore((s) => s.createAndOpenNote);
  const openPalette = useFolioStore((s) => s.openPalette);
  const openSettings = useFolioStore((s) => s.openSettings);
  const openViewTab = useFolioStore((s) => s.openViewTab);

  const activeTab = tabs.find((t) => t.id === activeTabId);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const handleDragEnd = (e: DragEndEvent) => {
    if (e.over && e.active.id !== e.over.id) {
      reorderTabs(String(e.active.id), String(e.over.id));
    }
  };

  return (
    <header
      className={cn(
        'app-drag h-[44px] bg-surface-container border-b hairline flex items-center justify-between gap-2 shrink-0 select-none',
        isMac ? 'pl-[76px] pr-2' : 'pl-2',
        isWin ? 'pr-[142px]' : 'pr-2',
      )}
    >
      <div className="flex items-center gap-1 min-w-0 flex-1">
        <div className="app-no-drag flex items-center gap-0.5 shrink-0">
          <IconButton aria-label="Toggle sidebar" active={leftOpen} onClick={toggleLeft}>
            <PanelLeft size={16} strokeWidth={1.5} />
          </IconButton>
          <IconButton
            aria-label="Back"
            disabled={navBackLen === 0}
            onClick={() => navigateHistory('back')}
          >
            <ChevronLeft size={16} strokeWidth={1.5} />
          </IconButton>
          <IconButton
            aria-label="Forward"
            disabled={navFwdLen === 0}
            onClick={() => navigateHistory('forward')}
          >
            <ChevronRight size={16} strokeWidth={1.5} />
          </IconButton>
        </div>

        <nav
          aria-label="Open tabs"
          className="flex items-center gap-1 ml-1 overflow-x-auto thin-scrollbar min-w-0"
        >
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={tabs.map((t) => t.id)} strategy={horizontalListSortingStrategy}>
              {tabs.map((t) => (
                <SortableTab key={t.id} tab={t} active={t.id === activeTabId} />
              ))}
            </SortableContext>
          </DndContext>
          <IconButton
            className="app-no-drag"
            aria-label="New tab"
            onClick={() => void createAndOpenNote()}
          >
            <Plus size={16} strokeWidth={1.5} />
          </IconButton>
        </nav>
      </div>

      <div className="app-no-drag flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => openPalette('ask_ai')}
          className="h-[28px] px-2.5 rounded-sm bg-surface/80 border hairline flex items-center gap-2 text-on-surface-variant hover:text-on-surface hover:border-hairline-strong state-transition focus-ring"
        >
          <Search size={14} strokeWidth={1.5} />
          <span className="font-label text-label-sm hidden sm:inline">Ask or Search</span>
          <kbd className="font-mono text-mono-sm text-on-surface-variant">{modLabel()}K</kbd>
        </button>

        <IconButton
          tone="primary"
          aria-label="AI Sentence Spotlight"
          title="AI Sentence Spotlight"
          onClick={() => {
            const target = activeTab?.targetPath;
            if (target && activeTab?.kind === 'note') {
              void openViewTab('spotlight', { targetPath: target, title: 'AI Sentence Spotlight' });
            } else {
              void openViewTab('spotlight', {
                targetPath: tabs.find((t) => t.kind === 'note')?.targetPath,
                title: 'AI Sentence Spotlight',
              });
            }
          }}
        >
          <Sparkle size={14} strokeWidth={1.5} />
        </IconButton>

        <IconButton aria-label="Toggle inspector" active={rightOpen} onClick={() => toggleRight()}>
          <PanelRight size={16} strokeWidth={1.5} />
        </IconButton>

        <IconButton aria-label="Preferences" onClick={() => openSettings('ai-engine')}>
          <Settings size={16} strokeWidth={1.5} />
        </IconButton>
      </div>
    </header>
  );
}
