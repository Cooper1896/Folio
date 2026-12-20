import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, ChevronLeft, FileText, Link2, Maximize2, Sparkle, X } from 'lucide-react';
import type { NoteSummary } from '@shared/types/index';
import { useFolioStore } from '@renderer/store';
import { getApi } from '@renderer/lib/api';
import { cn } from '@renderer/lib/cn';
import { NoteEditor } from '@renderer/components/editor/NoteEditor';
import { AICard } from '@renderer/components/primitives/Surfaces';
import { AISetupCard } from '@renderer/components/inspector/AISetupCard';

export function SplitFocusView({
  tabId,
  primaryPath,
  secondaryPath,
}: {
  tabId: string;
  primaryPath: string;
  secondaryPath?: string;
}) {
  const closeTab = useFolioStore((s) => s.closeTab);
  const swapSplitPanes = useFolioStore((s) => s.swapSplitPanes);
  const setSplitSecondaryPath = useFolioStore((s) => s.setSplitSecondaryPath);
  const splitSyncScroll = useFolioStore((s) => s.splitSyncScroll);
  const toggleSplitSyncScroll = useFolioStore((s) => s.toggleSplitSyncScroll);
  const focusMode = useFolioStore((s) => s.focusMode);
  const setFocusMode = useFolioStore((s) => s.setFocusMode);
  const loadDocument = useFolioStore((s) => s.loadDocument);
  const aiStatus = useFolioStore((s) => s.aiStatus);
  const ensureThread = useFolioStore((s) => s.ensureThread);
  const sendThreadMessage = useFolioStore((s) => s.sendThreadMessage);
  const threadsById = useFolioStore((s) => s.threadsById);

  const [synthOpen, setSynthOpen] = useState(false);
  const [synthThreadId, setSynthThreadId] = useState<string | null>(null);
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [linkQuery, setLinkQuery] = useState('');
  const [noteChoices, setNoteChoices] = useState<NoteSummary[]>([]);

  const leftScrollRef = useRef<HTMLElement | null>(null);
  const rightScrollRef = useRef<HTMLElement | null>(null);
  const syncingRef = useRef<'left' | 'right' | null>(null);

  const refPath = secondaryPath ?? primaryPath;

  useEffect(() => {
    void loadDocument(primaryPath);
    if (secondaryPath) void loadDocument(secondaryPath);
  }, [primaryPath, secondaryPath, loadDocument]);

  useEffect(() => {
    if (!linkPickerOpen) return;
    let active = true;
    void getApi()
      .index.listNotes({ limit: 150 })
      .then((res) => {
        if (active && res.ok) setNoteChoices(res.data);
      });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setLinkPickerOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      active = false;
      window.removeEventListener('keydown', onKey, true);
    };
  }, [linkPickerOpen]);

  const filteredChoices = useMemo(() => {
    const q = linkQuery.trim().toLowerCase();
    return noteChoices.filter(
      (n) => !q || n.title.toLowerCase().includes(q) || n.relPath.toLowerCase().includes(q),
    );
  }, [noteChoices, linkQuery]);

  const handlePaneScroll = useCallback(
    (source: 'left' | 'right', el: HTMLElement) => {
      if (!splitSyncScroll) return;
      if (syncingRef.current === source) return;
      const target = source === 'left' ? rightScrollRef.current : leftScrollRef.current;
      if (!target) return;
      const maxSource = Math.max(1, el.scrollHeight - el.clientHeight);
      const ratio = el.scrollTop / maxSource;
      const maxTarget = Math.max(0, target.scrollHeight - target.clientHeight);
      const destSide = source === 'left' ? 'right' : 'left';
      syncingRef.current = destSide;
      target.scrollTop = ratio * maxTarget;
      requestAnimationFrame(() => {
        if (syncingRef.current === destSide) syncingRef.current = null;
      });
    },
    [splitSyncScroll],
  );

  const handleSynthesize = async () => {
    setSynthOpen(true);
    if (!aiStatus.chatConfigured) return;
    const t = await ensureThread('synthesis', primaryPath, refPath);
    setSynthThreadId(t.threadId);
    await sendThreadMessage(t.threadId, 'Synthesize both notes side by side.', primaryPath, refPath);
  };

  const synthThread = synthThreadId ? threadsById[synthThreadId] : undefined;

  return (
    <div className="flex-1 min-h-0 flex flex-col relative overflow-hidden">
      {/* Dual-Pane Split Workspace */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x hairline overflow-hidden">
        <div className="min-h-0 flex flex-col overflow-hidden">
          <NoteEditor
            key={`left:${refPath}:${Boolean(secondaryPath)}`}
            relPath={refPath}
            variant="split"
            readOnly={Boolean(secondaryPath)}
            isActive={false}
            scrollContainerRef={leftScrollRef}
            onContainerScroll={(el) => handlePaneScroll('left', el)}
          />
        </div>
        <div className="min-h-0 flex flex-col overflow-hidden">
          <NoteEditor
            key={`right:${primaryPath}`}
            relPath={primaryPath}
            variant="split"
            isActive
            scrollContainerRef={rightScrollRef}
            onContainerScroll={(el) => handlePaneScroll('right', el)}
          />
        </div>
      </div>

      {/* Optional Synthesis Drawer */}
      {synthOpen && (
        <div className="fixed right-6 bottom-24 z-40 w-[380px] max-h-[55vh] overflow-y-auto thin-scrollbar animate-popover">
          {!aiStatus.chatConfigured ? (
            <div className="relative">
              <AISetupCard />
              <button
                type="button"
                aria-label="Close synthesis"
                onClick={() => setSynthOpen(false)}
                className="absolute top-2 right-2 w-6 h-6 rounded-sm hover:bg-surface-container flex items-center justify-center text-on-surface-variant"
              >
                <X size={13} strokeWidth={1.5} />
              </button>
            </div>
          ) : (
            <AICard shimmer={synthThread?.messages.some((m) => m.status === 'streaming')} className="shadow-palette space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-label text-label-sm text-primary">
                  <Sparkle size={13} strokeWidth={1.5} />
                  <span>Synthesis of Both Notes</span>
                </span>
                <button
                  type="button"
                  aria-label="Close synthesis"
                  onClick={() => setSynthOpen(false)}
                  className="w-6 h-6 rounded-sm hover:bg-surface-container flex items-center justify-center text-on-surface-variant"
                >
                  <X size={13} strokeWidth={1.5} />
                </button>
              </div>
              {synthThread?.messages
                .filter((m) => m.role === 'assistant')
                .slice(-1)
                .map((m) => (
                  <p key={m.messageId} className="font-body text-body-md text-on-surface whitespace-pre-wrap">
                    {m.content}
                    {m.status === 'streaming' && <span className="stream-caret" />}
                  </p>
                ))}
            </AICard>
          )}
        </div>
      )}

      {/* Link Pane Note Selector Popover */}
      {linkPickerOpen && (
        <div
          data-folio-escape-layer="popup"
          className="fixed bottom-24 left-1/2 -translate-x-1/2 z-40 w-80 rounded-md glass-popover shadow-palette p-2 flex flex-col gap-2 animate-popover"
        >
          <div className="flex items-center justify-between px-1">
            <span className="font-label text-label-sm text-on-surface">Link Reference Note</span>
            <button
              type="button"
              onClick={toggleSplitSyncScroll}
              className={cn(
                'px-2 py-0.5 rounded-full font-mono text-[11px] state-transition',
                splitSyncScroll ? 'bg-sky-tint text-on-sky-tint' : 'bg-surface-container text-on-surface-variant',
              )}
            >
              {splitSyncScroll ? 'Sync Scroll: On' : 'Sync Scroll: Off'}
            </button>
          </div>
          <input
            type="text"
            autoFocus
            value={linkQuery}
            onChange={(e) => setLinkQuery(e.target.value)}
            placeholder="Filter notes…"
            className="h-7 px-2 rounded-sm bg-surface border hairline font-body text-body-md text-on-surface outline-none focus:border-primary"
          />
          <div className="max-h-56 overflow-y-auto thin-scrollbar flex flex-col gap-0.5">
            {filteredChoices.map((n) => (
              <button
                key={n.pathKey}
                type="button"
                onClick={() => {
                  setLinkPickerOpen(false);
                  void setSplitSecondaryPath(tabId, n.relPath);
                }}
                className={cn(
                  'w-full px-2 py-1.5 rounded-sm flex items-center justify-between gap-2 text-left state-transition',
                  n.relPath === refPath
                    ? 'bg-sky-tint text-on-sky-tint'
                    : 'text-on-surface hover:bg-surface-container',
                )}
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <FileText size={13} strokeWidth={1.5} className="shrink-0 opacity-70" />
                  <span className="font-label text-label-sm truncate">{n.title}</span>
                </span>
                <span className="font-mono text-[11px] text-on-surface-variant truncate max-w-[90px]">
                  {n.folder || 'Root'}
                </span>
              </button>
            ))}
            {filteredChoices.length === 0 && (
              <span className="px-2 py-2 font-body text-body-md text-on-surface-variant">
                No matching notes
              </span>
            )}
          </div>
        </div>
      )}

      {/* Minimal Floating Focus-Mode Toolbar (Screen D lines 95-117) */}
      <div className="animate-popover fixed bottom-10 left-1/2 -translate-x-1/2 rounded-full glass-popover shadow-ambient px-gutter-md py-gutter-sm flex items-center gap-gutter-md z-30">
        <button
          type="button"
          onClick={() => setFocusMode(!focusMode)}
          className="flex items-center gap-1.5 text-primary font-label text-label-sm"
        >
          <Maximize2 size={14} strokeWidth={1.5} />
          <span>{focusMode ? 'Show Chrome' : 'Focus'}</span>
        </button>
        <span className="w-px h-4 bg-outline-variant" />
        <button
          type="button"
          onClick={() => void handleSynthesize()}
          className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-tint text-on-sky-tint hover:bg-primary-container font-label text-label-sm state-transition"
        >
          <Sparkle size={13} strokeWidth={1.5} className="text-primary" />
          <span>Synthesize Both Notes</span>
        </button>
        <button
          type="button"
          onClick={() => setLinkPickerOpen((v) => !v)}
          className={cn(
            'flex items-center gap-1.5 font-label text-label-sm state-transition',
            linkPickerOpen ? 'text-primary' : 'text-on-surface-variant hover:text-on-surface',
          )}
        >
          <Link2 size={14} strokeWidth={1.5} />
          <span>Link Pane</span>
        </button>
        <button
          type="button"
          onClick={() => swapSplitPanes(tabId)}
          className="flex items-center gap-1.5 text-on-surface-variant hover:text-on-surface font-label text-label-sm state-transition"
        >
          <ArrowLeftRight size={14} strokeWidth={1.5} />
          <span>Swap</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setFocusMode(false);
            void closeTab(tabId);
          }}
          className="flex items-center gap-1.5 text-on-surface-variant hover:text-on-surface font-label text-label-sm state-transition"
        >
          <ChevronLeft size={14} strokeWidth={1.5} />
          <span>Exit</span>
        </button>
      </div>
    </div>
  );
}
