import { useMemo } from 'react';
import { ChevronLeft, FileText, Minimize2, PanelLeft, Search, Sparkle } from 'lucide-react';
import { ErrorBoundary } from 'react-error-boundary';
import { MOUNTED_EDITOR_LRU_CAP } from '@shared/constants';
import { todayIso } from '@shared/dates';
import { useFolioStore } from '@renderer/store';
import { TabBar } from './TabBar';
import { StatusBar } from './StatusBar';
import { Sidebar } from '@renderer/components/sidebar/Sidebar';
import { Inspector } from '@renderer/components/inspector/Inspector';
import { NoteEditor } from '@renderer/components/editor/NoteEditor';
import { SplitFocusView } from '@renderer/components/split/SplitFocusView';
import { SpotlightView } from '@renderer/components/spotlight/SpotlightView';
import { DailyView } from '@renderer/components/daily/DailyView';
import { DatabaseHub } from '@renderer/components/database/DatabaseHub';
import { GraphView } from '@renderer/components/graph/GraphView';
import { CommandPalette } from '@renderer/components/palette/CommandPalette';
import { SettingsModal } from '@renderer/components/settings/SettingsModal';
import { EmptyState } from '@renderer/components/primitives/Surfaces';
import { Button } from '@renderer/components/primitives/Button';
import { isMac, isWin, modLabel } from '@renderer/lib/platform';
import { cn } from '@renderer/lib/cn';

function ViewFallback({ error, resetErrorBoundary }: { error: unknown; resetErrorBoundary: () => void }) {
  return (
    <div className="flex-1 flex items-center justify-center p-8 bg-surface">
      <EmptyState
        icon={<FileText size={16} strokeWidth={1.5} />}
        title="View failed to render"
        description={error instanceof Error ? error.message : String(error)}
        actions={<Button onClick={resetErrorBoundary}>Retry</Button>}
      />
    </div>
  );
}

