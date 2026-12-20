import { useFolioStore } from '@renderer/store';
import { cn } from '@renderer/lib/cn';

export function StatusBar() {
  const activeTab = useFolioStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const docState = useFolioStore((s) =>
    activeTab?.kind === 'note' && activeTab.targetPath ? s.docsByPath[activeTab.targetPath] : undefined,
  );
  const indexProgress = useFolioStore((s) => s.indexProgress);
  const aiStatus = useFolioStore((s) => s.aiStatus);

  const backlinkCount = docState?.context?.backlinks.length ?? 0;
  const wordCount = docState?.liveWordCount ?? 0;
  const saveState = docState?.saveState ?? 'saved';

  const statusText =
    indexProgress.phase !== 'idle'
      ? `Indexing ${indexProgress.completed}/${indexProgress.total}`
      : saveState === 'saving'
        ? 'Saving…'
        : saveState === 'conflict'
          ? 'Sync conflict'
          : saveState === 'merged'
            ? 'Auto-merged'
            : 'Local-first · Synced';

  return (
    <footer className="h-8 px-gutter-md bg-surface-container border-t hairline flex items-center justify-between text-on-surface-variant shrink-0 select-none">
      <div className="flex items-center gap-gutter-md font-mono text-mono-sm tabular">
        {activeTab?.kind === 'note' && (
          <>
            <span>
              {backlinkCount} {backlinkCount === 1 ? 'backlink' : 'backlinks'}
            </span>
            <span>{wordCount} words</span>
          </>
        )}
        {aiStatus.chatConfigured && (
          <span className="text-on-surface-variant">
            AI · {aiStatus.activeChatProvider} ({aiStatus.activeChatModel})
          </span>
        )}
      </div>
      <div className="flex items-center gap-gutter-sm">
        <span
          className={cn(
            'w-1.5 h-1.5 rounded-full',
            saveState === 'conflict' ? 'bg-error' : saveState === 'saving' ? 'bg-tertiary' : 'bg-secondary',
          )}
        />
        <span
          className={cn(
            'font-mono text-mono-sm',
            saveState === 'conflict' ? 'text-on-error-container' : 'text-on-secondary-container',
          )}
        >
          {statusText}
        </span>
      </div>
    </footer>
  );
}