export function AppShell() {
  const tabs = useFolioStore((s) => s.tabs);
  const activeTabId = useFolioStore((s) => s.activeTabId);
  const mountedEditorLru = useFolioStore((s) => s.mountedEditorLru);
  const aiInspectorTabId = useFolioStore((s) => s.aiInspectorTabId);
  const leftOpen = useFolioStore((s) => s.leftSidebarOpen);
  const rightOpen = useFolioStore((s) => s.rightInspectorOpen);
  const focusMode = useFolioStore((s) => s.focusMode);
  const splitSyncScroll = useFolioStore((s) => s.splitSyncScroll);
  const toggleSplitSyncScroll = useFolioStore((s) => s.toggleSplitSyncScroll);
  const toggleLeftSidebar = useFolioStore((s) => s.toggleLeftSidebar);
  const setFocusMode = useFolioStore((s) => s.setFocusMode);
  const createAndOpenNote = useFolioStore((s) => s.createAndOpenNote);
  const activateTab = useFolioStore((s) => s.activateTab);
  const openPalette = useFolioStore((s) => s.openPalette);
  const openViewTab = useFolioStore((s) => s.openViewTab);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;
  const showSidebar = leftOpen && !focusMode;
  // §1.3 #12: the inspector normally only appears on note tabs. The single exception is an
  // explicit AI request (§6.4 branch 3), which pins the AI panel to the current tab.
  const aiInspectorRequested = Boolean(aiInspectorTabId) && aiInspectorTabId === activeTabId;
  const inspectorRelPath =
    activeTab?.kind === 'note'
      ? activeTab.targetPath
      : aiInspectorRequested
        ? tabs.find((t) => t.kind === 'note')?.targetPath
        : undefined;
  const showInspector =
    rightOpen && !focusMode && Boolean(inspectorRelPath) && (activeTab?.kind === 'note' || aiInspectorRequested);

  const isBreadcrumbView = activeTab?.kind === 'spotlight' || activeTab?.kind === 'split';

  const activeNoteTargetPath = activeTab?.kind === 'note' ? activeTab.targetPath : undefined;
  const workspaceEditorPaths = useMemo(() => {
    if (activeNoteTargetPath && !mountedEditorLru.includes(activeNoteTargetPath)) {
      return [activeNoteTargetPath, ...mountedEditorLru].slice(0, MOUNTED_EDITOR_LRU_CAP);
    }
    return mountedEditorLru;
  }, [activeNoteTargetPath, mountedEditorLru]);

  return (
    <div className="h-screen w-screen flex flex-col bg-surface text-on-surface overflow-hidden">
      {!focusMode && (
        isBreadcrumbView ? (
          <header
            className={cn(
              'app-drag h-[44px] bg-surface-container border-b hairline flex items-center justify-between gap-2 shrink-0 select-none',
              isMac ? 'pl-[76px] pr-2' : 'pl-2',
              isWin ? 'pr-[142px]' : 'pr-2',
            )}
          >
            <div className="app-no-drag flex items-center gap-2">
              <button
                type="button"
                aria-label="Toggle sidebar"
                onClick={toggleLeftSidebar}
                className="w-7 h-7 rounded-sm flex items-center justify-center text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface state-transition"
              >
                <PanelLeft size={16} strokeWidth={1.5} />
              </button>
              <button
                type="button"
                onClick={() => {
                  const firstNote = tabs.find((t) => t.kind === 'note');
                  if (firstNote) activateTab(firstNote.id);
                }}
                className="h-7 px-2 rounded-sm flex items-center gap-1 text-on-surface-variant hover:bg-surface-container-high font-label text-label-sm state-transition"
              >
                <ChevronLeft size={14} strokeWidth={1.5} />
                <span>Workspace</span>
              </button>
              <span className="text-outline">/</span>
              <span className="inline-flex items-center gap-1.5 text-on-surface font-label text-label-sm">
                {activeTab?.kind === 'spotlight' && (
                  <Sparkle size={13} strokeWidth={1.5} className="text-primary" />
                )}
                <span>
                  {activeTab?.kind === 'spotlight'
                    ? 'AI Live Discussion · Sentence Spotlight'
                    : 'Split Focus Mode'}
                </span>
              </span>
            </div>
            <div className="app-no-drag flex items-center gap-2">
              {activeTab?.kind === 'split' && (
                <button
                  type="button"
                  onClick={toggleSplitSyncScroll}
                  className={cn(
                    'px-2 py-0.5 rounded-full font-mono text-mono-sm state-transition',
                    splitSyncScroll
                      ? 'bg-sky-tint text-on-sky-tint'
                      : 'bg-surface border hairline text-on-surface-variant',
                  )}
                >
                  {splitSyncScroll ? '2 Panes Synced' : 'Scroll Independent'}
                </button>
              )}
              <button
                type="button"
                onClick={() => openPalette('ask_ai')}
                className="h-7 px-2 rounded-sm bg-surface/80 border hairline font-mono text-mono-sm text-on-surface-variant hover:text-on-surface"
              >
                {modLabel()}K
              </button>
            </div>
          </header>
        ) : (
          <TabBar />
        )
      )}

      {/* Main Layout: Sidebar visibility is global across views (§1.3 #12) */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {showSidebar && <Sidebar />}

        <div className="flex-1 min-w-0 min-h-0 flex overflow-hidden">
          {!activeTab && (
            <div className="flex-1 bg-surface flex items-center justify-center p-8">
              <EmptyState
                icon={<FileText size={16} strokeWidth={1.5} />}
                title="Start a blank note"
                description="Create a new Markdown note or press Ctrl/⌘K to search your vault."
                actions={
                  <Button variant="primary" onClick={() => void createAndOpenNote()}>
                    New Note
                  </Button>
                }
              />
            </div>
          )}

          {/* Keep up to 5 most-recently-used NoteEditors mounted with hidden CSS (§6.5 #4) */}
          {workspaceEditorPaths.map((rp) => {
            const isCurrentWorkspaceNote = activeTab?.kind === 'note' && activeTab.targetPath === rp;
            return (
              <ErrorBoundary key={rp} FallbackComponent={ViewFallback} resetKeys={[rp]}>
                <NoteEditor
                  relPath={rp}
                  variant="workspace"
                  isActive={isCurrentWorkspaceNote}
                  hidden={!isCurrentWorkspaceNote}
                />
              </ErrorBoundary>
            );
          })}

          {activeTab && activeTab.kind !== 'note' && (
            <ErrorBoundary FallbackComponent={ViewFallback} resetKeys={[activeTab.id]}>
              {activeTab.kind === 'split' && activeTab.targetPath && (
                <SplitFocusView
                  tabId={activeTab.id}
                  primaryPath={activeTab.targetPath}
                  secondaryPath={activeTab.secondaryPath}
                />
              )}

              {activeTab.kind === 'spotlight' && activeTab.targetPath && (
                <SpotlightView relPath={activeTab.targetPath} />
              )}

              {activeTab.kind === 'daily' && (
                <DailyView date={activeTab.dailyDate ?? todayIso()} />
              )}

              {activeTab.kind === 'database' && activeTab.targetPath && (
                <DatabaseHub key={activeTab.targetPath} relPath={activeTab.targetPath} />
              )}

              {activeTab.kind === 'graph' && <GraphView />}
            </ErrorBoundary>
          )}
        </div>

        {showInspector && inspectorRelPath && !isBreadcrumbView && (
          <Inspector relPath={inspectorRelPath} />
        )}
      </div>

      {!focusMode && !isBreadcrumbView && <StatusBar />}

      {/* Floating FocusToolbar when Focus Mode is active on a note tab */}
      {focusMode && activeTab?.kind === 'note' && activeTab.targetPath && (
        <div className="animate-popover fixed bottom-10 left-1/2 -translate-x-1/2 rounded-full glass-popover shadow-ambient px-gutter-md py-gutter-sm flex items-center gap-gutter-md z-30">
          <button
            type="button"
            onClick={() => setFocusMode(false)}
            className="flex items-center gap-1.5 text-primary font-label text-label-sm state-transition"
          >
            <Minimize2 size={14} strokeWidth={1.5} />
            <span>Exit Focus</span>
          </button>
          <span className="w-px h-4 bg-outline-variant" />
          <button
            type="button"
            onClick={() => openPalette('ask_ai')}
            className="flex items-center gap-1.5 text-on-surface-variant hover:text-on-surface font-label text-label-sm state-transition"
          >
            <Search size={14} strokeWidth={1.5} />
            <span>Ask or Search</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setFocusMode(false);
              void openViewTab('spotlight', {
                targetPath: activeTab.targetPath,
                title: 'AI Sentence Spotlight',
              });
            }}
            className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-tint text-on-sky-tint hover:bg-primary-container font-label text-label-sm state-transition"
          >
            <Sparkle size={13} strokeWidth={1.5} className="text-primary" />
            <span>Spotlight</span>
          </button>
        </div>
      )}

      <CommandPalette />
      <SettingsModal />
    </div>
  );
}
